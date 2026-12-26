/**
 * Wikimedia Commons: the MediaWiki API with origin=*, and upload.wikimedia.org for audio (CORS and
 * Range both work). Everything there is freely licensed. Search is sometimes "too busy" for
 * anonymous callers, so digging falls back to listing known categories, which never is.
 */
import { guessCategory } from '../model/categories.ts';
import { licenceFromUrl, weighUploaderClaim } from '../model/licence.ts';
import type { Art, Crate, DigRecord, Licence, Source, Track } from '../model/types.ts';
import { getJson, httpsUrl, pick, plainText, shuffle, SourceError } from './http.ts';

const WHO = 'Wikimedia Commons';
const API = 'https://commons.wikimedia.org/w/api.php';
/** thousands of one-word pronunciation clips and read-aloud articles would swamp everything else */
const NOT = '-intitle:LL-Q -"Lingua Libre" -"Spoken Wikipedia" -pronunciation';

interface CommonsCrate extends Crate {
  words: string[];
  /** real categories with audio directly in them, for when search is busy */
  fallback: string[];
}

const CRATES: CommonsCrate[] = [
  { id: 'c-instruments', label: 'Instrument cabinet', category: 'instruments', weight: 1.5, rights: 'reuse', words: ['gamelan', 'gong', 'glockenspiel', 'kalimba', 'bell', 'zither', 'hurdy-gurdy', 'singing bowl', 'carillon', 'theremin'], fallback: ['Gamelan', 'Audio files of bells', 'Audio files of music boxes'] },
  { id: 'c-effects', label: 'Noises & mechanisms', category: 'effects', weight: 1.5, rights: 'reuse', words: ['engine sound', 'machine noise', 'typewriter', 'telephone tone', 'siren', 'clock ticking', 'steam', 'modem', 'printer'], fallback: ['Audio files of sound effects', 'Sound effects'] },
  { id: 'c-cylinders', label: 'Old discs & cylinders', category: 'shellac', rights: 'reuse', words: ['cylinder edison', 'gramophone 1908', 'phonograph 1912'], fallback: ['Phonograph cylinders', 'Edison Records'] },
  { id: 'c-folk', label: 'Traditional music', category: 'instruments', rights: 'reuse', words: ['folk song field', 'traditional music'], fallback: ['Audio files of traditional music', 'Audio files of folk music'] },
  { id: 'c-nature', label: 'Creatures & weather', category: 'field', rights: 'reuse', words: ['bird call', 'frog', 'thunder', 'cicada', 'whale', 'rain ambience', 'wolf howl'], fallback: [] },
  { id: 'c-radio', label: 'Signals', category: 'airwaves', rights: 'reuse', words: ['numbers station', 'morse', 'shortwave', 'interval signal', 'jamming radio'], fallback: ['Numbers stations'] },
  { id: 'c-electronic', label: 'Electronic oddments', category: 'experimental', rights: 'reuse', words: ['synthesizer', 'electronic noise', 'granular', 'feedback sound'], fallback: ['Audio files of electronic music'] },
  { id: 'c-speeches', label: 'Speeches', category: 'voices', weight: 0.7, rights: 'reuse', words: ['speech 1920', 'speech 1940', 'address recording'], fallback: ['Audio files of speeches'] },
  { id: 'c-space', label: 'Space sounds', category: 'space', rights: 'reuse', words: ['apollo mission audio', 'voyager plasma', 'sonification', 'sputnik'], fallback: [] },
];

interface Meta {
  value?: unknown;
}
interface Page {
  pageid: number;
  title: string;
  index?: number;
  videoinfo?: {
    url: string;
    descriptionurl: string;
    size?: number;
    duration?: number;
    mime?: string;
    derivatives?: { src: string; type?: string }[];
    extmetadata?: Record<string, Meta>;
  }[];
}
interface Response {
  error?: { code: string; info: string };
  continue?: { gsroffset?: number };
  query?: { pages?: Record<string, Page>; searchinfo?: { totalhits?: number } };
}

/** Grounds that settle it whatever the date: the maker gave it away, or the US government made it. */
const SETTLED = /\bPD[- ](self|author|user|US[- ]?Gov|US Government|NASA|(US |USGov[- ])(NASA|NPS|NOAA|FWS|Army|Navy|Marines?|Marine Corps|Air Force|Military|Federal))\b/i;

function commonsLicence(m: Record<string, Meta>, year?: number): Licence {
  const v = (k: string): string => plainText(String(m[k]?.value ?? ''));
  const url = httpsUrl(v('LicenseUrl'));
  const short = v('LicenseShortName');
  if (/creativecommons\.org/.test(url)) {
    const l = licenceFromUrl(url);
    if (l.label !== 'Other terms') return l;
  }
  if (/^(pd|cc0|public domain|no restrictions)/i.test(short) || v('License').startsWith('pd')) {
    const pd: Licence = { rights: 'reuse', label: 'Public domain', url: null, conditions: [], note: `Commons lists this as “${short || 'public domain'}”. See the file page for the grounds.` };
    // often free in one country and not another: a 1927 record can be out of copyright in Europe but not in the US
    return weighUploaderClaim(pd, { ownWork: /^cc0/i.test(short) || SETTLED.test(v('Categories')), ...(year ? { year } : {}) });
  }
  if (!short) return { rights: 'check', label: 'See file page', url: null, conditions: ['Read the terms on the file page'], note: 'Commons only accepts free licences, but this file does not state its licence in a readable way.' };
  return { rights: 'reuse', label: short, url: url || null, conditions: ['Credit the creator', 'Follow the licence on the file page'] };
}

