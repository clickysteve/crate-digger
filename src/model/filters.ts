import { allows } from './licence.ts';
import type { DigRecord, EraId, Filters, LengthFilter, SoundId } from './types.ts';

export const DEFAULT_FILTERS: Filters = { source: 'any', category: 'any', length: 'any', rights: 'reuse', era: 'any', heard: 'any', sound: 'any' };

export const LENGTHS: { id: LengthFilter; label: string }[] = [
  { id: 'any', label: 'Any length' },
  { id: 'short', label: 'Under 30 sec' },
  { id: 'medium', label: '30 sec to 5 min' },
  { id: 'long', label: 'Over 5 min' },
];

export const ERAS: { id: EraId; label: string; years: [number, number] }[] = [
  { id: 'any', label: 'Any year', years: [0, 9999] },
  { id: 'early', label: 'Before 1926', years: [1860, 1925] },
  { id: 'interwar', label: '1926 to 1949', years: [1926, 1949] },
  { id: 'postwar', label: '1950s to 1970s', years: [1950, 1979] },
  { id: 'eighties', label: '1980s and 1990s', years: [1980, 1999] },
  { id: 'recent', label: '2000 onwards', years: [2000, 9999] },
];
export const eraYears = (id: EraId): [number, number] => ERAS.find((e) => e.id === id)!.years;

/** As many downloads as a recording can have and still count as seldom heard. */
export const RARE = 50;

export const SOUNDS: { id: SoundId; label: string }[] = [
  { id: 'any', label: 'Anything' },
  { id: 'beat', label: 'A beat, any tempo' },
  { id: 'slow', label: 'A beat, 70 to 95 bpm' },
  { id: 'mid', label: 'A beat, 95 to 125 bpm' },
  { id: 'fast', label: 'A beat, 125 to 170 bpm' },
  { id: 'hit', label: 'Single hits' },
  { id: 'texture', label: 'Held textures' },
];
const TEMPO: Partial<Record<SoundId, [number, number]>> = { beat: [0, 999], slow: [70, 95], mid: [95, 125], fast: [125, 170] };

/** Is this passage what is being listened for? */
export function sounds(sound: SoundId, p: { kind: string; bpm?: number }): boolean {
  if (sound === 'any') return true;
  const t = TEMPO[sound];
  return t ? p.kind === 'rhythm' && p.bpm !== undefined && p.bpm >= t[0] && p.bpm <= t[1] : p.kind === sound;
}

export const yearOf = (r: Pick<DigRecord, 'date'>): number | undefined => Number(/^\d{4}/.exec(r.date ?? '')?.[0]) || undefined;

/** null when the length is not known yet */
export function lengthMatches(filter: LengthFilter, seconds: number | undefined): boolean | null {
  if (filter === 'any') return true;
  if (seconds === undefined) return null;
  if (filter === 'short') return seconds < 30;
  if (filter === 'medium') return seconds >= 30 && seconds <= 300;
  return seconds > 300;
}

/** true / false, or null when the record must be resolved before its length can be judged. */
export function matches(r: DigRecord, f: Filters): boolean | null {
  if (f.source !== 'any' && r.source !== f.source) return false;
  if (f.category !== 'any' && r.category !== f.category) return false;
  if (f.era !== 'any') {
    const y = yearOf(r);
    const [from, to] = eraYears(f.era);
    if (!y || y < from || y > to) return false;
  }
  if (f.heard === 'rare' && (r.plays === undefined || r.plays > RARE)) return false;
  if (!allows(f.rights, r.licence.rights)) return false;
  return lengthMatches(f.length, r.duration);
}
