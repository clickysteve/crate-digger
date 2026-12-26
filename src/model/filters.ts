import { allows } from './licence.ts';
import type { DigRecord, Filters, LengthFilter } from './types.ts';

export const DEFAULT_FILTERS: Filters = { source: 'any', category: 'any', length: 'any', rights: 'reuse' };

export const LENGTHS: { id: LengthFilter; label: string }[] = [
  { id: 'any', label: 'Any length' },
  { id: 'short', label: 'Under 30 sec' },
  { id: 'medium', label: '30 sec to 5 min' },
  { id: 'long', label: 'Over 5 min' },
];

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
  if (!allows(f.rights, r.licence.rights)) return false;
  return lengthMatches(f.length, r.duration);
}