const ext = (u: string): string => u.split('?')[0]!.toLowerCase().split('.').pop() ?? '';

export function recordFromPage(p: Page, crate?: Crate): DigRecord | null {
  const v = p.videoinfo?.[0];
  if (!v?.url || !/^(audio\/|application\/ogg)/.test(v.mime ?? '')) return null;
  const m = v.extmetadata ?? {};
  const get = (k: string): string => plainText(String(m[k]?.value ?? ''));
  const title = plainText(p.title.replace(/^File:/, '').replace(/\.[^.]+$/, '').replace(/_/g, ' '));
  const mp3 = v.derivatives?.find((d) => d.type === 'audio/mpeg' || ext(d.src) === 'mp3');
  const orig = { url: httpsUrl(v.url), format: ext(v.url), ...(v.size ? { bytes: v.size } : {}) };
  // the MP3 transcode decodes in every browser and can be entered anywhere; its size is not given
  const track: Track = mp3 && orig.format !== 'mp3'
    ? { name: title, url: httpsUrl(mp3.src), format: 'mp3', ...(['flac', 'wav'].includes(orig.format) ? { lossless: orig } : {}) }
    : { name: title, ...orig };
  if (v.duration) track.duration = v.duration;
  const date = /\d{4}(-\d{2}-\d{2})?/.exec(get('DateTimeOriginal'))?.[0];
  return {
    uid: `commons:${p.pageid}`,
    source: 'commons',
    id: String(p.pageid),
    title,
    creator: get('Artist') || 'Unknown',
    ...(date ? { date } : {}),
    description: get('ImageDescription').slice(0, 600),
    category: crate?.category ?? guessCategory(`${title} ${get('Categories')} ${get('ImageDescription')}`),
    licence: commonsLicence(m, date ? Number(date.slice(0, 4)) : undefined),
    pageUrl: httpsUrl(v.descriptionurl),
    ...(v.duration ? { duration: v.duration } : {}),
    tracks: [track],
    track: 0,
  };
}

async function call(params: Record<string, string>, signal?: AbortSignal): Promise<Response> {
  const p = new URLSearchParams({ action: 'query', format: 'json', origin: '*', prop: 'videoinfo', viprop: 'url|size|mime|derivatives|extmetadata', ...params });
  const r = await getJson<Response>(WHO, `${API}?${p}`, signal);
  if (r.error) throw new SourceError(/busy|maxlag|ratelimited/.test(r.error.code) ? 'busy' : 'failed', /busy/.test(r.error.code) ? `${WHO} search is too busy just now. Try again in a moment.` : `${WHO}: ${r.error.info}`);
  return r;
}

const records = (r: Response, crate?: Crate): DigRecord[] =>
  Object.values(r.query?.pages ?? {})
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .flatMap((p) => recordFromPage(p, crate) ?? []);

interface Usage {
  query?: {
    pages?: Record<string, { title: string; index?: number; globalusage?: { wiki: string; title: string; ns?: string | number }[]; categories?: { title: string }[]; thumbnail?: { source: string }; pageimage?: string; imageinfo?: { thumburl?: string; mime?: string }[] }>;
  };
}
const PHOTO = /\.(jpe?g|png|tiff?|webp|gif)$/i;
const filePage = (name: string): string => `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(name.replace(/ /g, '_'))}`;

async function photographs(from: Record<string, string>, signal?: AbortSignal): Promise<Art | null> {
  const q = new URLSearchParams({ action: 'query', format: 'json', origin: '*', ...from, prop: 'imageinfo', iiprop: 'url|mime', iiurlwidth: '1000' });
  const f = Object.values((await getJson<Usage>(WHO, `${API}?${q}`, signal)).query?.pages ?? {})
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .find((p) => p.imageinfo?.[0]?.thumburl && /^image\/(jpeg|tiff|webp)$/.test(p.imageinfo[0].mime ?? ''));
  if (!f) return null;
  const name = f.title.replace(/^File:/, '');
  return { urls: [httpsUrl(f.imageinfo![0]!.thumburl!)], kind: 'related', caption: name.replace(/\.\w+$/, '').replace(/_/g, ' '), page: filePage(name) };
}

