import { describe, expect, it } from 'vitest';
import { allows, licenceFromUrl, usRecordingExpired, weighUploaderClaim } from '../src/model/licence.ts';
import { lengthMatches, matches, DEFAULT_FILTERS } from '../src/model/filters.ts';
import type { DigRecord } from '../src/model/types.ts';

describe('licences', () => {
  it.each([
    ['https://creativecommons.org/publicdomain/zero/1.0/', 'reuse', 'CC0 1.0'],
    ['http://creativecommons.org/publicdomain/mark/1.0/', 'reuse', 'Public domain'],
    ['http://creativecommons.org/licenses/publicdomain/', 'reuse', 'Public domain'],
    ['https://creativecommons.org/licenses/by/4.0/legalcode', 'reuse', 'CC BY 4.0'],
    ['https://creativecommons.org/licenses/by-sa/3.0/us/', 'reuse', 'CC BY-SA 3.0'],
    ['https://creativecommons.org/licenses/by-nc/2.5/', 'noncommercial', 'CC BY-NC 2.5'],
    ['https://creativecommons.org/licenses/by-nc-sa/4.0/', 'noncommercial', 'CC BY-NC-SA 4.0'],
    ['https://creativecommons.org/licenses/by-nd/3.0/', 'audition', 'CC BY-ND 3.0'],
    ['https://creativecommons.org/licenses/by-nc-nd/3.0/', 'audition', 'CC BY-NC-ND 3.0'],
    ['http://creativecommons.org/licenses/sampling+/1.0/', 'check', 'CC Sampling+ 1.0'],
    ['', 'audition', 'No licence given'],
    ['https://example.com/terms', 'audition', 'Other terms'],
  ])('%s is %s', (url, rights, label) => {
    expect(licenceFromUrl(url)).toMatchObject({ rights, label });
  });
  it('spells out conditions', () => {
    expect(licenceFromUrl('https://creativecommons.org/licenses/by-nc-sa/4.0/').conditions).toHaveLength(3);
    expect(licenceFromUrl('https://creativecommons.org/publicdomain/zero/1.0/').conditions).toHaveLength(0);
  });
  it('knows when US recording copyright runs out', () => {
    expect(usRecordingExpired(1908, 2026)).toBe(true);
    expect(usRecordingExpired(1925, 2026)).toBe(true);
    expect(usRecordingExpired(1926, 2026)).toBe(false);
    expect(usRecordingExpired(1926, 2027)).toBe(true);
    expect(usRecordingExpired(1950, 2061)).toBe(true);
    expect(usRecordingExpired(1950, 2060)).toBe(false);
    expect(usRecordingExpired(1965, 2060)).toBe(false);
  });
  it('doubts public-domain claims the date does not support', () => {
    const pd = licenceFromUrl('https://creativecommons.org/publicdomain/mark/1.0/');
    expect(weighUploaderClaim(pd, { ownWork: false, year: 1908 }, 2026).rights).toBe('reuse');
    expect(weighUploaderClaim(pd, { ownWork: false, year: 1958 }, 2026).rights).toBe('check');
    expect(weighUploaderClaim(pd, { ownWork: false }, 2026).rights).toBe('check');
    expect(weighUploaderClaim(pd, { ownWork: true, year: 2021 }, 2026).rights).toBe('reuse');
  });
  it('never upgrades a licence', () => {
    const nd = licenceFromUrl('https://creativecommons.org/licenses/by-nd/3.0/');
    expect(weighUploaderClaim(nd, { ownWork: true, year: 1900 }, 2026).rights).toBe('audition');
  });
});

describe('filters', () => {
  it('rights widen in steps', () => {
    expect(['reuse', 'noncommercial', 'check', 'audition'].map((r) => allows('reuse', r as never))).toEqual([true, false, false, false]);
    expect(['reuse', 'noncommercial', 'check', 'audition'].map((r) => allows('some', r as never))).toEqual([true, true, true, false]);
    expect(allows('any', 'audition')).toBe(true);
  });
  it('an unknown length is neither in nor out', () => {
    expect(lengthMatches('short', undefined)).toBeNull();
    expect(lengthMatches('any', undefined)).toBe(true);
    expect([10, 30, 300, 301].map((s) => lengthMatches('medium', s))).toEqual([false, true, true, false]);
  });
  it('checks every filter', () => {
    const r = { source: 'nasa', category: 'space', licence: { rights: 'reuse' }, duration: 10 } as DigRecord;
    expect(matches(r, DEFAULT_FILTERS)).toBe(true);
    expect(matches(r, { ...DEFAULT_FILTERS, source: 'commons' })).toBe(false);
    expect(matches(r, { ...DEFAULT_FILTERS, category: 'field' })).toBe(false);
    expect(matches(r, { ...DEFAULT_FILTERS, length: 'long' })).toBe(false);
  });
});
