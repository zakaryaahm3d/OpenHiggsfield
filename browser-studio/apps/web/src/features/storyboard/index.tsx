import { FRAMINGS, type Character, type Shot, type Framing } from '@openhiggsfield/contracts';
import { MOVES } from '@openhiggsfield/catalog';
import { turbo } from '@openhiggsfield/providers';
import { asset, forget, inUse, keep, newId, newShot, previewAsset, projects, saveAnimatic, sources, toCsv, type Edit } from '@openhiggsfield/studio-core';
import { Button, Field, Segments, toast } from '@openhiggsfield/ui';
import { useEffect, useRef, useState } from 'react';
import { useLive } from '../../kit/live.ts';
import { ratioOf } from '../../kit/local.ts';
import { MediaButton, MediaSlot } from '../../kit/media-pick.tsx';
import { picture, save, toMedia, type Media } from '../../kit/media.ts';
import { modelLists } from '../../kit/studio.ts';
import { go } from '../../kit/router.ts';
import { Art, Drawn } from '../../kit/scene.tsx';
import type { PageProps } from '../../features.ts';
import { Review, SoundPicker, type DraftSound } from './sound.tsx';
import { animatic, plan, storyProject } from './plan.ts';
import { copyBoard, renderStill, sketch } from './takes.ts';
import { DraftActions, useDraftSave, useTimelineHistory } from '../../kit/timeline-history.tsx';
import { files, historyFiles, initialStory, storyDraft, type StoryDraft } from './draft.ts';
import { useSharedSave } from '../../kit/shared-save.ts';
import './storyboard.css';

