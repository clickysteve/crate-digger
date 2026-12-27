/**
 * Wikimedia Commons: the MediaWiki API with origin=*, and upload.wikimedia.org for audio (CORS and
 * Range both work). Everything there is freely licensed. Search is sometimes "too busy" for
 * anonymous callers, so digging falls back to listing known categories, which never is.
 */
import { guessCategory } from '../model/categories.ts';
import { licenceFromUrl, weighUploaderClaim } from '../model/licence.ts';
import { eraYears } from '../model/filters.ts';
import type { Art, Crate, DigRecord, Filters, Lead, Licence, Source, SourceContext, Track } from '../model/types.ts';
import { getJson, httpsUrl, keyWords, orAbort, pick, plainText, shuffle, SourceError } from './http.ts';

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
  { id: 'c-instruments', label: 'Instrument cabinet', category: 'instruments', weight: 1.5, rights: 'reuse', words: ['gamelan', 'gong', 'glockenspiel', 'kalimba', 'bell', 'zither', 'hurdy-gurdy', 'singing bowl', 'carillon', 'theremin'], fallback: ['Audio files of bells', 'Audio files of music boxes', 'Audio files of Hindustani music', 'Audio files of Carnatic music'] },
  { id: 'c-effects', label: 'Noises & mechanisms', category: 'effects', weight: 1.5, rights: 'reuse', words: ['engine sound', 'machine noise', 'typewriter', 'telephone tone', 'siren', 'clock ticking', 'steam', 'modem', 'printer'], fallback: ['Audio files of sound effects', 'Sound effects'] },
  { id: 'c-cylinders', label: 'Old discs & cylinders', category: 'shellac', rights: 'reuse', years: [1877, 1930], words: ['cylinder edison', 'gramophone 1908', 'phonograph 1912'], fallback: ['Phonograph cylinders', 'Audio files of 1908', 'Audio files of 1911', 'Audio files of 1913', 'Audio files of Filaret Kolessa phonograph cylinder collection'] },
  { id: 'c-folk', label: 'Traditional music', category: 'instruments', rights: 'reuse', words: ['folk song field', 'traditional music'], fallback: ['Audio files of traditional music', 'Audio files of folk music', 'Audio files of Samaveda', 'Audio files of Buddhist chants'] },
  { id: 'c-nature', label: 'Creatures & weather', category: 'field', rights: 'reuse', words: ['bird call', 'frog', 'thunder', 'cicada', 'whale', 'rain ambience', 'wolf howl'], fallback: ['Audio files of Aves', 'Audio files of Anura', 'Audio files of Cicadidae', 'Audio files of Chorthippus', 'Audio files of Canis lupus', 'Audio files of Megaptera novaeangliae', 'Audio files of Lemur catta'] },
  { id: 'c-radio', label: 'Signals', category: 'airwaves', rights: 'reuse', words: ['numbers station', 'morse', 'shortwave', 'interval signal', 'jamming radio'], fallback: ['Numbers stations', 'Audio files of Morse code', 'Audio files of amateur radio'] },
  { id: 'c-electronic', label: 'Electronic oddments', category: 'experimental', rights: 'reuse', words: ['synthesizer', 'electronic noise', 'granular', 'feedback sound'], fallback: ['Audio files of electronic music'] },
  { id: 'c-speeches', label: 'Speeches', category: 'voices', weight: 0.7, rights: 'reuse', words: ['speech 1920', 'speech 1940', 'address recording'], fallback: ['Audio files of speeches'] },
  { id: 'c-space', label: 'Space sounds', category: 'space', rights: 'reuse', words: ['apollo mission audio', 'voyager plasma', 'sonification', 'sputnik'], fallback: ['Audio files of STS-1 - Day 1'] },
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

/** The lead picture of a Wikipedia article, by title or by search. */
export async function articlePicture(which: { titles: string } | { search: string }, signal?: AbortSignal, wiki = 'en.wikipedia.org'): Promise<Art | null> {
  const q = new URLSearchParams({ action: 'query', format: 'json', origin: '*', redirects: '1', ...('titles' in which ? which : { generator: 'search', gsrsearch: which.search, gsrlimit: '5' }), prop: 'pageimages', piprop: 'thumbnail|name', pithumbsize: '1000', pilicense: 'free' });
  const page = Object.values((await getJson<Usage>('Wikipedia', `https://${wiki}/w/api.php?${q}`, signal)).query?.pages ?? {})
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .find((p) => p.thumbnail && p.pageimage && PHOTO.test(p.pageimage));
  return page ? { urls: [httpsUrl(page.thumbnail!.source)], kind: 'related', caption: `Picture from Wikipedia: ${page.title}`, page: filePage(page.pageimage!) } : null;
}

/** Encyclopedia articles only (not talk or user pages), English first. */
export const articles = (usage: { wiki: string; title: string; ns?: string | number }[]) =>
  usage.filter((u) => Number(u.ns) === 0 && /^[a-z-]+\.wikipedia\.org$/.test(u.wiki)).sort((a, b) => Number(b.wiki === 'en.wikipedia.org') - Number(a.wiki === 'en.wikipedia.org'));

interface Entry {
  globalusage?: { wiki: string; title: string; ns?: string | number }[];
  categories?: { title: string }[];
}
const entries = new Map<string, Promise<Entry>>();
/** Where a file is used and what it is filed under. */
function entry(id: string): Promise<Entry> {
  let e = entries.get(id);
  if (!e) {
    const p = new URLSearchParams({ action: 'query', format: 'json', origin: '*', pageids: id, prop: 'globalusage|categories', gulimit: '50', guprop: 'namespace', cllimit: '50', clshow: '!hidden' });
    e = getJson<Usage>(WHO, `${API}?${p}`).then((r) => Object.values(r.query?.pages ?? {})[0] ?? {});
    e.catch(() => entries.delete(id));
    entries.set(id, e);
    if (entries.size > 20) entries.delete(entries.keys().next().value!);
  }
  return e;
}

