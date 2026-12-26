/**
 * NASA's Image and Video Library: search, a file list per item, and CORS-readable MP3s. Most of
 * its audio is podcasts, which are left out; the good part is raw launch coverage: microphones
 * left running on the pad, the causeway and the countdown net.
 */
import { guessCategory } from '../model/categories.ts';
import type { Crate, DigRecord, Licence, Source, Track } from '../model/types.ts';
import { getJson, httpsUrl, pick, plainText, shuffle, sizeOf, SourceError } from './http.ts';

const WHO = 'NASA';

interface NasaCrate extends Crate {
  words: string[];
}
const CRATES: NasaCrate[] = [
  { id: 'n-launch', label: 'Launch microphones', category: 'space', weight: 1.2, rights: 'reuse', words: ['live launch coverage', 'launch pad', 'launch causeway', 'countdown', 'ambisonic'] },
];

const LICENCE: Licence = {
  rights: 'reuse',
  label: 'NASA media guidelines',
  url: 'https://www.nasa.gov/nasa-brand-center/images-and-media/',
  conditions: ['Credit NASA', 'Do not suggest NASA endorses you'],
  note: 'NASA material is generally not copyrighted, but recognisable people and third-party content keep their own rights.',
};

interface Item {
  href: string;
  data: { nasa_id: string; title: string; date_created?: string; description?: string; center?: string; keywords?: string[] }[];
}

const PODCAST = /podcast|HWHAP|HWAP|^Ep[\s_#.]*\d+|houston we have/i;

export function recordFromItem(i: Item, crate?: Crate): DigRecord | null {
  const d = i.data[0];
  if (!d || PODCAST.test(d.title) || PODCAST.test(d.nasa_id)) return null;
  return {
    uid: `nasa:${d.nasa_id}`,
    source: 'nasa',
    id: d.nasa_id,
    title: plainText(d.title),
    creator: d.center ? `NASA ${d.center}` : 'NASA',
    ...(d.date_created ? { date: d.date_created.slice(0, 10) } : {}),
    description: plainText(d.description ?? '').slice(0, 600),
    category: crate?.category ?? guessCategory(`${d.title} nasa`, 'space'),
    licence: { ...LICENCE, conditions: [...LICENCE.conditions] },
    pageUrl: `https://images.nasa.gov/details/${encodeURIComponent(d.nasa_id)}`,
    track: 0,
  };
}

/** Asset addresses come unescaped and as http. */
export const assetUrl = (u: string): string => encodeURI(decodeURI(httpsUrl(u))).replace(/#/g, '%23');

async function find(words: string, page: number, signal?: AbortSignal) {
  const p = new URLSearchParams({ q: words, media_type: 'audio', page: String(page + 1), page_size: '50' });
  const r = await getJson<{ collection: { items: Item[]; metadata: { total_hits: number }; links?: { rel: string }[] } }>(WHO, `https://images-api.nasa.gov/search?${p}`, signal);
  return r.collection;
}

export const nasa: Source = {
  id: 'nasa',
  label: 'NASA',
  code: 'NASA',
  homepage: 'https://images.nasa.gov/',
  blurb: 'Microphones left running on launch pads and causeways, and hours of countdown chatter.',
  access: 'Open API, no account. Generally free of copyright in the US; NASA asks for credit and no implied endorsement. Podcasts are filtered out.',
  crates: CRATES,
  ready: () => ({ ok: true }),

  async search(text, _filters, page, { signal }) {
    if (!text.trim()) return { records: [] };
    const c = await find(text.trim(), page, signal);
    return { records: c.items.flatMap((i) => recordFromItem(i) ?? []), ...(c.links?.some((l) => l.rel === 'next') ? { next: page + 1 } : {}) };
  },

  async dig(crate, _filters, { signal, random }) {
    const c = CRATES.find((x) => x.id === crate.id)!;
    const r = await find(pick(c.words, random), 0, signal);
    return shuffle(r.items.flatMap((i) => recordFromItem(i, c) ?? []), random);
  },

  async resolve(record, { signal }) {
    if (record.tracks?.length) return record;
    const asset = await getJson<{ collection: { items: { href: string }[] } }>(WHO, `https://images-api.nasa.gov/asset/${encodeURIComponent(record.id)}`, signal);
    const files = asset.collection.items.map((i) => i.href);
    const mp3 = files.find((f) => /~128k\.mp3$/i.test(f)) ?? files.find((f) => /\.mp3$/i.test(f));
    const other = files.find((f) => /~128k\.m4a$/i.test(f));
    const url = mp3 ?? other;
    if (!url) throw new SourceError('unplayable', 'NASA publishes no playable copy of this recording.');
    // NASA lets any site read its audio, but its CDN holds some copies cached without the header
    // that says so, and a browser refuses those. Find out now, not when it is on the deck.
    const bytes = await sizeOf(assetUrl(url), signal);
    if (bytes === null) throw new SourceError('unplayable', 'NASA’s audio server is not letting browsers read this one at the moment.');
    const track: Track = { name: record.title, url: assetUrl(url), format: mp3 ? 'mp3' : 'm4a', ...(bytes ? { bytes } : {}) };
    return { ...record, tracks: [track], track: 0 };
  },
};
