import { afterEach, describe, expect, it, vi } from 'vitest';
import { archive, recordFromDoc, safeTerms, tracksFromFiles } from '../src/sources/archive.ts';
import { commons, recordFromPage } from '../src/sources/commons.ts';
import { recordFromOpenverse, recordFromSound } from '../src/sources/freesound.ts';
import { httpsUrl, parseDuration, plainText } from '../src/sources/http.ts';
import { assetUrl, nasa, recordFromItem } from '../src/sources/nasa.ts';
import { SOURCES } from '../src/sources/registry.ts';
import { DEFAULT_FILTERS } from '../src/model/filters.ts';
import { CATEGORIES } from '../src/model/categories.ts';

afterEach(() => vi.unstubAllGlobals());
const answer = (...bodies: unknown[]) => {
  const f = vi.fn(async (_url: string) => new Response(JSON.stringify(bodies.length > 1 ? bodies.shift() : bodies[0])));
  vi.stubGlobal('fetch', f);
  return f;
};
const ctx = { random: () => 0.5 };

describe('every source', () => {
  it('has unique ids and crates with known categories', () => {
    expect(new Set(SOURCES.map((s) => s.id)).size).toBe(SOURCES.length);
    const crates = SOURCES.flatMap((s) => s.crates);
    expect(new Set(crates.map((c) => c.id)).size).toBe(crates.length);
    for (const c of crates) expect(CATEGORIES.some((x) => x.id === c.category)).toBe(true);
  });
  it('covers every divider with something reusable', () => {
    for (const c of CATEGORIES) expect(SOURCES.some((s) => s.crates.some((k) => k.category === c.id && k.rights !== 'any'))).toBe(true);
  });
});

describe('shared helpers', () => {
  it('strips markup and entities', () => expect(plainText('<a href="x" onclick="y">Tom &amp; Jerry</a><br>&#169; &lt;b&gt;')).toBe('Tom & Jerry © <b>'));
  it('reads durations', () => expect(['221', '03:41', '1:02:03', '', 'x', '0'].map(parseDuration)).toEqual([221, 221, 3723, undefined, undefined, undefined]));
  it('refuses links that are not web links', () => expect(['javascript:alert(1)', 'http://a.b/c', '//a.b/c', 'data:text/html,x'].map(httpsUrl)).toEqual(['', 'https://a.b/c', 'https://a.b/c', '']));
});

describe('Internet Archive', () => {
  it('reads a dated 78 as reusable, and an undated claim as one to check', () => {
    const d = { identifier: 'x', title: 'Bells', year: '1912', licenseurl: 'https://creativecommons.org/publicdomain/mark/1.0/', collection: ['78rpm'], downloads: 6 };
    expect(recordFromDoc(d)).toMatchObject({ uid: 'archive:x', category: 'shellac', plays: 6, licence: { rights: 'reuse' } });
    expect(recordFromDoc({ ...d, year: '1958' }).licence.rights).toBe('check');
    expect(recordFromDoc({ ...d, licenseurl: undefined }).licence.rights).toBe('audition');
  });
  it('takes the place from an Aporee title', () => {
    expect(recordFromDoc({ identifier: 'a', title: 'Calais, France - Casserolade', collection: ['radio-aporee-maps'], year: 2023 })).toMatchObject({ place: 'Calais, France', category: 'field' });
  });
  it('groups files into tracks, prefers MP3, offers lossless, skips private', () => {
    const t = tracksFromFiles('it em', [
      { name: 'b side#1.flac', format: 'Flac', length: '125', size: '16000', track: '2', title: 'B' },
      { name: 'b side#1.mp3', format: 'VBR MP3', length: '02:05', size: '3000', track: '2' },
      { name: 'b side#1_64kb.mp3', format: '64Kbps MP3', size: '900' },
      { name: 'a.mp3', format: 'VBR MP3', length: '60', size: '10', track: '1' },
      { name: 'secret.mp3', private: 'true' },
      { name: 'cover.jpg' },
    ]);
    expect(t.map((x) => x.name)).toEqual(['a', 'B']);
    expect(t[1]).toMatchObject({ url: 'https://archive.org/download/it%20em/b%20side%231.mp3', format: 'mp3', bytes: 3000, duration: 125, lossless: { format: 'flac', bytes: 16000 } });
  });
  it('keeps stray punctuation and operators out of the query', () => expect(safeTerms('"bells" AND (organ:* OR ‑x) -loud')).toBe('bells organ x loud'));
  it('asks only for reusable licences when told to', async () => {
    const f = answer({ response: { numFound: 1, docs: [] } });
    await archive.search('gong', DEFAULT_FILTERS, 0, ctx);
    expect(new URL(f.mock.calls[0]![0]).searchParams.get('q')).toMatch(/licenseurl:\*publicdomain\*/);
    await archive.search('gong', { ...DEFAULT_FILTERS, rights: 'any' }, 0, ctx);
    expect(new URL(f.mock.calls[1]![0]).searchParams.get('q')).not.toMatch(/licenseurl/);
  });
  it('digs again when the first guess was past the end of the crate', async () => {
    const f = answer({ response: { numFound: 30, docs: [] } }, { response: { numFound: 30, docs: [{ identifier: 'y' }] } });
    const got = await archive.dig(archive.crates[1]!, DEFAULT_FILTERS, ctx);
    expect(f).toHaveBeenCalledTimes(2);
    expect(got[0]!.uid).toBe('archive:y');
  });
  it('says so when nothing can be played', async () => {
    answer({ files: [{ name: 'a.zip' }] });
    await expect(archive.resolve(recordFromDoc({ identifier: 'z' }), ctx)).rejects.toMatchObject({ code: 'unplayable' });
  });
});

