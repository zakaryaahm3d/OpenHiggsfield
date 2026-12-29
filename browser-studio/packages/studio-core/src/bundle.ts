/** A project file with every picture and clip inside it. From asjad3's pull request 10 to imagine-art/OpenHiggsfield. */
import { FRAMINGS, type Project } from '@openhiggsfield/contracts';
import { purgeTrashed, writeBundle } from './database.ts';
import { asset, discardCachedAsset, projects, projectTrash } from './library.ts';
import { normalizeProject, takesOf } from './project.ts';
import { newId } from './store.ts';
import { SHARED_PICTURE_OR_CLIP } from './shared-media.ts';

// Only media fields are IDs. A title or note that matches an asset ID is ordinary text.
type Kind = 'image' | 'video';
function mapMedia(value: unknown, change: (id: string, kind: Kind) => string, key = '', depth = 0): unknown {
  if (depth > 64) throw Error('The project has too many nested sections.');
  if (key === 'imageId' || key === 'videoId' || key === 'guideId') {
    if (value === undefined) return;
    if (typeof value !== 'string' || !/^asset_[\w-]+$/.test(value)) throw Error('A media reference is invalid.');
    return change(value, key === 'videoId' ? 'video' : 'image');
  }
  if (Array.isArray(value)) return value.map(item => mapMedia(item, change, '', depth + 1));
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.entries(value).map(([field, item]) => [field, mapMedia(item, change, field, depth + 1)])
  );
  return value;
}
function references(project: Project) {
  const map = new Map<string, Kind>();
  mapMedia(project, (id, kind) => {
    if (map.has(id) && map.get(id) !== kind) throw Error('One file cannot be both an image and a video.');
    map.set(id, kind);
    return id;
  });
  return map;
}
export function assetIds(project: Project) { return [...references(project).keys()]; }
export async function deleteFilmForever(id: string) {
  const freed = await purgeTrashed(id, 'projectTrash', assetIds);
  projectTrash.items.set(items => items.filter(item => item.id !== id));
  freed.forEach(discardCachedAsset);
}

function checkProject(project: Project) {
  const [width, height] = project.aspect.split(':').map(Number);
  if (!/^\d{1,3}:\d{1,3}$/.test(project.aspect) || !width || !height || width / height > 4 || width / height < .25)
    throw Error('This film has an unsupported picture shape.');
  for (const records of [project.characters, project.shots]) {
    if (new Set(records.map(item => item.id)).size !== records.length)
      throw Error('This project contains duplicate character or shot identifiers.');
  }
  for (const shot of project.shots) {
    for (const take of takesOf(shot)) {
      if (!take || typeof take.id !== 'string' || typeof take.label !== 'string' ||
        typeof take.action !== 'string' || typeof take.move !== 'string' || !FRAMINGS.includes(take.framing) ||
        !Number.isFinite(take.durationSec) || take.durationSec < 1 || take.durationSec > 60 ||
        !Number.isFinite(take.speed) || take.speed < .25 || take.speed > 2)
        throw Error('This project contains an incomplete take.');
    }
  }
}
const allowed = new RegExp(`^(${SHARED_PICTURE_OR_CLIP})(;[^\\r\\n]*)?$`, 'i');
async function base64(blob: Blob) { const bytes = new Uint8Array(await blob.arrayBuffer()); let binary = ''; for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(binary); }
export async function exportBundle(project: Project): Promise<{ file: Blob; missing: number }> {
  const parts: string[] = []; let missing = 0;
  for (const id of assetIds(project)) { const blob = await asset(id); if (!blob) missing++; else parts.push(`${JSON.stringify(id)}:${JSON.stringify({ type: blob.type, data: await base64(blob) })}`); }
  // Built from pieces, so big clips are not copied into one giant string.
  return { file: new Blob([`{"format":"openhiggsfield","project":${JSON.stringify(project)},"assets":{`, ...parts.flatMap((p, i) => (i ? [',', p] : [p])), '}}'], { type: 'application/json' }), missing };
}
/** Parse and validate every reference before saving anything. A missing file
 * must never bind to another project in the recipient's browser. */
export async function readBundle(json: string, inspect?: (file: Blob) => Promise<void>) {
  let file: { format?: unknown; project?: unknown; assets?: Record<string, { type: string; data: string }> };
  try { file = JSON.parse(json); } catch { throw Error('That is not an OpenHiggsfield project file.'); }
  if (file?.format !== 'openhiggsfield') throw Error('That is not an OpenHiggsfield project file.');
  const project = normalizeProject(file.project);
  checkProject(project);
  const sources = new Map<string, Blob>();
  for (const [id, kind] of references(project)) {
    const row = file.assets?.[id];
    if (!row) throw Error('This project is missing a source file. Export it again with all media.');
    if (typeof row.type !== 'string' || !allowed.test(row.type)
      || !row.type.toLowerCase().startsWith(kind + '/')) throw Error('This file holds a kind of media that is not allowed.');
    const invalid = () => Error('A source file in this project is incomplete.');
    if (typeof row.data !== 'string' || !row.data) throw invalid();
    let blob: Blob;
    try {
      const text = atob(row.data);
      if (!text.length) throw invalid();
      const bytes = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
      blob = new Blob([bytes], { type: row.type });
    } catch { throw invalid(); }
    if (inspect) await inspect(blob);
    sources.set(id, blob);
  }
  return {
    title: project.title, shots: project.shots.length, files: sources.size, aspect: project.aspect,
    async importCopy(remix = false) {
      const media = Array.from(sources.values(), blob => ({ id: newId('asset'), blob, name: project.title, createdAt: Date.now() }));
      const names = new Map(Array.from(sources.keys(), (old, i) => [old, media[i]!.id]));
      const copy = normalizeProject(mapMedia(project, id => names.get(id)!));
      copy.id = newId('project');
      copy.updatedAt = Date.now();
      if (remix) copy.title = 'Remix of ' + (copy.title || 'Untitled');
      await writeBundle('projects', copy, media);
      projects.items.set(list => [copy, ...list]);
      return copy;
    },
  };
}
export async function importBundle(json: string, inspect?: (file: Blob) => Promise<void>): Promise<Project> {
  return (await readBundle(json, inspect)).importCopy();
}