/** Audio filed under a category, from a random letter on: unlike searching, never "too busy". */
async function filed(category: string, { signal, random }: SourceContext, crate?: Crate): Promise<DigRecord[]> {
  const from = async (prefix: string): Promise<DigRecord[]> =>
    records(await call({ generator: 'categorymembers', gcmtitle: `Category:${category}`, gcmtype: 'file', gcmlimit: '50', gcmsort: 'sortkey', gcmstartsortkeyprefix: prefix }, signal), crate);
  const prefix = random() < 0.3 ? '' : String.fromCharCode(65 + Math.floor(random() * 20));
  let found = await from(prefix);
  // nothing after that letter, or only pictures: start from the top
  if (found.length < 3 && prefix) found = [...found, ...(await from(''))];
  return shuffle([...new Map(found.map((r) => [r.uid, r])).values()], random);
}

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

  async dig(crate, filters: Filters, ctx) {
    const { signal, random } = ctx;
    const c = CRATES.find((x) => x.id === crate.id)!;
    if (filters.era !== 'any') {
      // recordings are filed by year, which search cannot ask for
      const [from, to] = eraYears(filters.era);
      const [a, b] = [Math.max(from, 1900), Math.min(to, new Date().getFullYear())];
      const year = a + Math.floor(random() * (b - a + 1));
      return (await filed(`Audio files of ${year}`, ctx)).map((r) => ({ ...r, crate: `Filed under ${year}` }));
    }
    try {
      const r = await call({ generator: 'search', gsrnamespace: '6', gsrlimit: String(PAGE), gsrsort: 'random', gsrsearch: `filetype:audio ${pick(c.words, random)} ${NOT}` }, signal);
      const found = records(r, c);
      if (found.length || !c.fallback.length) return shuffle(found, random);
    } catch (e) {
      if (!(e instanceof SourceError) || e.code !== 'busy' || !c.fallback.length) throw e;
    }
    return filed(pick(c.fallback, random), ctx, c);
  },

  open(url, { signal }) {
    if (!/(^|\.)(wikimedia|wikipedia)\.org$/.test(url.hostname)) return null;
    // a file's page on any wiki, or the file itself, or the MP3 made from it
    const path = decodeURIComponent(url.pathname + url.hash);
    const name = /(?:^|\/)File:([^#]+)/.exec(path)?.[1] ?? /^\/wikipedia\/commons\/(?:transcoded\/)?\w\/\w\w\/([^/]+)/.exec(path)?.[1];
    if (!name) return null;
    return call({ titles: `File:${name}`, redirects: '1' }, signal).then((r) => {
      const found = records(r)[0];
      if (!found) throw new SourceError('unplayable', 'Commons has no sound file at that address.');
      return found;
    });
  },

  async resolve(record) {
    if (!record.tracks?.length) throw new SourceError('unplayable', 'This file cannot be played here.');
    return record;
  },

  async leads(record, { signal }) {
    const about = await orAbort(entry(record.id), signal);
    const out: Lead[] = (about.categories ?? [])
      .flatMap((c) => /^Category:Audio files of (.+)/.exec(c.title)?.[1] ?? [])
      .filter((c) => !/^\d{4}s? in |^(\d+(st|nd|rd|th))/.test(c))
      .slice(0, 4)
      .map((c) => ({ label: /^\d{4}$/.test(c) ? `From ${c}` : `“${c}”`, q: `category:Audio files of ${c}` }));
    if (record.creator !== 'Unknown' && record.creator.length < 60) out.push({ label: `By ${record.creator.slice(0, 40)}`, q: `search:"${record.creator.replace(/"/g, '')}"` });
    const words = keyWords(record.title);
    if (words) out.push({ label: `“${words}”`, q: `search:${words}` });
    return out;
  },

  async follow(lead, _filters, ctx) {
    const [, how, what] = /^(\w+):(.+)$/.exec(lead.q)!;
    if (how === 'category') return filed(what!, ctx);
    const ask = (): Promise<Response> => call({ generator: 'search', gsrnamespace: '6', gsrlimit: String(PAGE), gsrsearch: `filetype:audio ${what} ${NOT}` }, ctx.signal);
    const r = await ask().catch(async (e: unknown) => {
      if (!(e instanceof SourceError) || e.code !== 'busy') throw e;
      // it is usually only busy for a moment
      await new Promise((done) => setTimeout(done, 1500));
      return ask();
    });
    return shuffle(records(r), ctx.random);
  },

  /** Sounds have no cover here, but the article a sound illustrates usually has a picture of the same thing. */
  async art(record, { signal }): Promise<Art | null> {
    const about = await orAbort(entry(record.id), signal);
    const used = articles(about.globalusage ?? [])[0];
    if (used) {
      const lead = await articlePicture({ titles: used.title.replace(/_/g, ' ') }, signal, used.wiki);
      if (lead) return lead;
    }
    const subject = (about.categories ?? []).map((c) => c.title.replace(/^Category:/, '')).find((c) => !/^(audio|sounds?|files|recordings|\d|cc|pd|music of|songs|works|.*\b(audio|files|uploaded|missing|media)\b)/i.test(c));
    if (!subject) return null;
    // listing a category, unlike searching one, is never "too busy"
    const found = await photographs({ generator: 'categorymembers', gcmtitle: `Category:${subject}`, gcmtype: 'file', gcmlimit: '30' }, signal);
    return found ? { ...found, caption: `Picture from Commons: ${subject}` } : null;
  },
};
