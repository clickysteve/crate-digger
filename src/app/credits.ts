/** Saying where a sound came from: credit lines, WAV tags and file names. */
import { fileName, slug } from '@slopfactory/core/export';
import type { CutSettings } from '../audio/fragment.ts';
import type { WavTags } from '../audio/wavInfo.ts';
import { RIGHTS_LABEL } from '../model/licence.ts';
import type { DigRecord } from '../model/types.ts';
import { stemsLabel } from '../stems/stems.ts';
import { isOwnFile } from '../sources/files.ts';
import { sourceById } from '../sources/registry.ts';

export const clock = (s: number): string => {
  const t = Math.max(0, Math.round(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(t % 60).padStart(2, '0')}`;
};

export const sourceName = (r: DigRecord): string => sourceById(r.source)?.label ?? r.source;

const trackName = (r: DigRecord): string => {
  const t = r.tracks && r.tracks.length > 1 ? r.tracks[r.track]?.name : undefined;
  return t && t !== r.title ? ` (${t})` : '';
};

export function changesMade(c: CutSettings): string {
  const did = ['excerpt'];
  if (c.stems) did.push(`${stemsLabel(c.stems)} split out with Spleeter`);
  if (c.pitch) did.push(`pitched ${c.pitch > 0 ? '+' : ''}${c.pitch} semitones`);
  if (c.reverse) did.push('reversed');
  if (c.normalise) did.push('level adjusted');
  return did.join(', ');
}

/** Title, author, source, licence: what Creative Commons asks a credit to say. */
export function creditLine(r: DigRecord, cut?: CutSettings): string {
  const changes = cut ? ` Changes: ${changesMade(cut)}.` : '';
  if (isOwnFile(r)) return `“${r.title}”, from a file opened on this computer. ${r.licence.label}.${changes}`;
  const year = r.date?.slice(0, 4);
  return `“${r.title}”${trackName(r)} by ${r.creator}${year ? ` (${year})` : ''}, via ${sourceName(r)}. ${r.licence.label}${r.licence.url ? ` (${r.licence.url})` : ''}. ${r.pageUrl}${changes}`;
}

export function wavTags(r: DigRecord, cut: CutSettings, offset: number): WavTags {
  const conditions = r.licence.conditions.length ? ` Conditions: ${r.licence.conditions.join('; ')}.` : '';
  return {
    title: `${r.title}${trackName(r)}`,
    artist: r.creator,
    copyright: `${r.licence.label}${r.licence.url ? ` ${r.licence.url}` : ''} [${RIGHTS_LABEL[r.licence.rights]}]`,
    source: r.pageUrl,
    comment: `${creditLine(r, cut)}${conditions} From ${clock(offset + cut.start)}. Dug with CRATE DIGGER.`,
    ...(r.date ? { date: r.date } : {}),
  };
}

/** A whole recording, saved as it was published. */
export function recordingFileName(r: DigRecord, format: string): string {
  const t = r.tracks && r.tracks.length > 1 ? r.tracks[r.track]?.name : undefined;
  return fileName([slug(r.title, 48) || slug(r.id, 48) || 'recording', t && t !== r.title ? slug(t, 36) : '', r.source], format);
}

export function cutFileName(r: DigRecord, cut: CutSettings, offset: number, bpm?: number): string {
  const st = cut.pitch;
  const tempo = bpm ? Math.round(cut.pitchMode === 'tape' ? bpm * 2 ** (st / 12) : bpm) : 0;
  return fileName([tempo ? `${tempo}bpm` : '', slug(r.title, 36) || slug(r.id, 36) || 'recording', cut.stems ? slug(stemsLabel(cut.stems), 24) : '', r.source, clock(offset + cut.start).replace(/:/g, '-'), st ? `${st > 0 ? 'up' : 'down'}${Math.abs(st)}` : ''], 'wav');
}
