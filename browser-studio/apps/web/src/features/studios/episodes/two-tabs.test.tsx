// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { createStore, get } from 'idb-keyval';
import { afterEach, expect, it, vi } from 'vitest';
import Episodes from './index.tsx';
import { episode, fromScript, loadSeries, saveSeries, inEpisode, inScene, changeScene, type Series } from './plan.ts';
import { render as make } from './render.ts';

afterEach(cleanup);
const open = async () => {
  const page = render(<Episodes studio="shorts"/>);
  const tab = within(page.container);
  await tab.findByLabelText('Series name');
  return tab;
};
const type = (tab: Awaited<ReturnType<typeof open>>, label: string, value: string) =>
  fireEvent.change(tab.getByLabelText(label), { target: { value } });

it('keeps what another tab added when this tab saves its next change', async () => {
  const first = await open();
  await waitFor(async () => expect(await loadSeries('shorts')).toBeTruthy());
  const second = await open();
  type(first, 'Series name', 'Harbour nights');
  await waitFor(async () => expect((await loadSeries('shorts'))?.title).toBe('Harbour nights'));
  // The second tab hears of it, or finds out when it saves. Either way the name survives.
  await new Promise(done => setTimeout(done, 100));
  type(second, 'Episode name', 'The last ferry');
  await waitFor(async () => expect((await loadSeries('shorts'))?.episodes[0]?.title).toBe('The last ferry'));
  expect((await loadSeries('shorts'))?.title).toBe('Harbour nights');
});

it('keeps the other tab open where it was and never writes its news back', async () => {
  await saveSeries('shorts', { title: 'Two parts', active: 0, tab: 'source', episodes: [episode('One'), episode('Two')] });
  const first = await open(), second = await open();
  fireEvent.change(second.getByLabelText('Episode or variant'), { target: { value: '1' } });
  await new Promise(done => setTimeout(done, 100));
  type(first, 'Series name', 'Renamed elsewhere');
  await waitFor(() => expect((second.getByLabelText('Series name') as HTMLInputElement).value).toBe('Renamed elsewhere'));
  expect((second.getByLabelText('Episode or variant') as HTMLSelectElement).value).toBe('1');
  const store = createStore('openhiggsfield-episodes', 'series');
  await new Promise(done => setTimeout(done, 100));
  const settled = await get('shorts.revision', store);
  await new Promise(done => setTimeout(done, 150));
  expect(await get('shorts.revision', store)).toEqual(settled);
});

it('adds a finished scene to the series as it is by then', async () => {
  let latest: Series = { title: 'Before', active: 0, tab: 'edit',
    episodes: [{ ...episode('One'), narration: { name: 'n', file: new Blob(['a']), seconds: 4 }, scenes: fromScript('First line.') }] };
  const started = latest.episodes[0]!;
  // Renamed, and the description rewritten, while the picture was being made.
  latest = { ...latest, title: 'Renamed meanwhile' };
  latest.episodes = [inScene(started, started.scenes[0]!.id, (ep, n) => changeScene(ep, n, { description: 'A new idea' }))];
  vi.stubGlobal('createImageBitmap', async () => ({ close() {} }));
  const scenes = await import('@openhiggsfield/scenes');
  vi.spyOn(scenes, 'scenePicture').mockResolvedValue(new Blob(['art']));
  const job = { models: [], route: 'studios/shorts/episodes', report: vi.fn(), signal: new AbortController().signal };
  await make(started, [0], job, change => { latest = inEpisode(latest, started.id, change); });
  expect(latest.title).toBe('Renamed meanwhile');
  expect(latest.episodes[0]!.scenes[0]).toMatchObject({ description: 'A new idea', picture: { key: expect.any(String) } });
  vi.unstubAllGlobals();
});
