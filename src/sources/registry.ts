/** Every archive CRATE DIGGER knows. To add one: write a Source, list it here, give it a colour in style.css. */
import type { Source, SourceId } from '../model/types.ts';
import { archive } from './archive.ts';
import { bbc } from './bbc.ts';
import { commons } from './commons.ts';
import { freesound } from './freesound.ts';
import { nasa } from './nasa.ts';

export const SOURCES: readonly Source[] = [archive, commons, freesound, nasa, bbc];

export const sourceById = (id: SourceId): Source | undefined => SOURCES.find((s) => s.id === id);
