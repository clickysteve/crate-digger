import { afterEach, describe, expect, it, vi } from 'vitest';
import { deal, seek, type Progress } from '../src/app/kindred.ts';
import { analyse } from '../src/audio/analyse.ts';
import { KINDS, looks, PATCH, SIZE, spectra } from '../src/audio/ear.ts';
import { boostOf, defaultCut } from '../src/audio/fragment.ts';
import type { Look } from '../src/audio/hearing.ts';
import { alike, bestPlace, heardIn, impression, sameTime } from '../src/audio/likeness.ts';
import { loadTrack, wavHead } from '../src/audio/loader.ts';
import names from '../src/audio/soundNames.json';
import type { DigRecord, Source } from '../src/model/types.ts';
import { licenceUrl, recordFromZenodo, zenodo } from '../src/sources/zenodo.ts';
import { samples } from '../src/sources/samples.ts';
import { recordFromLink } from '../src/sources/registry.ts';

const kind = (n: string): number => (names as string[]).indexOf(n);
/** a look at a made-up sound: a direction in the net's space, and a name */
const look = (axis: number, name: string, at = 0): Look => {
  const vec = new Float32Array(SIZE);
  vec[axis] = 20;
  const scores = new Float32Array(KINDS);
  scores[kind(name)] = 0.8;
  return { at, vec, scores };
};
afterEach(() => vi.unstubAllGlobals());

describe('listening', () => {
  it('spreads its looks, and takes a spectrum with the right peak', () => {
    expect(looks(100, 5)).toEqual([0]);
    expect(looks(PATCH * 40, 5)).toHaveLength(5);
    const x = Float32Array.from({ length: PATCH }, (_, i) => Math.sin((2 * Math.PI * 1000 * i) / 16000));
    const s = spectra(x, [0]).subarray(0, 257);
    expect(s.indexOf(Math.max(...s))).toBe(32);
  });
  it('tells like from unlike, and names what it hears', () => {
    const [bell, bell2, frog] = [look(1, 'Bell'), look(1, 'Bell'), look(2, 'Frog')].map((l) => impression([l]));
    expect(alike(bell!, bell2!)).toBeGreaterThan(0.99);
    expect(alike(bell!, frog!)).toBeLessThan(0.3);
    expect(heardIn(bell!)).toEqual(['bell']);
    expect(heardIn(impression([look(1, 'Music')]))).toEqual(['music']);
    expect(heardIn(impression([look(1, 'Silence')]))).toEqual([]);
  });
  it('counts half and double time as the same', () => {
    expect([sameTime(90, 90), sameTime(90, 180)]).toEqual([1, 1]);
    expect([sameTime(90, 120), sameTime(null, 90)]).toEqual([0, 0]);
  });
  it('lands on the good bit that sounds like it', () => {
    const p = (start: number) => ({ kind: 'texture' as const, start, end: start + 4, score: 0.5, label: '' });
    const L = [0, 1, 2, 3, 10, 11, 12].map((at) => look(at < 5 ? 2 : 1, 'Bell', at));
    expect(bestPlace({ like: impression([look(1, 'Bell')]), length: 2 }, L, [p(0), p(10)], 20)).toMatchObject({ start: 10, end: 14 });
  });
});

describe('more like this', () => {
  const rec = (id: string, o: Partial<DigRecord> = {}): DigRecord => ({ uid: `t:${id}`, source: 't', id, title: id, creator: '', category: 'effects', licence: { rights: 'reuse', label: '', url: null, conditions: [] }, pageUrl: '', track: 0, ...o });
  it('takes from each pile in turn', () => expect(deal([[1, 2, 3], [], [4]])).toEqual([1, 4, 2, 3]));
  it('asks for what it hears, and puts the nearest first whatever the archive said', async () => {
    const asked: string[] = [];
    const audition = rec('locked', { licence: { rights: 'audition', label: '', url: null, conditions: [] } });
    const source = { id: 't', label: 'T', crates: [], ready: () => ({ ok: true }), search: async (q: string) => (asked.push(q), { records: [rec('frog'), rec('bell'), rec('met'), rec('broken'), audition] }) } as unknown as Source;
    const banned = { ...source, id: 'b', noAnalysis: 'no', search: async () => { throw new Error('must not be asked'); } } as unknown as Source;
    const sound = (name: string) => ({ channels: [new Float32Array(10)], sampleRate: 10, duration: 1, name });
    let last: Progress | undefined;
    await seek(
      { record: rec('from'), audio: sound('bell'), start: 0, end: 1, bpm: null },
      {
        sources: [source, banned],
        rights: 'reuse',
        met: new Set(['t:met']),
        listen: async (a) => [look((a as never as { name: string }).name === 'bell' ? 1 : 2, 'Bell')],
        prepare: async (record) => {
          if (record.id === 'broken') throw new Error('gone');
          return { record, loaded: { audio: sound(record.id), offset: 5 }, mono: new Float32Array(0), analysis: { passages: [], best: -1 } } as never;
        },
      },
      new AbortController().signal,
      (p) => (last = p),
    );
    expect(asked).toEqual(['bell']);
    expect(last).toMatchObject({ done: true, tried: 3, sounds: ['bell'] });
    expect(last!.matches.map((m) => m.record.id)).toEqual(['bell']);
    expect(last!.matches[0]!.offset).toBe(5);
  });
});

it('does not take a speck in a dying note for a sound', () => {
  const SR = 22050;
  const x = Float32Array.from({ length: SR * 6 }, (_, i) => {
    const t = i / SR;
    return 0.05 * Math.exp(-t * 2) * Math.sin(2764 * t) + (t > 5 && t < 5.08 ? 0.012 * Math.sin(3000 * t) : 0);
  });
  expect(analyse([x], SR).passages.filter((p) => p.kind === 'hit' && p.start > 4)).toEqual([]);
});

