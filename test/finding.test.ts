/** Filters, threads and the archives added with them. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { eligible } from '../src/app/digger.ts';
import { Sifter } from '../src/app/sifter.ts';
import type { Ready } from '../src/app/station.ts';
import { DEFAULT_FILTERS, matches, sounds } from '../src/model/filters.ts';
import { licenceFromUrl } from '../src/model/licence.ts';
import type { DigRecord } from '../src/model/types.ts';
import { archive, artFromFiles, recordFromDoc } from '../src/sources/archive.ts';
import { bbc, recordFromSound, species } from '../src/sources/bbc.ts';
import { commons } from '../src/sources/commons.ts';
import { keyWords } from '../src/sources/http.ts';
import { SOURCES } from '../src/sources/registry.ts';

afterEach(() => vi.unstubAllGlobals());
const rec = (id: string, over: Partial<DigRecord> = {}): DigRecord => ({ uid: `archive:${id}`, source: 'archive', id, title: id, creator: 'Ann', date: '1961', category: 'field', licence: licenceFromUrl('https://creativecommons.org/licenses/by/4.0/'), pageUrl: '', track: 0, ...over });
const ctx = { random: () => 0.5 };
const F = DEFAULT_FILTERS;

describe('filters', () => {
  it('by year leave out what has no date', () => {
    const f = { ...F, era: 'postwar' as const };
    expect(matches(rec('a'), f)).toBe(true);
    expect(matches(rec('a', { date: '1980-01-01' }), f)).toBe(false);
    const { date: _, ...undated } = rec('a');
    expect(matches(undated, f)).toBe(false);
  });
  it('by how often heard leave out what is not counted', () => {
    const f = { ...F, heard: 'rare' as const };
    expect([0, 50, 51, undefined].map((plays) => matches(rec('a', plays === undefined ? {} : { plays }), f))).toEqual([true, true, false, false]);
  });
  it('know a tempo from a kind', () => {
    const p = { kind: 'rhythm', bpm: 120 };
    expect([sounds('beat', p), sounds('mid', p), sounds('fast', p), sounds('hit', p), sounds('hit', { kind: 'hit' })]).toEqual([true, true, false, false, true]);
  });
  it('skip crates that cannot answer', () => {
    const ids = (f: Partial<typeof F>) => eligible(SOURCES, { ...F, ...f }).map((e) => e.crate.id);
    expect(ids({ era: 'early' })).toContain('early-78s');
    expect(ids({ era: 'early' })).not.toContain('aporee');
    expect(ids({}).some((i) => i.startsWith('b-'))).toBe(false);
    expect(ids({ rights: 'some' })).toContain('b-machines');
    expect(ids({ rights: 'some', sound: 'beat' })).not.toContain('b-machines');
    expect(new Set(eligible(SOURCES, { ...F, heard: 'rare' }).map((e) => e.source.id))).toEqual(new Set(['archive', 'zenodo']));
  });
});

describe('sifting', () => {
  const ready = (record: DigRecord, kind: string): Ready => ({ record, analysis: { passages: [{ kind, start: 0, end: 1, score: 1, label: '', bpm: 100 }], best: 0 } }) as unknown as Ready;
  const digger = () => { let n = 0; return { next: async () => rec(String(n++)) }; };
  it('passes over what does not have it, and what will not load', async () => {
    const s = new Sifter(digger(), async (r) => { if (r.id === '1') throw new Error('gone'); return ready(r, Number(r.id) >= 4 ? 'rhythm' : 'texture'); }, () => 0, 'beat');
    expect(Number((await s.next()).record.id)).toBeGreaterThanOrEqual(4);
  });
  it('gives up in the end, and says so', async () => {
    const s = new Sifter(digger(), async (r) => ready(r, 'texture'), () => 0, 'hit');
    await expect(s.next()).rejects.toThrow(/Listened to 2\d records/);
  });
  it('drops everything when the filter changes', async () => {
    const s = new Sifter(digger(), () => new Promise(() => {}), () => 0, 'hit');
    const n = s.next();
    s.reset('beat');
    await expect(n).rejects.toHaveProperty('name', 'AbortError');
  });
});

describe('Prelinger films', () => {
  it('are filed as films and taken at their word on rights', () => {
    const r = recordFromDoc({ identifier: 'x', title: 'Shopping', year: 1957, collection: ['prelinger'], licenseurl: 'http://creativecommons.org/licenses/publicdomain/' });
    expect(r).toMatchObject({ category: 'films', licence: { rights: 'reuse', label: 'Public domain' } });
    expect(r.licence.note).toMatch(/Prelinger/);
  });
});

it('a film shows its fullest still, not a black one or the moving GIF', () => {
  const still = (n: number, size: number) => ({ name: `film.thumbs/film_00000${n}.jpg`, format: 'Thumbnail', source: 'derivative', size: String(size) });
  const files = [{ name: 'film.gif', format: 'Animated GIF', source: 'derivative', size: '150000' }, still(1, 900), still(2, 3000), still(3, 6500), still(4, 2000)];
  expect(artFromFiles('film', files, 'film.mp3')!.urls[0]).toContain('film_000003.jpg');
});

describe('Internet Archive threads', () => {
  it('lead to the same place, hand and subject', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ metadata: { creator: 'Ann Lee', latitude: '51.5', longitude: '-0.1', collection: ['radio-aporee-maps'], subject: ['foghorn', 'field recording'] }, files: [] }))));
    const l = await archive.leads!(rec('threads', { date: '1961' }), ctx);
    expect(l.map((x) => x.label)).toEqual(['Recorded nearby', 'By Ann Lee', '“foghorn”', 'From 1961']);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ metadata: {}, files: [] }))));
    const { date: _, ...bare } = rec('bare', { title: 'Sunbeam Bread #6' });
    expect(await archive.leads!(bare, ctx)).toEqual([{ label: '“Sunbeam Bread”', q: 'title:(Sunbeam OR Bread)' }]);
    // an unquoted minus is an error there
    expect(l[0]!.q).toMatch(/longitude:\["-0\.\d+" TO "0\.\d+"\]/);
  });
});

describe('BBC', () => {
  const s = { id: 'NHU05104088', description: 'Nestling bill-snapping.', duration: 19786.667, recordedDate: '1960-05-31T23:00:00.000Z', source: 'natural_history_unit', additionalMetadata: { locationText: 'Northumberland, UK', recordist: '', bandDescription: 'TAWNY OWL (STRIX ALUCO)' } };
  it('reads a sound, with its animal, its day and its terms', () => {
    expect(recordFromSound(s)).toMatchObject({ title: 'Tawny owl: Nestling bill-snapping', date: '1960-06-01', place: 'Northumberland, UK', category: 'field', licence: { rights: 'noncommercial' }, tracks: [{ url: 'https://sound-effects-media.bbcrewind.co.uk/mp3/NHU05104088.mp3' }] });
    expect(recordFromSound({ ...s, recordedDate: 'unknown' })).not.toHaveProperty('date');
    expect(species('COASTAL FOREST')).toBeNull();
  });
  it('is marked as not to be analysed', () => expect(bbc.noAnalysis).toBeTruthy());
});

describe('Commons', () => {
  const file = (id: number) => ({ pageid: id, title: `File:${id}.ogg`, videoinfo: [{ url: `https://u/${id}.ogg`, descriptionurl: 'https://c/x', mime: 'application/ogg', extmetadata: { LicenseUrl: { value: 'https://creativecommons.org/licenses/by/4.0/' } } }] });
  it('starts a category again from the top when nothing comes after the letter it picked', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { urls.push(u); return new Response(JSON.stringify(u.includes('startsortkeyprefix=&') || u.endsWith('startsortkeyprefix=') ? { query: { pages: { 1: file(1) } } } : {})); }));
    const got = await commons.dig(commons.crates[0]!, { ...F, era: 'early' }, ctx);
    expect(got).toHaveLength(1);
    expect(urls[0]).toMatch(/Audio\+files\+of\+19[012]\d/);
  });
});

it('finds the words worth searching for', () => expect([keyWords('Rusty_Gate 02.wav'), keyWords('sound of the recording'), keyWords('Кукушка в лесу')]).toEqual(['Rusty Gate', '', 'Кукушка лесу']));
