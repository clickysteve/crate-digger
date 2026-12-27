/** Stand-ins for the archives, so these tests touch no network and always dig up the same things. */
import type { Page, Route } from '@playwright/test';
import { encodeWav16 } from '@slopfactory/core/export';

const SR = 22050;
/** Eight seconds: a click track, a gap, then a held tone. Or the tone alone. */
export async function wav(beat = true): Promise<Buffer> {
  const x = Float32Array.from({ length: SR * 8 }, (_, i) => {
    const t = i / SR;
    if (!beat) return 0.25 * Math.sin(2 * Math.PI * 440 * t);
    if (t < 4) return Math.exp(-(t % 0.5) * 40) * Math.sin(2 * Math.PI * 180 * t) * 0.6;
    return t < 5 ? 0 : 0.25 * Math.sin(2 * Math.PI * 440 * t);
  });
  return Buffer.from(await encodeWav16([x], SR));
}

/** Silent MPEG-1 Layer III at 128 kb/s, 44.1 kHz: 417-byte frames. */
export function mp3(seconds: number): Buffer {
  const n = Math.round((seconds * 44100) / 1152);
  const b = Buffer.alloc(417 * n);
  for (let i = 0; i < n; i++) b.set([0xff, 0xfb, 0x90, 0x00], i * 417);
  return b;
}

export interface Item {
  id: string;
  title: string;
  licence?: string;
  /** seconds; over 0 serves an MP3 of that length instead of the WAV */
  long?: number;
  /** never answers */
  stuck?: boolean;
  date?: string;
  /** a held tone and no beat */
  tone?: boolean;
  creator?: string;
  /** has a cover, plain blue */
  cover?: boolean;
}

export const BY = 'https://creativecommons.org/licenses/by/4.0/';
export const PDM = 'https://creativecommons.org/publicdomain/mark/1.0/';
const CORS = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Range, Content-Length' };

export interface Log {
  ranges: string[];
  /** every search put to the Internet Archive */
  asked: string[];
}

export async function archives(page: Page, items: Item[], filters: Record<string, string> = { source: 'archive' }): Promise<Log> {
  const log: Log = { ranges: [], asked: [] };
  const audio = await wav();
  const tone = await wav(false);
  const mp3s = new Map(items.filter((i) => i.long).map((i) => [i.id, mp3(i.long!)]));
  const json = (r: Route, body: unknown) => r.fulfill({ json: body, headers: CORS });

  await page.addInitScript((f) => {
    if (!localStorage.getItem('crate-digger.filters')) localStorage.setItem('crate-digger.filters', JSON.stringify(f));
  }, filters);
  // anything not mocked below is refused, so a test can never reach a real archive
  await page.route(/^https:/, (r) => r.abort());
  await page.route('https://commons.wikimedia.org/**', (r) => json(r, { query: { pages: {} } }));
  await page.route('https://images-api.nasa.gov/**', (r) => json(r, { collection: { items: [], metadata: { total_hits: 0 } } }));
  await page.route('https://zenodo.org/api/**', (r) => json(r, { hits: { total: 0, hits: [] } }));
  await page.route('https://api.openverse.org/**', (r) => r.fulfill({ status: 429, json: {}, headers: CORS }));
  await page.route('https://en.wikipedia.org/**', (r) => json(r, { query: { pages: {} } }));
  await page.route('https://sound-effects-api.bbcrewind.co.uk/**', (r) =>
    r.request().method() === 'OPTIONS'
      ? r.fulfill({ status: 200, headers: { ...CORS, 'access-control-allow-headers': '*' } })
      : json(r, { total: 48, results: ['1', '2', '3'].map((n) => ({ id: `0702710${n}`, description: `Prison door ${n}, opened and shut. .`, duration: 8000, recordedDate: 'unknown', categories: [{ className: 'Machines' }], source: 'bbc_archive', additionalMetadata: { originalCategory: 'Doors: Prison' }, fileSizes: {} })) }),
  );
  await page.route('https://sound-effects-media.bbcrewind.co.uk/**', (r) => r.fulfill({ body: audio, headers: CORS }));
  await page.route('https://archive.org/advancedsearch.php**', (r) => {
    const q = new URL(r.request().url()).searchParams.get('q')!;
    log.asked.push(q);
    const by = /creator:"([^"]+)"/.exec(q)?.[1];
    const found = by ? items.filter((i) => (i.creator ?? 'Test Hand') === by) : items;
    return json(r, { response: { numFound: found.length, docs: found.map((i) => ({ identifier: i.id, title: i.title, creator: i.creator ?? 'Test Hand', date: i.date ?? '1999', collection: ['tests'], downloads: 3, ...(i.licence ? { licenseurl: i.licence } : {}) })) } });
  });
  await page.route('https://iiif.archive.org/**', (r) =>
    r.fulfill({ contentType: 'image/svg+xml', headers: CORS, body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="800" height="800" fill="#2050c0"/></svg>' }),
  );
  await page.route('https://archive.org/metadata/*', (r) => {
    const i = items.find((x) => r.request().url().endsWith(`/${x.id}`))!;
    const data = mp3s.get(i.id);
    return json(r, { metadata: { title: i.title, creator: i.creator ?? 'Test Hand', ...(i.licence ? { licenseurl: i.licence } : {}) }, files: [...(i.cover ? [{ name: 'cover.jpg', format: 'JPEG', source: 'original', size: '900' }] : []), data ? { name: 'side.mp3', length: String(i.long), size: String(data.length) } : { name: 'side.wav', length: '8', size: String(audio.length) }] });
  });
  await page.route('https://archive.org/download/**', async (r) => {
    const i = items.find((x) => r.request().url().includes(`/${x.id}/`))!;
    if (i.stuck) return;
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-headers': '*' } });
    const data = mp3s.get(i.id) ?? (i.tone ? tone : audio);
    const range = /bytes=(\d+)-(\d+)/.exec(r.request().headers().range ?? '');
    if (!range) return r.fulfill({ body: data, headers: CORS });
    log.ranges.push(range[0]);
    const [from, to] = [Number(range[1]), Math.min(Number(range[2]), data.length - 1)];
    return r.fulfill({ status: 206, body: data.subarray(from, to + 1), headers: { ...CORS, 'content-range': `bytes ${from}-${to}/${data.length}` } });
  });
  return log;
}
