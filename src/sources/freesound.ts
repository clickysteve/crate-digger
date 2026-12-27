/**
 * Freesound, two ways:
 *   with your own API token   Freesound's API v2 directly: full search, tags, download counts
 *   without one               Openverse's public index of Freesound, which allows about ten
 *                             anonymous searches a day
 * Either way the audio is Freesound's high-quality MP3 preview, which its API publishes for this
 * (original files need a personal login, which a page without a server cannot do safely).
 */
import { guessCategory } from '../model/categories.ts';
import { licenceFromUrl } from '../model/licence.ts';
import { RARE } from '../model/filters.ts';
import type { Art, Crate, DigRecord, Filters, RightsFilter, Source } from '../model/types.ts';
import { getJson, httpsUrl, keyWords, pick, plainText, shuffle, SourceError } from './http.ts';

const WHO = 'Freesound';

interface FsCrate extends Crate {
  words: string[];
}
const CRATES: FsCrate[] = [
  { id: 'f-machines', label: 'Machines', category: 'effects', weight: 1.5, rights: 'reuse', words: ['old machine', 'loom', 'typewriter', 'dot matrix', 'film projector', 'elevator', 'pump', 'factory hum', 'relay', 'tape deck'] },
  { id: 'f-field', label: 'Places', category: 'field', rights: 'reuse', words: ['abandoned', 'hydrophone', 'contact microphone', 'cave', 'tunnel', 'ice', 'harbour', 'night insects', 'wind fence'] },
  { id: 'f-objects', label: 'Struck objects', category: 'instruments', weight: 1.5, rights: 'reuse', words: ['bowed metal', 'gong', 'prepared piano', 'kalimba', 'singing bowl', 'spring reverb', 'waterphone', 'broken piano', 'thumb piano'] },
  { id: 'f-radio', label: 'Interference', category: 'airwaves', rights: 'reuse', words: ['shortwave', 'radio static', 'electromagnetic', 'modem', 'numbers station'] },
  { id: 'f-texture', label: 'Textures', category: 'experimental', rights: 'reuse', words: ['drone', 'granular', 'feedback', 'tape loop', 'vinyl crackle', 'no input mixer'] },
];

export const TOKEN_KEY = 'crate-digger.freesound.token';
export const getToken = (): string => {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
};
export const setToken = (t: string): void => (t.trim() ? localStorage.setItem(TOKEN_KEY, t.trim()) : localStorage.removeItem(TOKEN_KEY));

interface FsSound {
  id: number;
  name: string;
  username: string;
  license: string;
  duration: number;
  created?: string;
  description?: string;
  tags?: string[];
  num_downloads?: number;
  url: string;
  previews: Record<string, string>;
}

export function recordFromSound(s: FsSound, crate?: Crate): DigRecord {
  return {
    uid: `freesound:${s.id}`,
    source: 'freesound',
    id: String(s.id),
    title: plainText(s.name),
    creator: s.username,
    ...(s.created ? { date: s.created.slice(0, 10) } : {}),
    description: plainText(s.description ?? '').slice(0, 600),
    category: crate?.category ?? guessCategory(`${s.name} ${(s.tags ?? []).join(' ')}`, 'effects'),
    licence: licenceFromUrl(s.license),
    pageUrl: httpsUrl(s.url),
    duration: s.duration,
    ...(s.num_downloads !== undefined ? { plays: s.num_downloads } : {}),
    tracks: [{ name: plainText(s.name), url: httpsUrl(s.previews['preview-hq-mp3'] ?? ''), format: 'mp3', duration: s.duration }],
    track: 0,
  };
}

interface OvAudio {
  id: string;
  title: string;
  creator: string;
  license_url: string;
  duration?: number;
  foreign_landing_url: string;
  url: string;
  filesize?: number;
  tags?: { name: string }[] | null;
}

export function recordFromOpenverse(a: OvAudio, crate?: Crate): DigRecord {
  const id = /sounds\/(\d+)/.exec(a.foreign_landing_url)?.[1] ?? a.id;
  const duration = a.duration ? a.duration / 1000 : undefined;
  return {
    uid: `freesound:${id}`,
    source: 'freesound',
    id,
    title: plainText(a.title ?? 'Untitled'),
    creator: a.creator || 'Unknown',
    category: crate?.category ?? guessCategory(`${a.title} ${(a.tags ?? []).map((t) => t.name).join(' ')}`, 'effects'),
    licence: licenceFromUrl(a.license_url),
    pageUrl: httpsUrl(a.foreign_landing_url),
    ...(duration ? { duration } : {}),
    tracks: [{ name: plainText(a.title ?? 'Untitled'), url: httpsUrl(a.url), format: 'mp3', ...(duration ? { duration } : {}), ...(a.filesize ? { bytes: a.filesize } : {}) }],
    track: 0,
  };
}

/** Openverse answers are kept for the visit: ten searches a day are too few to repeat one. */
const kept = new Map<string, { records: DigRecord[]; total: number; more: boolean }>();
let spent = false;

const OV_LICENCES: Record<RightsFilter, string> = { reuse: 'cc0,pdm,by,by-sa', some: 'cc0,pdm,by,by-sa,by-nc,by-nc-sa,sampling+', any: '' };

