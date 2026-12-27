/**
 * Zenodo, CERN's open repository, where researchers leave the recordings behind their papers:
 * ponds, sea ice, dialects, data turned into sound. Its search and its files are open to any site.
 */
import { guessCategory } from '../model/categories.ts';
import { licenceFromUrl } from '../model/licence.ts';
import type { Art, Crate, DigRecord, Lead, Source, SourceContext, Track } from '../model/types.ts';
import { getJson, pick, plainText, shuffle, SourceError } from './http.ts';

const WHO = 'Zenodo';
const API = 'https://zenodo.org/api/records';
const PAGE = 25;
const SOUND = '(filetype:wav OR filetype:mp3 OR filetype:flac OR filetype:ogg)';

const CRATES: (Crate & { q: string })[] = [
  { id: 'z-nature', label: 'Ponds, ice and undergrowth', category: 'field', weight: 1.2, rights: 'reuse', q: 'soundscape OR underwater OR hydrophone OR birdsong OR frogs OR insects OR "field recording" OR ecoacoustic OR vocalisation' },
  { id: 'z-voices', label: 'Dialects and told stories', category: 'voices', weight: 0.8, rights: 'reuse', q: 'dialect OR "oral history" OR storytelling OR folktale OR elicitation OR "word list" OR phonetics' },
  { id: 'z-data', label: 'Data turned into sound', category: 'space', weight: 0.8, rights: 'reuse', q: 'sonification OR sonified OR seismic OR telescope OR "impulse response"' },
  { id: 'z-machines', label: 'Laboratory noises', category: 'effects', weight: 0.6, rights: 'reuse', q: 'machine OR engine OR vibration OR wheel OR turbine OR "noise recording" OR loudspeaker' },
  { id: 'z-studio', label: 'Studio research', category: 'experimental', weight: 0.8, rights: 'reuse', q: 'electroacoustic OR improvisation OR "computer music" OR "experimental music" OR concert OR "sound art"' },
];

export interface ZenRecord {
  id: number;
  metadata: { title: string; description?: string; creators?: { name: string }[]; publication_date?: string; keywords?: string[]; license?: { id: string } };
  files?: { key: string; size: number; links: { self: string } }[];
  stats?: { downloads?: number };
}

/** Zenodo names licences; the rest of the app reads their addresses. */
export function licenceUrl(id: string | undefined): string | null {
  const s = (id ?? '').toLowerCase();
  if (/^(cc-zero|cc0)/.test(s)) return 'https://creativecommons.org/publicdomain/zero/1.0/';
  const cc = /^cc-(by(?:-nc)?(?:-nd|-sa)?)-(\d\.\d)/.exec(s);
  if (cc) return `https://creativecommons.org/licenses/${cc[1]}/${cc[2]}/`;
  // some other licence: named, but not one that can be read for you
  return s ? `https://spdx.org/licenses/${encodeURIComponent(id!)}` : null;
}

/** the player reads part of a long MP3 or WAV; anything else must be fetched whole */
const MOST = 80 * 1024 * 1024;

export function recordFromZenodo(z: ZenRecord, crate?: Crate): DigRecord | null {
  const m = z.metadata;
  const tracks = (z.files ?? []).flatMap((f): Track[] => {
    const format = /\.(wav|mp3|flac|ogg)$/i.exec(f.key)?.[1]!.toLowerCase();
    if (!format || f.size < 2000 || (f.size > MOST && !/wav|mp3/.test(format))) return [];
    return [{ name: f.key.replace(/\.\w+$/, '').replace(/_/g, ' '), url: f.links.self, format, bytes: f.size }];
  });
  if (!tracks.length) return null;
  tracks.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  // names come surname first
  const people = (m.creators ?? []).map((c) => c.name.replace(/^([^,]+), (.+)$/, '$2 $1'));
  const title = plainText(m.title);
  return {
    uid: `zenodo:${z.id}`,
    source: 'zenodo',
    id: String(z.id),
    title,
    creator: people.length > 3 ? `${people[0]} and others` : people.join(', ') || 'Unknown',
    ...(m.publication_date ? { date: m.publication_date.slice(0, 10) } : {}),
    description: plainText(m.description ?? '').slice(0, 600),
    category: crate?.category ?? guessCategory(`${title} ${(m.keywords ?? []).join(' ')}`, 'voices'),
    licence: licenceFromUrl(licenceUrl(m.license?.id)),
    pageUrl: `https://zenodo.org/records/${z.id}`,
    ...(z.stats?.downloads !== undefined ? { plays: z.stats.downloads } : {}),
    tracks,
    track: 0,
    ...(crate ? { crate: crate.label } : {}),
  };
}

