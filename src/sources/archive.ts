/**
 * Internet Archive: advancedsearch.php for finding, /metadata for files, /download for audio.
 * All three send CORS headers and the audio honours Range, so no account or proxy is needed.
 *
 * Digging: the archive's own "random" sort is cached (the same query keeps giving the same
 * items), so a dig opens a random page of a random ordering instead, and favours the
 * least-downloaded end.
 */
import { guessCategory } from '../model/categories.ts';
import { licenceFromUrl, weighUploaderClaim } from '../model/licence.ts';
import type { Art, Crate, DigRecord, RightsFilter, Source, Track } from '../model/types.ts';
import { photoNear } from './commons.ts';
import { getJson, one, orAbort, parseDuration, pick, plainText, shuffle, SourceError } from './http.ts';

const WHO = 'Internet Archive';
const API = 'https://archive.org/advancedsearch.php';
const FIELDS = ['identifier', 'title', 'creator', 'date', 'year', 'description', 'licenseurl', 'subject', 'collection', 'downloads'];

const REUSE = '(licenseurl:*publicdomain* OR licenseurl:*licenses\\/by\\/* OR licenseurl:*licenses\\/by-sa\\/*)';
const SOME = '(licenseurl:*publicdomain* OR licenseurl:*licenses\\/by\\/* OR licenseurl:*licenses\\/by-sa\\/* OR licenseurl:*licenses\\/by-nc\\/* OR licenseurl:*licenses\\/by-nc-sa\\/*)';
const rightsQuery = (r: RightsFilter): string => (r === 'reuse' ? ` AND ${REUSE}` : r === 'some' ? ` AND ${SOME}` : '');

interface IaCrate extends Crate {
  q: string;
}

const CRATES: IaCrate[] = [
  // before 1926 the US copyright in the recording has run out, so the public-domain claims hold up
  { id: 'early-78s', label: '78s before 1926', category: 'shellac', weight: 2, rights: 'reuse', q: 'collection:78rpm AND year:[1890 TO 1925]' },
  { id: 'cylinders', label: 'Phonograph cylinders', category: 'shellac', rights: 'reuse', q: 'subject:("wax cylinder" OR cylinder OR phonograph) AND year:[1880 TO 1925]' },
  { id: 'later-78s', label: 'Unsorted 78s', category: 'shellac', rights: 'some', q: 'collection:78rpm' },
  { id: 'aporee', label: 'Radio Aporee sound map', category: 'field', weight: 3, rights: 'reuse', q: 'collection:radio-aporee-maps' },
  { id: 'fieldrec', label: 'Stray field recordings', category: 'field', rights: 'reuse', q: 'subject:("field recording" OR "field recordings" OR soundscape) AND NOT collection:radio-aporee-maps' },
  { id: 'shortwave', label: 'Shortwave logs', category: 'airwaves', weight: 1.5, rights: 'some', q: 'subject:(shortwave OR "ham radio" OR "utility station")' },
  { id: 'numbers', label: 'Numbers stations', category: 'airwaves', rights: 'any', q: 'subject:"numbers station"' },
  { id: 'oldradio', label: 'Old radio', category: 'airwaves', weight: 0.6, rights: 'some', q: 'collection:oldtimeradio' },
  { id: 'vlf', label: 'Natural radio', category: 'space', rights: 'some', q: 'subject:(vlf OR "natural radio" OR sferics OR sonification OR "radio astronomy")' },
  { id: 'missions', label: 'Mission tapes', category: 'space', rights: 'any', q: 'creator:NASA AND NOT title:podcast AND year:[1958 TO 1995]' },
  { id: 'sfx', label: 'Sound effects', category: 'effects', rights: 'some', q: '(title:"sound effects" OR subject:("sound effects" OR foley OR "found sound"))' },
  { id: 'audio-letters', label: 'Found tapes & audio letters', category: 'voices', rights: 'some', q: 'subject:("audio letter" OR "answering machine" OR dictaphone OR "home recording" OR "wire recording" OR "found tape" OR "flexi disc")' },
  { id: 'talk', label: 'Oral history & lectures', category: 'voices', rights: 'some', q: 'subject:("oral history" OR lecture OR speech OR "spoken word") AND year:[1900 TO 1985]' },
  { id: 'netlabels', label: 'Netlabels', category: 'experimental', weight: 2, rights: 'reuse', q: 'collection:netlabels' },
  { id: 'noise', label: 'Drone, noise & concrète', category: 'experimental', weight: 1.5, rights: 'reuse', q: 'collection:netlabels AND subject:(noise OR drone OR "musique concrete" OR electroacoustic OR "dark ambient" OR lowercase)' },
  { id: 'cassettes', label: 'Cassettes', category: 'experimental', rights: 'some', q: 'subject:(cassette OR "reel to reel" OR "4-track")' },
  { id: 'bent', label: 'Bent circuits & modulars', category: 'instruments', weight: 0.7, rights: 'reuse', q: 'subject:(theremin OR "circuit bent" OR "circuit bending" OR "modular synthesizer" OR "prepared piano")' },
  { id: 'bells', label: 'Bells & boxes', category: 'instruments', rights: 'some', q: 'subject:(bells OR carillon OR "music box" OR "barrel organ" OR "street organ" OR gamelan OR gong)' },
];

