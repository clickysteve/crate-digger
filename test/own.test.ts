import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemorySampleStore } from '@slopfactory/core/storage';
import { creditLine, recordingFileName } from '../src/app/credits.ts';
import { fetchRecording } from '../src/app/exporter.ts';
import { Library } from '../src/app/library.ts';
import { keepFile, recordFromFile } from '../src/sources/files.ts';
import { fetchAudio, useStore } from '../src/sources/local.ts';
import { asLink, recordFromLink } from '../src/sources/registry.ts';

const ctx = { random: Math.random };
const answer = (f: (url: string) => unknown) => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (u: string) => (asked.push(u), Response.json(f(u))));
  return asked;
};
afterEach(() => vi.unstubAllGlobals());

describe('opening a link', () => {
  it('knows a link from a search', () => {
    expect(asLink(' https://archive.org/details/x ')?.pathname).toBe('/details/x');
    expect(asLink('archive.org/details/x')?.hostname).toBe('archive.org');
    for (const words of ['foghorn', 'pump organ', 'and/or', 'what is https://x.org', '']) expect(asLink(words)).toBeNull();
  });
  it('opens an Internet Archive item, at the file it names', async () => {
    const files = ['a one', 'b two'].flatMap((n) => [{ name: `${n}.mp3`, length: '61', size: '9' }, { name: `${n}.flac`, length: '61', size: '99' }]);
    answer(() => ({ metadata: { title: 'Two sides', creator: 'Ann', licenseurl: 'https://creativecommons.org/licenses/by/4.0/' }, files }));
    expect(await recordFromLink('https://archive.org/details/pair', ctx)).toMatchObject({ uid: 'archive:pair', title: 'Two sides', track: 0, duration: 61, licence: { rights: 'reuse' } });
    for (const u of ['https://archive.org/details/pair/b%20two.mp3', 'https://www.archive.org/download/pair/b%20two.flac']) expect((await recordFromLink(u, ctx)).track).toBe(1);
  });
  it('says so when an item does not exist', async () => {
    answer(() => ({}));
    await expect(recordFromLink('https://archive.org/details/nothing-here', ctx)).rejects.toThrow(/nothing at that address/);
  });
  it('opens a Commons file from its page or its audio', async () => {
    const asked = answer(() => ({ query: { pages: { 5: { pageid: 5, title: 'File:Big Bell.ogg', videoinfo: [{ url: 'https://upload.wikimedia.org/a.ogg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Big_Bell.ogg', mime: 'application/ogg', duration: 3 }] } } } }));
    for (const u of ['https://commons.wikimedia.org/wiki/File:Big_Bell.ogg', 'https://en.wikipedia.org/wiki/Bell#/media/File:Big_Bell.ogg', 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Big_Bell.ogg', 'https://upload.wikimedia.org/wikipedia/commons/transcoded/a/ab/Big_Bell.ogg/Big_Bell.ogg.mp3']) {
      expect((await recordFromLink(u, ctx)).uid).toBe('commons:5');
      expect(asked.at(-1)).toContain('titles=File%3ABig_Bell.ogg');
    }
  });
  it('opens NASA and BBC sounds', async () => {
    answer((u) => (u.includes('nasa') ? { collection: { items: [{ href: '', data: [{ nasa_id: 'Ep1', title: 'Ep1 a podcast' }] }] } } : { total: 2, results: [{ id: 'other' }, { id: '0702', description: 'Door' }] }));
    expect((await recordFromLink('https://images.nasa.gov/details/Ep1', ctx)).uid).toBe('nasa:Ep1');
    expect((await recordFromLink('https://sound-effects.bbcrewind.co.uk/search?q=0702', ctx)).uid).toBe('bbc:0702');
  });
  it('explains what it cannot open', async () => {
    await expect(recordFromLink('https://example.org/x.mp3', ctx)).rejects.toThrow(/open the file/);
    await expect(recordFromLink('https://freesound.org/people/a/sounds/12/', ctx)).rejects.toThrow(/token/);
  });
});

describe('opening a file', () => {
  const file = (name = 'My_loop.wav', bytes = [1, 2, 3, 4, 5]) => new File([new Uint8Array(bytes)], name, { type: 'audio/wav' });
  const storage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };
  it('reads it here, in part or whole, and nowhere else', async () => {
    vi.stubGlobal('fetch', () => { throw new Error('nothing should be fetched'); });
    const r = await recordFromFile(file());
    expect(r).toMatchObject({ title: 'My loop', source: 'file', licence: { rights: 'check' } });
    const { url } = r.tracks![0]!;
    expect(new Uint8Array(await (await fetchAudio(url)).arrayBuffer())).toHaveLength(5);
    const part = await fetchAudio(url, { headers: { Range: 'bytes=1-2' } });
    expect([part.status, ...new Uint8Array(await part.arrayBuffer())]).toEqual([206, 2, 3]);
    expect(creditLine(r)).toBe('“My loop”, from a file opened on this computer. Rights not known.');
  });
  it('is the same record when opened again, and refuses what is not a sound', async () => {
    expect((await recordFromFile(file())).uid).toBe((await recordFromFile(file('renamed.wav'))).uid);
    await expect(recordFromFile(file('notes.txt'))).rejects.toThrow(/not a sound file/);
  });
  it('is stored when kept, and forgotten with the last crate it is in', async () => {
    const lib = new Library(storage(), new MemorySampleStore());
    useStore(lib.samples);
    const r = await recordFromFile(file('kept.wav', [9, 9, 9]));
    await keepFile(r, lib.samples);
    lib.keep(r);
    const first = lib.current;
    lib.create('Second');
    lib.keep(r);
    await lib.drop(first, r.uid);
    expect(await lib.samples.has(r.id)).toBe(true);
    await lib.drop(lib.current, r.uid);
    expect(await lib.samples.has(r.id)).toBe(false);
  });
});

it('saves a whole recording under a name that says where it is from', async () => {
  vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-length': '3' } }));
  const seen: number[] = [];
  expect((await fetchRecording({ url: 'https://a/x.flac', format: 'flac' }, (x) => seen.push(x))).size).toBe(3);
  expect(seen.at(-1)).toBe(1);
  const r = { source: 'archive', id: 'i', title: 'Bells', track: 1, tracks: [{ name: 'One' }, { name: 'Side Two' }] } as never;
  expect(recordingFileName(r, 'flac')).toBe('bells_side-two_archive.flac');
});