async function find(q: string, page: number, signal?: AbortSignal): Promise<{ total: number; hits: ZenRecord[] }> {
  const r = await getJson<{ hits: { total: number; hits: ZenRecord[] } }>(WHO, `${API}?${new URLSearchParams({ q: `${SOUND} AND (${q})`, size: String(PAGE), page: String(page + 1) })}`, signal);
  return r.hits;
}
const one = (id: string, signal?: AbortSignal): Promise<ZenRecord> => getJson<ZenRecord>(WHO, `${API}/${encodeURIComponent(id)}`, signal);
/** words only: the search has a syntax of its own */
const terms = (text: string): string => (text.match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => `"${w}"`).join(' AND ');

const sizes = new Map<string, number>();
async function deep(q: string, { signal, random }: SourceContext): Promise<ZenRecord[]> {
  const known = sizes.get(q);
  const pages = Math.max(1, Math.min(400, Math.ceil((known ?? 100) / PAGE)));
  let r = await find(q, Math.floor(random() * pages), signal);
  sizes.set(q, r.total);
  if (!r.hits.length && r.total) r = await find(q, 0, signal);
  return shuffle(r.hits, random);
}
const records = (zs: ZenRecord[], crate?: Crate): DigRecord[] => zs.flatMap((z) => recordFromZenodo(z, crate) ?? []);

export const zenodo: Source = {
  id: 'zenodo',
  label: 'Zenodo',
  code: 'ZEN',
  homepage: 'https://zenodo.org/',
  blurb: 'Recordings left behind by research: life under pond water and sea ice, dialects, machines on test, and data turned into sound.',
  access: 'Open API, no account, at CERN. Each recording has the licence its author chose, mostly CC BY. Long recordings are read in part.',
  crates: CRATES,
  ready: () => ({ ok: true }),
  counts: () => true,

  async search(text, _filters, page, { signal }) {
    const q = terms(text);
    if (!q) return { records: [] };
    const r = await find(q, page, signal);
    return { records: records(r.hits), total: r.total, ...((page + 1) * PAGE < r.total ? { next: page + 1 } : {}) };
  },

  async dig(crate, _filters, ctx) {
    const found = records(await deep(CRATES.find((c) => c.id === crate.id)!.q, ctx), crate);
    return found.map((r) => ({ ...r, track: r.tracks!.indexOf(pick(r.tracks!, ctx.random)) }));
  },

  open(url, { signal }) {
    const id = (url.hostname === 'zenodo.org' ? /^\/records?\/(\d+)/ : url.hostname === 'doi.org' ? /^\/10\.5281\/zenodo\.(\d+)/ : null)?.exec(url.pathname)?.[1];
    if (!id) return null;
    return one(id, signal).then((z) => {
      const r = recordFromZenodo(z);
      if (!r) throw new SourceError('unplayable', 'There is no sound file that can be played at that address.');
      const file = /\/files\/([^/]+)/.exec(url.pathname)?.[1];
      const track = file ? r.tracks!.findIndex((t) => t.url.includes(`/files/${encodeURIComponent(decodeURIComponent(file))}/`)) : -1;
      return track < 0 ? r : { ...r, track };
    });
  },

  resolve: async (record) => record,

  async leads(record, { signal }) {
    const m = (await one(record.id, signal)).metadata;
    const out: Lead[] = [];
    const by = m.creators?.[0]?.name;
    if (by) out.push({ label: `By ${by.replace(/^([^,]+), (.+)$/, '$2 $1').slice(0, 40)}`, q: `creators.name:"${by.replace(/["\\]/g, '')}"` });
    for (const k of (m.keywords ?? []).filter((k) => k.length > 2 && k.length < 32).slice(0, 4)) out.push({ label: `“${k}”`, q: `"${k.replace(/["\\]/g, '')}"` });
    return out;
  },
  follow: async (lead, _filters, ctx) => records(await deep(lead.q, ctx)),

  async art(record, { signal }): Promise<Art | null> {
    const f = (await one(record.id, signal)).files?.find((x) => /\.(jpe?g|png)$/i.test(x.key));
    if (!f) return null;
    return { urls: [`https://zenodo.org/api/iiif/record:${record.id}:${encodeURIComponent(f.key)}/full/%5E750,/0/default.jpg`], kind: 'own', caption: 'Picture kept with this recording', page: record.pageUrl };
  },
};
