import { useEffect, useRef, useState } from 'react';
import { Button, IconButton, Range, toast } from '@openhiggsfield/ui';
import { addCreation, asset, creations, isRunning, sourceIds, stop } from '@openhiggsfield/studio-core';
import { pixelArt, providerById } from '@openhiggsfield/providers';
import { ArrowLeft, Redo2, Undo2 } from 'lucide-react';
import { createStore } from 'idb-keyval';
import { sharedDraft } from '../../kit/shared-draft.ts';
import { useSharedSave } from '../../kit/shared-save.ts';
import { useKept, useLive } from '../../kit/live.ts';
import type { PictureHistory } from '../../kit/picture-history.ts';
import { useDraftSave, useTimelineHistory } from '../../kit/timeline-history.tsx';
import { useDraft } from '../../kit/draft.ts';
import { ModelChip } from '../../kit/model-pick.tsx';
import { SettingChips } from '../../kit/composer.tsx';
import { isOn, askForSource } from '../../kit/studio.ts';
import { MediaButton } from '../../kit/media-pick.tsx';
import { picture, save, type Media } from '../../kit/media.ts';
import { Results, useMade } from '../../kit/results.tsx';
import { develop, shapes, type Frame } from './film-frame.ts';
import './stills.css';

const studies = [
  ['Blue hour', 'night-crossing', 'A double-decker bus drives through the shallow sea at night. Blue shadows and warm light in every window.'],
  ['Last light', 'amber-dunes', 'Two hikers cross the sharp ridge of a dune, their long shadows falling down the smooth sand.'],
  ['Storm light', 'ember-tide', 'A keeper in a yellow raincoat grips the rail beside a granite lighthouse as a huge wave breaks at red dawn.'],
] as const;
type Brief = Frame & { prompt: string; image?: string; source?: Blob; direct: boolean };
const key = 'openhiggsfield.film-still.history';
let storage: ReturnType<typeof createStore> | undefined;
// The default store of idb-keyval, where this draft has always been kept.
const store = () => storage ??= createStore('keyval-store', 'keyval');
const first: Brief = { prompt: studies[0][2], shape: '21:9', grade: 60, position: 50, direct: false };
const report = (e: unknown) => toast(e instanceof Error ? e.message : 'Could not finish this frame. Try another photo.', { bad: true });
const label = 'cinema/stills';

function Preview({ image, source, shape, grade, position }: Brief) {
  const [url, setURL] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let here = true;
    let link = '';
    setError('');
    const timer = setTimeout(async () => {
      try {
        const blob = source ?? await asset(image);
        if (!blob) throw Error('That picture is missing. Pick another photo.');
        const output = await develop(blob, { shape, grade, position }, 800);
        if (here) { link = URL.createObjectURL(output); setURL(link); }
      } catch (e) { if (here) setError((e as Error).message); }
    }, 100);
    return () => { clearTimeout(timer); here = false; if (link) URL.revokeObjectURL(link); };
  }, [image, source, shape, grade, position]);
  return <div className="still-preview">{error ? <p role="alert">{error}</p> : url ?
    <img src={url} alt="Framing preview" /> : <span role="status">Opening your photo…</span>}</div>;
}

