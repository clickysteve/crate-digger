/** Every archive CRATE DIGGER knows. To add one: write a Source, list it here, give it a colour in style.css. */
import type { DigRecord, Source, SourceContext, SourceId } from '../model/types.ts';
import { archive } from './archive.ts';
import { bbc } from './bbc.ts';
import { commons } from './commons.ts';
import { files } from './files.ts';
import { freesound } from './freesound.ts';
import { SourceError } from './http.ts';
import { nasa } from './nasa.ts';
import { samples } from './samples.ts';
import { zenodo } from './zenodo.ts';

export const SOURCES: readonly Source[] = [archive, commons, freesound, zenodo, samples, nasa, bbc];

export const sourceById = (id: SourceId): Source | undefined => (id === files.id ? files : SOURCES.find((s) => s.id === id));

/** The record a web address points at, whichever archive it belongs to. */
export async function recordFromLink(text: string, ctx: SourceContext): Promise<DigRecord> {
  const url = asLink(text);
  for (const s of url ? SOURCES : []) {
    const found = s.open?.(url!, ctx);
    if (found) return found;
  }
  throw new SourceError('unplayable', `That is not a link to a recording at ${SOURCES.slice(0, -1).map((s) => s.label).join(', ')} or ${SOURCES.at(-1)!.label}. For anything else, download it and open the file.`);
}

/** A web address, with or without its https://, or null for ordinary words. */
export function asLink(text: string): URL | null {
  const t = text.trim();
  if (/\s/.test(t) || !/^(https?:\/\/|[\w-]+(\.[\w-]+)+\/)/i.test(t)) return null;
  try {
    return new URL(/^https?:/i.test(t) ? t : `https://${t}`);
  } catch {
    return null;
  }
}
