import { lazy, Suspense } from 'react';
import { Button, Field } from '@openhiggsfield/ui';
import { openProductAd } from '../ads/handoff.ts';
import { extractPage, linesFrom, readPage, scriptScenes, type Draft } from './draft.ts';
import { readSubtitles } from '@openhiggsfield/studio-core';

const ProductImport = lazy(() => import('../ads/import.tsx'));

export interface Controls {
  d:Draft;
  change:(patch:Partial<Draft>,group?:string)=>void;
  work:(label:string,fn:(signal:AbortSignal,tell:(note:string)=>void)=>Promise<void>)=>void;
}

export function Inputs({d,change,work}:Controls) {
  const ad = d.studio==='ads', card = d.studio==='musical';
  const productPage = ad && d.fromPage;
  const {brief} = d;
  const copyToMovie = ({topic,promise}:Pick<Draft['brief'],'topic'|'promise'>) =>
    change({pending:'brief',brief:{...brief,topic,promise}});
  const page = (result:ReturnType<typeof extractPage>) => {
    if (ad) copyToMovie(result);
    else change({pending:'script',script:result.script});
  };
  const details = () => {
    if (![brief.topic,brief.promise,brief.closing].every(t=>t.trim())) throw Error('Fill in all three lines before updating the scenes.');
    const scenes = linesFrom(brief,card).map((s,i)=>({...s, file:d.scenes[i]?.file,from:d.scenes[i]?.from,framing:d.scenes[i]?.framing,muted:d.scenes[i]?.muted,seconds:d.scenes[i]?.seconds ?? s.seconds}));
    change({pending:undefined,name:card?'A card for '+brief.promise:brief.topic,scenes,selected:0,position:0});
  };
  const upload = async(file:File,signal:AbortSignal) => {
    if (file.size>2_000_000) throw Error('Choose a text file or saved page smaller than 2 MB.');
    const saved = /\.html?$/i.test(file.name) || file.type==='text/html';
    // A saved page may declare its own encoding, so only scripts and subtitles must be Unicode.
    const content = saved ? await file.text() : await readSubtitles(file);
    signal.throwIfAborted();
    if (saved) page(extractPage(content));
    else if (!ad) change({pending:'script',script:content});
    else throw Error('Choose a saved web page or paste your product details below.');
  };
  return <section className="guided-block">
    <h2>{card ? 'Your message' : ad ? 'Product details' : 'Start with a script'}</h2>
    {!card && <>
      <Field label={ad ? 'Product page' : 'Article link'}><input type="url" className="input" placeholder="https://…" value={d.source}
        onChange={e=>change({source:e.target.value},'url')}/></Field>
      <div className="row wrap">
        <Button disabled={!d.source.trim()} onClick={()=>work('Reading the page',async signal=>page(await readPage(d.source,signal)))}>Read page</Button>
        {!productPage && <label className="chip guided-file">{ad?'Load saved page':'Load script or saved page'}
          <input type="file" accept={ad?'.html,.htm':'.txt,.vtt,.srt,.html,.htm'} onChange={e=>{
            const file=e.target.files?.[0];e.target.value='';
            if(file) work('Reading your file',signal=>upload(file,signal));
          }}/>
        </label>}
      </div>
      {productPage ? <>
        <small>Read the page title and opening line for this movie. If the site blocks reading, choose a saved page below.</small>
        <details open>
          <summary>Import a product ad or saved page</summary>
          <small>Review the price and photos before opening the ad editor, or copy just the text into this movie.</small>
          <Suspense fallback={<small role="status">Opening product import…</small>}>
            <ProductImport key={d.source} onApply={openProductAd} movie={{source:d.source,extract:extractPage,useText:copyToMovie}}/>
          </Suspense>
        </details>
      </> : <small>Some sites block reading. Paste the text below or load a saved HTML page.</small>}
    </>}
    {ad || card ? <>
      <Field label={card?'Occasion':'Product name'}><input className="input" value={brief.topic} maxLength={140} onChange={e=>change({pending:'brief',brief:{...brief,topic:e.target.value}},'topic')}/></Field>
      <Field label={card?'Recipient':'Opening message'}><textarea className="input" rows={2} value={brief.promise} maxLength={card?120:500} onChange={e=>change({pending:'brief',brief:{...brief,promise:e.target.value}},'promise')}/></Field>
      <Field label={card?'Personal note':'End card'}><textarea className="input" rows={2} value={brief.closing} maxLength={250} onChange={e=>change({pending:'brief',brief:{...brief,closing:e.target.value}},'closing')}/></Field>
      <Button tone="white" onClick={()=>work('Updating scenes',async()=>details())}>{card?'Update card':'Use these three scenes'}</Button>
      <small>Replaces the scenes. Check your wording before export. Undo restores your previous version.</small>
    </> : <>
      <Field label="Script or timed captions"><textarea className="input" rows={5} value={d.script} placeholder="A train arrives at dawn.&#10;The station lights go out."
        onChange={e=>change({pending:e.target.value.trim()?'script':undefined,script:e.target.value},'script')}/></Field>
      <small>Write one scene per line or import a TXT, SRT or VTT file. Each caption keeps its timing.</small>
      <Button tone="white" disabled={!d.script.trim()} onClick={()=>work('Building scenes',async()=>{
        change({pending:undefined,scenes:scriptScenes(d.script),selected:0,position:0});
      })}>Replace scenes from script</Button>
    </>}
    {d.pending && <>
      <small role="status">Your changes are waiting for review. Apply them above or keep the existing scenes.</small>
      <Button size="small" onClick={()=>change({pending:undefined})}>Keep existing scenes</Button>
    </>}
  </section>;
}
