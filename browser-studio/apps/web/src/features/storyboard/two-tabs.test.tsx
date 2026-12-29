// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { createStore, get } from 'idb-keyval';
import { afterEach, expect, it } from 'vitest';
import Storyboard from './index.tsx';
import { readStory } from './draft.ts';

afterEach(cleanup);
const open = async () => {
  const page = render(<Storyboard path={["animatic"]} query={new URLSearchParams('mode=animatic')}/>);
  const tab = within(page.container);
  await tab.findByText('Draft saved here');
  return { tab, page };
};

it('keeps what another tab wrote when this tab saves its next change', async () => {
  const first = await open(), second = await open();
  const title = (tab: typeof first.tab) => tab.getByLabelText('Project title') as HTMLInputElement;
  fireEvent.change(title(first.tab), { target: { value: 'Harbour nights' } });
  await waitFor(async () => expect((await readStory())?.title).toBe('Harbour nights'));
  await waitFor(() => expect(title(second.tab).value).toBe('Harbour nights'));
  fireEvent.change(second.tab.getByLabelText('Look across all shots'), { target: { value: 'Cold blue dawn' } });
  await waitFor(async () => expect((await readStory())?.look).toBe('Cold blue dawn'));
  expect((await readStory())?.title).toBe('Harbour nights');
  // A copy that arrived from the other tab is not written back, so the two never answer each other.
  const store = createStore('openhiggsfield-storyboard', 'drafts');
  await new Promise(done => setTimeout(done, 100));
  const settled = await get('current.revision', store);
  await new Promise(done => setTimeout(done, 150));
  expect(await get('current.revision', store)).toEqual(settled);
});
