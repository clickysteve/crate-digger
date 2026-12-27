/**
 * BBC Sound Effects: 33,000 recordings from the BBC's effects library and Natural History Unit.
 * The search behind its website answers any site, and so does its MP3 server.
 *
 * Terms (the "Content Licence for RemArc", read December 2026): non-commercial, personal or research
 * use, with credit; no uploading the content elsewhere; and permission is needed for "text and data
 * mining, computer analysis" and AI. So nothing here is searched for good bits or split into stems.
 */
import { guessCategory } from '../model/categories.ts';
import type { Art, CategoryId, Crate, DigRecord, Lead, Licence, Source } from '../model/types.ts';
import { articlePicture } from './commons.ts';
import { getJson, keyWords, plainText, shuffle, SourceError } from './http.ts';

const WHO = 'The BBC';
const API = 'https://sound-effects-api.bbcrewind.co.uk/api/sfx/search';
const SITE = 'https://sound-effects.bbcrewind.co.uk';
const ROWS = 24;
/** the search will not look past its 10,000th answer */
const PAGES = Math.floor(10_000 / ROWS);

interface BbcCrate extends Crate {
  find: { query?: string; categories?: string[]; source?: string };
  /** about how many there are, for picking the first random page */
  about: number;
}
const CRATES: BbcCrate[] = [
  { id: 'b-machines', label: 'BBC machines', category: 'effects', weight: 1.5, rights: 'some', find: { categories: ['Machines'] }, about: 2900 },
  { id: 'b-transport', label: 'BBC transport', category: 'effects', rights: 'some', find: { categories: ['Transport'] }, about: 3900 },
  { id: 'b-wildlife', label: 'BBC Natural History Unit', category: 'field', weight: 1.5, rights: 'some', find: { source: 'natural_history_unit' }, about: 17000 },
  { id: 'b-crowds', label: 'BBC crowds & atmospheres', category: 'field', rights: 'some', find: { categories: ['Crowds'] }, about: 480 },
  { id: 'b-daily', label: 'BBC daily life', category: 'effects', rights: 'some', find: { categories: ['Daily Life'] }, about: 2000 },
  { id: 'b-clocks', label: 'BBC clocks', category: 'effects', weight: 0.6, rights: 'some', find: { categories: ['Clocks'] }, about: 700 },
  { id: 'b-bells', label: 'BBC bells', category: 'instruments', rights: 'some', find: { categories: ['Bells'] }, about: 260 },
  { id: 'b-electronics', label: 'BBC electronics', category: 'airwaves', rights: 'some', find: { categories: ['Electronics'] }, about: 590 },
];

const LICENCE: Licence = {
  rights: 'noncommercial',
  label: 'BBC RemArc licence',
  url: `${SITE}/licensing`,
  conditions: ['Credit the BBC', 'Personal, education or research use only', 'No commercial use'],
  note: 'The BBC’s terms also rule out uploading its content, for example to social media, so read them before you publish anything with this in it. Commercial licences are sold through each sound’s page.',
};

interface Sound {
  id: string;
  description?: string;
  /** milliseconds */
  duration?: number;
  recordedDate?: string;
  source?: string;
  tags?: string[];
  categories?: { className: string }[];
  additionalMetadata?: { cdName?: string; locationText?: string; originalCategory?: string; bandDescription?: string; recordist?: string; habitat?: string };
  fileSizes?: { mp3FileSize?: string };
}
interface Answer {
  total?: number;
  results?: Sound[];
}

/** "TAWNY OWL (STRIX ALUCO)" to its two names. */
export function species(band: string): { common: string; latin: string } | null {
  const m = /^([^(]+)\(([^)]+)\)/.exec(band.trim());
  if (!m) return null;
  const sentence = (s: string): string => s.trim().charAt(0).toUpperCase() + s.trim().slice(1).toLowerCase();
  return { common: sentence(m[1]!), latin: sentence(m[2]!) };
}

/** Midnight in a British summer is written as 11pm the day before. */
const day = (iso: string): string | undefined => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? undefined : new Date(t + 3_600_000).toISOString().slice(0, 10);
};

