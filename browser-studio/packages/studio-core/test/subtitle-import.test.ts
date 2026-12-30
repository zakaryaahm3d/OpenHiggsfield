import { expect, it } from 'vitest';
import { parseCaptions, readSubtitles } from '../src/index.ts';

const srt = '1\r\n00:00:01,000 --> 00:00:02,500\r\nGrüße, café\r\n';
const utf16 = (text: string, big: boolean) => {
  const bytes = new DataView(new ArrayBuffer(2 + text.length * 2));
  bytes.setUint16(0, 0xfeff, !big);
  for (let i = 0; i < text.length; i++) bytes.setUint16(2 + i * 2, text.charCodeAt(i), !big);
  return new Blob([bytes.buffer]);
};

it.each([false, true])('reads UTF-16 subtitle files (big endian: %s)', async big => {
  expect(parseCaptions(await readSubtitles(utf16(srt, big))).map(c => c.text)).toEqual(['Grüße, café']);
});
it('reads UTF-8 with or without a byte order mark', async () => {
  for (const file of [new Blob([srt]), new Blob(['\uFEFF' + srt])]) expect(await readSubtitles(file)).toBe(srt);
});
it('asks for UTF-8 rather than showing broken letters', async () => {
  // "café" as Windows-1252 saves it.
  await expect(readSubtitles(new Blob([new Uint8Array([99, 97, 102, 0xe9])]))).rejects.toThrow('Save this file as UTF-8');
});
it('takes single-digit hours, leaves out empty cues and drops position tags', () => {
  const cues = parseCaptions('1\n0:00:01,000 --> 0:00:02,000\n{\\an8}Above\n\n2\n0:00:03,000 --> 0:00:04,000\n\n\n3\n0:00:05,000 --> 0:00:06,000\n<i></i>\n\n4\n1:00:00,000 --> 1:00:01,000\nUse {braces} freely');
  expect(cues.map(c => [c.start, c.text])).toEqual([[1, 'Above'], [3600, 'Use {braces} freely']]);
});
