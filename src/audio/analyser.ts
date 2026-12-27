/** Runs analyse() and tempoOf() off the main thread, so the interface keeps moving while a recording is searched. */
import { toMono } from '../vendor/goodbits/js/dsp.js';
import type { Analysis } from './analyse.ts';

let worker: Worker | null = null;
let next = 1;
const waiting = new Map<number, { resolve: (a: never) => void; reject: (e: Error) => void }>();

function start(): Worker {
  const w = new Worker(new URL('./analyseWorker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
    const p = waiting.get(e.data.id);
    waiting.delete(e.data.id);
    if (e.data.error === undefined) p?.resolve(e.data.result as never);
    else p?.reject(new Error(e.data.error));
  };
  w.onerror = (e) => {
    for (const p of waiting.values()) p.reject(new Error(e.message || 'analysis failed'));
    waiting.clear();
    worker = null;
  };
  return w;
}

function ask<T>(what: 'passages' | 'tempo', channels: Float32Array[], sampleRate: number): Promise<T> {
  worker ??= start();
  const mono = channels.length === 1 ? channels[0]!.slice() : toMono(channels);
  return new Promise((resolve, reject) => {
    const id = next++;
    waiting.set(id, { resolve, reject });
    worker!.postMessage({ id, what, channels: [mono], sampleRate }, [mono.buffer]);
  });
}

export const analyseInBackground = (channels: Float32Array[], sampleRate: number): Promise<Analysis> => ask('passages', channels, sampleRate);
/** Beats per minute of a short stretch, or null when it has no steady beat. */
export const tempoInBackground = (channels: Float32Array[], sampleRate: number): Promise<number | null> => ask('tempo', channels, sampleRate);
