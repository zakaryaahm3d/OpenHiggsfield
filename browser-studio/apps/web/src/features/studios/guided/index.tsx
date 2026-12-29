import { useEffect, useRef, useState } from 'react';
import type { StudioData } from '@openhiggsfield/catalog';
import { newId, saveAnimatic } from '@openhiggsfield/studio-core';
import { Button, Empty, Field, LinkButton, Pick, SearchBox, Spinner, toast } from '@openhiggsfield/ui';
import { exportTimeline } from '../../../kit/edit-renderer/transport.ts';
import { go, to } from '../../../kit/router.ts';
import { useDocumentHistory } from '../../../kit/use-document-history.ts';
import { colours, checkDraft, deleteDraft, guidedDraft, listDrafts, secondsOf, starter, storeDraft, type Draft } from './draft.ts';
import { newerDraft, type SharedDraft } from '../../../kit/shared-draft.ts';
import { Inputs, type Controls } from './inputs.tsx';
import { SceneEditor, Sound } from './scene.tsx';
import { timeline } from './timeline.ts';
import { Preview } from './preview.tsx';
import './movie.css';

const route = (id:string) => 'studios/'+id+'/movie';
const issue = (e:unknown) => e instanceof Error && !(e instanceof DOMException) ? e.message : 'This browser could not save your work. Free up space or try a different browser.';
const openDraft = (d:Draft) => go(route(d.studio),{draft:d.id});

