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

export function recordFromItem(i: Item, crate?: Crate, podcasts = false): DigRecord | null {
  const d = i.data[0];
  if (!d || (!podcasts && (PODCAST.test(d.title) || PODCAST.test(d.nasa_id)))) return null;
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

/** What a photograph might be filed under: mission names and proper words, not the business of recording. */
export const pictureWords = (title: string): string[] =>
  title.replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter((w) => w.length > 1 && !/^(audio|sound|sounds|recording|raw|the|of|and|from|at|in|on|for|with|part|tape|channel|highlights?|mp3|wav)$/i.test(w));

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

  async leads(record) {
    const words = pictureWords(record.title).slice(0, 3).join(' ');
    return words ? [{ label: `“${words}”`, q: words }] : [];
  },

  async follow(lead, _filters, { signal, random }) {
    return shuffle((await find(lead.q, 0, signal)).items.flatMap((i) => recordFromItem(i) ?? []), random);
  },

  open(url, { signal }) {
    const id = /^\/(?:details[/-]|audio\/)([^/]+?)(?:\.html)?(?:\/|$)/.exec(url.pathname)?.[1];
    if (!/^images(-assets)?\.nasa\.gov$/.test(url.hostname) || !id) return null;
    const p = new URLSearchParams({ nasa_id: decodeURIComponent(id), media_type: 'audio' });
    return getJson<{ collection: { items: Item[] } }>(WHO, `https://images-api.nasa.gov/search?${p}`, signal).then((r) => {
      const found = r.collection.items[0] && recordFromItem(r.collection.items[0], undefined, true);
      if (!found) throw new SourceError('unplayable', 'NASA has no recording at that address.');
      return found;
    });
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

  /** NASA keeps no pictures with its audio, but its photographs are in the same library. */
  async art(record, { signal }) {
    const words = pictureWords(record.title);
    for (const q of new Set([words.slice(0, 3).join(' '), words.slice(0, 1).join(' '), 'mission control'])) {
      if (!q) continue;
      const p = new URLSearchParams({ q, media_type: 'image', page_size: '12' });
      const r = await getJson<{ collection: { items: (Item & { links?: { href: string; width?: number; render?: string }[] })[] } }>(WHO, `https://images-api.nasa.gov/search?${p}`, signal);
      const found = r.collection.items.filter((i) => i.links?.length);
      if (!found.length) continue;
      // the same recording always gets the same photograph
      const i = found[[...record.id].reduce((a, c) => a + c.charCodeAt(0), 0) % found.length]!;
      const size = (l: { width?: number }): number => Math.abs((l.width ?? 400) - 1100);
      const urls = i.links!.filter((l) => /\.(jpe?g|png)$/i.test(l.href)).sort((a, b) => size(a) - size(b)).map((l) => assetUrl(l.href));
      if (urls.length) return { urls: urls.slice(0, 2), kind: 'related', caption: `NASA photograph: ${plainText(i.data[0]?.title ?? 'untitled').slice(0, 80)}`, page: `https://images.nasa.gov/details/${encodeURIComponent(i.data[0]!.nasa_id)}` };
    }
    return null;
  },
};
