import { sharedDraft } from '../../../kit/shared-draft.ts';
import { createStore, get, setMany, keys, getMany, delMany } from 'idb-keyval';
import { fillPrompt, type StudioData } from '@openhiggsfield/catalog';
import { newId, parseCaptions, sentences, type CaptionStyle, type Framing } from '@openhiggsfield/studio-core';
import { browserSpeech } from '@openhiggsfield/providers';
import { checkMedia, picture, type Media } from '../../../kit/media.ts';
import { lengthOfMedia } from '../../../kit/duration.ts';

export type Attachment = Pick<Media, 'blob' | 'kind' | 'name'> & { seconds: number };
export type Scene = {
  id: string; text: string; seconds: number; file?: Attachment; from?: number; framing?: Framing;
  muted?: boolean; speech?: Attachment; spoken?: string; direction: string;
};
export type Brief = { topic: string; promise: string; closing: string };
export type Draft = {
  id: string; studio: string; name: string; format: string; aspect: string; colour: string;
  voice: string; speed: string; narration?: Attachment; music?: Attachment; volume: number;
  scenes: Scene[]; selected: number; style: CaptionStyle | 'off'; source: string; script: string;
  brief: Brief; group: string; position: number; exported?: string; fromPage?: boolean; pending?: 'brief' | 'script';
};
type Summary = Pick<Draft, 'id' | 'studio' | 'name' | 'group' | 'exported' | 'fromPage'> & { updated: number };
export const colours = ['#ffb94a','#bfa1ff','#8ee596','#80e3f4','#ff85b6'];
export const secondsOf = (scenes: Scene[]) => Math.round(scenes.reduce((sum, s) => sum+s.seconds,0)*1000)/1000;
export function scene(text: string, seconds = 3, direction = ''): Scene {
  return { id:newId('scene'),text,seconds,direction };
}
export function linesFrom(brief: Brief, card: boolean) {
  return (card ? [brief.topic + '!', 'For ' + brief.promise, brief.closing] :
    [brief.topic, brief.promise, brief.closing]).map(line => scene(line,3,line));
}
export function starter(studio: StudioData, format?: string, answers: Record<string,string> = {}): Draft {
  const input = { ...Object.fromEntries(studio.inputs.map(i => [i.id,i.initial ?? ''])), ...answers };
  const template = studio.formats.find(f => f.id === format) ?? studio.formats[0]!;
  const card = studio.id === 'musical';
  const ad = studio.id === 'ads';
  const brief = card ? { topic:'Happy birthday', promise:'Ari', closing:'Here’s to more sunrise bike rides together.' }
    : { topic:input.product ?? input.topic ?? '', promise:input.promise ?? '', closing:'See the collection' };
  const scenes = card ? linesFrom(brief,true) : template.beats.map((beat,i) => {
    const direction = fillPrompt(beat.action,input);
    const text = ad ? (i === 0 ? brief.topic : i === template.beats.length-1 ? brief.closing : i===1 ? brief.promise : direction)
      : i === 0 && studio.id !== 'content-factory' ? brief.topic : direction;
    return scene(text,studio.id === 'faceless' ? 30/template.beats.length : beat.seconds,direction);
  });
  return { id:newId('guided'), studio:studio.id, format:template.name, name:card ? 'A card for Ari' : brief.topic,
    aspect:card ? '1:1' : studio.aspect, colour:colours[card ? 4 : 0]!,
    style:'box', voice:browserSpeech.voice!.initial!, speed:'1', volume:35, selected:0, scenes,
    source:'', script:'', group:'', brief, position:0 };
}

export function scriptScenes(raw:string) {
  if (raw.length > 16000) throw Error('Shorten this script to 16,000 characters or less.');
  let result: Scene[];
  if (/^WEBVTT\b|\d\d:\d\d[,.]\d{3}\s*-->/.test(raw.trim())) {
    const cues = parseCaptions(raw);
    let last = 0;
    result = [];
    for (const cue of cues) {
      if (cue.start < last - .0001) throw Error('Two captions overlap. Give each one its own time and try again.');
      if (cue.start > last + .0001) result.push(scene('',Math.round((cue.start-last)*1000)/1000));
      result.push(scene(cue.text,cue.length,cue.text));
      last = cue.start+cue.length;
    }
  } else {
    const lines = raw.trim().split(/\n+/).map(s=>s.trim()).filter(Boolean);
    result = (lines.length > 1 ? lines : sentences(raw)).map(line => scene(line,Math.max(2,Math.ceil(line.split(/\s+/).length/2.5)),line));
  }
  if (!result.length) throw Error('Type a line of text or choose a text or subtitle file first.');
  if (result.length > 60 || secondsOf(result)>600) throw Error('Use up to 60 scenes and 10 minutes of text at a time.');
  if (result.some(s=>s.text.length>500)) throw Error('Break longer passages into lines of up to 500 characters.');
  return result;
}