export function recordFromSound(s: Sound, crate?: Crate): DigRecord {
  const m = s.additionalMetadata ?? {};
  const what = plainText(s.description ?? '').replace(/\s*\.\s*\.?$/, '');
  const animal = species(m.bandDescription ?? '');
  const title = animal && !what.toLowerCase().includes(animal.common.toLowerCase()) ? `${animal.common}: ${what}` : what;
  const date = s.recordedDate ? day(s.recordedDate) : undefined;
  const place = plainText(m.locationText ?? '');
  const kinds = (s.categories ?? []).map((c) => c.className).join(' ');
  const guess: CategoryId = s.source === 'natural_history_unit' ? 'field' : guessCategory(`${title} ${m.originalCategory ?? ''} ${kinds}`, 'effects');
  const duration = s.duration ? s.duration / 1000 : undefined;
  const bytes = Number(s.fileSizes?.mp3FileSize) || undefined;
  return {
    uid: `bbc:${s.id}`,
    source: 'bbc',
    id: s.id,
    title: title.slice(0, 160) || s.id,
    creator: m.recordist ? `BBC (${plainText(m.recordist)})` : 'BBC',
    ...(date ? { date } : {}),
    ...(place ? { place } : {}),
    description: [what, m.originalCategory, m.habitat].map((x) => plainText(x ?? '')).filter(Boolean).join('. ').slice(0, 600),
    category: crate?.category ?? guess,
    licence: { ...LICENCE, conditions: [...LICENCE.conditions] },
    pageUrl: `${SITE}/search?q=${encodeURIComponent(s.id)}`,
    ...(duration ? { duration } : {}),
    tracks: [{ name: title, url: `https://sound-effects-media.bbcrewind.co.uk/mp3/${encodeURIComponent(s.id)}.mp3`, format: 'mp3', ...(bytes ? { bytes } : {}), ...(duration ? { duration } : {}) }],
    track: 0,
  };
}

/** `from` counts pages, whatever it sounds like. */
async function find(criteria: BbcCrate['find'], page: number, signal?: AbortSignal): Promise<{ total: number; sounds: Sound[] }> {
  const r = await getJson<Answer>(WHO, API, signal, { 'Content-Type': 'application/json' }, JSON.stringify({ criteria: { query: '', ...criteria, from: page, size: ROWS } }));
  return { total: r.total ?? 0, sounds: r.results ?? [] };
}

export const bbc: Source = {
  id: 'bbc',
  label: 'BBC Sound Effects',
  code: 'BBC',
  homepage: SITE,
  blurb: 'Thirty-three thousand recordings: power-driven prison doors, steam locomotives by class number, and the Natural History Unit’s nights in the forest.',
  access: 'For personal, education and research use, with credit to the BBC, and nothing commercial. Let non-commercial through the rights filter to dig here. Its terms do not allow computer analysis, so its sounds are played and cut but never searched for good bits or split into stems.',
  best: 'noncommercial',
  noAnalysis: 'The BBC’s terms do not allow its sounds to be analysed by computer.',
  crates: CRATES,
  ready: () => ({ ok: true }),

  async search(text, _filters, page, { signal }) {
    if (!text.trim()) return { records: [] };
    const r = await find({ query: text.trim() }, page, signal);
    return { records: r.sounds.map((s) => recordFromSound(s)), total: r.total, ...((page + 1) * ROWS < r.total && page + 1 < PAGES ? { next: page + 1 } : {}) };
  },

  async dig(crate, _filters, { signal, random }) {
    const c = CRATES.find((x) => x.id === crate.id)!;
    const r = await find(c.find, Math.floor(random() * Math.min(PAGES, Math.floor(c.about / ROWS))), signal);
    return shuffle(r.sounds.map((s) => recordFromSound(s, c)), random);
  },

  open(url, { signal }) {
    if (!/^sound-effects(-media)?\.bbcrewind\.co\.uk$/.test(url.hostname)) return null;
    const id = url.searchParams.get('q') ?? /^\/mp3\/([^/]+)\.mp3$/.exec(url.pathname)?.[1];
    if (!id) return null;
    return find({ query: id }, 0, signal).then((r) => {
      const found = r.sounds.find((s) => s.id.toLowerCase() === id.toLowerCase());
      if (!found) throw new SourceError('unplayable', 'That BBC link is a search, not one sound. Copy the link of a single sound.');
      return recordFromSound(found);
    });
  },

  async resolve(record) {
    return record;
  },

  async leads(record) {
    const out: Lead[] = [];
    const animal = /^([^:]+): /.exec(record.title)?.[1];
    if (animal && record.category === 'field') out.push({ label: `“${animal}”`, q: animal });
    const words = keyWords(record.title);
    if (words && words !== animal) out.push({ label: `“${words}”`, q: words });
    return out;
  },

  async follow(lead, _filters, { signal, random }) {
    return shuffle((await find({ query: lead.q }, 0, signal)).sounds.map((s) => recordFromSound(s)), random);
  },

  /** No pictures here either. Animals have an article under their name; for the rest, the nearest subject. */
  async art(record, { signal }): Promise<Art | null> {
    const animal = record.category === 'field' ? /^([^:]+): /.exec(record.title)?.[1] : undefined;
    if (animal) {
      const a = await articlePicture({ titles: animal }, signal);
      if (a) return a;
    }
    const words = keyWords(record.title);
    return words ? articlePicture({ search: words }, signal) : null;
  },
};