/** Different orderings reach different 10,000-item stretches of the same crate. */
const SORTS = ['downloads asc', 'downloads asc', 'week asc', 'addeddate desc', 'addeddate asc', 'titleSorter asc', 'titleSorter desc'];
const MAX_WINDOW = 10_000;

interface Doc {
  identifier: string;
  title?: string | string[];
  creator?: string | string[];
  date?: string;
  year?: string | number;
  description?: string | string[];
  licenseurl?: string | string[];
  subject?: string | string[];
  collection?: string | string[];
  downloads?: number;
}
interface SearchResponse {
  response?: { numFound: number; docs: Doc[] };
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);

/** Collections whose contributors upload their own recordings and choose the licence themselves. */
const OWN_WORK = ['radio-aporee-maps', 'netlabels'];

export function recordFromDoc(d: Doc, crate?: Crate): DigRecord {
  const collections = list(d.collection);
  const subjects = list(d.subject);
  const year = Number(one(d.year) || one(d.date).slice(0, 4)) || undefined;
  const title = plainText(one(d.title)) || d.identifier;
  const aporee = collections.includes('radio-aporee-maps');
  const place = aporee ? title.split(' - ')[0] : undefined;
  return {
    uid: `archive:${d.identifier}`,
    source: 'archive',
    id: d.identifier,
    title,
    creator: list(d.creator).map(plainText).join(', ') || 'Unknown',
    ...(year ? { date: one(d.date).slice(0, 10).replace(/-01-01$/, '') || String(year) } : {}),
    ...(place ? { place } : {}),
    description: plainText(list(d.description).join(' ')).slice(0, 600),
    category: crate?.category ?? guessCategory(`${collections.includes('78rpm') ? '78rpm ' : ''}${aporee ? 'field recording ' : ''}${title} ${subjects.join(' ')}`),
    licence: weighUploaderClaim(licenceFromUrl(one(d.licenseurl)), { ownWork: collections.some((c) => OWN_WORK.includes(c)), ...(year ? { year } : {}) }),
    pageUrl: `https://archive.org/details/${encodeURIComponent(d.identifier)}`,
    ...(typeof d.downloads === 'number' ? { plays: d.downloads } : {}),
    track: 0,
  };
}

async function query(q: string, page: number, rows: number, sort: string | null, signal?: AbortSignal) {
  const p = new URLSearchParams({ q: `mediatype:audio AND ${q}`, rows: String(rows), page: String(page), output: 'json' });
  for (const f of FIELDS) p.append('fl[]', f);
  if (sort) p.append('sort[]', sort);
  const r = await getJson<SearchResponse>(WHO, `${API}?${p}`, signal);
  if (!r.response) throw new SourceError('failed', `${WHO} did not understand that search.`);
  return r.response;
}