/** Preserve the entire uploaded narration and relative cue lengths. */
export function fitVoice(scenes: Scene[], seconds: number) {
  if (!secondsOf(scenes) || scenes.some(s=>!s.seconds)) throw Error('Set every scene length first.');
  const scale = seconds/secondsOf(scenes);
  let last = 0;
  return scenes.map((s,i) => {
    const length = i===scenes.length-1 ? seconds-last : Math.round(s.seconds*scale*1000)/1000;
    if (length < .01 || (s.file?.kind==='video' && length+(s.from ?? 0)>s.file.seconds+.001)) {
      throw Error('The new timing won’t fit these clips. Replace short videos with pictures or adjust the scene lengths.');
    }
    last += length;
    return { ...s, seconds:Math.round(length*1000)/1000 };
  });
}

/** Split at caption boundaries while keeping the original clip and its audio intact. */
export function fitFootage(scenes:Scene[],file:Attachment) {
  if (file.kind!=='video') throw Error('Choose a video to cut across the scenes.');
  let from=0;
  return fitVoice(scenes.map(s=>({...s,file:undefined})),file.seconds).map(s=>{
    const result={...s,file,from,muted:false,framing:undefined};
    from=Math.round((from+s.seconds)*1000)/1000;
    return result;
  });
}

export async function attach(blob: Blob, name: string): Promise<Attachment> {
  const kind = checkMedia(blob,name);
  if (kind==='image') (await picture(blob)).close();
  const seconds = kind==='image' ? 0 : await lengthOfMedia(blob,kind);
  if (seconds > 600) throw Error('Trim this recording to ten minutes or less first.');
  return { kind,blob,name,seconds };
}

function clean(text:string | null | undefined) { return (text ?? '').replace(/\s+/g,' ').trim(); }
/** Template contents are inert. Never insert web markup or load a page's linked pictures. */
export function extractPage(source:string) {
  const template = document.createElement('template');
  template.innerHTML = source;
  const tree = template.content;
  tree.querySelectorAll('style,script,nav,aside,footer,noscript').forEach(el=>el.remove());
  const meta = (key:string)=>clean(tree.querySelector('meta[property="'+key+'"], meta[name="'+key+'"]')?.getAttribute('content'));
  const topic = meta('og:title') || clean(tree.querySelector('h1')?.textContent) || clean(tree.querySelector('title')?.textContent);
  const article = tree.querySelector('article,main') ?? tree;
  const lines = Array.from(article.querySelectorAll('p'), p=>clean(p.textContent)).filter(Boolean);
  const promise = meta('og:description') || meta('description') || lines[0] || '';
  if (!topic && !promise) throw Error('No title or description found. Paste the details below instead.');
  return {topic:topic.slice(0,140),promise:promise.slice(0,500),script:[topic, ...(lines.length ? lines : [promise])].filter(Boolean).join('\n')};
}
export async function readPage(source:string,signal:AbortSignal) {
  const address = URL.parse(source.trim());
  if (!address || !['http:','https:'].includes(address.protocol) || address.username || address.password)
    throw Error('Enter a full public web address, including https://.');
  try {
    const answer = await fetch(address, {credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
    if (!answer.ok || !answer.body || !answer.headers.get('content-type')?.includes('text/html')) throw Error();
    const reader = answer.body.getReader();
    const decoder = new TextDecoder();
    let size = 0, text = '';
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size>2_000_000) { await reader.cancel(); throw Error(); }
      text += decoder.decode(part.value,{stream:true});
    }
    return extractPage(text+decoder.decode());
  } catch {
    signal.throwIfAborted();
    throw Error('The page could not be read here. Paste its text below or upload a saved web page.');
  }
}

// Separate small summaries avoid reading every movie file just to open the list.
let store: ReturnType<typeof createStore> | undefined;
const files = () => store ??= createStore('openhiggsfield-guided-v1','movies');
const listed = ({id,studio,name,group,exported,fromPage}: Draft): [string, Summary] =>
  ['list/'+studio+'/'+id, {id,studio,name,group,exported,fromPage,updated:Date.now()}];
export async function storeDraft(d: Draft) {
  await setMany([[d.id,d],listed(d)],files());
}
/** The selected scene and playhead belong to one tab. */
function sameWork(a: Draft, b: Draft) {
  return [...new Set([...Object.keys(a),...Object.keys(b)])]
    .every(name => name==='selected' || name==='position' || a[name as keyof Draft]===b[name as keyof Draft]);
}
/** One movie that several tabs may have open. */
export const guidedDraft = (id: string) =>
  sharedDraft<Draft>(files,'openhiggsfield-guided-v1',id,{same:sameWork,also:d=>[listed(d)]});
export function checkDraft(draft: Draft|undefined,studio:string): Draft {
  if (!draft || draft.studio !== studio || !draft.scenes?.length) throw Error('This project is missing from this browser. Open another project or start a new one.');
  return draft;
}
export const loadDraft = async (id: string,studio:string) => checkDraft(await get<Draft>(id,files()),studio);
export async function listDrafts(studio:string) {
  const names = (await keys<string>(files())).filter(k=>k.startsWith('list/'+studio+'/'));
  const list = await getMany<Summary>(names,files());
  return list.filter((item):item is Summary=>!!item).sort((a,b)=>b.updated-a.updated);
}
export async function deleteDraft(item: Summary) {
  await delMany([item.id,item.id+'.revision','list/'+item.studio+'/'+item.id],files());
}
