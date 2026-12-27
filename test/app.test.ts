import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readZip } from '@slopfactory/core/export';
import { MemorySampleStore } from '@slopfactory/core/storage';
import { creditLine, cutFileName, wavTags } from '../src/app/credits.ts';
import { Digger, eligible, weightedPicks } from '../src/app/digger.ts';
import { crateZip } from '../src/app/exporter.ts';
import { Library } from '../src/app/library.ts';
import { defaultCut, repairCut } from '../src/audio/fragment.ts';
import { DEFAULT_FILTERS } from '../src/model/filters.ts';
import { licenceFromUrl } from '../src/model/licence.ts';
import type { DigRecord, Source } from '../src/model/types.ts';
import { SourceError } from '../src/sources/http.ts';
import { SOURCES } from '../src/sources/registry.ts';

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const rec = (id: string, over: Partial<DigRecord> = {}): DigRecord => ({ uid: `t:${id}`, source: 'archive', id, title: `Rec ${id}`, creator: 'Ann', date: '1908-01-02', category: 'field', licence: licenceFromUrl('https://creativecommons.org/licenses/by/4.0/'), pageUrl: `https://a/${id}`, track: 0, tracks: [{ name: 'x', url: 'https://a/x.mp3', format: 'mp3' }], ...over });

let n = 0;
const fake = (over: Partial<Source> = {}): Source => ({
  id: 'fake', label: 'Fake', code: 'F', homepage: '', blurb: '', access: '',
  crates: [{ id: 'c', label: 'Crate C', category: 'field', rights: 'reuse' }],
  ready: () => ({ ok: true }),
  search: async () => ({ records: [] }),
  dig: async () => Array.from({ length: 6 }, () => rec(String(n++), { source: 'fake' })),
  resolve: async (r) => ({ ...r, duration: 60 }),
  ...over,
});

describe('digging', () => {
  it('never turns up the same record twice, and remembers between visits', async () => {
    const s = store();
    const same = fake({ dig: async () => [rec('same', { source: 'fake' })] });
    expect((await new Digger([same], DEFAULT_FILTERS, Math.random, s).next()).crate).toBe('Crate C');
    await expect(new Digger([same], DEFAULT_FILTERS, Math.random, s).next()).rejects.toThrow(/found nothing/);
  });
  it('skips the unplayable and keeps going when an archive is down', async () => {
    const down = fake({ id: 'down', dig: async () => Promise.reject(new SourceError('busy', 'down')) });
    const patchy = fake({ resolve: async (r) => (Number(r.id) % 2 ? Promise.reject(new SourceError('unplayable', 'no')) : { ...r, duration: 60 }) });
    const d = new Digger([down, patchy], DEFAULT_FILTERS, Math.random, store());
    for (let i = 0; i < 5; i++) expect(Number((await d.next()).id) % 2).toBe(0);
  });
  it('reports the archive’s own reason when nothing comes back', async () => {
    const down = fake({ dig: async () => Promise.reject(new SourceError('busy', 'Archive is asleep')) });
    await expect(new Digger([down], DEFAULT_FILTERS, Math.random, store()).next()).rejects.toThrow('Archive is asleep');
  });
  it('honours length and rights', async () => {
    const d = new Digger([fake()], { ...DEFAULT_FILTERS, length: 'short' }, Math.random, store());
    await expect(d.next()).rejects.toThrow();
    const nd = fake({ dig: async () => [rec('nd1', { source: 'fake', licence: licenceFromUrl('') })] });
    await expect(new Digger([nd], DEFAULT_FILTERS, Math.random, store()).next()).rejects.toThrow();
  });
  it('lets what was queued but never heard come up again', async () => {
    const only = fake({ dig: async () => [rec('only', { source: 'fake' })] });
    const d = new Digger([only], DEFAULT_FILTERS, Math.random, store());
    await d.fill();
    d.setFilters({ ...DEFAULT_FILTERS });
    expect((await d.next()).id).toBe('only');
  });
  it('drops what was queued when filters change', async () => {
    const d = new Digger([fake()], DEFAULT_FILTERS, Math.random, store());
    await d.fill();
    expect(d.queue.length).toBeGreaterThan(0);
    d.setFilters({ ...DEFAULT_FILTERS, category: 'space' });
    expect(d.queue).toEqual([]);
    await expect(d.next()).rejects.toThrow(/No crate matches/);
  });
  it('only opens unlicensed crates when asked, and always has somewhere to go', () => {
    expect(eligible(SOURCES, DEFAULT_FILTERS).some((p) => p.crate.rights === 'any')).toBe(false);
    expect(eligible(SOURCES, { ...DEFAULT_FILTERS, rights: 'any' }).some((p) => p.crate.id === 'numbers')).toBe(true);
  });
  it('picks without repeats', () => expect(new Set(weightedPicks([1, 2, 3].map((id) => ({ id, weight: id })), 5, Math.random)).size).toBe(3));
});