export default function Storyboard({ query }: PageProps){
  const [initial] = useState(() => initialStory(query.get('mode') === 'animatic'));
  const [opened, ready] = useState(false);
  const [readError, block] = useState(false);
  const [resume, resumed] = useState(false);
  const [busy,lock]=useState(false);
  const [preview, review] = useState<Edit>();
  const changes = useTimelineHistory(initial, opened && !busy && !preview);
  const board = changes.current;
  const {text, title, look, mode, count, aspect, shots, refs, images, previous, sounds, guideId} = board;
  const [shared] = useState(storyDraft);
  const persist = useSharedSave(shared, saved => changes.reset(saved.present, saved), () => opened && !busy && !preview);
  const saving = useDraftSave(changes.history, opened && !readError, persist);
  const edit = (patch: Partial<StoryDraft>) => changes.update({...board,...patch});
  const update = (shots: Shot[]) => edit({shots});
  const launch = !resume && location.hash.split('?')[0] === '#/storyboard-generator' && query.get('mode') !== 'animatic';
  const script = useRef<HTMLTextAreaElement>(null);
  const archive = useRef<HTMLInputElement>(null);
  const temp = useRef<(() => void)[]>([]);
  const clearTemp = () => { for (const release of temp.current.splice(0)) release(); };
  const closePreview = () => { review(undefined); clearTemp(); };
  const films = useLive(projects.items).filter(p => p.extras?.storyboard === true && p.shots.length > 0 && p.shots.length <= 8 &&
    p.characters.length <= 4 && ['16:9','9:16','1:1'].includes(p.aspect));
  const device = useLive(modelLists).device;
  const paired = useLive(sources).device?.on;
  const model = device?.state === 'ready' && paired ? device.models.find(m => m.id === turbo) : undefined;
  const guide = refs.find(m => m.url === guideId);
  const [active, setActive] = useState<{ shot: number; controller: AbortController }>();
  const controller = useRef<AbortController | undefined>(undefined);
  const activePage = useRef(true);
  const [error,warn]=useState('');
  const urls=useRef(new Set<string>());
  useEffect(() => {
    activePage.current = true;
    let mounted = true;
    void shared.load().then(saved => {
      if (!mounted) {
        if (saved) historyFiles(saved).forEach(release);
        return;
      }
      changes.reset(saved?.present ?? initial, saved);
      resumed(!!(saved?.present ?? initial).shots.length);
      ready(true);
    }).catch(() => { if (mounted) block(true); });
    return () => {
      mounted = false;
      activePage.current = false;
      controller.current?.abort();
      clearTemp();
      for (const url of urls.current) URL.revokeObjectURL(url);
    };
  }, []);
  useEffect(() => {
    // A deleted shot can still be restored by Undo. Release only media that
    // has left the entire editing history, including the redo branch.
    const live = new Set(Array.from(historyFiles(changes.history), m => m.url));
    for (const url of urls.current) if (!live.has(url)) URL.revokeObjectURL(url);
    urls.current = live;
  }, [changes.history]);
  function release(m: Media) { URL.revokeObjectURL(m.url); }
  function setImage(id:string,file?:Media){
    const old = images[id];
    const next = {...images}, prior = {...previous};
    if (old && file) prior[id] = old;
    else delete prior[id];
    if (file) next[id] = file;
    else delete next[id];
    edit({images: next, previous: prior});
  }
  async function pickImage(id: string, file?: Media) {
    if (busy || preview) { if (file) release(file); return; }
    if (!file) { setImage(id); return; }
    lock(true);
    try { (await picture(file.blob)).close(); if (activePage.current) setImage(id, file); else release(file); }
    catch { release(file); toast('Choose a readable picture, such as a PNG or JPEG.', {bad:true}); }
    finally { lock(false); }
  }
  async function addCast(chosen: Media[]) {
    const space = 4 - refs.length;
    const intake = chosen.slice(0, space);
    chosen.slice(space).forEach(release);
    if (chosen.length > space) toast('A storyboard holds up to four cast pictures.');
    lock(true);
    try {
      for (const file of intake) (await picture(file.blob)).close();
      if (!activePage.current) { intake.forEach(release); return; }
      edit({ refs: [...refs, ...intake] });
    } catch {
      intake.forEach(release);
      toast('A cast picture could not open. Choose readable PNG or JPEG files.', { bad: true });
    } finally { lock(false); }
  }
  function removeShot(id:string) {
    const stills={...images}, prior={...previous}, audio={...sounds};
    delete stills[id]; delete prior[id]; delete audio[id];
    edit({shots:shots.filter(s=>s.id!==id),images:stills,previous:prior,sounds:audio});
  }
  function swap(shot: Shot) {
    const current = images[shot.id], old = previous[shot.id];
    if (!old || !current) return;
    edit({ images:{ ...images,[shot.id]:old }, previous:{ ...previous,[shot.id]:current } });
  }
  async function take(shot: Shot, i: number, useModel: boolean) {
    if (busy || (useModel && !model)) return;
    const job = controller.current = new AbortController();
    lock(true); warn(''); setActive({ shot: i + 1, controller: job });
    try {
      const file = useModel && model ? await renderStill(shot, look, aspect, model, guide, job.signal) :
        toMedia(await sketch(shot, look, aspect), 'Sketch ' + (i + 1) + '.jpg');
      if (job.signal.aborted) release(file);
      else setImage(shot.id, file);
    } catch (error) {
      if (!job.signal.aborted) warn((error as Error).message);
    } finally {
      lock(false); setActive(undefined); controller.current = undefined;
    }
  }
  async function restore(id: string) {
    const project = films.find(film => film.id === id);
    if (!project || busy || (shots.length || refs.length) && !confirm('Replace the draft and attached audio with a copy of these shots and cast pictures? The saved film stays unchanged.')) return;
    lock(true); warn('');
    try {
      const copy = await copyBoard(project);
      if (!activePage.current) { [...copy.refs, ...Object.values(copy.images)].forEach(release); return; }
      edit({
        ...copy, previous:{}, sounds:{}, guideId:'', title:project.title, look:project.look,
        aspect:project.aspect, mode:'manual',
        text:copy.shots.map(shot => shot.action.replace(/\s+/g, ' ')).join('\n')
      });
    } catch (e) { warn((e as Error).message); }
    finally { lock(false); }
  }
  function sound(id: string, label: string, duration: number) {
    const value = sounds[id];
    function change(next?: DraftSound) {
      const tracks = { ...sounds };
      if (next) tracks[id] = next;
      else delete tracks[id];
      edit({sounds:tracks});
    }
    async function pick(file: Media) {
      lock(true);
      warn('');
      try {
        const { soundDuration } = await import('./production.ts');
        const full = await soundDuration(file.blob);
        if (!activePage.current) { release(file); return; }
        change({ file, full, volume: value?.volume ?? (id === 'score' ? 0.35 : 1), delay: value?.delay ?? 0 });
      } catch {
        release(file);
        toast('Choose a sound file this browser can decode, such as a WAV recording.', { bad: true });
      } finally { lock(false); }
    }
    return <SoundPicker label={label} value={value} duration={duration} change={change} pick={pick} />;
  }
  async function exportProduction() {
    lock(true); warn('');
    try {
      const {productionZip} = await import('./production.ts');
      save(await productionZip(board), 'storyboard.zip');
    } catch { warn('The files could not be packed. Free some space or use smaller source files.'); }
    finally { lock(false); }
  }
  async function openProduction(file: File) {
    if (busy) return;
    lock(true); warn('');
    try {
      const { readProduction } = await import('./production.ts');
      const restored = await readProduction(file);
      if (!activePage.current) { files(restored).forEach(release); return; }
      changes.update(restored);
      resumed(true);
      toast('Opened the storyboard. Undo brings back your previous draft.');
    } catch (e) { warn((e as Error).message); }
    finally { lock(false); }
  }
  function build(){
    try {
      const next=plan(text,mode==='manual',count);
      if(shots.length && !confirm('Replace the frames, attached stills and shot audio? Cast references and soundtrack stay.'))return;
      edit({images:{}, previous:{}, sounds:sounds.score ? {score:sounds.score} : {}, shots:next});warn('');
    }catch(e){warn((e as Error).message);}
  }
  function patch(id:string,data:Partial<Shot>){update(shots.map(s=>s.id===id?{...s,...data}:s));}
  function move(i:number,n:number){const next=[...shots];next.splice(i+n,0,...next.splice(i,1));update(next);}
  async function open(target:'cinema'|'editor'|'preview'){
    if(busy)return;
    lock(true);warn('');
    const job = controller.current = new AbortController();
    const allocated:string[]=[];
    const saveInput = async (blob: Blob, name: string) => {
      job.signal.throwIfAborted();
      if (target !== 'cinema') {
        const source = previewAsset(blob);
        temp.current.push(source.release);
        return source.id;
      }
      const id = await keep(blob, name);
      allocated.push(id);
      return id;
    };
    const store=async (m:Media)=>{
      if(m.assetId && await asset(m.assetId))return m.assetId;
      return saveInput(m.blob, m.name);
    };
    try{
      const prepared:Shot[]=[]; const cast:Character[]=[];
      if(target==='cinema')for(const m of refs)cast.push({id:newId('char'),name:m.name.replace(/\.[^.]+$/,''),description:'',wardrobe:'',imageId:await store(m)});
      for(const shot of shots){
        job.signal.throwIfAborted();
        const image=images[shot.id];
        let imageId=image?await store(image):undefined;
        if(!imageId && target!=='cinema'){
          const still=await sketch(shot,look,aspect,false);
          imageId=await saveInput(still, shot.title);
        }
        prepared.push({...shot,...(imageId?{imageId}:{})});
      }
      job.signal.throwIfAborted();
      const project=storyProject(title,aspect,look,prepared,cast);
      if(target==='cinema'){await projects.save(project);if(!job.signal.aborted)go('cinema/'+project.id);}
      else{
        const prepareSound = async (track?: DraftSound) => {
          if (!track) return;
          const { file, ...settings } = track;
          return { ...settings, assetId: await store(file), name: file.name };
        };
        const tracks = [];
        for (const shot of shots) tracks.push(await prepareSound(sounds[shot.id]));
        const edit=animatic(project,prepared.map(s=>s.imageId!), {
          soundtrack: await prepareSound(sounds.score), shots: tracks
        });
        job.signal.throwIfAborted();
        if (target === 'preview') { review(edit); return; }
        await saveAnimatic(edit);if(!job.signal.aborted)go('editor/'+edit.id);
      }
    }catch(e){clearTemp();if(!job.signal.aborted)warn((e as Error).message);await Promise.all(allocated.filter(id=>!inUse(id)).map(forget));}
    finally{if(target!=='preview')clearTemp();controller.current=undefined;lock(false);}
  }
  const duration=shots.reduce((total,s)=>total+s.durationSec,0);
  const invalid=shots.some(s=>!s.action.trim());
  if (readError) return <div className="page"><p role="alert">Your draft could not open. Allow browser storage and try again.</p>
    <Button onClick={() => location.reload()}>Reload storyboard</Button></div>;
  if (!opened) return <p className="page">Opening your storyboard…</p>;
  return <div className="page story-page" data-intro={launch || undefined} onPointerDownCapture={changes.separate}>
    {launch && <section className="story-intro">
      <h1>Turn your script into a storyboard, <span>shot by shot</span></h1>
      <p>Plan up to eight shots, set the camera angle and time each cut. Add your own voice or music to preview the sequence as a film.</p>
      <button type="button" className="btn btn-lime" disabled={busy} onClick={() => {
        script.current?.focus({preventScroll:true});
        script.current?.scrollIntoView({block:'center'});
      }}>Start a storyboard</button>
      <figure className="hover-play">
        <Art name="First light on the water" photo="ember-tide" move="dolly-in" seconds={6} />
        <figcaption>
          <span>Camera<strong>Dolly in</strong></span>
          <span>Lighting<strong>Sunrise</strong></span>
          <span>Duration<strong>6 s</strong></span>
        </figcaption>
      </figure>
    </section>}
    <section className="story-launch">
      <span className="badge">PREPRODUCTION</span>
      {launch ? <h2 className="display">Storyboard Generator</h2> : <>
        <h1 className="display page-title">Storyboard Generator</h1>
        <p>Plan up to eight shots. Add narration and a soundtrack, then preview or export the animatic.</p>
      </>}
      <fieldset className="stack story-input" disabled={busy}>
        <DraftActions controls={changes} save={saving}/>
        <div>
          <input ref={archive} type="file" accept=".zip,application/zip" hidden aria-label="Storyboard ZIP" onChange={e => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void openProduction(file);
          }}/>
          <Button size="small" onClick={() => archive.current?.click()}>Open production files</Button>
        </div>
        {!!films.length && <Field label="Open a saved storyboard"><select className="input" value="" onChange={e => void restore(e.target.value)}>
          <option value="">Choose a film to copy…</option>
          {films.map(f => <option key={f.id} value={f.id}>{f.title} · {new Date(f.updatedAt).toLocaleString()}</option>)}
        </select></Field>}
        <div className="row between wrap">
          <Segments label="Planning mode" value={mode} onChange={mode=>edit({mode})} options={[[ 'auto','Auto'],['manual','Manual']]}/>
          <div className="row wrap">
            {mode==='auto' && <select className="chip" aria-label="Frame count" value={count} onChange={e=>edit({count:+e.target.value})}>{Array.from({length:8},(_,i)=><option key={i} value={i+1}>{i+1} {i?'frames':'frame'}</option>)}</select>}
            <Segments label="Aspect ratio" value={aspect} onChange={aspect=>edit({aspect})} options={[[ '16:9','16:9'],['9:16','9:16'],['1:1','1:1']]}/>
          </div>
        </div>
        <Field label={mode==='auto'?'Story or script':'One frame per line'}><textarea ref={script} rows={4} className="input" value={text} onChange={e=>edit({text:e.target.value})} maxLength={12000}/></Field>
        <div className="row between wrap">
          <div className="row wrap">
            {refs.map((ref,i)=><button className="chip" key={ref.url} type="button" aria-label={'Remove reference '+(i+1)} onClick={()=>edit({refs:refs.filter(m=>m!==ref),guideId:guideId===ref.url?'':guideId})}><img src={ref.url} alt=""/>×</button>)}
            {refs.length<4 && <MediaButton accept="image" label="Add cast references" many onPick={files=>void addCast(files)}>+ Cast {refs.length}/4</MediaButton>}
          </div>
          <Button tone="lime" onClick={build}>{shots.length?'Rebuild storyboard':'Create storyboard'}</Button>
        </div>
        <small className="dim">Auto groups sentences and suggests framing locally. Repeated views cover a short brief. Only use pictures you have permission to use.</small>
      </fieldset>
    </section>
    {error && <p role="alert">{error}</p>}
    {active && <div className="story-progress" role="status">Preparing shot {active.shot}…
      <Button size="small" onClick={() => active.controller.abort()}>Stop</Button>
    </div>}
    {shots.length>0 && <fieldset disabled={busy} className="stack story-list">
      <div className="story-meta">
        <Field label="Project title"><input className="input" value={title} maxLength={100} onChange={e=>edit({title:e.target.value})}/></Field>
        <Field label="Look across all shots"><input className="input" value={look} maxLength={500} onChange={e=>edit({look:e.target.value})}/></Field>
      </div>
      <div className="story-mix">
        <div><h2>Animatic audio</h2><p className="dim">One soundtrack spans the film. Each shot can have its own recording. Short clips leave silence. Long clips stop at the cut.</p>
          <Button tone="lime" disabled={invalid} onClick={() => void open('preview')}>Preview &amp; export</Button></div>
        {sound('score','Soundtrack',duration)}
      </div>
      <div className="section-head"><h2>{shots.length} shots · {duration}s</h2>
        <Button disabled={shots.length>=8} onClick={()=>update([...shots,newShot({title:'Frame '+(shots.length+1)})])}>Add frame</Button></div>
      <p className="dim small">Sketch draws a rough camera view from built-in scenes. Cast pictures travel to Cinema.
        {model ? ' Z-Image renders one draft on this computer. Its guide can influence the composition.' : <> For a locally generated picture, <a href="#/gpu">set up Z-Image Turbo</a>.</>}</p>
      {model && !!refs.length && <Field label="Guide for Z-Image"><select className="input" value={guide?.url ?? ''} onChange={e => edit({guideId:e.target.value})}>
        <option value="">No picture guide</option>
        {refs.map((ref, i) => <option key={ref.url} value={ref.url}>Reference {i+1} · {ref.name}</option>)}
      </select></Field>}
      <div className="story-frames">{shots.map((shot,i)=><article key={shot.id} className="panel stack">
        <div className="row between"><strong>{i+1} / {shots.length}</strong>
          <div className="row"><Button size="small" aria-label={'Move frame '+(i+1)+' earlier'} disabled={!i} onClick={()=>move(i,-1)}>←</Button>
            <Button size="small" aria-label={'Move frame '+(i+1)+' later'} disabled={i===shots.length-1} onClick={()=>move(i,1)}>→</Button>
            <Button size="small" disabled={shots.length===1} onClick={()=>removeShot(shot.id)}>Remove</Button></div>
        </div>
        <div className="story-stage" style={{aspectRatio:String(ratioOf(aspect))}}>
          {!images[shot.id] && <Drawn name={shot.action} about={look} move={shot.move}/>}
          <MediaSlot accept="image" label={'Set still '+(i+1)} value={images[shot.id]} onChange={m=>void pickImage(shot.id,m)}/>
        </div>
        <textarea className="input" rows={3} aria-label={'Action '+(i+1)} value={shot.action} onChange={e=>patch(shot.id,{action:e.target.value})}/>
        <div className="row wrap">
          <Button size="small" aria-label={'New sketch for shot '+(i+1)} disabled={!shot.action.trim()} onClick={() => void take(shot, i, false)}>New sketch</Button>
          {model && <Button size="small" tone="lime" aria-label={'Z-Image draft for shot '+(i+1)} disabled={!shot.action.trim()} onClick={() => void take(shot, i, true)}>Z-Image draft</Button>}
          {previous[shot.id] && <Button size="small" aria-label={'Swap previous still for shot '+(i+1)} onClick={() => swap(shot)}>Previous still</Button>}
        </div>
        <div className="row wrap">
          <select aria-label={'Framing '+(i+1)} className="chip" value={shot.framing} onChange={e=>patch(shot.id,{framing:e.target.value as Framing})}>{FRAMINGS.map(s=><option key={s}>{s}</option>)}</select>
          <select aria-label={'Move '+(i+1)} className="chip" value={shot.move} onChange={e=>patch(shot.id,{move:e.target.value})}>{MOVES.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select>
          <select aria-label={'Seconds '+(i+1)} className="chip" value={shot.durationSec} onChange={e=>patch(shot.id,{durationSec:+e.target.value})}>{Array.from({length:12},(_,j)=><option key={j} value={j+1}>{j+1}s</option>)}</select>
        </div>
        {sound(shot.id, 'Shot audio ' + (i + 1), shot.durationSec)}
      </article>)}</div>
      <p className="dim">Your draft keeps pictures, cast, sound and timing here. The animatic plays timed stills with captions and audio. Camera directions go to Cinema and the shot list. The production download includes your cast and current source files.</p>
      {shots.some(shot => !images[shot.id]) && <p className="dim small">The animatic uses a built-in sketch wherever a still is missing. Set a still on each frame to use your own pictures throughout.</p>}
      {Object.keys(sounds).length > 0 && <p className="dim small">Cinema receives the shots and cast. Use Create animatic to keep the audio mix in the Editing Room.</p>}
      <div className="row wrap">
        <Button tone="lime" disabled={invalid} onClick={()=>void open('cinema')}>Open in Cinema Studio</Button>
        <Button disabled={invalid} onClick={()=>void open('editor')}>Create animatic</Button>
        <Button onClick={()=>save(new Blob([toCsv(storyProject(title,aspect,look,shots,[]))],{type:'text/csv'}),'shot-list.csv')}>Export shot list</Button>
        <Button onClick={()=>void exportProduction()}>Export production files</Button>
        <Button onClick={()=>{if(confirm('Clear the draft? Pictures and sounds stay in Undo history on this device.'))edit({
          images:{}, previous:{}, refs:[], shots:[], sounds:{}, guideId:'', text:'', title:'', look:''
        });}}>Clear draft</Button>
      </div>
    </fieldset>}
    {preview && <Review edit={preview} boardId={shots[0]!.id} close={closePreview}/>}
  </div>;
}
