// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { createStore } from 'idb-keyval';
import { afterEach, expect, it } from 'vitest';
import { sharedDraft } from './shared-draft.ts';
import { useSharedSave } from './shared-save.ts';

afterEach(cleanup);
const store = createStore('shared-save-test', 'drafts');
type Draft = { words: string };

it('shows another tab\'s save and does not write it back', async () => {
  const mine = sharedDraft<Draft>(() => store, 'shared-save-test', 'draft');
  const other = sharedDraft<Draft>(() => store, 'shared-save-test', 'draft');
  await mine.load();
  await other.load();
  // A tab sends news of its saves once it follows, as every open editor does.
  const stop = other.follow(() => {});
  const shown: Draft[] = [];
  const hook = renderHook(() => useSharedSave(mine, value => { shown.push(value); }, () => true));
  await other.save({ words: 'theirs' });
  await waitFor(() => expect(shown).toEqual([{ words: 'theirs' }]));
  // Saving what was received would move the revision on, and the other tab's next save would look stale.
  await hook.result.current(shown[0]!);
  expect(await other.save({ words: 'theirs again' })).toBe(true);
  stop();
});
