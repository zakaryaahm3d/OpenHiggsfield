import { browserSpeech } from '@openhiggsfield/providers';
import { newId, parseCaptions, readSubtitles, sources, writeCaptions } from '@openhiggsfield/studio-core';
import { Button, Field, Range } from '@openhiggsfield/ui';
import { useEffect, useRef, useState } from 'react';
import { useLive } from '../../kit/live.ts';
import { MediaSlot } from '../../kit/media-pick.tsx';
import { save, type Media } from '../../kit/media.ts';
import { askForSource } from '../../kit/studio.ts';
import { checked, currentTake, languages, newLines, transcribeClip, translateScript, type Line, type Script } from './translate-track.ts';

export function Listen({ file, label }: { file:Blob; label:string }) {
  const [url,show]=useState('');
  useEffect(()=>{
    const src=URL.createObjectURL(file);
    show(src);
    return ()=>URL.revokeObjectURL(src);
  },[file]);
  return url?<audio src={url} aria-label={label} controls preload="metadata"/>:null;
}

type Action=(signal:AbortSignal,tell:(message:string)=>void)=>Promise<void>;
interface Props {
  clip:Media|undefined;
  separate:Media|undefined;
  script:Script;
  seconds:number;
  measure:(seconds:number)=>void;
  choose:(media:Media|undefined)=>void;
  edit:(script:Script)=>void;
  submit:(action:Action)=>void;
}