export function FilmStills() {
  const [legacy] = useKept<Brief>('film-still.draft', first);
  const [open, setOpen] = useKept('film-still.open', false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const history = useTimelineHistory(legacy, loaded && open && !busy);
  const brief = history.current;
  const [shared] = useState(() => sharedDraft<PictureHistory<Brief>>(store, 'openhiggsfield-stills', key));
  const persist = useSharedSave(shared, saved => history.reset(saved.present, saved), () => loaded && !busy);
  const saving = useDraftSave(history.history, loaded && open, persist);
  useEffect(() => {
    let here = true;
    void shared.load().then(async saved => {
      const source = !saved && legacy.image ? await asset(legacy.image) : undefined;
      if (!here) return;
      history.reset(saved?.present ?? { ...legacy, source }, saved);
      setLoaded(true);
    }).catch(() => { if (here) setLoadError(true); });
    return () => { here = false; };
  }, []);
  const editor = useRef<HTMLElement>(null);
  const jobs = useLive(creations.items).filter(c => c.from === label && isRunning(c.id));
  const made = useMade(c => c.from === label);
  const draft = useDraft({ kind: 'image', from: label, initial: { count: 1 }, filter: m => m.provider !== pixelArt.provider &&
    !m.slots.video?.required && !m.slots.audio?.required && !m.slots.end?.required &&
    (brief.image ? !!(m.slots.start || m.slots.references) : !m.slots.start?.required && !m.slots.references?.required) });
  const { model } = draft;
  const ready = model && isOn(model.provider) && !model.partial;
  const local = !!brief.image && brief.direct;
  const change = (patch: Partial<Brief>) => history.update({ ...brief, ...patch });
  const show = (prompt?: string) => {
    if (prompt) change({ prompt, direct: false });
    setOpen(true);
    requestAnimationFrame(() => editor.current?.scrollIntoView({ block: 'start' }));
  };
  const pick = async ([media]: Media[]) => {
    if (!media) return;
    setBusy(true);
    try {
      (await picture(media.blob)).close();
      const image = media.assetId ?? (await addCreation(media.blob, { kind: 'image', modelName: 'Your photo', from: 'upload', prompt: media.name })).assetId;
      change({ image, source: media.blob, direct: true });
    } catch (e) { report(e); }
    finally { URL.revokeObjectURL(media.url); setBusy(false); }
  };
  const finish = async () => {
    setBusy(true);
    try {
      let id = brief.image;
      let blob = brief.source ?? await asset(id);
      if (id && !blob) throw Error('The original is missing. Pick another picture.');
      if (!local) {
        if (!ready || !model) return;
        const aspect = model.aspect?.values.includes(brief.shape) ? brief.shape :
          model.aspect?.values.includes('16:9') && brief.shape === '21:9' ? '16:9' : draft.now.aspect;
        const reference = blob && { blob, assetId: id, name: 'Reference' };
        const [result] = await draft.send(brief.prompt.trim() + '\nCinematic composition, natural textures and subtle film grain.', {
          ...(aspect && { aspect }),
          ...(reference && (model.slots.start ? { start: reference } : { references: [reference] })),
        });
        if (result?.status !== 'done') return;
        id = result.assetId;
        blob = await asset(id);
      }
      if (!blob) throw Error('No picture was returned. Try another model.');
      const output = await develop(blob, brief);
      const saved = await addCreation(output, { kind: 'image', from: label, modelName: 'Film still',
        aspect: brief.shape, prompt: local ? 'Framed photo' : brief.prompt, sourceIds: sourceIds(id) });
      if (local) save(output, 'film-still.png');
      toast('Film still saved in your library.');
      if (saved.assetId && !local) change({ image: id, source: blob, direct: true });
    } catch (e) { report(e); }
    finally { setBusy(false); }
  };
  if (loadError) return <div className="page"><p role="alert">Could not open your shot. Allow browser storage and reload.</p>
    <Button onClick={() => location.reload()}>Reload film stills</Button></div>;
  if (!loaded) return <p className="page" role="status">Opening your shot…</p>;
  return <div className="film-stills" onPointerDownCapture={history.separate} onFocusCapture={history.separate}>
    <nav aria-label="Film tools"><a href="#/cinema"><ArrowLeft size={16}/> Cinema Studio</a>
      <a href="#/storyboard">Storyboard</a><a href="#/video">Video</a><a href="#/library">Library</a></nav>
    {!open && <section className="still-intro" style={{ backgroundImage: "linear-gradient(#03060e36,#03060e96 48%,#03060ebd),url('./reel/night-crossing.avif')" }}>
      <div><a href="#/character"><u>Open cast sheets</u></a><h1 className="display">Film stills</h1>
        <p>Frame a photo in widescreen or describe a scene to make a new picture.</p>
        <Button tone="lime" size="big" onClick={() => show()}>{brief.image ? 'Continue framing' : 'Set up a shot'}</Button>
      </div>
    </section>}
    {open && <section ref={editor} aria-label="Film still settings" className="still-editor">
      <div className="still-view">
        {brief.image ? <Preview key={brief.image} {...brief}/> : <>
          <img src="./reel/night-crossing.avif" alt="Example of a night scene"/>
          <small>Example · Add a photo for a framing preview</small>
        </>}
      </div>
      <div className="stack">
        <div className="row"><h2 className="grow">Film stills</h2>
          <IconButton label="Undo" disabled={busy || !history.canUndo} onClick={history.undo}><Undo2 size={16}/></IconButton>
          <IconButton label="Redo" disabled={busy || !history.canRedo} onClick={history.redo}><Redo2 size={16}/></IconButton>
        </div>
        <fieldset className="stack" disabled={busy}>
          <div className="row wrap">
            <MediaButton accept="image" label="Choose a photo" onPick={items => void pick(items)}>{brief.image ? 'Change photo' : 'Choose a photo'}</MediaButton>
            {brief.image && <Button size="small" onClick={() => change({ image: undefined, source: undefined, direct: false })}>Remove photo</Button>}
          </div>
          {brief.image && <label className="row"><input type="checkbox" checked={!brief.direct} onChange={e => change({ direct: !e.target.checked })}/>Change the picture with a model</label>}
          {!local && <label className="stack">Describe the scene<textarea className="input" rows={4} value={brief.prompt} onChange={e => change({ prompt: e.target.value })}/></label>}
          <label className="row between">Frame shape<select aria-label="Frame shape" className="input" value={brief.shape} onChange={e => change({ shape: e.target.value as Frame['shape'] })}>
            {shapes.map(shape => <option key={shape}>{shape}</option>)}
          </select></label>
          <Range label="Film contrast" min={0} max={100} value={brief.grade} onChange={grade => change({ grade })}/>
          <Range label="Crop position" min={0} max={100} value={brief.position} onChange={position => change({ position })}/>
          {local ? <><small>Crop and colour stay on this device. The PNG is also saved in Library.</small>
            <Button tone="lime" onClick={() => void finish()}>Save PNG</Button></> : <>
            <div className="row wrap"><ModelChip draft={draft}/><SettingChips draft={draft} only={['resolution','more']}/></div>
            <small>{ready ? providerById(model.provider)?.local ? 'Uses your connected model.' : 'Uses your own account and may cost money.' : 'Connect an image model or add a photo to frame it for free.'} The final crop and colour are applied here.</small>
            {ready ? <Button tone="lime" disabled={!brief.prompt.trim()} onClick={() => void finish()}>Make film still</Button> :
              <Button tone="lime" onClick={() => askForSource('Connect a local image model or your own account to make film stills.')}>Set up image model</Button>}
          </>}
        </fieldset>
        {busy && <span role="status">{jobs[0]?.note || 'Working on your picture…'}</span>}
        {!!jobs.length && <Button size="small" onClick={() => jobs.forEach(job => stop(job.id))}>Stop generation</Button>}
        {saving.state === 'failed' ? <p role="alert">Shot unsaved. Free browser storage and save the draft again.</p> :
          <small role="status">{saving.state === 'saved' ? 'Draft saved in this browser' : 'Saving draft…'}</small>}
        <div className="row wrap">
          <Button size="small" disabled={busy || saving.state === 'saving'} onClick={saving.persist}>Save draft</Button>
          <Button size="small" disabled={busy || saving.state === 'saving'} onClick={() => {
            if (saving.state === 'saved' || confirm('Close this shot without saving the latest changes?')) setOpen(false);
          }}>Close shot</Button>
        </div>
      </div>
    </section>}
    {made.length > 0 && <section className="still-results"><h2>Source pictures and finished frames</h2><Results list={made}/></section>}
    <section className="still-studies"><h2>Try a lighting idea</h2><div>{studies.map(([name, art, prompt]) =>
      <button type="button" key={art} disabled={busy} onClick={() => show(prompt)}><img src={'./reel/' + art + '.avif'} alt=""/><strong>{name}</strong></button>)}</div></section>
  </div>;
}
