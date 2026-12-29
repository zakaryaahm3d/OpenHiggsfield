import { STUDIOS } from '@openhiggsfield/catalog';
import { sources, writeCaptions } from '@openhiggsfield/studio-core';
import { Button, Field, Segments } from '@openhiggsfield/ui';
import { useEffect, useRef, useState } from 'react';
import { useLive } from '../../../kit/live.ts';
import { fileName, picture, save, type Media } from '../../../kit/media.ts';
import { MediaButton } from '../../../kit/media-pick.tsx';
import { go } from '../../../kit/router.ts';
import { useUndoKeys } from '../../../kit/use-document-history.ts';
import { askForSource, isOn, modelLists, modelsOf, talkers } from '../../../kit/studio.ts';
import { AudioPlayer, Bed, Models, Preview, SceneFields } from './controls.tsx';
import { documentText, listen, pageAddress, pageText, sound } from './inputs.ts';
import { plannerTopic } from './launch.ts';
import { captions, changeScene, duration, episode, example, fromCues, fromScript, hasPicture, hasVoice, inEpisode, inScene, moveScene, patch, ready, removeScene, timingError, variant, type Episode, type Scene, type Series } from './plan.ts';
import { finish, imageModel, key, render, scriptFromTopic, speechModel } from './render.ts';
import { useWorkspace } from './workspace.ts';
import '../series/style.css';
import './style.css';

function ArticleSource({initial,load}:{initial:string;load:(value:string)=>void}) {
  // Keep pasted credentials, signed URLs and rejected inputs out of stored episodes.
  const [address,write]=useState(initial);
  return <>
    <h2>Read a link</h2>
    <Field label="Public page address"><input type="url" autoComplete="off" className="input" value={address}
      onChange={e=>write(e.target.value)}/></Field>
    <small>Choose a public page you can adapt. Both sites must allow the import. You can also paste the text or open a saved page.</small>
    <Button disabled={!address.trim()} onClick={()=>load(address)}>Read page into script</Button>
    <details><summary>Advanced</summary>
      <p>Ask your studio administrator to add the article’s HTTPS origin to <code>VITE_STUDIO_ORIGINS</code> before building the studio. Separate origins with commas. For example, use <code>https://news.example.org</code> without the article path.</p>
      <p>The article host must allow cross-origin reading from this studio through CORS. The studio sends no sign-in details and only reads HTML, plain text or Markdown up to 4 MB. If either site blocks the request, open a saved file instead.</p>
    </details>
  </>;
}

