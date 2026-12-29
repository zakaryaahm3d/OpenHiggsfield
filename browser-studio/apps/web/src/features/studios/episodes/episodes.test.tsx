// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { Blob as NativeBlob } from 'node:buffer';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { asset, lengthOf, saveAnimatic, writeCaptions } from '@openhiggsfield/studio-core';
import { browserSpeech } from '@openhiggsfield/providers';
import { article, docx, pageText } from './inputs.ts';
import Episodes from './index.tsx';
import { artKey, changeScene, compose, episode, fromScript, hasPicture, hasVoice, loadSeries, patch,
  saveSeries, timingError, variant, withSpeech, type Episode, type Series } from './plan.ts';
import { render as make } from './render.ts';

afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});

it('creates independent variants and reopens the active scene with edits after undo and redo',async()=>{
  const page=render(<Episodes studio="shorts"/>);
  const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
  await screen.findByText('Use example');
  click('Use example');
  click('Plan scenes');
  click('Scene 2');
  click('Save variant');
  const words=()=>screen.getByLabelText('Narration and caption') as HTMLTextAreaElement;
  const original=words().value;
  fireEvent.change(words(),{target:{value:'The water turned silver.'}});
  click('Undo');
  expect(words().value).toBe(original);
  click('Redo');
  fireEvent.change(screen.getByLabelText('Start (s)'),{target:{value:'3.25'}});
  click('Save series');
  await waitFor(()=>expect(screen.getByText('Saved in this browser')).toBeTruthy());
  page.unmount();
  render(<Episodes studio="content-factory"/>);
  await screen.findByText('Scene 2');
  expect(words().value).toBe('The water turned silver.');
  expect((screen.getByLabelText('Start (s)') as HTMLInputElement).value).toBe('3.25');
  fireEvent.change(screen.getByLabelText('Episode or variant'),{target:{value:'0'}});
  expect(words().value).toBe(original);
});

it('extracts document paragraphs and public page text without including scripts, navigation or credentials',async()=>{
  const xml='<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>One</w:t></w:r></w:p><w:p><w:r><w:t>Two</w:t></w:r></w:p></w:body></w:document>';
  expect(docx(zipSync({'word/document.xml':strToU8(xml)}))).toBe('One\nTwo');
  expect(()=>docx(zipSync({'readme':strToU8('x')}))).toThrow();
  const html='<nav>Never</nav><article><p>One.</p><script>bad()</script><p>Two.</p></article>';
  expect(article(html)).toBe('One.\nTwo.');
  const request=vi.fn(async()=>new Response(html,{headers:{'Content-Type':'text/html'}}));
  vi.stubGlobal('fetch',request);
  const signal=new AbortController().signal;
  await expect(pageText('https://person:pass@example.com/',signal)).rejects.toThrow(/public/);
  expect(request).not.toHaveBeenCalled();
  expect(await pageText('https://example.com/story',signal)).toBe('One.\nTwo.');
  expect(request).toHaveBeenCalledWith(expect.any(URL),expect.objectContaining({credentials:'omit',referrerPolicy:'no-referrer'}));
  request.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await expect(pageText('https://example.com/story',signal)).rejects.toThrow(/Advanced.*HTML/);
});

const file=(type:string)=>new NativeBlob([type],{type}) as unknown as Blob;
const recording={file:file('audio/wav'),name:'Original',seconds:5};
const first=():Episode=>({...episode('First'),scenes:fromScript('First line.\nSecond line.')});
it('uses measured voice lengths, invalidates only changed media, and rejects overlapping or clipped lines',()=>{
  let ep=first();
  ep=withSpeech(ep,0,recording);
  expect(ep.scenes.map(s=>[s.start,s.end])).toEqual([[0,5],[5,7]]);
  ep=changeScene(ep,0,{picture:{file:file('image/jpeg'),key:artKey(ep,ep.scenes[0]!)}});
  expect(hasVoice(ep,ep.scenes[0]!)).toBe(true);
  expect(hasPicture(ep,ep.scenes[0]!)).toBe(true);
  expect(timingError(changeScene(ep,0,{end:4}))).toMatch(/fit the voice/);
  expect(timingError(changeScene(ep,1,{start:4}))).toMatch(/starts before/);
  expect(timingError(changeScene(ep,1,{start:NaN}))).toMatch(/start and end/);
  ep=changeScene(ep,0,{text:'Edited'});
  expect(hasVoice(ep,ep.scenes[0]!)).toBe(false);
  expect(hasPicture(ep,ep.scenes[0]!)).toBe(true);
  expect(()=>compose(ep)).toThrow(/Finish scene/);
});

it('reopens an imported recording and builds an editable, captioned timeline with all pictures and audio',async()=>{
  const ep={...first(),narration:recording,bed:{...recording,seconds:8},scenes:fromScript(
    '1\n00:00:00,250 --> 00:00:01,250\nOne\n\n2\n00:00:02,125 --> 00:00:04,750\nTwo\n'
  ).map(s=>({...s,picture:{file:file('image/png')}}))};
  const show:Series={title:'Tests',episodes:[ep],active:0,tab:'finish'};
  const copy=patch(variant(show),{style:'yellow',aspect:'16:9'});
  await saveSeries('copy',copy);
  const restored=(await loadSeries('copy'))!;
  expect(restored.episodes[0]!.aspect).toBe('9:16');
  const {edit,release}=compose(restored.episodes[1]!);
  expect(lengthOf(edit)).toBe(5);
  expect(edit.clips.map(c=>[c.start,c.length])).toEqual([[0,2.125],[2.125,2.875]]);
  expect(edit.sounds.map(c=>[c.length,c.volume])).toEqual([[5,1],[5,.18]]);
  expect(writeCaptions(edit.captions!,'srt')).toContain('00:00:02,125 --> 00:00:04,750');
  expect(edit.captionStyle).toBe('yellow');
  const saved=await saveAnimatic(edit);
  release();
  for(const item of [...saved.clips,...saved.sounds]){
    expect(item.assetId).toMatch(/^asset_/);
    expect((await asset(item.assetId))?.size).toBeGreaterThan(0);
  }
});

it('keeps a good picture and previous scenes on failure and resumes only the failed scene',async()=>{
  let ep=first();
  ep={...ep,narration:recording};
  ep=changeScene(ep,0,{picture:{file:file('image/png')}});
  ep=changeScene(ep,1,{description:''});
  const job={models:[browserSpeech],route:'studios/faceless/episodes',report:vi.fn(),signal:new AbortController().signal};
  const update=(change:(latest:Episode)=>Episode)=>{ep=change(ep);};
  await expect(make(ep,[0,1],job,update)).rejects.toThrow(/Scene 2/);
  expect(ep.selected).toBe(1);
  expect(ep.scenes[1]!.error).toMatch(/Describe/);
  ep=changeScene(ep,1,{picture:{file:file('image/png')}});
  await make(ep,[1],job,update);
  expect(ep.scenes.every(s=>hasPicture(ep,s)&&!s.error)).toBe(true);
  const stop=new AbortController();
  stop.abort();
  await expect(make(ep,[1],{...job,signal:stop.signal},update)).rejects.toThrow();
});
