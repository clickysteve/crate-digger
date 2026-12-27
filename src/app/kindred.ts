/**
 * More like this. The sound on the deck is listened to and named; the archives are asked for things
 * by that name, and for things filed near it; and each of those is then listened to as well. The
 * archives' words only decide what gets a hearing: the order is by ear.
 */
import type { AudioData } from '@slopfactory/core/dsp';
import { hear, type Look } from '../audio/hearing.ts';
import { bestPlace, heardIn, impression, LEAST, type Place, type Wanted } from '../audio/likeness.ts';
import { DEFAULT_FILTERS } from '../model/filters.ts';
import { allows } from '../model/licence.ts';
import type { DigRecord, RightsFilter, Source, SourceContext } from '../model/types.ts';
import { getToken } from '../sources/freesound.ts';
import { shuffle } from '../sources/http.ts';
import { eligible, weightedPicks } from './digger.ts';
import type { Ready } from './station.ts';

export interface Match {
  record: DigRecord;
  /** seconds into the recording at which what was fetched starts */
  offset: number;
  place: Pick<Place, 'start' | 'end' | 'score'>;
  heard: string[];
}

export interface Progress {
  /** what the sound on the deck was taken for; null until it has been heard */
  sounds: string[] | null;
  tried: number;
  matches: Match[];
  done: boolean;
}

export interface Subject {
  record: DigRecord;
  audio: AudioData;
  start: number;
  end: number;
  bpm: number | null;
  kind?: Wanted['kind'];
}

const AT_ONCE = 4;
/** as many as get a hearing, and for how long it goes on */
const HEARINGS = 32;
const PATIENCE = 90_000;
const KEEP = 8;

/** Take from each pile in turn, so no archive crowds out the others. */
export function deal<T>(piles: T[][]): T[] {
  const out: T[] = [];
  for (let i = 0; piles.some((p) => i < p.length); i++) for (const p of piles) if (i < p.length) out.push(p[i]!);
  return out;
}

async function candidates(from: DigRecord, words: string[], sources: readonly Source[], rights: RightsFilter, met: Set<string>, ctx: SourceContext): Promise<DigRecord[]> {
  const filters = { ...DEFAULT_FILTERS, rights };
  const open = sources.filter((s) => !s.noAnalysis && s.ready().ok && allows(rights, s.best ?? 'reuse'));
  const asks: Promise<DigRecord[]>[] = [];
  for (const s of open) {
    // NASA finds something for any word, and none of it is what was asked for
    if (s.id === 'nasa' && from.source !== 'nasa') continue;
    // without a token Freesound allows ten searches a day, so it is asked once
    for (const w of s.id === 'freesound' && !getToken() ? words.slice(0, 1) : words) asks.push(s.search(w, filters, 0, ctx).then((p) => shuffle(p.records.slice(0, 20), ctx.random)));
  }
  const home = open.find((s) => s.id === from.source);
  if (home?.leads && home.follow) {
    const leads = home.leads(from, ctx);
    for (const n of [0, 1, 2]) asks.push(leads.then((ls) => (ls[n] ? home.follow!(ls[n]!, filters, ctx) : [])));
  }
  for (const { source, crate } of weightedPicks(eligible(open, { ...filters, category: from.category }), 2, ctx.random)) asks.push(source.dig(crate, filters, ctx));
  const piles = (await Promise.allSettled(asks)).map((r) => (r.status === 'fulfilled' ? r.value : []));
  const seen = new Set([...met, from.uid]);
  return deal(piles).filter((r) => allows(rights, r.licence.rights) && !seen.has(r.uid) && !!seen.add(r.uid));
}

export interface Seek {
  sources: readonly Source[];
  rights: RightsFilter;
  /** already dug this visit */
  met: Set<string>;
  prepare(r: DigRecord, at: number, signal: AbortSignal): Promise<Ready>;
  listen?: (audio: AudioData, start: number, end: number, most: number) => Promise<Look[]>;
  random?: () => number;
}

export async function seek(subject: Subject, o: Seek, signal: AbortSignal, tell: (p: Progress) => void): Promise<void> {
  const listen = o.listen ?? hear;
  const random = o.random ?? Math.random;
  const like = impression(await listen(subject.audio, subject.start, subject.end, 12));
  signal.throwIfAborted();
  const want: Wanted = { like, length: subject.end - subject.start, bpm: subject.bpm, ...(subject.kind ? { kind: subject.kind } : {}) };
  const state: Progress = { sounds: heardIn(like), tried: 0, matches: [], done: false };
  const say = (): void => {
    if (!signal.aborted) tell({ ...state, matches: [...state.matches] });
  };
  say();
  const time = AbortSignal.any([signal, AbortSignal.timeout(PATIENCE)]);
  const left = (await candidates(subject.record, state.sounds!, o.sources, o.rights, o.met, { signal: time, random })).slice(0, HEARINGS);
  signal.throwIfAborted();
  const work = async (): Promise<void> => {
    for (let r = left.shift(); r && !time.aborted; r = left.shift()) {
      try {
        const ready = await o.prepare(r, 0.1 + random() * 0.7, AbortSignal.any([time, AbortSignal.timeout(25_000)]));
        const { audio, offset } = ready.loaded;
        // what is found out on fetching it can be stricter than what the search said
        if (allows(o.rights, ready.record.licence.rights)) {
          const place = bestPlace(want, await listen(audio, 0, audio.duration, 40), ready.analysis.passages, audio.duration);
          if (place && place.score >= LEAST) {
            state.matches.push({ record: ready.record, offset, place: { start: place.start, end: place.end, score: place.score }, heard: heardIn(place.like, 2) });
            state.matches.sort((a, b) => b.place.score - a.place.score).splice(KEEP);
          }
        }
      } catch {
        // would not load, or took too long: on to the next
      }
      state.tried++;
      say();
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  state.done = true;
  say();
}