export default function Episodes({studio}:{studio:string}){
  const route='studios/'+studio;
  const name=STUDIOS.find(s=>s.id===studio)!.name;
  const topic=plannerTopic(studio);
  const [initial]=useState<Series>(()=>({title:'My series',active:0,tab:'source',episodes:[episode('Episode 1',topic)]}));
  const {history,commit,step,select,separate,persist,warning,saved}=useWorkspace(studio==='faceless'?'faceless':'shorts',initial);
  const [busy,report]=useState('');
  const [error,fail]=useState('');
  const [message,say]=useState('');
  const job=useRef<AbortController>(undefined);
  useEffect(()=>()=>job.current?.abort(),[]);
  const lists=useLive(modelLists);
  useLive(sources);
  const writers=talkers().sort((a,b)=>Number(b.local)-Number(a.local));
  const images=modelsOf('image',lists).filter(m=>imageModel(m)&&isOn(m.provider));
  const voices=modelsOf('audio',lists).filter(m=>speechModel(m)&&isOn(m.provider));
  const show=history?.present??initial;
  const ep=show.episodes[show.active]!;
  const author=ep.writer?writers.find(p=>p.id===ep.writer):writers[0];
  const i=ep.selected;
  const scene=ep.scenes[i];
  const issue=timingError(ep);
  const pending=ep.scenes.flatMap((s,i)=>ready(ep,s)?[]:[i]);
  const blocked=(indices:number[])=>indices.some(index=>{
    const s=ep.scenes[index]!;
    return (!hasVoice(ep,s)&&!voices.some(m=>key(m)===ep.narrator&&m.voice!.values.includes(ep.voice)))||
      ((!hasPicture(ep,s)||s.retryPicture)&&ep.illustrator!=='stage'&&!images.some(m=>key(m)===ep.illustrator));
  });
  function clear(){fail('');say('');}
  // Changes go onto the series as it is by then, because some of these follow a slow read.
  function revise(change:(latest:Episode)=>Episode,group?:string){commit(now=>inEpisode(now,ep.id,change),group);}
  function update(change:Partial<Episode>,group?:string){
    clear();revise(latest=>({...latest,...change}),group);
  }
  function edit(change:Partial<Scene>,group?:string){
    const id=scene?.id;
    if(id)clear(),revise(latest=>inScene(latest,id,(e,n)=>changeScene(e,n,change)),group);
  }
  function navigate(change:Partial<Series>){clear();select({...show,...change});}
  useUndoKeys(()=>{clear();step(false);},()=>{clear();step(true);},!!history&&!busy);
  useEffect(()=>{
    function shortcut(event:KeyboardEvent) {
      if(!history||event.defaultPrevented||!(event.metaKey||event.ctrlKey)||event.altKey||event.key.toLowerCase()!=='s')return;
      event.preventDefault();
      if(!job.current)void persist();
    }
    window.addEventListener('keydown',shortcut);
    return ()=>window.removeEventListener('keydown',shortcut);
  });
  function plan(scenes:Scene[],draft=ep.draft){
    clear();commit(now=>({...inEpisode(now,ep.id,latest=>({...latest,scenes,script:draft,draft,selected:0})),tab:'edit'}));
  }
  function replace(){return !ep.scenes.length||confirm('Replace this episode’s scenes and timings? You can undo this or save a variant first.');}
  async function work(label:string,task:(signal:AbortSignal)=>Promise<void>){
    if(job.current)return;
    const control=job.current=new AbortController();
    clear();report(label);
    try{await task(control.signal);}
    catch(err){if(control.signal.aborted)say('Stopped. Finished scenes are kept. Check Library before repeating a cloud request.');
      else fail((err as Error).message);}
    finally{report('');job.current=undefined;}
  }
  const importText=(task:(signal:AbortSignal)=>Promise<string>)=>void work('Reading text',async signal=>{
    const draft=await task(signal);
    signal.throwIfAborted();update({draft});say('Review the script, then plan scenes.');
  });
  function addAudio(file:Media,track:'narration'|'bed'){
    URL.revokeObjectURL(file.url);
    void work('Checking the recording',async signal=>{
      const clip=await sound(file.blob,file.name);
      signal.throwIfAborted();
      update({[track]:clip});
    });
  }
  function make(indices:number[],replacePicture=false){
    void work('Preparing scenes',async signal=>{
      const group=crypto.randomUUID();
      await render(ep,indices,{signal,report,route:route+'/episodes',models:[...images,...voices]},change=>revise(change,group),replacePicture);
      say('Finished scenes are ready to review.');
    });
  }
  function output(download:boolean){
    void work('Preparing the episode',async signal=>{
      const id=await finish(ep,download,signal,report);
      if(download)say('Video saved to Library. You can reopen the timeline there.');
      else go('editor/'+id);
    });
  }
  const text=(field:'topic'|'title',label:string)=><Field label={label}><input className="input" value={ep[field]}
    onChange={e=>update({[field]:e.target.value},field)}/></Field>;
  if(!history)return <p className="page" role={warning?'alert':'status'}>{warning||'Opening episodes…'}</p>;
  return <div className="page series narrated">
    <header className="series-head row between wrap">
      <div><small>{name}</small><h1 className="display">Narrated episodes</h1></div>
      <a href={'#/'+route}>Back to shot lists</a>
    </header>
    <p className="dim">Write a script or add a recording, then illustrate each line and export a captioned video.</p>
    {warning&&<p role="alert">{warning}</p>}
    <fieldset disabled={!!busy} className="series-grid" onPointerDownCapture={separate} onFocusCapture={separate}>
      <aside className="series-tree panel stack">
        <Field label="Series name"><input className="input" value={show.title}
          onChange={e=>commit({...show,title:e.target.value},'series')}/></Field>
        <Field label="Episode or variant"><select className="input" value={show.active} onChange={e=>{
          const active=+e.target.value;
          navigate({active,tab:show.episodes[active]!.scenes.length?'edit':'source'});
        }}>{show.episodes.map((ep,n)=><option key={ep.id} value={n}>{n+1} · {ep.title}</option>)}</select></Field>
        {text('title','Episode name')}
        <div className="row wrap">
          <Button size="small" onClick={()=>{
            const next=episode('Episode '+(show.episodes.length+1),topic);
            clear();commit({...show,active:show.episodes.length,episodes:[...show.episodes,next],tab:'source'});
          }}>Add episode</Button>
          <Button size="small" onClick={()=>{clear();commit(variant(show));say('Editing a copy. Your original is still in the episode list.');}}>Save variant</Button>
          {show.episodes.length>1&&<Button size="small" onClick={()=>{
            if(confirm('Remove this episode from your series?')){
              clear();commit({...show,active:0,episodes:show.episodes.toSpliced(show.active,1),tab:'source'});
            }
          }}>Remove episode</Button>}
        </div>
        <div className="row wrap">
          <Button size="small" disabled={!history.past.length} onClick={()=>{clear();step(false);}}>Undo</Button>
          <Button size="small" disabled={!history.future.length} onClick={()=>{clear();step(true);}}>Redo</Button>
          <Button size="small" onClick={()=>void persist()}>Save series</Button>
          <Button size="small" onClick={()=>void work('Saving series',async signal=>{
            if(await persist()&&!signal.aborted)go(route);
          })}>Save and close</Button>
        </div>
        <small className="dim">{saved?'Saved in this browser':warning?'Save failed':'Saving…'}</small>
        {!!ep.scenes.length&&<>
          <strong>{ep.scenes.length-pending.length} of {ep.scenes.length} scenes ready</strong>
          <div className="series-scenes">{ep.scenes.map((s,n)=><button key={s.id} aria-label={'Scene '+(n+1)} aria-pressed={n===i}
            onClick={()=>{clear();select({...patch(show,{selected:n}),tab:'edit'});}}>
            <strong className="cut">{n+1} · {s.text||'Add a line'}</strong>
            <small>{s.error?'Retry':ready(ep,s)?'Ready':hasPicture(ep,s)?'Needs voice':'Needs picture'}</small>
          </button>)}</div>
        </>}
      </aside>
      <section className="series-player stack">
        <Segments<Series['tab']> label="Episode editor" value={show.tab} options={[[ 'source','Script'],['edit','Scenes'],['finish','Export']]}
          onChange={tab=>navigate({tab})}/>
        {show.tab==='source'?<>
          <h2>Start with a script</h2>
          <Field label="Script"><textarea className="input" rows={7} dir="auto" placeholder={example} maxLength={150000}
            value={ep.draft} onChange={e=>update({draft:e.target.value},'draft')}/></Field>
          <div className="row wrap">
            <Button size="small" onClick={()=>update({draft:example})}>Use example</Button>
            <label className="btn btn-soft btn-small">Open document<input type="file" className="episode-file" aria-label="Open document"
              accept=".docx,.txt,.md,.html,.htm,.srt,.vtt" onChange={e=>{
                const file=e.target.files?.[0];if(file)importText(()=>documentText(file));e.target.value='';
              }}/></label>
          </div>
          <small>Sentences and line breaks start scenes. You can open Word documents, text, web pages and timed caption files.</small>
          {ep.scenes.length>0&&<small>The source is a draft. Planning it again replaces your scene edits and pictures.</small>}
          <Button tone="lime" disabled={!ep.draft.trim()} onClick={()=>{
            try{const scenes=fromScript(ep.draft,ep.narration?.seconds);if(replace())plan(scenes);}
            catch(err){fail((err as Error).message);}
          }}>Plan scenes</Button>
          <h2>Or use your recording</h2>
          <MediaButton accept="audio" label="Choose narration" onPick={files=>addAudio(files[0]!,'narration')}>
            {ep.narration?'Replace recording':'Add narration'}
          </MediaButton>
          {ep.narration&&<>
            <small>{ep.narration.name} · {ep.narration.seconds.toFixed(2)} s · This replaces the generated voice.</small>
            <AudioPlayer file={ep.narration.file} label="Recording preview"/>
            <small>Whisper listens to English speech in this browser. First use downloads up to 69 MB. Or plan your own script above to fit the recording.</small>
            <div className="row wrap">
              <Button onClick={()=>{
                if(replace())void work('Reading narration',async signal=>{
                  const scenes=await listen(ep.narration!,signal,report);plan(scenes,scenes.map(s=>s.text).join('\n'));
                });
              }}>Transcribe and plan</Button>
              <Button onClick={()=>update({narration:undefined})}>Remove recording</Button>
            </div>
          </>}
        </>:!scene?<Button onClick={()=>navigate({tab:'source'})}>Add a script or recording</Button>:show.tab==='edit'?<>
          <div className="row between wrap">
            <h2>Scene {i+1}</h2>
            <div className="row wrap">
              {!ep.narration&&<>
                <Button size="small" disabled={!!issue||i===0} onClick={()=>update(moveScene(ep,-1))}>Earlier</Button>
                <Button size="small" disabled={!!issue||i===ep.scenes.length-1} onClick={()=>update(moveScene(ep,1))}>Later</Button>
              </>}
              <Button size="small" disabled={ep.scenes.length>=200||!Number.isFinite(ep.scenes.at(-1)!.end)} onClick={()=>{
                const start=ep.scenes.at(-1)!.end;
                update({selected:ep.scenes.length,scenes:[...ep.scenes,...fromCues([{text:'',start,length:3}])]});
              }}>Add scene</Button>
              <Button size="small" disabled={ep.scenes.length<=1} onClick={()=>update(removeScene(ep))}>Remove scene</Button>
            </div>
          </div>
          <SceneFields key={ep.id+'/'+scene.id} ep={ep} scene={scene} edit={edit} pick={media=>{
            URL.revokeObjectURL(media.url);
            void work('Checking the picture',async signal=>{
              (await picture(media.blob)).close();
              signal.throwIfAborted();edit({picture:{file:media.blob},framing:undefined});
            });
          }}/>
          {scene.error&&<p role="alert">{scene.error}</p>}
          {issue&&<p role="alert">{issue}</p>}
          <div className="row wrap">
            {!ready(ep,scene)&&<Button disabled={!!issue||blocked([i])} onClick={()=>make([i])}>{scene.error?'Retry scene':'Make this scene'}</Button>}
            {scene.picture?.key&&hasPicture(ep,scene)&&<Button disabled={!!issue||blocked([i])||(ep.illustrator!=='stage'&&!images.some(m=>key(m)===ep.illustrator))}
              onClick={()=>make([i],true)}>New picture</Button>}
            {!!pending.length?<Button tone="lime" disabled={!!issue||blocked(pending)} onClick={()=>make(pending)}>Make unfinished scenes</Button>
              :<Button disabled={!!issue} tone="lime" onClick={()=>navigate({tab:'finish'})}>Review episode</Button>}
          </div>
          {blocked(pending)&&<Button onClick={()=>askForSource('Reconnect your picture or voice provider, or choose built-in scenery and browser speech.')}>Connect the missing model</Button>}
        </>:<>
          <h2>{ep.title}</h2>
          {issue||pending.length?<><p>{issue||'Finish all scenes before exporting the video.'}</p>
            <Button onClick={()=>navigate({tab:'edit'})}>Review scenes</Button></>:<>
            {!busy&&<Preview key={ep.id} ep={ep}/>}
            <small>{duration(ep).toFixed(2)} seconds · {ep.aspect} · {ep.captions?'Captions on':'Captions hidden'}</small>
            <Button tone="lime" onClick={()=>output(true)}>Export video</Button>
            <Button onClick={()=>output(false)}>Open in Editing Room</Button>
          </>}
          <Button disabled={!!issue} onClick={()=>{
            const type='application/x-subrip';
            save(new Blob([writeCaptions(captions(ep),'srt')],{type}),fileName(ep.title,type));
          }}>Download captions</Button>
        </>}
        {error&&<p role="alert">{error}</p>}
        {message&&<p role="status">{message}</p>}
      </section>
      <aside className="series-details panel stack">
        {show.tab==='source'?<>
          <h2>Write from a topic</h2>
          {text('topic','Topic')}
          {topic&&topic!==ep.topic&&<Button size="small" onClick={()=>update({topic})}>Use planner topic</Button>}
          {writers.length>0&&<Field label="Writer"><select className="input" value={author?.id??''} onChange={e=>update({writer:e.target.value})}>
              {!author&&<option value="" disabled>Choose a connected writer</option>}
              {writers.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
            </select></Field>}
          {author?<>
            <Field label="Target length"><select className="input" value={ep.target} onChange={e=>update({target:+e.target.value})}>
              {[30,60,90,120].map(n=><option key={n} value={n}>{n} seconds</option>)}
            </select></Field>
            <small>{author.local?'Your writing model receives only the topic and length.':'Your topic and length go to '+author.name+'. Charges may apply.'} Review facts before recording.</small>
            <Button disabled={!ep.topic.trim()} onClick={()=>importText(signal=>scriptFromTopic(ep,author.id,signal))}>Draft script</Button>
          </>:<>
            <small>Connect a local writing model or use your own key to draft a script from this topic.</small>
            <Button onClick={()=>askForSource('Choose Local chat model or connect OpenRouter to draft the script.')}>Connect a writer</Button>
          </>}
          <ArticleSource key={ep.id+ep.url} initial={ep.url} load={value=>void work('Reading the page',async signal=>{
            const address=pageAddress(value);
            const draft=await pageText(value,signal);
            signal.throwIfAborted();
            update({draft,url:address.search||address.hash?'':address.href});
            say('Review the script, then plan scenes.');
          })}/>
        </>:<>
          <h2>Episode settings</h2>
          <Models episode={ep} update={update} images={images} voices={voices}/>
          <Bed ep={ep} update={update} pick={file=>addAudio(file,'bed')}/>
        </>}
      </aside>
    </fieldset>
    {busy&&<div className="series-progress row between panel">
      <span role="status">{busy}</span><Button onClick={()=>job.current?.abort()}>Stop</Button>
    </div>}
  </div>;
}