/** Words only: the archive's query language would otherwise trip over stray punctuation. */
export function safeTerms(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/(^|\s)[-']+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !/^(AND|OR|NOT|TO)$/.test(w))
    .join(' ');
}

interface IaFile {
  name: string;
  format?: string;
  length?: string;
  size?: string;
  title?: string;
  track?: string;
  source?: string;
  original?: string;
  private?: string;
}

const ext = (n: string): string => n.toLowerCase().split('.').pop() ?? '';
const stem = (n: string): string => n.replace(/\.[^.]+$/, '').replace(/_(vbr|64kb|128kb)$/i, '');
const PLAYABLE = ['mp3', 'ogg', 'oga', 'opus', 'm4a', 'flac', 'wav'];

export function tracksFromFiles(identifier: string, files: IaFile[]): Track[] {
  const url = (name: string) => `https://archive.org/download/${encodeURIComponent(identifier)}/${name.split('/').map(encodeURIComponent).join('/')}`;
  const groups = new Map<string, IaFile[]>();
  for (const f of files) {
    if (f.private === 'true' || !PLAYABLE.includes(ext(f.name)) || /_sample\.mp3$/i.test(f.name)) continue;
    const k = stem(f.name);
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  const rank = (f: IaFile): number => {
    const e = ext(f.name);
    // MP3 can be entered anywhere with a Range request; a 64 kb copy is the last resort among them
    if (e === 'mp3') return /64kb/i.test(f.name + (f.format ?? '')) ? 1 : 0;
    return 2 + PLAYABLE.indexOf(e);
  };
  const tracks: (Track & { no: number })[] = [];
  for (const [k, fs] of groups) {
    const best = [...fs].sort((a, b) => rank(a) - rank(b))[0]!;
    const hifi = fs.find((f) => ext(f.name) === 'flac' && !/24bit/i.test(f.format ?? '')) ?? fs.find((f) => ext(f.name) === 'flac') ?? fs.find((f) => ext(f.name) === 'wav');
    const duration = fs.map((f) => parseDuration(f.length)).find((x) => x !== undefined);
    const named = fs.find((f) => f.title)?.title;
    tracks.push({
      name: plainText(named ?? k.split('/').pop()!.replace(/_/g, ' ')),
      url: url(best.name),
      format: ext(best.name),
      ...(Number(best.size) ? { bytes: Number(best.size) } : {}),
      ...(duration ? { duration } : {}),
      ...(hifi && hifi !== best ? { lossless: { url: url(hifi.name), format: ext(hifi.name), ...(Number(hifi.size) ? { bytes: Number(hifi.size) } : {}) } } : {}),
      no: parseInt(fs.find((f) => f.track)?.track ?? '', 10) || 0,
    });
  }
  return tracks.sort((a, b) => a.no - b.no || a.name.localeCompare(b.name, undefined, { numeric: true })).map(({ no: _, ...t }) => t);
}

const PICTURE = ['jpg', 'jpeg', 'png', 'gif', 'webp'];

/** The cover, the label or a photograph if there is one, else the archive's spectrogram. */
export function artFromFiles(identifier: string, files: IaFile[], track = ''): Art | null {
  const pictures = files.filter((f) => f.private !== 'true' && PICTURE.includes(ext(f.name)) && !/(^|\/)__ia_thumb|_thumb\.\w+$/i.test(f.name));
  // the archive draws a waveform (PNG) and a spectrogram for every sound file
  const drawn = (f: IaFile): boolean => /spectrogram/i.test(f.name + (f.format ?? '')) || (f.source === 'derivative' && f.format === 'PNG');
  const mine = stem(track.split('/').pop() ?? '').toLowerCase();
  const score = (f: IaFile): number => {
    const n = f.name.toLowerCase();
    return (/cover|front|folder|label|sleeve|album|itemimage/.test(n) ? 4 : 0) - (/back|inlay|tray|booklet|inside/.test(n) ? 3 : 0) + (mine.length > 3 && n.split('/').pop()!.startsWith(mine) ? 6 : 0) - (/\.thumbs\//.test(n) ? 8 : 0);
  };
  const photos = pictures.filter((f) => !drawn(f)).map((f) => ({ f, s: score(f) })).sort((a, b) => b.s - a.s);
  const best = photos.filter((p) => p.s === photos[0]!.s);
  // frames of a video: the first is often black, so take one from further in
  const photo = best[best[0]?.f.name.includes('.thumbs/') ? Math.floor(best.length / 3) : 0]?.f;
  const spectra = pictures.filter((f) => /spectrogram/i.test(f.name + (f.format ?? '')));
  const spectrum = spectra.find((f) => mine && f.name.toLowerCase().includes(mine)) ?? spectra[0];
  const f = photo ?? spectrum;
  if (!f) return null;
  const path = f.name.split('/').map(encodeURIComponent).join('/');
  return {
    // the image service scales it down first; the file itself is the fallback, unless it is huge
    urls: [`https://iiif.archive.org/image/iiif/3/${encodeURIComponent(`${identifier}/${f.name}`)}/full/!1000,1000/0/default.jpg`, ...(Number(f.size) > 4e6 ? [] : [`https://archive.org/download/${encodeURIComponent(identifier)}/${path}`])],
    kind: photo ? 'own' : 'spectrum',
    caption: photo ? 'Picture kept with this recording' : 'Spectrogram of this recording',
    page: `https://archive.org/details/${encodeURIComponent(identifier)}`,
  };
}

interface Metadata {
  files?: IaFile[];
  metadata?: Record<string, unknown>;
}
/** The sound and the picture are both listed here, so one answer serves both. */
const described = new Map<string, Promise<Metadata>>();
function describe(id: string): Promise<Metadata> {
  let p = described.get(id);
  if (!p) {
    p = getJson<Metadata>(WHO, `https://archive.org/metadata/${encodeURIComponent(id)}`);
    p.catch(() => described.delete(id));
    described.set(id, p);
    if (described.size > 20) described.delete(described.keys().next().value!);
  }
  return p;
}

export const archive: Source = {
  id: 'archive',
  label: 'Internet Archive',
  code: 'IA',
  homepage: 'https://archive.org/details/audio',
  blurb: 'Hundreds of thousands of 78s, tapes, netlabel releases, radio logs and field recordings, including the Radio Aporee sound map. Most have been heard by almost nobody.',
  access: 'Open API, no account. Licences are chosen by whoever uploaded the item, so public-domain claims are checked against the date before they are believed.',
  crates: CRATES,
  ready: () => ({ ok: true }),

  async search(text, filters, page, { signal }) {
    const words = safeTerms(text);
    if (!words) return { records: [] };
    const q = `(title:(${words}) OR subject:(${words}) OR description:(${words}) OR creator:(${words}))${rightsQuery(filters.rights)}`;
    const rows = 24;
    const r = await query(q, page + 1, rows, null, signal);
    return { records: r.docs.map((d) => recordFromDoc(d)), total: r.numFound, ...((page + 1) * rows < Math.min(r.numFound, MAX_WINDOW) ? { next: page + 1 } : {}) };
  },

  async dig(crate, filters, { signal, random }) {
    const c = CRATES.find((x) => x.id === crate.id)!;
    const rows = 24;
    const q = `${c.q}${rightsQuery(filters.rights)}`;
    const sort = pick(SORTS, random);
    const size = sizes.get(q);
    // The first visit does not know how deep the crate is, so it guesses, then learns.
    const guess = 1 + Math.floor(random() * pages(size ?? 200, rows));
    let r = await query(q, guess, rows, sort, signal);
    sizes.set(q, r.numFound);
    if (!r.docs.length && r.numFound) r = await query(q, 1 + Math.floor(random() * pages(r.numFound, rows)), rows, sort, signal);
    return shuffle(r.docs, random).map((d) => recordFromDoc(d, c));
  },

  async resolve(record, { signal, random }) {
    const m = await orAbort(describe(record.id), signal);
    if (one(m.metadata?.['access-restricted-item']) === 'true') throw new SourceError('unplayable', 'This item is restricted at the Internet Archive.');
    const tracks = tracksFromFiles(record.id, m.files ?? []);
    if (!tracks.length) throw new SourceError('unplayable', 'This item has no audio that can be played here.');
    const track = record.tracks ? Math.min(record.track, tracks.length - 1) : Math.floor(random() * tracks.length);
    const duration = tracks[track]!.duration;
    return { ...record, tracks, track, ...(duration ? { duration } : {}) };
  },

  async art(record, { signal }) {
    const m = await orAbort(describe(record.id), signal);
    const kept = artFromFiles(record.id, m.files ?? [], decodeURIComponent(record.tracks?.[record.track]?.url ?? ''));
    if (kept?.kind === 'own') return kept;
    // the sound map says exactly where each recording was made
    const [lat, lon] = [Number(one(m.metadata?.latitude) || NaN), Number(one(m.metadata?.longitude) || NaN)];
    const place = lat || lon ? await photoNear(lat, lon, signal).catch(() => null) : null;
    return place ?? kept;
  },

  thumb: (record) => `https://archive.org/services/img/${encodeURIComponent(record.id)}`,
};

const sizes = new Map<string, number>();
const pages = (found: number, rows: number): number => Math.max(1, Math.floor(Math.min(found, MAX_WINDOW) / rows));
