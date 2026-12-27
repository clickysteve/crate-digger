/** Audio opened from this computer. It is read here and nowhere else: `local:` addresses never leave the page. */
import type { SampleStore } from '@slopfactory/core/storage';

const PREFIX = 'local:';
const open = new Map<string, Blob>();
let store: SampleStore | null = null;

export const localUrl = (id: string): string => PREFIX + id;
export const localId = (url: string | undefined): string | null => (url?.startsWith(PREFIX) ? url.slice(PREFIX.length) : null);

/** Where kept files live between visits. */
export function useStore(s: SampleStore): void {
  store = s;
}

export function hold(id: string, file: Blob): void {
  open.set(id, file);
}

export async function localBlob(id: string): Promise<Blob | null> {
  const held = open.get(id);
  if (held) return held;
  const kept = await store?.get(id).catch(() => null);
  return kept ? new Blob([kept.bytes], { type: kept.type }) : null;
}

/** fetch(), but `local:` addresses are answered from memory or this browser's own storage, Range and all. */
export async function fetchAudio(url: string, init: RequestInit = {}): Promise<Response> {
  const id = localId(url);
  if (id === null) return fetch(url, init);
  const blob = await localBlob(id);
  init.signal?.throwIfAborted();
  if (!blob) return new Response(null, { status: 410 });
  const range = /bytes=(\d+)-(\d+)/.exec(new Headers(init.headers).get('range') ?? '');
  const part = range ? blob.slice(Number(range[1]), Number(range[2]) + 1) : blob;
  return new Response(part, { status: range ? 206 : 200, headers: { 'content-length': String(part.size) } });
}
