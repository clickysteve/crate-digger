/** Runs analyse() off the main thread, so the interface keeps moving while a recording is searched. */
import { toMono } from '../vendor/goodbits/js/dsp.js';
import type { Analysis } from './analyse.ts';

let worker: Worker | null = null;
let next = 1;
const waiting = new Map<number, { resolve: (a: Analysis) => void; reject: (e: Error) => void }>();

function start(): Worker {
  const w = new Worker(new URL('./analyseWorker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<{ id: number; result?: Analysis; error?: string }>) => {
    const p = waiting.get(e.data.id);
    waiting.delete(e.data.id);
    if (e.data.result) p?.resolve(e.data.result);
    else p?.reject(new Error(e.data.error));
  };
  w.onerror = (e) => {
    for (const p of waiting.values()) p.reject(new Error(e.message || 'analysis failed'));
    waiting.clear();
    worker = null;
  };
  return w;
}

export function analyseInBackground(channels: Float32Array[], sampleRate: number): Promise<Analysis> {
  worker ??= start();
  const mono = channels.length === 1 ? channels[0]!.slice() : toMono(channels);
  return new Promise((resolve, reject) => {
    const id = next++;
    waiting.set(id, { resolve, reject });
    worker!.postMessage({ id, channels: [mono], sampleRate }, [mono.buffer]);
  });
}
