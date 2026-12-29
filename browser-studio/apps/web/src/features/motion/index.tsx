import { examplePicture } from '../../kit/example-picture.ts';
import { MOVES } from '@openhiggsfield/catalog';
import { addCreation, sourceIds } from '@openhiggsfield/studio-core';
import { Button, Pick, Range, Segments, Spinner, toast } from '@openhiggsfield/ui';
import type { PhotoStage } from '@openhiggsfield/on-device';
import { Download, Pause, Play, ScanEye } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PageProps } from '../../features.ts';
import { MediaSlot } from '../../kit/media-pick.tsx';
import { fileName, fromCreation, picture, save, toMedia, type Media } from '../../kit/media.ts';
import { MoveGrid } from '../../kit/move-pick.tsx';
import { Results, useMade } from '../../kit/results.tsx';
import { ratioOf } from '../../kit/local.ts';
import { DraftActions, useDraftSave, useTimelineHistory } from '../../kit/timeline-history.tsx';
import Transfer from './transfer.tsx';
import { applyMove, cameraDraft, start, withPhoto, type CameraDraft } from './draft.ts';
import { useSharedSave } from '../../kit/shared-save.ts';
import './motion.css';

type Kit = typeof import('@openhiggsfield/on-device');
type Operation = { at?: number; words: string };
async function example() {
  // A long corridor shows the depth in every move.
  return { blob: await examplePicture('./reel/world-tunnel.avif'), name:'Example picture' };
}

export default function Motion({ path, query }: PageProps) {
  const mode = path[0];
  if (mode === 'transfer' || mode === 'cast' || mode === 'animation')
    return <Transfer key={mode + '?' + query.toString()} mode={mode} query={query}/>;
  return <Camera query={query}/>;
}
function Camera({ query }: Pick<PageProps,'query'>) {
  const [shared] = useState(cameraDraft);
  const [opening, show] = useState<{kit: Kit; draft: CameraDraft; message: string; fresh: boolean}>();
  const [error, warn] = useState('');
  useEffect(() => {
    let active = true;
    void (async () => {
      const [kit, saved] = await Promise.all([import('@openhiggsfield/on-device'), shared.load()]);
      if (!active) return;
      const source = query.get('use');
      let draft = saved ?? start;
      let message = '';
      if (source) {
        try {
          const mine = await fromCreation(source);
          if (!mine) throw Error('Missing source');
          URL.revokeObjectURL(mine.url);
          if (mine.kind !== 'image') throw Error('Wrong file type');
          draft = withPhoto(draft, mine);
        } catch { message = 'That Library picture could not open. Choose a picture from this device.'; }
      } else if (!saved) {
        try { draft = withPhoto(draft, await example()); }
        catch { message = 'The example could not open. Choose your own picture to start.'; }
      }
      if (!active) return;
      draft = applyMove(draft, query.get('move'));
      show({kit, draft, message, fresh:!saved});
    })().catch(() => {
      if (active) warn('Camera Moves could not open. Check your connection and allow browser storage, then reload.');
    });
    return () => { active = false; };
  }, []);
  if (error) return <div className="page"><p role="alert">{error}</p><Button onClick={() => location.reload()}>Reload</Button></div>;
  if (!opening) return <p className="page">Opening Camera Moves…</p>;
  return <Editor {...opening} shared={shared}/>;
}

