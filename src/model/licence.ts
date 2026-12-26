/**
 * Turning licence claims into something a sampler can act on. The rule throughout: say what the
 * archive published, never upgrade it, and when a claim looks doubtful say so.
 */
import type { Licence, Rights, RightsFilter } from './types.ts';

export const RIGHTS_LABEL: Record<Rights, string> = {
  reuse: 'Reuse OK',
  noncommercial: 'Non-commercial',
  check: 'Check first',
  audition: 'Audition only',
};

export const RIGHTS_HELP: Record<Rights, string> = {
  reuse: 'The published licence allows sampling, including commercially, on the conditions shown.',
  noncommercial: 'The published licence allows sampling, but not in anything commercial.',
  check: 'Someone has marked this as free to use, but the claim needs checking before you release anything.',
  audition: 'No licence to reuse this. Listen, take notes, and ask the rights holder. Export is switched off.',
};

const CREDIT = 'Credit the creator';
const SHARE = 'Release your version under the same licence';
const NONCOM = 'No commercial use';

const NO_LICENCE: Licence = {
  rights: 'audition',
  label: 'No licence given',
  url: null,
  conditions: ['Listening only'],
  note: 'The archive publishes no licence for this recording, so assume all rights are reserved.',
};

export const noLicence = (): Licence => ({ ...NO_LICENCE, conditions: [...NO_LICENCE.conditions] });

/** Classify a Creative Commons (or public-domain) licence URL. Anything unrecognised is audition only. */
export function licenceFromUrl(url: string | null | undefined): Licence {
  const u = (url ?? '').trim().toLowerCase();
  if (!u) return noLicence();
  const link = u.replace(/^http:/, 'https:');
  if (/publicdomain\/zero/.test(u)) return { rights: 'reuse', label: 'CC0 1.0', url: link, conditions: [] };
  if (/publicdomain\/mark/.test(u)) return { rights: 'reuse', label: 'Public domain', url: link, conditions: [] };
  // the retired "public domain dedication" address, and Internet Archive's variant of it
  if (/creativecommons\.org\/(licenses\/)?publicdomain\/?$/.test(u)) return { rights: 'reuse', label: 'Public domain', url: link, conditions: [] };
  const sampling = /licenses\/((?:nc-)?sampling(?:\+|%2b|plus)?)\/([\d.]+)/.exec(u);
  if (sampling) {
    const nc = sampling[1]!.startsWith('nc');
    return {
      rights: nc ? 'noncommercial' : 'check',
      label: `CC ${nc ? 'NC-' : ''}Sampling+ ${sampling[2]}`,
      url: link,
      conditions: [CREDIT, nc ? NONCOM : 'Not in advertising'],
      note: 'A retired licence written for sampling: read its terms before releasing.',
    };
  }
  const cc = /licenses\/(by(?:-nc)?(?:-nd|-sa)?)(?:\/([\d.]+))?/.exec(u);
  if (!cc) return { ...noLicence(), label: 'Other terms', url: link, note: 'This licence is not one CRATE DIGGER recognises. Read it at the source.' };
  const kind = cc[1]!;
  const label = `CC ${kind.toUpperCase()}${cc[2] ? ` ${cc[2]}` : ''}`;
  if (kind.includes('nd')) {
    return { rights: 'audition', label, url: link, conditions: [CREDIT, 'No derivative works'], note: 'NoDerivatives: a sample is a derivative work, so this licence does not allow one.' };
  }
  const conditions = [CREDIT];
  if (kind.includes('sa')) conditions.push(SHARE);
  if (kind.includes('nc')) conditions.push(NONCOM);
  return { rights: kind.includes('nc') ? 'noncommercial' : 'reuse', label, url: link, conditions };
}

/**
 * Has US copyright in a published sound recording run out? (Music Modernization Act: before 1923
 * at the end of 2021; 1923-1946 after 100 years; 1947-1956 after 110; later ones not before 2067.)
 */
export function usRecordingExpired(year: number, now = new Date().getFullYear()): boolean {
  if (year < 1923) return true;
  if (year <= 1946) return now > year + 100;
  if (year <= 1956) return now > year + 110;
  return now > 2067;
}

/**
 * Anyone can upload to the Internet Archive and tick "public domain". That is reliable where the
 * uploader made the recording, or where the date bears it out, and wishful thinking elsewhere.
 */
export function weighUploaderClaim(licence: Licence, about: { ownWork: boolean; year?: number }, now?: number): Licence {
  if (licence.rights !== 'reuse' || licence.conditions.length) return licence;
  if (about.ownWork) return licence;
  if (about.year && usRecordingExpired(about.year, now)) {
    return { ...licence, note: `Published in ${about.year}: US copyright in the recording has expired. The composition, and other countries, can differ.` };
  }
  return {
    ...licence,
    rights: 'check',
    conditions: ['Confirm it really is public domain'],
    note: about.year
      ? `It is listed as public domain, but a recording from ${about.year} is often still in copyright.`
      : 'It is listed as public domain, but gives no date to back it up.',
  };
}

/** Is this much rights trouble acceptable? */
export function allows(filter: RightsFilter, rights: Rights): boolean {
  return filter === 'any' || rights === 'reuse' || (filter === 'some' && rights !== 'audition');
}