it('plays the rest of a recording at the level its cut was brought up to', () => {
  const audio = { sampleRate: 10, channels: [Float32Array.from({ length: 40 }, (_, i) => (i < 20 ? 0.1 : 0.5))] };
  expect(boostOf(audio, defaultCut(0, 2))).toBeCloseTo(9.44, 1);
  expect(boostOf(audio, { ...defaultCut(0, 2), normalise: false })).toBe(1);
});

describe('long WAVs', () => {
  it('reads what the samples are, past other chunks', () => {
    const b = new Uint8Array(80);
    const d = new DataView(b.buffer);
    const put = (s: string, at: number): void => b.set([...s].map((c) => c.charCodeAt(0)), at);
    put('RIFF', 0); put('WAVE', 8); put('junk', 12); d.setUint32(16, 3, true);
    put('fmt ', 24); d.setUint32(28, 16, true); d.setUint16(32, 1, true); d.setUint16(34, 2, true); d.setUint32(36, 48000, true); d.setUint16(44, 6, true); d.setUint16(46, 24, true);
    put('data', 48);
    expect(wavHead(b)).toMatchObject({ data: 56, block: 6, rate: 48000 });
    expect(wavHead(new Uint8Array(80))).toBeNull();
  });
  it('fetches only the part asked for, on a whole sample', async () => {
    const head = new Uint8Array(44);
    const d = new DataView(head.buffer);
    'RIFF....WAVEfmt '.split('').forEach((c, i) => (head[i] = c.charCodeAt(0)));
    d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, 8000, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true);
    'data'.split('').forEach((c, i) => (head[36 + i] = c.charCodeAt(0)));
    const ranges: string[] = [];
    vi.stubGlobal('fetch', async (_: string, o: RequestInit) => {
      const r = (o.headers as Record<string, string>)['Range']!;
      ranges.push(r);
      const [a, b] = r.slice(6).split('-').map(Number) as [number, number];
      const out = new Uint8Array(b - a + 1);
      if (a === 0) out.set(head);
      return new Response(out, { status: 206 });
    });
    // decoding needs a browser; the ranges are what matters here
    await loadTrack({ name: '', url: 'https://x/a.wav', format: 'wav', bytes: 64_000_044 }, { offset: 1000.00001 }).catch(() => {});
    expect(ranges).toEqual(['bytes=0-131071', 'bytes=16000044-18880043']);
  });
});

describe('Zenodo', () => {
  const z = { id: 7, metadata: { title: 'Pond <i>life</i>', creators: [{ name: 'Haye, David' }], publication_date: '2021-06-14', license: { id: 'cc-by-4.0' }, keywords: ['pond'] }, files: [{ key: 'b_10.wav', size: 9e8, links: { self: 'https://zenodo.org/api/records/7/files/b_10.wav/content' } }, { key: 'b_2.wav', size: 9e6, links: { self: 'https://zenodo.org/api/records/7/files/b_2.wav/content' } }, { key: 'big.flac', size: 9e8, links: { self: 'x' } }, { key: 'a.pdf', size: 9e6, links: { self: 'x' } }] };
  it('reads a record', () => {
    expect(recordFromZenodo(z)).toMatchObject({ uid: 'zenodo:7', title: 'Pond life', creator: 'David Haye', licence: { rights: 'reuse', label: 'CC BY 4.0' }, tracks: [{ name: 'b 2' }, { name: 'b 10' }] });
    expect(recordFromZenodo({ ...z, files: [] })).toBeNull();
  });
  it('never calls a licence it does not know free', () => {
    const rights = (id?: string) => recordFromZenodo({ ...z, metadata: { ...z.metadata, ...(id ? { license: { id } } : { license: undefined as never }) } })!.licence.rights;
    expect([rights('cc-zero'), rights('cc-by-nc-4.0'), rights('cc-by-nc-nd-4.0'), rights('other-open'), rights()]).toEqual(['reuse', 'noncommercial', 'audition', 'audition', 'audition']);
    expect(licenceUrl('cc-by-sa-4.0')).toBe('https://creativecommons.org/licenses/by-sa/4.0/');
  });
  it('opens by link or DOI, and quotes what is searched for', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => (asked.push(u), Response.json(u.includes('?') ? { hits: { total: 1, hits: [z] } } : z)));
    expect((await recordFromLink('https://zenodo.org/records/7/files/b_10.wav?download=1', { random: Math.random })).track).toBe(1);
    expect((await recordFromLink('https://doi.org/10.5281/zenodo.7', { random: Math.random })).uid).toBe('zenodo:7');
    await zenodo.search('pond OR (ice', {} as never, 0, { random: Math.random });
    expect(new URL(asked.at(-1)!).searchParams.get('q')).toContain('"pond" AND "OR" AND "ice"');
  });
});

describe('the CC0 libraries', () => {
  const ctx = { random: Math.random };
  it('finds, digs and opens instruments, with addresses that can be fetched', async () => {
    const found = (await samples.search('tubular bells', {} as never, 0, ctx)).records;
    expect(found[0]).toMatchObject({ title: 'Tubular Bells 1', licence: { rights: 'reuse', label: 'CC0 1.0' } });
    for (const c of samples.crates) expect((await samples.dig(c, {} as never, ctx)).length).toBeGreaterThan(5);
    expect(found[0]!.tracks![0]!.url).toContain('chimes_A%233_ff_rr1.wav');
    expect((await recordFromLink(found[0]!.pageUrl, ctx)).uid).toBe(found[0]!.uid);
  });
});
