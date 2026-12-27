/** Fetching JSON from archives, with errors a person can read. */
import { fetchAudio } from './local.ts';

export type SourceErrorCode = 'busy' | 'limit' | 'auth' | 'offline' | 'unplayable' | 'failed';

export class SourceError extends Error {
  constructor(readonly code: SourceErrorCode, message: string) {
    super(message);
    this.name = 'SourceError';
  }
}

export const isAbort = (e: unknown): boolean => (e as Error | null)?.name === 'AbortError';

const TIMEOUT = 20_000;

/** Abort on the caller's signal or after `ms`. */
export function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const t = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, t]) : t;
}

export async function getJson<T>(who: string, url: string, signal?: AbortSignal, headers?: Record<string, string>, body?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { signal: withTimeout(signal, TIMEOUT), credentials: 'omit', ...(headers ? { headers } : {}), ...(body ? { method: 'POST', body } : {}) });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new SourceError('offline', (e as Error).name === 'TimeoutError' ? `${who} took too long to answer.` : `${who} could not be reached.`);
  }
  if (res.status === 429) throw new SourceError('limit', `${who} is limiting requests just now. Try again later.`);
  if (res.status === 401 || res.status === 403) throw new SourceError('auth', `${who} refused the request.`);
  if (!res.ok) throw new SourceError(res.status >= 500 ? 'busy' : 'failed', `${who} answered with an error (${res.status}).`);
  try {
    return (await res.json()) as T;
  } catch {
    throw new SourceError('failed', `${who} sent something unreadable.`);
  }
}

/** Wait for something shared with other callers, but stop waiting when this caller gives up. */
export function orAbort<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  return new Promise((resolve, reject) => {
    const stop = (): void => reject(signal.reason as Error);
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** The two longest words of a title: enough to find its relations. */
export function keyWords(title: string): string {
  const words: string[] = title.replace(/\.\w{2,4}$/, '').match(/\p{L}{4,}/gu) ?? [];
  const best = [...new Set(words)].filter((w) => !/^(sound|sounds|audio|recording|record|with|from|this|that|live|track|part|side|untitled|unknown|stereo|mono)$/i.test(w)).sort((a, b) => b.length - a.length).slice(0, 2);
  return words.filter((w, i) => best.includes(w) && words.indexOf(w) === i).join(' ');
}

export const one = (v: unknown): string => (Array.isArray(v) ? String(v[0] ?? '') : v === undefined || v === null ? '' : String(v));

/** Archive descriptions are HTML. Keep the words only (parsed as inert text, never inserted). */
export function plainText(html: string): string {
  return html
    .replace(/<(br|\/p|\/div|\/li)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&#(\d+);/g, (_, n: string) => safeChar(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => safeChar(parseInt(n, 16)))
    .replace(/&(nbsp|amp|lt|gt|quot|apos);/g, (_, n: string) => ({ nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[n]!)
    .replace(/\s+/g, ' ')
    .trim();
}

const safeChar = (n: number): string => (n > 31 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ');

/** "221", "03:41" or "1:02:03" to seconds. */
export function parseDuration(v: unknown): number | undefined {
  const s = one(v).trim();
  if (!s) return undefined;
  const parts = s.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return undefined;
  const t = parts.reduce((a, n) => a * 60 + n, 0);
  return t > 0 ? t : undefined;
}

/** Only web links from archives are ever followed; http is upgraded. */
export function httpsUrl(u: string): string {
  const s = u.trim().replace(/^\/\//, 'https://').replace(/^http:\/\//i, 'https://');
  return /^https:\/\//i.test(s) ? s : '';
}

export const pick = <T>(xs: readonly T[], random: () => number): T => xs[Math.min(xs.length - 1, Math.floor(random() * xs.length))]!;

export function shuffle<T>(xs: readonly T[], random: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/**
 * Size of a file the archive did not describe: 0 if it will not say, null if it cannot be read
 * from a browser. A GET that is dropped at once, since HEAD is not always given CORS headers;
 * Content-Length is readable across origins.
 */
export async function sizeOf(url: string, signal?: AbortSignal): Promise<number | null> {
  try {
    const r = await fetchAudio(url, { signal: withTimeout(signal, 15_000), credentials: 'omit' });
    await r.body?.cancel();
    return r.ok ? Number(r.headers.get('content-length')) || 0 : null;
  } catch (e) {
    if (signal?.aborted) throw e;
    return null;
  }
}
