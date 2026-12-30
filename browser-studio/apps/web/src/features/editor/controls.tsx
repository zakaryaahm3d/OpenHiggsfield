import { lengthOf, newId, parseCaptions, readSubtitles, setTransition, transitionLimit, writeCaptions, type Caption, type CaptionStyle, type Edit, type TransitionKind } from '@openhiggsfield/studio-core';
import { Button, Field, IconButton, Pop, Range, toast } from '@openhiggsfield/ui';
import { Blend, Captions, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { clock, fileName, save } from '../../kit/media.ts';
import { mixSound } from '../../kit/edit-renderer/film.ts';

type Put = (f: (e: Edit) => Edit, group?: boolean) => void;
const names: Record<TransitionKind, string> = { fade: 'Cross-fade', black: 'Dip to black', left: 'Wipe left', right: 'Wipe right', up: 'Wipe up', down: 'Wipe down', slide: 'Slide', push: 'Push', zoom: 'Zoom', blur: 'Blur' };
export function Join({ edit, i, zoom, put, seek }: { edit: Edit; i: number; zoom: number; put: Put; seek: (t: number) => void }) {
  const a = edit.clips[i]!; const b = edit.clips[i + 1]!; const effect = a.transition; const max = transitionLimit(edit, i);
  const length = effect?.length ?? 0; const label = effect ? names[effect.kind] + ' · ' + length + ' s' : 'Cut';
  function change(kind?: TransitionKind, seconds = length || 0.5, group = false) {
    const next = setTransition(edit, i, kind, seconds); const clip = next.clips[i]!;
    put(() => next, group); seek(clip.start + clip.length - (clip.transition?.length ?? 0) / 2);
  }
  return <div className="join" data-active={effect ? true : undefined} style={{ left: b.start * zoom, width: length * zoom }}>
    <Pop label={`Transition ${i + 1} · ${label}`} className="join-button" face={effect ? <Blend size={15} /> : <Plus size={14} />} width={232}>
      {(close) => <div className="stack join-panel">
        <Field label={`Clips ${i + 1} and ${i + 2}`}><select className="input" aria-label="Transition" value={effect?.kind ?? ''} disabled={!max} onChange={(e) => change((e.target.value || undefined) as TransitionKind | undefined)}><option value="">Cut</option>{Object.entries(names).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
        {effect && <Range label="Overlap" min={Math.min(0.05, max)} max={max} step={0.01} value={length} show={length + ' s'} onChange={(v) => change(effect.kind, v, true)} />}
        <p className="small dim">{max ? 'Overlap shortens the picture track. Other tracks stay in place.' : 'Shorten a nearby transition or lengthen a clip first.'}</p>
        <Button size="small" onClick={close}>Done</Button>
      </div>}
    </Pop>
  </div>;
}

const ms = (n: number) => Math.round(n * 1000) / 1000;
export function Seconds({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const [draft, setDraft] = useState<string>();
  return <Field label={label}><input type="number" className="input" min={0} step={0.001} value={draft ?? ms(value)} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setDraft(undefined); }} onBlur={(e) => {
    const n = e.currentTarget.valueAsNumber; setDraft(undefined);
    if (!Number.isSafeInteger(Math.round(n * 1000)) || n < 0) toast('Enter a time in seconds.', { bad: true }); else if (ms(n) !== ms(value)) onChange(ms(n));
  }} /></Field>;
}

export function CaptionTools({ edit, time, chosen, put, select, drop }: { edit: Edit; time: number; chosen?: string; put: Put; select: (c: Caption) => void; drop: () => void }) {
  const file = useRef<HTMLInputElement>(null); const [status, setStatus] = useState('');
  const current = useRef<Edit | undefined>(edit); current.current = edit;
  useEffect(() => { current.current = edit; return () => { current.current = undefined; }; }, []);
  const cues = edit.captions ?? []; const cue = cues.find((c) => c.id === chosen);
  const patch = (change: Partial<Caption>, group = false) => put((e) => ({ ...e, captions: e.captions?.map((c) => c.id === chosen ? { ...c, ...change, shotId: change.start !== undefined || change.length !== undefined ? undefined : c.shotId } : c) }), group);
  function append(rows: Caption[]) {
    if (!current.current || !rows.length) return;
    put((e) => ({ ...e, captions: [...(e.captions ?? []), ...rows] })); select(rows[0]!);
  }
  const fail = (error: unknown) => toast((error as Error).message, { bad: true });
  const read = async (f: File) => { try { append(parseCaptions(await readSubtitles(f))); } catch (err) { fail(err); } };
  function download(format: 'srt' | 'vtt') {
    try { const type = format === 'srt' ? 'application/x-subrip' : 'text/vtt'; save(new Blob([writeCaptions(cues, format)], { type }), fileName(edit.name, type)); } catch (err) { fail(err); }
  }
  async function automatic() {
    setStatus('Mixing sound…');
    try {
      if (typeof OfflineAudioContext === 'undefined') throw new Error('This browser cannot mix sound.');
      const sound = await mixSound(edit, lengthOf(edit), true);
      if (!sound) throw new Error('No sound could be read. Add a clip with sound.');
      const samples = sound.getChannelData(0).slice();
      if (!samples.some((n) => Math.abs(n) > 0.0003)) throw new Error('The edit is silent.');
      setStatus('Getting ready…'); const { transcribe } = await import('@openhiggsfield/on-device');
      const lines = await transcribe(samples, (p, label) => setStatus(label.startsWith('Listening') ? label : `${label} · ${Math.round(p * 100)}%`));
      if (!current.current) return;
      if (!lines.length) throw new Error('No English speech found.');
      const sources = (e: Edit) => JSON.stringify([e.clips, e.sounds]);
      if (sources(current.current) !== sources(edit)) throw new Error('The sound changed. Transcribe again.');
      append(lines.map((line) => ({ ...line, start: ms(line.start), length: Math.max(0.001, ms(line.length)), id: newId('caption') })));
    } catch (err) { fail(err); } finally { setStatus(''); }
  }
  const remaining = lengthOf(edit) - time;
  const badTime = () => toast('End must come after start.', { bad: true });
  return <section className="edit-props stack caption-tools" aria-label="Captions">
    <div className="row"><Captions size={17} /><strong className="grow">Captions</strong><Button size="small" aria-label="Add caption" onClick={() => append([{ id: newId('caption'), text: '', start: ms(time), length: remaining > 0 ? Math.max(0.001, ms(Math.min(2, remaining))) : 2 }])}><Plus size={14} />Add</Button></div>
    {cues.length > 0 && <>
      <select className="input" aria-label="Choose caption" value={cue?.id ?? ''} onChange={(e) => select(cues.find((c) => c.id === e.target.value)!)}>
        <option value="" disabled>Choose a line</option>{cues.toSorted((a, b) => a.start - b.start).map((c) => <option key={c.id} value={c.id}>{clock(c.start)} · {c.text || 'Empty caption'}</option>)}
      </select>
      {cue && <div className="stack" key={cue.id}>
        <textarea className="input" aria-label="Caption text" value={cue.text} onChange={(e) => patch({ text: e.target.value }, true)} />
        <div className="row"><Seconds label="Start (s)" value={cue.start} onChange={(start) => start >= ms(cue.start + cue.length) ? badTime() : patch({ start, length: ms(cue.start + cue.length - start) })} /><Seconds label="End (s)" value={cue.start + cue.length} onChange={(end) => end <= cue.start ? badTime() : patch({ length: ms(end - cue.start) })} /></div>
      </div>}
      <div className="row"><select className="input grow" aria-label="Caption style" value={edit.captionStyle ?? 'box'} onChange={(e) => put((n) => ({ ...n, captionStyle: e.target.value as CaptionStyle }))}><option value="box">Black box</option><option value="outline">Outlined</option><option value="yellow">Yellow</option></select>{cue && <IconButton label="Remove caption" onClick={drop}><Trash2 size={15} /></IconButton>}</div>
    </>}
    <input hidden ref={file} type="file" accept=".srt,.vtt" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ''; }} />
    <div className="row"><Button size="small" className="grow" onClick={() => file.current?.click()} title="Add lines from SRT or VTT">Import</Button>{(['srt', 'vtt'] as const).map((f) => <Button key={f} size="small" disabled={!cues.length} aria-label={'Export ' + f.toUpperCase()} onClick={() => download(f)}>{f.toUpperCase()}</Button>)}</div>
    <Button size="small" busy={!!status} onClick={() => void automatic()}>Transcribe English</Button>
    <p className="small dim" role="status">{status || 'Whisper Tiny runs here. First download is up to 69 MB. Check the words and times.'}</p>
  </section>;
}