async function find(words: string, filters: Filters, page: number, crate: Crate | undefined, sort: string, signal?: AbortSignal, user?: string) {
  const token = getToken();
  if (token) {
    const p = new URLSearchParams({ query: words, page: String(page + 1), page_size: '24', sort, fields: 'id,name,username,license,duration,created,description,tags,num_downloads,url,previews' });
    const only = user ? [`username:"${user.replace(/"/g, '')}"`] : [];
    if (filters.length === 'short') only.push('duration:[0.05 TO 30]');
    if (filters.length === 'medium') only.push('duration:[30 TO 300]');
    if (filters.length === 'long') only.push('duration:[300 TO *]');
    if (filters.heard === 'rare') only.push(`num_downloads:[0 TO ${RARE}]`);
    if (only.length) p.set('filter', only.join(' '));
    try {
      const r = await getJson<{ count: number; next: string | null; results: FsSound[] }>(WHO, `https://freesound.org/apiv2/search/text/?${p}`, signal, { Authorization: `Token ${token}` });
      return { records: r.results.map((s) => recordFromSound(s, crate)), total: r.count, more: !!r.next };
    } catch (e) {
      if (e instanceof SourceError && e.code === 'auth') throw new SourceError('auth', 'Freesound did not accept your API token. Check it under SOURCES.');
      throw e;
    }
  }
  const p = new URLSearchParams({ q: words, source: 'freesound', page: String(page + 1), page_size: '20' });
  if (OV_LICENCES[filters.rights]) p.set('license', OV_LICENCES[filters.rights]);
  const key = p.toString();
  const had = kept.get(key);
  if (had) return { ...had, records: had.records.map((r) => (crate ? { ...r, category: crate.category } : r)) };
  try {
    const r = await getJson<{ result_count: number; page_count: number; results: OvAudio[] }>(WHO, `https://api.openverse.org/v1/audio/?${p}`, signal);
    const out = { records: r.results.map((a) => recordFromOpenverse(a, crate)), total: r.result_count, more: page + 1 < r.page_count };
    kept.set(key, out);
    return out;
  } catch (e) {
    if (e instanceof SourceError && (e.code === 'limit' || e.code === 'auth')) {
      spent = true;
      throw new SourceError('limit', 'Today’s free Freesound searches are used up. Add your own API token under SOURCES for as many as you like.');
    }
    throw e;
  }
}

/** False once the anonymous allowance is gone, so digging stops asking. */
/** Freesound draws every sound; the drawing sits beside the preview, under the same number. */
export function spectrumOf(previewUrl: string): string | undefined {
  const m = /^https:\/\/cdn\.freesound\.org\/previews\/(\d+\/\d+_\d+)-/.exec(previewUrl);
  return m ? `https://cdn.freesound.org/displays/${m[1]}_spec_L.jpg` : undefined;
}

export const freesoundCanDig = (): boolean => !!getToken() || !spent;

// the only date a sound has is when it was uploaded, and the site opened in 2005
for (const c of CRATES) c.years = [2005, 9999];

export const freesound: Source = {
  id: 'freesound',
  label: 'Freesound',
  code: 'FS',
  homepage: 'https://freesound.org/',
  blurb: 'Half a million sounds recorded by people who point microphones at things: looms, ice, relays, broken pianos.',
  access: 'Works without an account for about ten searches a day (through Openverse). With your own free API token there is no such limit. Audio is the high-quality MP3 preview; the original file is on the sound’s page.',
  crates: CRATES,
  ready: () => ({ ok: true }),
  counts: () => !!getToken(),

  async search(text, filters, page, { signal }) {
    const r = await find(text.trim(), filters, page, undefined, 'score', signal);
    return { records: r.records, total: r.total, ...(r.more ? { next: page + 1 } : {}) };
  },

  async dig(crate, filters, { signal, random }) {
    if (!freesoundCanDig()) return [];
    const c = CRATES.find((x) => x.id === crate.id)!;
    const page = getToken() ? Math.floor(random() * 3) : 0;
    const r = await find(pick(c.words, random), filters, page, c, pick(['downloads_asc', 'created_asc', 'created_desc', 'score'], random), signal);
    return shuffle(r.records, random);
  },

  async leads(record) {
    const words = keyWords(record.title);
    return [...(getToken() ? [{ label: `By ${record.creator}`, q: `user:${record.creator}` }] : []), ...(words ? [{ label: `“${words}”`, q: words }] : [])];
  },

  async follow(lead, filters, { signal, random }) {
    const user = /^user:(.+)/.exec(lead.q)?.[1];
    return shuffle((await find(user ? '' : lead.q, filters, 0, undefined, user ? 'downloads_asc' : 'score', signal, user)).records, random);
  },

  async art(record): Promise<Art | null> {
    const url = spectrumOf(record.tracks?.[0]?.url ?? '');
    return url ? { urls: [url], kind: 'spectrum', caption: 'Spectrogram of this recording', page: record.pageUrl } : null;
  },

  thumb: (record) => spectrumOf(record.tracks?.[0]?.url ?? '')?.replace('_L.', '_M.'),

  open(url, { signal }) {
    const id = /^\/(?:people\/[^/]+\/sounds|s)\/(\d+)/.exec(url.pathname)?.[1];
    if (!/(^|\.)freesound\.org$/.test(url.hostname) || !id) return null;
    const token = getToken();
    if (!token) return Promise.reject(new SourceError('auth', 'Freesound only opens links for people with an API token. Add yours under Sources; it is free.'));
    return getJson<FsSound>(WHO, `https://freesound.org/apiv2/sounds/${id}/`, signal, { Authorization: `Token ${token}` }).then((s) => recordFromSound(s));
  },

  async resolve(record) {
    if (!record.tracks?.[0]?.url) throw new SourceError('unplayable', 'This sound has no preview.');
    return record;
  },
};
