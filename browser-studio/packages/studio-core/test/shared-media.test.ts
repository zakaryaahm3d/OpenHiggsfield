import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { addClip, exportBundle, exportEditBundle, keep, newEdit, newProject, newShot, readBundle, readEditBundle } from '../src/index.ts';

// Every one of these can be picked or dropped into the studio, so a saved file must take it too.
const types = ['image/bmp', 'video/x-matroska', 'video/matroska', 'video/x-m4v', 'video/mov'];

it.each(types)('shares an edit that holds %s', async type => {
  const id = await keep(new Blob(['source'], { type }));
  const kind = type.startsWith('image/') ? 'image' as const : 'video' as const;
  const edit = addClip(newEdit('Mine'), { kind, name: 'Source', assetId: id, full: 3, length: 3 });
  const read = await readEditBundle(await exportEditBundle(edit));
  expect(read).toBeTruthy();
});

it('opens a film project that holds a bitmap guide', async () => {
  const id = await keep(new Blob(['pixels'], { type: 'image/bmp' }));
  const { file } = await exportBundle(newProject({ shots: [newShot({ imageId: id })] }));
  await expect(readBundle(await file.text())).resolves.toMatchObject({ files: 1 });
});

it('still refuses a drawing that can carry script', async () => {
  const id = await keep(new Blob(['<svg/>'], { type: 'image/svg+xml' }));
  const edit = addClip(newEdit('Mine'), { kind: 'image', name: 'Source', assetId: id, full: 3, length: 3 });
  await expect(exportEditBundle(edit)).rejects.toThrow('unsupported media type');
});
