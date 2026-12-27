/**
 * Two libraries of single notes given to the public domain by Versilian Studios, kept on GitHub,
 * whose raw files any site may read. The list of what is in them is made by scripts/index-samples.mjs,
 * at one commit of each, so there is nothing to ask for but the sounds.
 */
import { licenceFromUrl } from '../model/licence.ts';
import type { Crate, DigRecord, Source, Track } from '../model/types.ts';
import { pick, shuffle, SourceError } from './http.ts';

interface Lib {
  repo: string;
  commit: string;
  folders: Record<string, [name: string, bytes: number][]>;
}
const NAMES: Record<string, string> = { 'sgossner/VCSL': 'Versilian Community Sample Library', 'sgossner/VSCO-2-CE': 'VSCO 2 Community Edition' };
const CC0 = 'https://creativecommons.org/publicdomain/zero/1.0/';

const CRATES: (Crate & { from: RegExp })[] = [
  { id: 's-struck', label: 'Struck, shaken and bowed things', category: 'instruments', weight: 0.6, rights: 'reuse', from: /^(Idiophones|Membranophones|Miscellania)/ },
  { id: 's-blown', label: 'Whistles, pipes and squeezed air', category: 'instruments', weight: 0.4, rights: 'reuse', from: /^(Aerophones|Woodwinds|Brass)/ },
  { id: 's-strings', label: 'Zithers, harps and old keyboards', category: 'instruments', weight: 0.4, rights: 'reuse', from: /^(Chordophones|Strings|Electrophones)/ },
];

/** what the folders are called when the name says too little */
const plain = (s: string): string => s.replace(/ ?- ?Legacy$/i, '').replace(/^F Horn$/, 'French horn').replace(/^OldTrombone$/, 'Old trombone').replace(/^susvib$/i, 'Sustained, vibrato').replace(/^sus(NV|Long)?$/i, 'Sustained').replace(/^stacc?$/i, 'Staccato').replace(/^trem$/i, 'Tremolo').replace(/^spic$/i, 'Spiccato').replace(/^pizzT?$/i, 'Pizzicato').replace(/^vib$/i, 'Vibrato');

export function recordFromFolder(lib: Lib, folder: string): DigRecord {
  const parts = folder.split('/').filter((p) => !/^(Sustains|Legacy)$/.test(p));
  const name = parts.slice(/phones$|^Zithers$/.test(parts[1] ?? '') ? 2 : 1).map(plain).join(', ') || parts.at(-1)!;
  const crate = CRATES.find((c) => c.from.test(folder));
  const root = `https://raw.githubusercontent.com/${lib.repo}/${lib.commit}`;
  const tracks: Track[] = lib.folders[folder]!.map(([file, bytes]) => ({ name: file.replace(/\.wav$/i, '').replace(/_/g, ' '), url: `${root}/${[...folder.split('/'), file].map(encodeURIComponent).join('/')}`, format: 'wav', bytes }));
  return {
    uid: `samples:${lib.repo.split('/')[1]}/${folder}`,
    source: 'samples',
    id: `${lib.repo.split('/')[1]}/${folder}`,
    title: name,
    creator: `Versilian Studios (${NAMES[lib.repo]})`,
    description: `${tracks.length} notes and strokes, one to a track.`,
    category: 'instruments',
    licence: licenceFromUrl(CC0),
    pageUrl: `https://github.com/${lib.repo}/tree/${lib.commit}/${folder.split('/').map(encodeURIComponent).join('/')}`,
    tracks,
    // the middle of the range: the ends are often the least characteristic
    track: tracks.length >> 1,
    ...(crate ? { crate: crate.label } : {}),
  };
}

let list: Promise<Lib[]> | null = null;
const libs = (): Promise<Lib[]> => (list ??= import('./samples.json').then((m) => m.default as unknown as Lib[]));
const all = async (): Promise<DigRecord[]> => (await libs()).flatMap((l) => Object.keys(l.folders).map((f) => recordFromFolder(l, f)));

export const samples: Source = {
  id: 'samples',
  label: 'CC0 sample libraries',
  code: 'CC0',
  homepage: 'https://github.com/sgossner/VCSL',
  blurb: 'Single notes from mbiras, singing glasses, harpsichords, anvils and an ocean drum: two libraries by Versilian Studios.',
  access: 'Read straight from GitHub, no account. Everything is CC0: no credit needed, though it is kind to give it.',
  crates: CRATES,
  ready: () => ({ ok: true }),

  async search(text, _filters, page) {
    const words = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
    if (!words.length) return { records: [] };
    const found = (await all()).filter((r) => {
      const about = r.id.toLowerCase();
      return words.every((w) => about.includes(w.replace(/s$/, '')));
    });
    return { records: found.slice(page * 20, page * 20 + 20), total: found.length, ...(found.length > page * 20 + 20 ? { next: page + 1 } : {}) };
  },

  async dig(crate, _filters, { random }) {
    const { from } = CRATES.find((c) => c.id === crate.id)!;
    const those = (await all()).filter((r) => from.test(r.id.slice(r.id.indexOf('/') + 1)));
    // any note will do when digging
    return shuffle(those, random).slice(0, 12).map((r) => ({ ...r, track: r.tracks!.indexOf(pick(r.tracks!, random)) }));
  },

  open(url) {
    const m = /^\/sgossner\/(VCSL|VSCO-2-CE)\/(?:tree|blob)\/[^/]+\/(.+)$/.exec(url.pathname);
    if (url.hostname !== 'github.com' || !m) return null;
    const path = decodeURIComponent(m[2]!).replace(/\/$/, '');
    return all().then((rs) => {
      const r = rs.find((x) => x.id === `${m[1]}/${path}` || x.id === `${m[1]}/${path.replace(/\/[^/]+$/, '')}`);
      if (!r) throw new SourceError('unplayable', 'There are no notes in that folder.');
      const track = r.tracks!.findIndex((t) => decodeURIComponent(t.url).endsWith(`/${path}`));
      return track < 0 ? r : { ...r, track };
    });
  },

  resolve: async (record) => record,

  async leads(record) {
    const family = record.id.split('/').slice(1, 3).join('/');
    return [{ label: `More ${family.split('/').at(-1)!.toLowerCase()}`, q: family }];
  },
  follow: async (lead, _filters, { random }) => shuffle((await all()).filter((r) => r.id.includes(`/${lead.q}`)), random),
};
