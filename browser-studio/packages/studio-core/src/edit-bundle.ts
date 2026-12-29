import { momentKinds, type Moment } from './moments.ts';
import { writeBundle } from './database.ts';
import { newEdit, pack, syncAnimatic } from './edit.ts';
import { asset, edits, type Clip, type Edit, type Framing, type TransitionKind } from './library.ts';
import { newId } from './store.ts';
import { SHARED_PICTURE_OR_CLIP } from './shared-media.ts';

// Eight magic bytes, big-endian JSON byte count, UTF-8 timeline, then the unique source files in order.
const MAGIC = 'OHFEDIT1';
const MAX_HEADER = 16 * 1024 * 1024;
const transitions: TransitionKind[] = ['fade', 'black', 'left', 'right', 'up', 'down', 'slide', 'push', 'zoom', 'blur'];
const invalid = () => new Error('This edit file is incomplete or uses an unsupported timeline format.');
const positive = (n: unknown, min = 0, max = 86400) => {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) throw invalid();
  return n;
};
const text = (v: unknown) => { if (typeof v !== 'string') throw invalid(); return v; };
const object = (v: unknown) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw invalid();
  return v as Record<string, unknown>;
};
const rows = (v: unknown) => { if (!Array.isArray(v)) throw invalid(); return v.map(object); };
const allowed = new RegExp(`^(${SHARED_PICTURE_OR_CLIP}|audio\\/[a-z0-9.+-]+)(;[^\\r\\n]*)?$`, 'i');
const mime = (v: unknown) => {
  if (typeof v !== 'string' || !allowed.test(v)) throw new Error('This edit contains an unsupported media type.');
  return v;
};

/** Whitelist timeline fields. The file contains no database identifiers or links to browser storage. */
export async function exportEditBundle(edit: Edit) {
  if (edit.room) throw new Error('Open this multitrack edit in Editing Room and export its project archive to include all tracks and media.');
  const ids = [...new Set([...edit.clips, ...edit.sounds, ...(edit.moments ?? []).flatMap(m => m.render ? [m.render] : [])].map(c => c.assetId))];
  const media: Blob[] = [];
  for (const id of ids) {
    const file = await asset(id);
    if (!file?.size) throw new Error('A source file is missing. Restore or remove the clip before sharing.');
    media.push(file);
  }
  const clip = (c: Clip) => ({
    source: ids.indexOf(c.assetId), name: c.name, kind: c.kind, start: c.start, from: c.from,
    full: c.full, length: c.length, volume: c.volume, framing: c.framing,
    follow: c.follow && { delay: c.follow.delay, shot: c.follow.shotId ? edit.clips.findIndex(s => s.id === c.follow!.shotId) : null },
    transition: c.transition && { kind: c.transition.kind, length: c.transition.length }
  });
  const cue = ({ text, start, length }: Edit['titles'][number]) => ({ text, start, length });
  const manifest = {
    name: edit.name, aspect: edit.aspect, clips: edit.clips.map(clip), sounds: edit.sounds.map(clip),
    titles: edit.titles.map(cue), captions: edit.captions?.map(c => ({ ...cue(c), shot: c.shotId ? edit.clips.findIndex(s => s.id === c.shotId) : undefined })) ?? [], captionStyle: edit.captionStyle ?? 'box',
    moments: edit.moments?.map(({ kind, start, length, strength, x, y, fade, render }) => ({
      kind, start, length, strength, x, y, fade,
      render: render && { source: ids.indexOf(render.assetId), label: render.label, full: render.full, from: render.from, box: render.box }
    })),
    files: media.map(file => ({ type: mime(file.type), size: file.size }))
  };
  const header = new TextEncoder().encode(JSON.stringify(manifest));
  if (header.byteLength > MAX_HEADER) throw new Error('The timeline metadata is too large to share.');
  const size = new DataView(new ArrayBuffer(4));
  size.setUint32(0, header.byteLength);
  const bundle = new Blob([MAGIC, size, header, ...media], { type: 'application/octet-stream' });
  await readEditBundle(bundle);
  return bundle;
}

function framing(v: unknown, full: number, video: boolean): Framing | undefined {
  if (v === undefined) return;
  const f = object(v);
  if (f.mode !== 'fill' && f.mode !== 'fit' && f.mode !== 'blur') throw invalid();
  const basic: Framing = { mode: f.mode, x: positive(f.x, 0, 100), y: positive(f.y, 0, 100), zoom: positive(f.zoom, 100, 300) };
  if (f.track !== undefined) {
    if (!video || !Array.isArray(f.track) || !f.track.length || f.track.length > 20000) throw invalid();
    let previous = -1;
    basic.track = rows(f.track).map(point => {
      const time = positive(point.time, 0, full);
      if (time <= previous) throw invalid();
      previous = time;
      return { time, x: positive(point.x, 0, 100), y: positive(point.y, 0, 100),
        ...(point.cut === true && { cut: true }), ...(point.manual === true && { manual: true }),
        ...(point.lost === true && { lost: true }) };
    });
  }
  return basic;
}