describe('my crates', () => {
  const wav = new Uint8Array([1, 2, 3, 4]);
  const cut = (name = 'a.wav') => ({ name, settings: defaultCut(0, 1), offset: 0, length: 1 });
  it('survives a reload', async () => {
    const s = store();
    const lib = new Library(s, new MemorySampleStore());
    lib.create('Bells');
    await lib.keepCut(rec('1'), cut(), wav);
    const again = new Library(s, lib.samples);
    expect(again.crate.name).toBe('Bells');
    expect(again.crate.items[0]!.cuts[0]!.name).toBe('a.wav');
    expect(again.holds('t:1')).toBe(true);
  });
  it('starts afresh from damaged storage', () => {
    const s = store();
    s.setItem('crate-digger.library', '{nope');
    expect(new Library(s, new MemorySampleStore()).crate.name).toBe('Keepers');
  });
  it('deletes audio only when no cut uses it', async () => {
    const lib = new Library(store(), new MemorySampleStore());
    const a = await lib.keepCut(rec('1'), cut(), wav);
    const b = await lib.keepCut(rec('2'), cut(), wav);
    await lib.dropCut(lib.current, 't:1', a.id);
    expect(await lib.samples.has(b.sample)).toBe(true);
    await lib.drop(lib.current, 't:2');
    expect(await lib.samples.has(b.sample)).toBe(false);
  });
  it('moves a record with its cuts, merging', async () => {
    const lib = new Library(store(), new MemorySampleStore());
    const from = lib.current;
    await lib.keepCut(rec('1'), cut(), wav);
    const to = lib.create('Other').id;
    lib.keep(rec('1'));
    lib.move(from, 't:1', to);
    expect(lib.collections.map((c) => c.items.length)).toEqual([0, 1]);
    expect(lib.crate.items[0]!.cuts).toHaveLength(1);
  });
  it('does not list a cut whose audio could not be stored', async () => {
    const full = new MemorySampleStore();
    full.quotaBytes = 1;
    const lib = new Library(store(), full);
    await expect(lib.keepCut(rec('1'), cut(), wav)).rejects.toThrow(/full/);
    expect(lib.crate.items).toEqual([]);
  });
  it('exports a crate with credits', async () => {
    const lib = new Library(store(), new MemorySampleStore());
    await lib.keepCut(rec('1'), cut(), wav);
    await lib.keepCut(rec('2'), cut(), new Uint8Array([9]));
    const z = await crateZip(lib, lib.crate);
    const files = await readZip(z.bytes);
    expect(files.map((f) => f.name).sort()).toEqual(['CREDITS.txt', 'a-2.wav', 'a.wav', 'crate.json']);
    const credits = new TextDecoder().decode(files.find((f) => f.name === 'CREDITS.txt')!.data);
    expect(credits).toContain('“Rec 1” by Ann (1908), via Internet Archive. CC BY 4.0');
    expect(credits).toContain('File: a-2.wav');
  });
});

describe('credits', () => {
  it('says what was changed, as Creative Commons asks', () => {
    expect(creditLine(rec('1'), { ...defaultCut(), pitch: -5, reverse: true })).toMatch(/https:\/\/a\/1 Changes: excerpt, pitched -5 semitones, reversed, level adjusted\.$/);
  });
  it('names files by tempo, title, source and place', () => {
    expect(cutFileName(rec('1', { title: 'Bells of São Bento!' }), { ...defaultCut(5, 9), pitch: 12 }, 120, 60)).toBe('120bpm_bells-of-sao-bento_archive_2-05_up12.wav');
    expect(cutFileName(rec('x9', { title: '鐘' }), defaultCut(), 0)).toBe('x9_archive_0-00.wav');
  });
});

describe('housekeeping', () => {
  it('Good Bits files are byte for byte what vendor.json says', () => {
    const root = 'src/vendor/goodbits/';
    const v = JSON.parse(readFileSync(`${root}vendor.json`, 'utf8')) as { files: Record<string, string> };
    for (const [f, sum] of Object.entries(v.files)) expect(createHash('sha256').update(readFileSync(root + f)).digest('hex')).toBe(sum);
  });
  it('every text colour reads at 4.5:1 or better', () => {
    const css = readFileSync('src/ui/style.css', 'utf8');
    const col = (n: string): string => new RegExp(`--${n}: (#[0-9a-f]{6});`).exec(css)![1]!;
    const lum = (h: string): number => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (a: string, b: string): number => {
      const [x, y] = [lum(col(a)), lum(col(b))].sort((p, q) => q - p);
      return (x! + 0.05) / (y! + 0.05);
    };
    const pairs: [string, string][] = [['ink', 'paper'], ['dim', 'paper'], ['good', 'paper'], ['warn', 'paper'], ['activity', 'paper'], ['accent', 'paper']];
    for (const m of css.matchAll(/--((?:cat|k)-[a-z]+): #/g)) pairs.push(['paper', m[1]!]);
    for (const [a, b] of pairs) expect(ratio(a, b), `${a} on ${b}`).toBeGreaterThanOrEqual(4.5);
  });
});

describe('cuts made from stems', () => {
  const cut = { ...defaultCut(1, 2), stems: ['drums' as const] };
  it('say so in the file name and the credit', () => {
    expect(cutFileName(rec('9'), cut, 0, 92)).toMatch(/^92bpm_rec-9_drums_/);
    expect(cutFileName(rec('9'), { ...cut, stems: ['drums', 'bass', 'other'] }, 0)).toContain('no-vocals');
    expect(wavTags(rec('9'), cut, 0).comment).toContain('drums split out with Spleeter');
    expect(creditLine(rec('9'), defaultCut(1, 2))).not.toContain('Spleeter');
  });
  it('are remembered, and repaired when they make no sense', () => {
    expect(repairCut(cut, 10).stems).toEqual(['drums']);
    expect(repairCut({ ...cut, stems: ['kazoo'] as never }, 10)).not.toHaveProperty('stems');
  });
});