const page = (over: object = {}) => ({
  pageid: 7,
  title: 'File:School_bell.ogg',
  videoinfo: [{ url: 'https://upload.wikimedia.org/a/School_bell.ogg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:School_bell.ogg', size: 9, duration: 17.5, mime: 'application/ogg', derivatives: [{ src: 'https://upload.wikimedia.org/t/School_bell.ogg.mp3', type: 'audio/mpeg' }], extmetadata: { Artist: { value: '<a href="//x">Paga</a>' }, LicenseShortName: { value: 'CC BY-SA 4.0' }, LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' }, DateTimeOriginal: { value: '2021-01-19' } }, ...over }],
});

describe('Wikimedia Commons', () => {
  it('plays the MP3 transcode and reads the credit', () => {
    expect(recordFromPage(page())).toMatchObject({ title: 'School bell', creator: 'Paga', date: '2021-01-19', duration: 17.5, licence: { rights: 'reuse', label: 'CC BY-SA 4.0' }, tracks: [{ format: 'mp3' }] });
  });
  it('does not guess when the licence is missing', () => expect(recordFromPage(page({ extmetadata: {} }))!.licence.rights).toBe('check'));
  it('believes a public-domain tag only on good grounds', () => {
    const rights = (date: string, cats = '') => recordFromPage(page({ extmetadata: { LicenseShortName: { value: 'Public domain' }, License: { value: 'pd' }, DateTimeOriginal: { value: date }, Categories: { value: cats } } }))!.licence.rights;
    expect(rights('1908')).toBe('reuse');
    // a Chaliapin record of 1927: free in Russia and the EU, but not in the US until 2028
    expect(rights('1939-10-20', 'Feodor Chaliapin|PD Russia')).toBe('check');
    expect(rights('')).toBe('check');
    expect(rights('1974', 'Marches|PD US Government')).toBe('reuse');
    expect(rights('1969', 'PD US NASA')).toBe('reuse');
    expect(rights('2015', 'Bells|PD-self')).toBe('reuse');
    expect(rights('1950', 'PD US expired')).toBe('check');
  });
  it('skips files that are not audio', () => expect(recordFromPage(page({ mime: 'application/pdf' }))).toBeNull());
  it('falls back to a category when search is too busy', async () => {
    const f = answer({ error: { code: 'cirrussearch-too-busy-error', info: '' } }, { query: { pages: { 7: page() } } });
    const got = await commons.dig(commons.crates[0]!, DEFAULT_FILTERS, ctx);
    expect(got).toHaveLength(1);
    expect(f.mock.calls[1]![0]).toMatch(/categorymembers/);
  });
});

describe('Freesound and NASA', () => {
  it('gives a sound the same id by either route', () => {
    const a = recordFromSound({ id: 155460, name: 'low gong', username: 'h', license: 'http://creativecommons.org/publicdomain/zero/1.0/', duration: 23.5, url: 'https://freesound.org/people/h/sounds/155460/', previews: { 'preview-hq-mp3': 'https://cdn.freesound.org/p.mp3' } });
    const b = recordFromOpenverse({ id: 'uuid', title: 'low gong', creator: 'h', license_url: 'https://creativecommons.org/publicdomain/zero/1.0/', duration: 23500, foreign_landing_url: 'https://freesound.org/people/h/sounds/155460', url: 'https://cdn.freesound.org/p.mp3' });
    expect(a.uid).toBe('freesound:155460');
    expect(b.uid).toBe(a.uid);
    expect(b.duration).toBe(a.duration);
  });
  it('leaves out podcasts and fixes asset links', () => {
    expect(recordFromItem({ href: '', data: [{ nasa_id: 'Ep393_Crew-11', title: 'HWHAP Ep393 Crew-11' }] })).toBeNull();
    expect(recordFromItem({ href: '', data: [{ nasa_id: 'KSC-1', title: 'Launch pad' }] })?.category).toBe('space');
    expect(assetUrl('http://images-assets.nasa.gov/audio/A b/A b~orig.mp3')).toBe('https://images-assets.nasa.gov/audio/A%20b/A%20b~orig.mp3');
  });
});

describe('NASA’s patchy CORS', () => {
  const asset = { collection: { items: [{ href: 'http://images-assets.nasa.gov/audio/A/A~128k.mp3' }] } };
  const record = recordFromItem({ href: '', data: [{ nasa_id: 'A', title: 'Launch pad' }] })!;
  const serve = (audio: () => Response) => vi.stubGlobal('fetch', async (u: string) => (String(u).includes('images-api') ? Response.json(asset) : audio()));
  it('passes over a recording the browser is not allowed to read', async () => {
    serve(() => { throw new TypeError('Failed to fetch'); });
    await expect(nasa.resolve(record, { random: Math.random })).rejects.toMatchObject({ code: 'unplayable' });
  });
  it('learns the size of one it may', async () => {
    serve(() => new Response('x', { headers: { 'content-length': '4172269' } }));
    expect((await nasa.resolve(record, { random: Math.random })).tracks![0]).toMatchObject({ bytes: 4172269, format: 'mp3' });
  });
});
