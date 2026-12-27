/** Your own files, as records. Not an archive to dig in, so it is not listed with the others. */
import { sha256Hex, type SampleStore } from '@slopfactory/core/storage';
import { guessCategory } from '../model/categories.ts';
import type { DigRecord, Source } from '../model/types.ts';
import { SourceError } from './http.ts';
import { hold, localBlob, localId, localUrl } from './local.ts';

const FORMATS = ['mp3', 'wav', 'flac', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'mp4', 'webm', 'aif', 'aiff'];
/** what a file picker should offer */
export const ACCEPT = `audio/*,${FORMATS.map((f) => `.${f}`).join()}`;
const MAX_BYTES = 500 * 1024 * 1024;

export const isOwnFile = (r: Pick<DigRecord, 'source'>): boolean => r.source === 'file';

export async function recordFromFile(file: File): Promise<DigRecord> {
  const format = file.name.toLowerCase().split('.').pop() ?? '';
  if (!FORMATS.includes(format)) throw new SourceError('unplayable', `“${file.name}” is not a sound file this can open.`);
  if (file.size > MAX_BYTES) throw new SourceError('unplayable', 'That file is over 500 MB, too big to open here.');
  // named by its contents, so the same file opened twice is the same record
  const id = await sha256Hex(await file.arrayBuffer());
  hold(id, file);
  const title = file.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim() || file.name;
  return {
    uid: `file:${id}`,
    source: 'file',
    id,
    title,
    creator: 'Unknown',
    category: guessCategory(title),
    licence: { rights: 'check', label: 'Rights not known', url: null, conditions: ['Make sure you may sample it'], note: 'This came from your own computer, so only you know where it is from and what may be done with it.' },
    pageUrl: '',
    tracks: [{ name: title, url: localUrl(id), format: format === 'oga' ? 'ogg' : format, bytes: file.size }],
    track: 0,
  };
}

/** Keep the audio of an opened file in this browser, so its record still plays next visit. */
export async function keepFile(r: DigRecord, store: SampleStore): Promise<void> {
  const id = localId(r.tracks?.[0]?.url);
  if (!id || (await store.has(id))) return;
  const blob = await localBlob(id);
  if (!blob) throw new SourceError('unplayable', 'The file is no longer open. Open it again first.');
  await store.put({ id, name: r.title, type: blob.type, size: blob.size, added: Date.now(), bytes: await blob.arrayBuffer() });
}

export const files: Source = {
  id: 'file',
  label: 'Your files',
  code: 'OWN',
  homepage: '',
  blurb: '',
  access: '',
  crates: [],
  ready: () => ({ ok: true }),
  search: async () => ({ records: [] }),
  dig: async () => [],
  resolve: async (r) => r,
};
