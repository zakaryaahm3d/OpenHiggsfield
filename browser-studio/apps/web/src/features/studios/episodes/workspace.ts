import { useEffect, useMemo, useRef, useState } from 'react';
import { usePictureHistory, type PictureHistory } from '../../../kit/picture-history.ts';
import { toast } from '@openhiggsfield/ui';
import { newerDraft } from '../../../kit/shared-draft.ts';
import { seriesDraft, type Series } from './plan.ts';

export function useWorkspace(key:string,initial:Series) {
  const [history,actions]=usePictureHistory(initial,{useCheckpoints:true,limit:40});
  const [open,setOpen]=useState(false);
  const [warning,warn]=useState('');
  const [saved,mark]=useState<PictureHistory<Series>>();
  const revision=useRef(0);
  const requested=useRef<PictureHistory<Series>>(undefined);
  const group=useRef<string>(undefined);
  const draft=useMemo(()=>seriesDraft(key),[key]);
  const latest=useRef(history);
  latest.current=history;
  // Copies that came from another tab are already saved. Writing one back would only echo it.
  const received=useRef(new WeakSet<PictureHistory<Series>>());
  const persist=async()=>{
    if(!open)return false;
    const current=++revision.current;
    requested.current=history;
    mark(undefined);
    try{
      if(!await draft.save(history)){toast(newerDraft,{bad:true});return false;}
      if(revision.current!==current)return false;
      mark(history);warn('');
      return true;
    }catch{
      if(revision.current===current)warn('Changes could not be saved. Free browser storage and save again before leaving.');
      return false;
    }
  };
  useEffect(()=>{
    let here=true;
    // What another tab saved, keeping the episode, scene and panel that are open here.
    const stop=draft.follow(({past,present,future})=>{
      if(!here)return;
      const open=latest.current.present, at=open.episodes[open.active];
      const found=present.episodes.findIndex(ep=>ep.id===at?.id);
      const active=found<0?Math.min(open.active,present.episodes.length-1):found;
      const episodes=found<0||!at?present.episodes:present.episodes.with(active,
        {...present.episodes[active]!,selected:Math.max(0,Math.min(at.selected,present.episodes[active]!.scenes.length-1))});
      const next={past,present:{...present,episodes,active,tab:open.tab},future};
      received.current.add(next);
      group.current=undefined;
      requested.current=next;
      latest.current=next;
      actions.reset(next.present,next);
      mark(next);
    });
    void draft.load().then(saved=>{
      if(!here)return;
      if(saved)actions.reset(saved.present,saved);
      requested.current=saved;
      mark(saved);
      setOpen(true);
    }).catch(()=>{if(here)warn('Could not open your episodes. Check browser storage and reload.');});
    return ()=>{here=false;stop();};
  },[draft]);
  // An immediate undo must queue a write even if the preceding save is still in flight.
  useEffect(()=>{if(open&&requested.current!==history&&!received.current.has(history))void persist();},[history,open]);
  const separate=()=>{group.current=undefined;};
  const commit=(now:Series|((latest:Series)=>Series),field?:string)=>{
    const record=field===undefined||group.current!==field;
    if(typeof now==='function')actions.change(now,record);
    else actions.set(now,record);
    group.current=field;
  };
  const select=(now:Series)=>{separate();actions.replace(now);};
  const step=(redo:boolean)=>{separate();if(redo)actions.redo();else actions.undo();};
  return {history:open?history:undefined,commit,step,select,separate,persist,warning,saved:saved===history};
}