export function TranslateEditor({clip,separate,script,seconds,measure,choose,edit,submit}:Props) {
  const {lines,language,translator,background,voices,descriptions}=script;
  const source=useLive(sources)[translator];
  const player=useRef<HTMLVideoElement>(null);
  const captions=useRef<HTMLInputElement>(null);
  const change=(patch:Partial<Script>)=>edit({...script,...patch});
  const update=(index:number,patch:Partial<Line>)=>change({lines:lines.with(index,{...lines[index]!,...patch})});
  const valid=Number.isFinite(seconds)&&seconds>0&&seconds<=300.05;
  const firstGap=Math.max(0,...lines.filter(line=>Number.isFinite(line.start+line.length)).map(line=>line.start+line.length));
  const add=(at:number,text='',original='')=>{
    const length=valid?Math.min(3,seconds-at):3;
    change({lines:[...lines,{id:newId('caption'),start:at,length,source:original,text,speaker:0}]});
  };
  const translate=()=>submit(async(signal,tell)=>{
    tell('Translating your script');
    const translated=await translateScript(script,seconds,signal);
    change({lines:translated});
    tell('Review the spoken words and timing before you dub.');
  });
  const read=()=>submit(async(signal,tell)=>{
    if (!clip||!valid)return;
    tell('Reading the original soundtrack');
    const transcript=await transcribeClip(clip.blob,signal,tell);
    change({lines:transcript.map(line=>({...line,length:Math.min(line.length,seconds-line.start)}))});
    tell('Review the transcript, then translate or write each line.');
  });
  const input=(line:Line,i:number,key:'start'|'length',name:string)=>
    <Field label={name}><input type="number" className="input" min={key==='start'?0:.001} step=".001"
      aria-label={name+' '+(i+1)} value={Number.isFinite(line[key])?line[key]:''}
      onChange={e=>update(i,{[key]:e.target.valueAsNumber})}/></Field>;
  return <>
    {clip && <video key={clip.url} playsInline controls ref={player} preload="metadata" style={{width:'100%'}} aria-label="Original video"
      src={clip.url} onLoadedMetadata={e=>measure(e.currentTarget.duration)} onError={()=>measure(-1)} />}
    {clip && seconds!==0 && !valid && <p role="alert">Use a playable video up to five minutes long.</p>}
    <Field label="Spoken language"><select className="input" value={language} onChange={e=>change({language:e.target.value})}>
      {languages.map(name=><option key={name}>{name}</option>)}
    </select></Field>
    <p className="small dim">Import subtitles in any language, write your own, or use Whisper for English speech. First use downloads the model in this browser. Importing or transcribing replaces the current lines.</p>
    <div className="row wrap">
      <Button onClick={()=>captions.current?.click()}>Import subtitles</Button>
      <input hidden ref={captions} type="file" accept=".srt,.vtt" onChange={event=>{
        const file=event.target.files?.[0];event.target.value='';
        if(file)submit(async(signal,tell)=>{
          if(file.size>1024*1024)throw Error('Choose a subtitle file under 1 MB.');
          const rows=newLines(parseCaptions(await readSubtitles(file)));
          signal.throwIfAborted();
          change({lines:rows});
          tell('Subtitles loaded. Translate or edit the spoken words.');
        });
      }}/>
      <Button disabled={!clip||!valid} onClick={read}>Transcribe English</Button>
      {!lines.length&&<Button onClick={()=>add(0,'See you at dawn.','Nos vemos al amanecer.')}>Try a line</Button>}
    </div>
    {lines.length>0 && <>
      <Field label="Translate with"><select className="input" value={translator} onChange={e=>change({translator:e.target.value as Script['translator']})}>
        <option value="chat-server">My text model</option><option value="openrouter">OpenRouter · paid</option>
      </select></Field>
      <small className="dim">Translation sends only the original words, speaker labels and line lengths to {translator==='openrouter'?'OpenRouter using your key':'your chat server'}. It replaces the spoken words below. You can also type them yourself.</small>
      {source?.on?<Button disabled={!valid} onClick={translate}>Translate lines</Button>:
        <Button onClick={()=>askForSource(translator==='openrouter'?'Connect your OpenRouter key to translate the script.':'Connect a chat server such as Ollama for translation.',translator)}>Set up translation</Button>}
      {lines.map((line,index)=>{
        const take=currentTake(script,line);
        return <section key={line.id} className="panel stack">
          <div className="row between wrap">
            <strong>Line {index+1}</strong>
            <Button disabled={!valid||!(line.start>=0&&line.start<seconds)} onClick={()=>{
              const video=player.current;
              if(video){video.pause();video.currentTime=line.start;}
            }}>Go to start</Button>
            <Button onClick={()=>change({lines:lines.filter(l=>l!==line)})}>Remove</Button>
          </div>
          <div className="mix-time">
            {input(line,index,'start','Start (s)')}{input(line,index,'length','Length (s)')}
            <Field label="Speaker"><select className="input" value={line.speaker} onChange={e=>update(index,{speaker:e.target.value==='1'?1:0})}>
              <option value="0">A</option><option value="1">B</option>
            </select></Field>
          </div>
          <Field label="Original"><textarea rows={2} className="input" value={line.source} onChange={e=>update(index,{source:e.target.value})}/></Field>
          <Field label="Words to speak"><textarea rows={2} className="input" value={line.text} onChange={e=>update(index,{text:e.target.value})}/></Field>
          {take&&<><Listen file={take} label={'Voice for line '+(index+1)}/><Button onClick={()=>update(index,{take:undefined})}>Discard take</Button></>}
        </section>;
      })}
    </>}
    <div className="row wrap">
      <Button onClick={()=>add(valid&&firstGap>=seconds?0:firstGap)}>Add line</Button>
      {lines.length>0 && <Button onClick={()=>submit(async(_,tell)=>{
        const srt=writeCaptions(checked(lines,seconds),'srt');
        save(new Blob([srt],{type:'application/x-subrip'}),'translation.srt');tell('Saved translated subtitles.');
      })}>Save subtitles</Button>}
    </div>
    <small className="dim">{language==='English'?'English voices use Kokoro in this browser. First use needs up to 124 MB.':
      <>Multilingual speech needs the local Qwen voice designer. <a href="#/audio/qwen"><u>Set up voices</u></a> before rendering. Generated voices may vary between lines.</>}</small>
    {([0,1] as const).filter(speaker=>lines.some(line=>line.speaker===speaker)).map(speaker=>
      <Field key={speaker} label={'Voice '+(speaker?'B':'A')}>{language==='English'?
        <select className="input" value={voices[speaker]} onChange={e=>{const next:Script['voices']=[...voices];next[speaker]=e.target.value;change({voices:next});}}>
          {browserSpeech.voice!.values.map(name=><option key={name} value={name}>{browserSpeech.voice!.labels![name]}</option>)}
        </select>:<input className="input" maxLength={500} value={descriptions[speaker]}
          onChange={e=>{const next:Script['descriptions']=[...descriptions];next[speaker]=e.target.value;change({descriptions:next});}}/>}</Field>)}
    <small className="dim">Long lines play up to 35% faster to fit, which raises pitch. Shorten the words or allow more time for a natural pace.</small>
    <Field label="Background sound"><select className="input" value={background} onChange={e=>change({background:e.target.value as Script['background']})}>
      <option value="none">New voices only</option><option value="split">Reduce original speech</option>
      <option value="original">Keep all original sound</option><option value="separate">Separate recording</option>
    </select></Field>
    {background==='split'&&<small className="dim">Needs <a href="#/audio/voice"><u>local speech cleanup</u></a>. Some speech may remain. Listen before sharing.</small>}
    {background==='separate'&&<MediaSlot accept="audio" label="Background recording" value={separate} onChange={choose}/>}
    {background!=='none'&&<Range label="Background level" value={Math.round(script.volume*100)} show={Math.round(script.volume*100)+'%'} min={0} max={100} onChange={v=>change({volume:v/100})}/>}
  </>;
}