function Editor({kit, draft, message, fresh, shared}: {kit:Kit; draft:CameraDraft; message:string; fresh:boolean; shared:ReturnType<typeof cameraDraft>}) {
  const [busy, report] = useState<Operation>();
  const [error, warn] = useState(message);
  const [problem, explain] = useState('');
  const [playing, play] = useState(() => fresh && !matchMedia('(prefers-reduced-motion: reduce)').matches);
  const changes = useTimelineHistory(draft, !busy, () => play(false));
  const project = changes.current;
  // Another tab's work is shown with the panel and playhead that are open here.
  const persist = useSharedSave(shared, saved => {
    const next = {...saved, tab:project.tab, position:project.position};
    changes.reset(next);
    return next;
  }, () => !busy);
  const saving = useDraftSave(project, true, persist);
  useEffect(() => {
    // Keep a handoff URL intact until it is edited. Replaying the original
    // instructions after that would override the newly saved photo and settings.
    if (project !== draft && location.hash.startsWith('#/motion?'))
      history.replaceState(history.state, '', '#/motion');
  }, [project, draft]);
  const {photo, depth, tab, effect, move, look, seconds, strength, blur, finish, aspect, position} = project;
  const [media, select] = useState<Media>();
  const [readyFor, ready] = useState<CameraDraft['photo']>();
  const [download, note] = useState<number>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<PhotoStage>(undefined);
  const bitmap = useRef<ImageBitmap>(undefined);
  const job = useRef<AbortController>(undefined);
  const cursor = useRef(position);
  const playhead = useRef<HTMLInputElement>(null);
  const made = useMade(c => c.from === 'motion');
  const preset = kit.LOCAL_EFFECTS.find(e => e.id === effect);
  const looks = preset?.looks ?? [];
  const motion = MOVES.find(m => m.id === move)!;
  const name = tab === 'effects' ? preset?.name : motion.name;
  const usable = !!photo && readyFor === photo && !!name && !problem;
  const change = (patch: Partial<CameraDraft>) => {
    if (job.current) return;
    warn('');
    changes.update({...project,...patch});
  };
  const seek = (at: number) => {
    play(false); cursor.current = at;
    changes.replace({...project, position:at});
  };
  const shape = () => aspect === 'photo' && bitmap.current
    ? bitmap.current.width / bitmap.current.height : ratioOf(aspect);
  function fit(long = 1100) {
    const {width, height} = kit.movieSize(shape(),long);
    stage.current?.resize(width,height);
  }
  useEffect(() => {
    let here = true;
    void kit.firstUse('depth').then(info => { if (here) note(info.bytes); })
      .catch(() => { if (here) warn('Could not check the depth download. You can use quick depth or reload to retry.'); });
    return () => { here=false; job.current?.abort(); stage.current?.dispose(); stage.current=undefined; };
  }, [kit]);
  useEffect(() => {
    select(undefined);
    if (!photo) return;
    const file = toMedia(photo.blob,photo.name,photo.assetId);
    select(file);
    return () => URL.revokeObjectURL(file.url);
  }, [photo]);
  useEffect(() => {
    let active = true;
    ready(undefined); explain('');
    if (!photo || !canvas.current) return;
    void (async () => {
      const source = await picture(photo.blob);
      if (!active || !canvas.current) { source.close(); return; }
      bitmap.current = source;
      const renderer = stage.current ??= new kit.PhotoStage(canvas.current);
      // The renderer may cache temporary effect textures on its copy of the
      // depth object. Keep the persisted map free of renderer internals.
      renderer.load(source, depth ? {...depth} : kit.guessDepth(source));
      fit();
      ready(photo);
    })().catch(() => {
      if (active) explain('This picture could not be drawn. Try a smaller JPEG or PNG and enable graphics acceleration.');
    });
    return () => { active=false; bitmap.current?.close(); bitmap.current=undefined; };
  }, [photo,depth,kit]);
  useEffect(() => { if (readyFor) fit(); }, [aspect,readyFor]);

  function paint(t: number) {
    const renderer = stage.current;
    if (!renderer) throw Error('The preview is unavailable. Reopen the picture to try again.');
    const fx = kit.FINISHES.find(f => f.id === finish)?.fx;
    if (tab === 'effects') renderer.drawEffect(effect, look, t, {strength, finish:fx, seconds, time:t*seconds});
    else renderer.drawMove(move, t, {strength, blur, finish:fx, time:t*seconds});
  }
  useEffect(() => {
    if (!readyFor || readyFor !== photo || !name || busy) return;
    let frame = 0;
    const stop = () => {
      play(false);
      explain('The preview could not be drawn. Select another move or enable graphics acceleration and reload.');
    };
    explain('');
    try {
      if (tab === 'effects' && preset?.needsSubject) stage.current?.prepareEffects();
      if (!playing) { cursor.current = position; paint(position); return; }
    } catch { stop(); return; }
    const start = performance.now() - cursor.current * seconds * 1000;
    const tick = (now: number) => {
      if (job.current) return;
      if (!document.hidden) {
        cursor.current = Math.min(1, (((now-start)/1000) % (seconds+.5))/seconds);
        if (playhead.current) playhead.current.value = String(cursor.current);
        try { paint(cursor.current); } catch { stop(); return; }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [readyFor, project, busy, playing]);
  function pickEffect(id:string) {
    const next = kit.LOCAL_EFFECTS.find(e=>e.id===id);
    if (next) change({tab:'effects',effect:id,look:next.looks[0]?.id ?? '',seconds:next.seconds});
  }
  async function task(action: (signal: AbortSignal) => Promise<void>, words:string) {
    if (job.current) return;
    const control = job.current = new AbortController();
    warn(''); report({words});
    try { await action(control.signal); }
    catch (e) {
      if (!control.signal.aborted) warn(e instanceof Error && !(e instanceof DOMException) ? e.message :
        'This operation failed. Check available browser storage and try again.');
    } finally {
      job.current = undefined;
      report(undefined);
    }
  }
  function measure() {
    const source = bitmap.current;
    if (!source || !usable) return;
    void task(async signal => {
      try {
        const measured = await kit.measureDepth(source,(at, words) => report({at,words}),signal);
        signal.throwIfAborted();
        changes.update({...project,depth:measured});
        note(0);
      } catch {
        if (!signal.aborted) throw Error('Depth measurement failed. Check your connection or keep using the quick estimate.');
      }
    }, 'Preparing depth measurement');
  }
  function exportClip() {
    const target = canvas.current;
    if (!usable || !target || !photo) return;
    void task(async signal => {
      try {
        fit(1920);
        const blob = await kit.writeMovie({
          canvas:target, seconds, signal, draw:paint,
          onProgress:at => report({at,words:'Writing your video'})
        });
        signal.throwIfAborted();
        const title = name + ' through ' + photo.name;
        save(blob,fileName(title,blob.type));
        try {
          await addCreation(blob,{kind:'video',prompt:title,from:'motion',modelName:'Camera Moves',
            duration:String(seconds),aspect:aspect === 'photo' ? target.width + ':' + target.height : aspect,
            sourceIds:sourceIds(photo.assetId)});
          toast('Video downloaded and saved in Library.', {href:'#/library',link:'See it'});
        } catch { throw Error('The video downloaded, but Library could not save a copy. Free some space in this browser.'); }
      } finally { if (stage.current) fit(); }
    },'Writing your video');
  }
  function choose(file?:Media) {
    if (file) URL.revokeObjectURL(file.url);
    if (job.current) return;
    warn(''); explain('');
    changes.update(withPhoto(project,file));
  }

  return <div className="motion" onPointerDownCapture={changes.separate}>
    <section className="motion-stage">
      <div className="motion-screen">
        <canvas ref={canvas} aria-label="Preview of the camera move" hidden={!usable}/>
        {!photo ? <div className="motion-wait center"><p>Choose a photo or start with an example.</p>
          <Button disabled={!!busy} onClick={() => void task(async signal => {
            try {
              const sample = await example(); signal.throwIfAborted(); changes.update(withPhoto(project,sample));
            } catch { throw Error('The example could not open. Choose a picture from your device.'); }
          },'Drawing the example')}>Use example</Button></div> :
          !readyFor && !problem && <span className="motion-wait"><Spinner size={22}/></span>}
        {problem && <p role="alert" className="motion-wait bad-text">{problem}</p>}
        {busy && <div className="motion-busy" role="status">
          <p>{busy.words}</p><progress aria-label={busy.words} value={busy.at} max={1}/>
          <Button size="small" tone="line" onClick={() => job.current?.abort()}>Stop</Button>
        </div>}
      </div>
      <fieldset className="motion-bar" disabled={!!busy} inert={!!busy}>
        <Button tone="plain" disabled={!usable} onClick={() => playing ? seek(cursor.current) : play(true)} aria-label={playing ? 'Pause':'Play'}>
          {playing ? <Pause size={16}/> : <Play size={16}/>}
        </Button>
        <strong>{name}</strong>
        <input ref={playhead} className="grow" aria-label="Preview position" type="range" disabled={!usable} min={0} max={1}
          step={.001} value={position} onChange={e => seek(+e.target.value)}/>
        <Pick label="Shape" value={aspect} values={['photo','16:9','9:16','1:1','4:5','21:9']}
          names={{ photo:'As the photo' }} onChange={aspect => change({aspect})}/>
        <Button tone="lime" disabled={!usable} onClick={exportClip}><Download size={15}/>Save video</Button>
      </fieldset>
      {error && <p className="motion-error" role="alert">{error}</p>}
      {made.length > 0 && <div style={{padding:'20px'}}><h2 className="label" style={{marginBottom:10}}>Saved clips</h2><Results list={made}/></div>}
    </section>
    <aside className="motion-side"><a className="chip" href="#/genjutsu">Transfer motion and animate</a>
      <h1>Camera Moves</h1>
      <p className="small dim">Turn a still photo into a moving shot and download it as a video.</p>
      <fieldset className="camera-settings" disabled={!!busy} inert={!!busy}>
        <DraftActions controls={changes} save={saving}/>
        <MediaSlot accept="image" label="Your photo" value={media} onChange={choose}/>
        {photo?.name === 'Example picture' && <small className="dim">Example picture · replace it with your own photo</small>}
        <Button disabled={!usable || !!depth || download === undefined} onClick={measure}><ScanEye size={15}/>{depth ? 'Depth measured':'Measure depth'}</Button>
        <small className="dim">{depth ? 'This draft includes the depth map.' :
          'Quick depth works offline. Optional depth measurement ' + (download === undefined ? 'is checking the download size.' :
            download ? 'downloads ' + Math.ceil(download/1e6) + ' MB before running here.' : 'runs here using saved files.')}</small>
        <Segments label="Kind" value={tab} options={[['moves','Camera moves'],['effects','Effects']]}
          onChange={next => next === 'effects' && !preset ? pickEffect(kit.LOCAL_EFFECTS[0]!.id) : change({tab:next})}/>
        <div className="motion-controls">
          <Range label="Strength" value={strength} min={.25} max={1.75} step={.05} show={Math.round(strength*100)+'%'} onChange={strength=>change({strength})}/>
          <Range label="Length" value={seconds} min={1} max={12} step={.5} show={seconds+' s'} onChange={seconds=>change({seconds})}/>
          {tab==='moves' && <Range label="Background blur" value={blur} min={0} max={1} step={.05}
            show={Math.round(blur*100)+'%'} onChange={blur=>change({blur})}/>}
          <div className="row between"><span className="label">Film look</span>
            <Pick label="Film look" value={finish} values={kit.FINISHES.map(f=>f.id)}
              names={Object.fromEntries(kit.FINISHES.map(f=>[f.id,f.name]))} onChange={finish=>change({finish})}/></div>
          {tab === 'effects' && looks.length > 1 && <div className="row between"><span className="label">Version</span>
            <Pick label="Version" value={look} values={looks.map(l=>l.id)}
              names={Object.fromEntries(looks.map(l=>[l.id,l.name]))} onChange={look=>change({look})}/></div>}
        </div>
        {tab==='moves' ? <MoveGrid value={move} onPick={move => change({move})}/> :
          <div className="effect-list">{kit.LOCAL_EFFECTS.map(e =>
            <button key={e.id} type="button" aria-pressed={e.id === effect} onClick={() => pickEffect(e.id)}>
              <strong>{e.name}</strong><small>{e.about}</small>
            </button>)}</div>}
      </fieldset>
    </aside>
  </div>;
}