/** The nearest photograph to a place, for recordings that know where they were made. */
export async function photoNear(lat: number, lon: number, signal?: AbortSignal): Promise<Art | null> {
  for (const [radius, where] of [['1000', 'Photograph taken nearby'], ['10000', 'Photograph from the area']] as const) {
    const a = await photographs({ generator: 'geosearch', ggsnamespace: '6', ggscoord: `${lat}|${lon}`, ggsradius: radius, ggslimit: '12', ggsprimary: 'all' }, signal);
    if (a) return { ...a, caption: `${where}: ${a.caption.slice(0, 90)}` };
  }
  return null;
}

/** Encyclopedia articles only (not talk or user pages), English first. */
export const articles = (usage: { wiki: string; title: string; ns?: string | number }[]) =>
  usage.filter((u) => Number(u.ns) === 0 && /^[a-z-]+\.wikipedia\.org$/.test(u.wiki)).sort((a, b) => Number(b.wiki === 'en.wikipedia.org') - Number(a.wiki === 'en.wikipedia.org'));

const PAGE = 20;

export const commons: Source = {
  id: 'commons',
  label: 'Wikimedia Commons',
  code: 'WMC',
  homepage: 'https://commons.wikimedia.org/wiki/Category:Audio_files',
  blurb: 'Museum instruments, animal calls, cylinders, machinery and anthems, uploaded one curiosity at a time.',
  access: 'Open API, no account. Only free licences are accepted there; most ask for credit, many for share-alike. Its search is sometimes too busy to answer.',
  crates: CRATES,
  ready: () => ({ ok: true }),

  async search(text, _filters, page, { signal }) {
    const words = text.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').trim();
    if (!words) return { records: [] };
    const r = await call({ generator: 'search', gsrnamespace: '6', gsrlimit: String(PAGE), gsroffset: String(page * PAGE), gsrinfo: 'totalhits', gsrsearch: `filetype:audio ${words} ${NOT}` }, signal);
    const total = r.query?.searchinfo?.totalhits;
    return { records: records(r), ...(total !== undefined ? { total } : {}), ...(r.continue?.gsroffset ? { next: page + 1 } : {}) };
  },

  async dig(crate, _filters, { signal, random }) {
    const c = CRATES.find((x) => x.id === crate.id)!;
    try {
      const r = await call({ generator: 'search', gsrnamespace: '6', gsrlimit: String(PAGE), gsrsort: 'random', gsrsearch: `filetype:audio ${pick(c.words, random)} ${NOT}` }, signal);
      const found = records(r, c);
      if (found.length || !c.fallback.length) return shuffle(found, random);
    } catch (e) {
      if (!(e instanceof SourceError) || e.code !== 'busy' || !c.fallback.length) throw e;
    }
    const r = await call(
      { generator: 'categorymembers', gcmtitle: `Category:${pick(c.fallback, random)}`, gcmtype: 'file', gcmlimit: '50', gcmsort: 'sortkey', gcmstartsortkeyprefix: random() < 0.3 ? '' : String.fromCharCode(65 + Math.floor(random() * 20)) },
      signal,
    );
    return shuffle(records(r, c), random);
  },

  async resolve(record) {
    if (!record.tracks?.length) throw new SourceError('unplayable', 'This file cannot be played here.');
    return record;
  },

  /** Sounds have no cover here, but the article a sound illustrates usually has a picture of the same thing. */
  async art(record, { signal }): Promise<Art | null> {
    const p = new URLSearchParams({ action: 'query', format: 'json', origin: '*', pageids: record.id, prop: 'globalusage|categories', gulimit: '50', guprop: 'namespace', cllimit: '50', clshow: '!hidden' });
    const about = Object.values((await getJson<Usage>(WHO, `${API}?${p}`, signal)).query?.pages ?? {})[0];
    const used = articles(about?.globalusage ?? [])[0];
    if (used) {
      const q = new URLSearchParams({ action: 'query', format: 'json', origin: '*', titles: used.title.replace(/_/g, ' '), prop: 'pageimages', piprop: 'thumbnail|name', pithumbsize: '1000', pilicense: 'free' });
      const page = Object.values((await getJson<Usage>('Wikipedia', `https://${used.wiki}/w/api.php?${q}`, signal)).query?.pages ?? {})[0];
      if (page?.thumbnail && page.pageimage && PHOTO.test(page.pageimage)) return { urls: [httpsUrl(page.thumbnail.source)], kind: 'related', caption: `Picture from Wikipedia: ${used.title.replace(/_/g, ' ')}`, page: filePage(page.pageimage) };
    }
    const subject = (about?.categories ?? []).map((c) => c.title.replace(/^Category:/, '')).find((c) => !/^(audio|sounds?|files|recordings|\d|cc|pd|music of|songs|works|.*\b(audio|files|uploaded|missing|media)\b)/i.test(c));
    if (!subject) return null;
    // listing a category, unlike searching one, is never "too busy"
    const found = await photographs({ generator: 'categorymembers', gcmtitle: `Category:${subject}`, gcmtype: 'file', gcmlimit: '30' }, signal);
    return found ? { ...found, caption: `Picture from Commons: ${subject}` } : null;
  },
};
