// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { STUDIOS } from '@openhiggsfield/catalog';
import GuidedMovie from './index.tsx';
import { guidedDraft, listDrafts, loadDraft, starter, storeDraft } from './draft.ts';

vi.mock('./timeline.ts', () => ({ illustration: async () => new Blob(['preview']) }));
vi.stubGlobal('URL', class extends URL {
  static override createObjectURL() { return 'blob:preview'; }
  static override revokeObjectURL() {}
});
afterEach(cleanup);
const studio = STUDIOS.find(s => s.id === 'musical')!;
const open = async (id: string) => {
  const page = render(<GuidedMovie studio={studio} query={new URLSearchParams({ draft: id })} url={false}/>);
  const tab = within(page.container);
  await tab.findByLabelText('Movie name');
  return tab;
};
type Tab = Awaited<ReturnType<typeof open>>;
const field = (tab: Tab, name: string) => tab.getByLabelText(name) as HTMLInputElement;

it('keeps what another tab wrote and leaves each tab on its own scene', async () => {
  const movie = starter(studio);
  await storeDraft(movie);
  const first = await open(movie.id), second = await open(movie.id);
  fireEvent.click(second.getByRole('button', { name: 'Scene 2' }));
  fireEvent.change(field(first, 'Movie name'), { target: { value: 'Card for Iona' } });
  await waitFor(() => expect(field(second, 'Movie name').value).toBe('Card for Iona'));
  expect(second.getByRole('button', { name: 'Scene 2' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.change(field(second, 'Scene caption'), { target: { value: 'Happy day' } });
  await waitFor(async () => expect((await loadDraft(movie.id, studio.id)).scenes[1]!.text).toBe('Happy day'));
  expect((await loadDraft(movie.id, studio.id)).name).toBe('Card for Iona');
  expect((await listDrafts(studio.id))[0]!.name).toBe('Card for Iona');
});

it('does not write over a copy saved while this tab heard nothing', async () => {
  const movie = starter(studio);
  await storeDraft(movie);
  const tab = await open(movie.id);
  // A save that sends no news, as from a tab whose message has not arrived yet.
  const other = guidedDraft(movie.id);
  await other.load();
  await other.save({ ...movie, name: 'Saved elsewhere' });
  fireEvent.change(field(tab, 'Movie name'), { target: { value: 'Typed here' } });
  await waitFor(() => expect(field(tab, 'Movie name').value).toBe('Saved elsewhere'));
  expect(tab.getByRole('alert').textContent).toMatch('Another tab saved a newer version');
  expect((await loadDraft(movie.id, studio.id)).name).toBe('Saved elsewhere');
});
