/** Comparing sounds by ear: what the net in ear.ts hears in one, held against what it hears in another. */
import type { Passage } from './analyse.ts';
import average from './average.json';
import type { Look } from './hearing.ts';
import { SIZE } from './ear.ts';
import names from './soundNames.json';

/** What one stretch of sound is like. */
export interface Impression {
  /** what the net made of it, less what it makes of sound in general */
  vec: Float32Array;
  /** 0..1 for each of the kinds it knows */
  scores: Float32Array;
}

export function impression(looks: Look[]): Impression {
  const mean = (key: 'vec' | 'scores'): Float32Array => {
    const out = new Float32Array(looks[0]![key].length);
    for (const l of looks) for (let i = 0; i < out.length; i++) out[i]! += l[key][i]! / looks.length;
    return out;
  };
  const vec = mean('vec');
  for (let i = 0; i < SIZE; i++) vec[i]! -= average[i]!;
  return { vec, scores: mean('scores') };
}

/** -1..1. In a test, a third of random pairs came out above 0.1 and one in a hundred above 0.7. */
export function alike(a: Impression, b: Impression): number {
  let [ab, aa, bb] = [0, 0, 0];
  for (let i = 0; i < SIZE; i++) {
    ab += a.vec[i]! * b.vec[i]!;
    aa += a.vec[i]! ** 2;
    bb += b.vec[i]! ** 2;
  }
  return ab / Math.sqrt(aa * bb || 1);
}

/** true of nearly anything, so no help in telling sounds apart */
const VAGUE = /^(Music|Musical instrument|Sound effect|Silence|Animal|Domestic animals|Wild animals|Livestock|Inside|Outside|Noise$|Environmental noise|Field recording|Vehicle$|Speech$|Song|Background music|Theme music|Soundtrack music|Independent music|Harmonic|Sidetone|Effects unit|Mechanisms|Tools|Wood$|Sad music|Happy music|Tender music|Exciting music|Angry music|Television|Hands|Arrow|Music of|Percussion|Plucked string|Keyboard \(|Wind instrument|Bowed string)/;
const short = (n: string): string => n.replace(/\s*\(.*\)/, '').split(',')[0]!.toLowerCase();

/** The kinds of sound it most resembles, plainest first. Vague ones only when there is nothing better. */
export function heardIn(i: Impression, most = 3): string[] {
  const ranked = [...i.scores].map((s, k) => ({ s, name: (names as string[])[k]! })).sort((a, b) => b.s - a.s);
  const telling = ranked.filter((r) => !VAGUE.test(r.name));
  const top = telling[0]!;
  const clear = top.s >= 0.05 ? telling.filter((r) => r.s >= Math.max(0.05, top.s * 0.3)) : ranked.filter((r) => r.s >= 0.1 && !/^(Silence|Inside|Outside)/.test(r.name)).slice(0, 1);
  return [...new Set(clear.map((r) => short(r.name)))].slice(0, most);
}

/** 0..1: is one tempo the other, or its half or double? */
export function sameTime(a: number | null | undefined, b: number | null | undefined): number {
  if (!a || !b) return 0;
  const d = Math.abs(Math.log2(a / b));
  return Math.max(0, 1 - Math.min(d, Math.abs(d - 1)) / 0.12);
}

export interface Wanted {
  like: Impression;
  /** seconds */
  length: number;
  bpm?: number | null;
  kind?: Passage['kind'];
}

export interface Place {
  start: number;
  end: number;
  score: number;
  like: Impression;
}

/**
 * The part of a recording most like what is wanted: one of its good bits if there are any, so that
 * it starts and ends sensibly, and otherwise wherever the net liked best.
 */
export function bestPlace(want: Wanted, looks: Look[], passages: Passage[], total: number): Place | null {
  if (!looks.length) return null;
  const places = passages.flatMap((p): Place[] => {
    const inside = looks.filter((l) => l.at >= p.start - 0.5 && l.at + 0.975 <= p.end + 0.5);
    if (!inside.length) return [];
    const like = impression(inside);
    return [{ start: p.start, end: p.end, like, score: alike(want.like, like) + 0.12 * sameTime(want.bpm, p.bpm) + (p.kind === want.kind ? 0.04 : 0) }];
  });
  const span = Math.max(0.975, Math.min(12, want.length));
  for (const l of looks) {
    const start = l.at;
    const like = impression(looks.filter((x) => x.at >= start && (x.at === start || x.at + 0.975 <= start + span)));
    // a good bit wins unless this is plainly closer
    places.push({ start, end: Math.min(total, start + span), like, score: alike(want.like, like) - 0.06 });
  }
  return places.reduce((a, b) => (b.score > a.score ? b : a));
}

export const closeness = (score: number): string => (score >= 0.6 ? 'Very close' : score >= 0.42 ? 'Close' : 'Something of it');
/** Below this they have nothing much in common. */
export const LEAST = 0.25;