/** Parse and inspect without writing anything. Large media stay as slices until the user confirms. */
export async function readEditBundle(file: Blob, inspect?: (file: Blob) => Promise<void>) {
  if (file.size < 12 || await file.slice(0, 8).text() !== MAGIC) throw invalid();
  const size = new DataView(await file.slice(8, 12).arrayBuffer()).getUint32(0);
  let at = 12 + size;
  if (size > MAX_HEADER || at > file.size) throw invalid();
  let data: Record<string, unknown>;
  try { data = object(JSON.parse(await file.slice(12, at).text())); } catch { throw invalid(); }
  if (data.room !== undefined) throw invalid();
  const media = rows(data.files).map(row => {
    const bytes = positive(row.size, 1, file.size);
    if (!Number.isSafeInteger(bytes) || at + bytes > file.size) throw invalid();
    const blob = file.slice(at, at + bytes, mime(row.type));
    at += bytes;
    return blob;
  });
  if (at !== file.size) throw invalid();
  const aspect = text(data.aspect);
  if (!/^\d{1,3}:\d{1,3}$/.test(aspect)) throw invalid();
  const [w, h] = aspect.split(':').map(Number);
  if (!w || !h || w / h > 4 || w / h < 0.25) throw invalid();
  const style = data.captionStyle;
  if (style !== 'yellow' && style !== 'outline' && style !== 'box') throw invalid();
  const used = new Set<number>();
  const shotId = (index: unknown) => {
    const shot = pictures[positive(index, 0, pictures.length - 1)];
    if (!shot) throw invalid();
    return shot.id;
  };
  const track = (values: unknown, audio: boolean): Clip[] => {
    const items = rows(values);
    const ids = items.map(() => newId('clip'));
    return items.map((c, i): Clip => {
      const index = positive(c.source, 0, media.length - 1);
      const kind = c.kind;
      if (kind !== 'audio' && kind !== 'image' && kind !== 'video') throw invalid();
      if (audio !== (kind === 'audio') || !media[index]?.type.startsWith(kind + '/')) throw invalid();
      used.add(index);
      const full = positive(c.full, 0.001);
      const from = positive(c.from);
      const length = positive(c.length, c.follow !== undefined ? 0 : 0.001);
      if (kind !== 'image' && from + length > full + 0.002) throw invalid();
      const item: Clip = {
        id: ids[i]!, name: text(c.name), kind, assetId: String(index), full, from, length,
        volume: positive(c.volume, 0, 1), start: positive(c.start), framing: framing(c.framing, full, kind === 'video')
      };
      if (c.follow !== undefined) {
        if (!audio) throw invalid();
        const spec = object(c.follow);
        item.follow = { delay: positive(spec.delay), shotId: spec.shot === null ? undefined : shotId(spec.shot) };
      }
      if (c.transition !== undefined) {
        const t = object(c.transition);
        const next = ids[i + 1];
        const kind = transitions.find(value => value === t.kind);
        if (audio || !next || !kind) throw invalid();
        item.transition = { to: next, kind, length: positive(t.length, 0.001, length) };
      }
      return item;
    });
  };
  const pictures = pack(track(data.clips, false));
  const cues = (values: unknown) => rows(values).map(c => ({
    id: newId('cue'), ...(c.shot !== undefined ? { shotId: shotId(c.shot) } : {}), text: text(c.text), start: positive(c.start), length: positive(c.length, 0.001)
  }));
  const moments = data.moments === undefined ? undefined : rows(data.moments).map((m): Moment => {
    const kind = m.kind === 'render' ? 'render' : momentKinds.find(k => k === m.kind);
    if (!kind) throw invalid();
    const length = positive(m.length, 0.001);
    let render: Moment['render'];
    if (kind === 'render') {
      const file = object(m.render);
      const index = positive(file.source, 0, media.length - 1);
      if (!media[index]?.type.startsWith('video/')) throw invalid();
      used.add(index);
      const from = positive(file.from), full = positive(file.full, .001);
      if (from + length > full + .002) throw invalid();
      render = { assetId: String(index), from, full, label: text(file.label) };
      if (file.box !== undefined) {
        const box = object(file.box);
        const left = positive(box.left, 0, 1), top = positive(box.top, 0, 1);
        render.box = { left, top, width: positive(box.width, .001, 1 - left + 1e-8), height: positive(box.height, .001, 1 - top + 1e-8) };
      }
    }
    return { id: newId('moment'), kind, start: positive(m.start), length, ...(render && { render }),
      strength: positive(m.strength, kind === 'focus' || kind === 'render' ? 0 : -100, 100),
      x: positive(m.x, 0, 100), y: positive(m.y, 0, 100), fade: positive(m.fade, 0, 50) };
  });
  if (moments && moments.length > 64) throw invalid();
  const timeline: Edit = syncAnimatic({
    ...newEdit(text(data.name)), aspect, clips: pictures, sounds: track(data.sounds, true),
    moments, titles: cues(data.titles), captions: cues(data.captions), captionStyle: style
  });
  if (used.size !== media.length) throw invalid();
  if (inspect) for (const blob of media) await inspect(blob);
  return {
    name: timeline.name, aspect, files: media.length, clips: timeline.clips.length, sounds: timeline.sounds.length,
    captions: timeline.captions!.length, titles: timeline.titles.length,
    async importCopy() {
      const assets = media.map(blob => ({ id: newId('asset'), blob, name: timeline.name, createdAt: Date.now() }));
      const bind = (clip: Clip) => ({ ...clip, assetId: assets[Number(clip.assetId)]!.id });
      const edit: Edit = { ...timeline, id: newId('edit'), name: 'Remix of ' + (timeline.name || 'Untitled edit'),
        updatedAt: Date.now(), clips: timeline.clips.map(bind), sounds: timeline.sounds.map(bind),
        moments: timeline.moments?.map(m => m.render ? { ...m, render: { ...m.render, assetId: assets[Number(m.render.assetId)]!.id } } : m) };
      await writeBundle('edits', edit, assets);
      edits.items.set(list => [edit, ...list]);
      return edit;
    }
  };
}
