/** Splitting from the page's side: get the model (once), then hand recordings to the worker. */
import type { AudioData } from '@slopfactory/core/dsp';
import { isAbort, SourceError } from '../sources/http.ts';
import { RATE } from './separate.ts';
import { MODEL_BYTES, MODEL_SHA256, modelUrl, STEMS, type Stem } from './stems.ts';

export type Stems = Record<Stem, AudioData>;
export type Step = { doing: 'model' | 'split'; progress: number };

const CACHE = 'crate-digger.spleeter';
let models: Record<Stem, ArrayBuffer> | null = null;
let worker: Worker | null = null;

/** Is the model already in this browser? */
export async function haveModel(): Promise<boolean> {
  if (models || worker) return true;
  try {
    const c = await caches.open(CACHE);
    return (await Promise.all(STEMS.map((s) => c.match(modelUrl(s))))).every(Boolean);
  } catch {
    return false;
  }
}

const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function getModel(signal: AbortSignal, progress: (f: number) => void): Promise<Record<Stem, ArrayBuffer>> {
  // private windows and full disks can refuse the cache; then it is fetched again next time
  const cache = await caches.open(CACHE).catch(() => null);
  const got = new Map<Stem, number>();
  const report = (s: Stem, n: number): void => {
    got.set(s, n);
    progress(Math.min(1, [...got.values()].reduce((a, b) => a + b, 0) / (MODEL_BYTES * STEMS.length)));
  };
  const one = async (s: Stem): Promise<ArrayBuffer> => {
    const url = modelUrl(s);
    const kept = await cache?.match(url);
    let bytes: ArrayBuffer;
    if (kept) bytes = await kept.arrayBuffer();
    else {
      try {
        const res = await fetch(url, { signal, credentials: 'omit' });
        if (!res.ok || !res.body) throw new Error(String(res.status));
        const parts: Uint8Array<ArrayBuffer>[] = [];
        let n = 0;
        const reader = res.body.getReader();
        for (let r = await reader.read(); !r.done; r = await reader.read()) {
          parts.push(r.value as Uint8Array<ArrayBuffer>);
          report(s, (n += r.value.length));
        }
        bytes = await new Blob(parts).arrayBuffer();
      } catch (e) {
        if (signal.aborted || isAbort(e)) throw e;
        throw new SourceError('offline', 'The stem model could not be downloaded. Try again in a minute.');
      }
    }
    if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== MODEL_SHA256[s]) {
      await cache?.delete(url);
      throw new SourceError('failed', 'The stem model arrived damaged. Try again.');
    }
    if (!kept) await cache?.put(url, new Response(bytes)).catch(() => {});
    report(s, MODEL_BYTES);
    return bytes;
  };
  const all = await Promise.all(STEMS.map(async (s) => [s, await one(s)] as const));
  return Object.fromEntries(all) as Record<Stem, ArrayBuffer>;
}

/** The nets were trained at 44.1 kHz. */
async function atRate(audio: AudioData): Promise<Float32Array<ArrayBuffer>[]> {
  if (audio.sampleRate === RATE) return audio.channels.map((c) => c.slice());
  const n = audio.channels[0]!.length;
  const ctx = new OfflineAudioContext(audio.channels.length, Math.ceil((n * RATE) / audio.sampleRate), RATE);
  const buf = ctx.createBuffer(audio.channels.length, n, audio.sampleRate);
  audio.channels.forEach((c, i) => buf.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start();
  const out = await ctx.startRendering();
  return audio.channels.map((_, i) => out.getChannelData(i).slice());
}

export async function split(audio: AudioData, signal: AbortSignal, onstep: (s: Step) => void, cpuOnly = false): Promise<Stems> {
  if (!worker) {
    onstep({ doing: 'model', progress: 0 });
    models ??= await getModel(signal, (progress) => onstep({ doing: 'model', progress }));
  }
  onstep({ doing: 'split', progress: 0 });
  const channels = await atRate(audio);
  signal.throwIfAborted();
  const fresh = !worker;
  const w = (worker ??= new Worker(new URL('./splitWorker.ts', import.meta.url), { type: 'module' }));
  const stop = (): void => {
    w.terminate();
    if (worker === w) worker = null;
  };
  return new Promise<Stems>((resolve, reject) => {
    // a split under way cannot be interrupted, only abandoned; the next one starts a new worker
    const quit = (): void => {
      stop();
      reject(signal.reason);
    };
    signal.addEventListener('abort', quit, { once: true });
    const fail = (m: string): void => {
      signal.removeEventListener('abort', quit);
      stop();
      reject(new SourceError('failed', `The stems could not be split: ${m}`));
    };
    w.onerror = (e) => fail(e.message || 'the worker stopped');
    w.onmessage = (e: MessageEvent<{ progress?: number; error?: string; stems?: Record<Stem, Float32Array[]>; gpu?: boolean }>) => {
      const { progress, error, stems } = e.data;
      if (progress !== undefined) return onstep({ doing: 'split', progress });
      if (error) return fail(error);
      signal.removeEventListener('abort', quit);
      resolve(Object.fromEntries(STEMS.map((s) => [s, { sampleRate: RATE, channels: stems![s] }])) as Stems);
    };
    w.postMessage({ channels, cpuOnly, ...(fresh ? { models: models! } : {}) }, channels.map((c) => c.buffer));
  });
}
