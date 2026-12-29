import { createStore, get, set } from 'idb-keyval';
import type { Shot } from '@openhiggsfield/contracts';
import type { Media } from '../../kit/media.ts';
import type { PictureHistory } from '../../kit/picture-history.ts';
import type { DraftSound } from './sound.tsx';
import { plan } from './plan.ts';
import { sharedDraft } from '../../kit/shared-draft.ts';

export interface StoryDraft {
  text: string; title: string; look: string; mode: string; count: number; aspect: string;
  shots: Shot[]; refs: Media[]; guideId: string;
  images: Record<string, Media>; previous: Record<string, Media>; sounds: Record<string, DraftSound>;
}

const demo = 'A paper boat floats down a canal. A child runs alongside it. The current pulls the boat under a bridge. It emerges into the sunlight.';
function legacy<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem('openhiggsfield.storyboard.' + key);
    return value === null ? fallback : JSON.parse(value) ?? fallback;
  } catch { return fallback; }
}
export function initialStory(animatic: boolean): StoryDraft {
  return {
    text:legacy('brief', demo), title:legacy('title','Paper boat'),
    look:legacy('look','Soft summer light, warm film grain'), mode:legacy('mode','auto'),
    count:legacy('count',4), aspect:legacy('aspect','16:9'),
    shots:legacy('frames', animatic ? plan(demo, false, 4) : []),
    refs:[], guideId:'', images:{}, previous:{}, sounds:{}
  };
}

let storage: ReturnType<typeof createStore> | undefined;
const store = () => storage ??= createStore('openhiggsfield-storyboard', 'drafts');
type StoryHistory = PictureHistory<StoryDraft>;
export const saveStory = (value: StoryDraft | StoryHistory) => set('current', value, store());
export function files(draft: StoryDraft) {
  return [...draft.refs, ...Object.values(draft.images), ...Object.values(draft.previous),
    ...Object.values(draft.sounds).map(track => track.file)];
}

export const historyFiles = (history: StoryHistory) =>
  new Set([...history.past, history.present, ...history.future].flatMap(files));

// IndexedDB preserves shared references across revisions. Capture every guide
// before replacing any URLs, then rebind each individual file just once.
function open(stored: StoryDraft | StoryHistory, currentOnly = false): StoryHistory {
  const history = 'present' in stored ? stored : { past: [], present: stored, future: [] };
  const saved = currentOnly ? { past: [], present: history.present, future: [] } : history;
  const guides = [saved.present, ...saved.past, ...saved.future].map(draft =>
    ({draft, guide: draft.refs.find(file => file.url === draft.guideId)}));
  const attached = historyFiles(saved);
  try {
    for (const file of attached) file.url = URL.createObjectURL(file.blob);
    for (const {draft, guide} of guides) draft.guideId = guide?.url ?? '';
    return saved;
  } catch (error) {
    for (const file of attached) URL.revokeObjectURL(file.url);
    throw error;
  }
}
/** The board, as several tabs may have it open. */
export const storyDraft = () => sharedDraft<StoryHistory>(store, 'openhiggsfield-storyboard', 'current', {
  read: saved => open(saved as StoryDraft | StoryHistory),
});
export async function readStoryHistory(currentOnly = false): Promise<StoryHistory | undefined> {
  const stored = await get<StoryDraft | StoryHistory>('current', store());
  return stored && open(stored, currentOnly);
}
export const readStory = async () => (await readStoryHistory(true))?.present;