function Shelf({studio}:{studio:StudioData}) {
  const [list,setList] = useState<Awaited<ReturnType<typeof listDrafts>>>();
  const [error,warn] = useState('');
  const [query,find] = useState('');
  useEffect(()=>{void listDrafts(studio.id).then(setList).catch(e=>warn(issue(e)))},[studio.id]);
  const matches = list?.filter(item=>(item.name+' '+item.group).toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="page guided-movies">
    <div className="row between wrap"><h1>Saved movies</h1>
      {studio.id==='musical' ? <Button tone="lime" onClick={async()=>{
        try { const d=starter(studio);await storeDraft(d);openDraft(d); }
        catch(e){warn(issue(e))}
      }}>New project</Button> : <LinkButton href={'#/studios/'+studio.id} tone="lime">New project</LinkButton>}
    </div>
    <SearchBox label="Find a movie or series" value={query} onChange={find}/>
    {error ? <p role="alert">{error}</p> : !matches ? <Spinner/> : matches.length ? matches.map(item=>
      <div className="panel row between wrap" key={item.id}>
        <a href={to(route(item.studio),{draft:item.id})}><strong>{item.name||'Untitled'}</strong>
          <small>{[item.group,item.exported ? 'Exported' : 'Draft',new Date(item.updated).toLocaleString()].filter(Boolean).join(' · ')}</small>
        </a>
        <Button size="small" onClick={async()=>{
          if (!confirm('Delete this draft? Exported movies will remain in Library.')) return;
          try { await deleteDraft(item);setList(rows=>rows?.filter(x=>x.id!==item.id)); }
          catch(e){warn(issue(e))}
        }}>Delete draft</Button>
      </div>) : <Empty title={query?'No matches':'No movies saved here yet'}/>}
  </div>;
}

function Editor({initial,shared,example,url,studio}:{initial:Draft;shared:SharedDraft<Draft>;example:boolean;url:boolean;studio:StudioData}) {
  const [d,set] = useState(initial);
  const [saveState,status] = useState(example ? 'Example project' : 'Saved');
  const [busy,show] = useState('');
  const [error,warn] = useState('');
  const [preview,review] = useState<Awaited<ReturnType<typeof timeline>>>();
  const controller = useRef<AbortController | null>(null);
  const revision = useRef(0);
  const card = d.studio==='musical';
  const title = card ? 'Musical cards' : url ? 'Product link to video' : studio.name;
  useEffect(()=>()=>controller.current?.abort(),[]);
  useEffect(()=>()=>preview?.release(),[preview]);

  async function persist(next:Draft) {
    const n = ++revision.current;
    status('Saving…');
    try {
      const kept = await shared.save(next);
      if (revision.current === n) status('Saved');
      // The newer copy is on screen now. Work that started from the old one must not go on.
      if (!kept) { controller.current?.abort(); warn(newerDraft); throw new Error(newerDraft); }
    } catch(e) {
      if(revision.current===n) status('Not saved');
      throw e;
    }
  }
  function apply(next:Draft) {
    set(next);
    void persist(next).catch(e=>warn(issue(e)));
  }
  const h = useDocumentHistory(initial,apply,!busy&&!preview);
  // Another tab's work is shown with the scene and playhead that are open here.
  const open = useRef(d);
  open.current = d;
  useEffect(()=>shared.follow(saved=>{
    const at = open.current.scenes[open.current.selected]?.id;
    const found = saved.scenes.findIndex(item=>item.id===at);
    const selected = found<0 ? Math.min(open.current.selected,saved.scenes.length-1) : found;
    const next = {...saved,selected,position:open.current.position};
    open.current = next;
    h.reset(next);
    set(next);
    status('Saved');
  },()=>!controller.current),[shared]);
  const change:Controls['change'] = (patch,key)=>{
    const next = { ...d,exported:Object.keys(patch).every(k=>k==='selected') ? d.exported : undefined,...patch };
    if (patch.scenes && patch.position===undefined) next.position=0;
    h.record(next,key);
    apply(next);
  };
  const work:Controls['work'] = async(label,action)=>{
    if(controller.current)return;
    const c = controller.current = new AbortController();
    warn('');show(label);
    try { await action(c.signal,note=>show(note||label)); }
    catch(e){if(!c.signal.aborted)warn(issue(e))}
    finally{controller.current=null;show('')}
  };
  const props = {d,change,work};
  const duration = secondsOf(d.scenes);
  function duplicate(single:boolean) {
    work('Saving variant',async signal=>{
      await persist(d);
      signal.throwIfAborted();
      const next: Draft = {...d,id:newId('guided'),exported:undefined,name:d.name+(single?' · '+(d.selected+1):' · Copy')};
      if (single) {
        next.scenes=[d.scenes[d.selected]!]; next.narration=undefined;next.position=0;next.selected=0;
        next.group=d.group||d.name;
      }
      await storeDraft(next);
      if(!signal.aborted)openDraft(next);
    });
  }
  function output(mode:'preview'|'edit'|'export') {
    work('Preparing the movie',async(signal,tell)=>{
      if (d.pending) throw Error('Review your new '+(d.pending==='script'?'script':'details')+' first. Apply them or choose Keep existing scenes.');
      const movie = await timeline(d,signal);
      if (mode==='preview') {review(movie);return}
      try {
        await persist(d);
        signal.throwIfAborted();
        if(mode==='edit') {
          const saved = await saveAnimatic(movie.edit);
          if (!signal.aborted) go('editor/'+saved.id);
          return;
        }
        await exportTimeline(movie.edit,signal,v=>tell('Exporting · '+Math.round(v*100)+'%'),saveAnimatic);
        signal.throwIfAborted();
        const done = {...d,exported:movie.edit.id};
        set(done);
        await persist(done);
        toast('Movie saved to Library. You can also reopen the full timeline.');
      } finally {movie.release()}
    });
  }
  return <div className="page guided-movie">
    <header>
      <h1 className="display">{title}</h1>
      <p>{card?'Personalize three scenes and add your own song to make a video greeting.':
        d.studio==='ads'?'Check the product details and end card, then add your pictures and export an ad.':
        'Turn your words and recordings into a captioned movie, one scene at a time.'}</p>
    </header>
    <div className="guided-tools">
      <div className="row wrap">
        <Button size="small" disabled={!!busy||!h.canUndo} onClick={h.undo}>Undo</Button>
        <Button size="small" disabled={!!busy||!h.canRedo} onClick={h.redo}>Redo</Button>
        <Button size="small" disabled={!!busy} onClick={()=>work('Saving',async()=>persist(d))}>Save movie</Button>
        <Button size="small" disabled={!!busy} onClick={()=>work('Saving',async signal=>{await persist(d);if(!signal.aborted)go(route(d.studio),{list:'yes'})})}>Save and close</Button>
        <span className="small dim" role="status">{saveState}</span>
      </div>
      {busy ? <div className="row wrap"><span role="status">{busy}</span>
        <Button onClick={()=>controller.current?.abort()}>Stop</Button></div> :
        <div className="row wrap">
          <small>{duration.toFixed(2)} s</small>
          <Button onClick={()=>output('preview')}>Preview movie</Button>
          <Button tone="lime" onClick={()=>output('export')}>Export movie</Button>
        </div>}
      {error && <p role="alert">{error}</p>}
    </div>
    <fieldset disabled={!!busy} className="guided-columns">
      <div className="stack">
        <Inputs {...props}/>
        <Sound {...props}/>
      </div>
      <SceneEditor {...props}/>
      <section className="guided-block">
        <h2>Project</h2>
        <Field label="Movie name"><input className="input" value={d.name} maxLength={150} onChange={e=>change({name:e.target.value},'name')}/></Field>
        {!card && <Field label="Series or campaign"><input className="input" value={d.group} placeholder="Optional" maxLength={100} onChange={e=>change({group:e.target.value},'series')}/></Field>}
        <div className="row wrap">
          <Pick label="Screen shape" values={['9:16','1:1','4:5','16:9']} value={d.aspect} onChange={aspect=>change({aspect})}/>
          <Pick label="Caption style" values={['box','outline','yellow','off']} names={{box:'Boxed captions',outline:'Outline',yellow:'Yellow',off:'No captions'}} value={d.style} onChange={style=>change({style:style as Draft['style']})}/>
        </div>
        {d.scenes.some(s=>!s.file) && <>
          <span className="label">Illustration colour</span>
          <div className="row wrap">{colours.map((colour,i)=>
            <button key={colour} type="button" className="guided-colour" aria-label={['Amber','Lilac','Mint','Blue','Pink'][i]}
              aria-pressed={colour===d.colour} style={{backgroundColor:colour}} onClick={()=>change({colour})}/>)}</div>
        </>}
        <Button onClick={()=>duplicate(false)}>Save a variant</Button>
        {d.studio==='content-factory' && <Button onClick={()=>duplicate(true)}>Start episode from this scene</Button>}
        <Button onClick={()=>output('edit')}>Open in Editing Room</Button>
        <small>Export saves a movie to Library and an editable timeline. Editing Room opens a separate copy.</small>
        {d.exported && <LinkButton href={'#/editor/'+d.exported}>Reopen exported timeline</LinkButton>}
        <LinkButton href={to(route(d.studio),{list:'yes'})}>Saved movies</LinkButton>
      </section>
    </fieldset>
    {preview && <Preview edit={preview.edit} position={d.position} close={position=>{review(undefined);if(position!==d.position)apply({...d,position})}}/>}
  </div>;
}

export default function GuidedMovie({studio,query,url}:{studio:StudioData;query:URLSearchParams;url:boolean}) {
  const [draft,setDraft] = useState<{value:Draft;shared:SharedDraft<Draft>}>();
  const [error,warn] = useState('');
  const [example,setExample] = useState(false);
  const list = query.has('list'), id = query.get('draft');
  useEffect(()=>{
    if(list)return;
    let live = true;
    async function load() {
      const key = id ?? ((studio.id==='musical'||url) ? (await listDrafts(studio.id)).find(item=>!url || item.fromPage)?.id : undefined);
      let value: Draft = {...starter(studio),fromPage:url};
      const shared = guidedDraft(key ?? value.id);
      if (key) {
        // The editor starts from the very copy the shared draft read, so it can tell what this tab changed.
        value = checkDraft(await shared.load(),studio.id);
      }
      if(live){setDraft({value,shared});setExample(!key)}
    }
    void load().catch(e=>{if(live)warn(issue(e))});
    return ()=>{live=false};
  },[studio,id,list,url]);
  if(list)return <Shelf studio={studio}/>;
  if(error)return <Empty page title={error} action={<LinkButton href={to(route(studio.id),{list:'yes'})}>Saved movies</LinkButton>}/>;
  return draft ? <Editor key={draft.value.id} initial={draft.value} shared={draft.shared} example={example} url={url} studio={studio}/> : <Spinner/>;
}
