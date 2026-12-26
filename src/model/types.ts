/** The one vocabulary every archive is translated into. Nothing outside src/sources knows an archive's own format. */

export type SourceId = string;

/** The dividers in the crate. */
export type CategoryId = 'shellac' | 'field' | 'airwaves' | 'effects' | 'instruments' | 'experimental' | 'voices' | 'space';

/**
 * What the published licence lets you do with a recording:
 *   reuse          sample it, commercially too, on the stated conditions
 *   noncommercial  sample it, but not in anything commercial
 *   check          somebody says it is free, but the claim needs checking first
 *   audition       listen only: no licence, or one that forbids derivative works
 */
export type Rights = 'reuse' | 'noncommercial' | 'check' | 'audition';

export interface Licence {
  rights: Rights;
  /** short name, e.g. "CC BY 4.0" */
  label: string;
  url: string | null;
  /** what the licence asks for, in plain words */
  conditions: string[];
  /** why it was classified this way, when that is not obvious */
  note?: string;
}

export interface AudioFile {
  url: string;
  /** 'mp3', 'flac', 'wav', 'ogg'... */
  format: string;
  bytes?: number;
}

export interface Track extends AudioFile {
  name: string;
  /** seconds */
  duration?: number;
  /** a better copy of the same audio, when the archive has one */
  lossless?: AudioFile;
}

export interface DigRecord {
  /** `${source}:${id}` */
  uid: string;
  source: SourceId;
  id: string;
  title: string;
  creator: string;
  /** as published: "1908", "2021-03-19" */
  date?: string;
  place?: string;
  description?: string;
  category: CategoryId;
  licence: Licence;
  /** the recording's own page at the archive */
  pageUrl: string;
  /** seconds, once known */
  duration?: number;
  /** how often the archive says it has been downloaded or heard */
  plays?: number;
  /** filled in by Source.resolve when the search results do not carry them */
  tracks?: Track[];
  /** the crate it was dug from */
  crate?: string;
  /** which track is on the deck */
  track: number;
}

export type LengthFilter = 'any' | 'short' | 'medium' | 'long';
/** How much rights trouble you are willing to look at. */
export type RightsFilter = 'reuse' | 'some' | 'any';

export interface Filters {
  /** 'any' or one archive */
  source: SourceId | 'any';
  category: CategoryId | 'any';
  length: LengthFilter;
  rights: RightsFilter;
}

export interface SearchPage {
  records: DigRecord[];
  /** how many the archive has in all, when it says */
  total?: number;
  /** pass back to get the next page; undefined when there is no more */
  next?: number;
}

/** A named seam of material inside an archive, worth digging without knowing what to ask for. */
export interface Crate {
  id: string;
  label: string;
  category: CategoryId;
  /** rough odds of being picked, 1 = normal */
  weight?: number;
  /** the least rights trouble this crate can promise; it is skipped when the filter is stricter */
  rights: RightsFilter;
}

export interface SourceContext {
  signal?: AbortSignal;
  random: () => number;
}

/** One archive. Add a file implementing this and list it in registry.ts: nothing else changes. */
export interface Source {
  id: SourceId;
  label: string;
  /** two or three letters for spine labels */
  code: string;
  homepage: string;
  blurb: string;
  /** how the audio is reached, and the terms that come with it */
  access: string;
  crates: Crate[];
  /** false when it needs something first (a token); `reason` says what */
  ready(): { ok: true } | { ok: false; reason: string };
  search(query: string, filters: Filters, page: number, ctx: SourceContext): Promise<SearchPage>;
  /** a handful of records from somewhere unexpected in this crate */
  dig(crate: Crate, filters: Filters, ctx: SourceContext): Promise<DigRecord[]>;
  /** find the playable files. Throws SourceError('unplayable') when there are none. */
  resolve(record: DigRecord, ctx: SourceContext): Promise<DigRecord>;
}
