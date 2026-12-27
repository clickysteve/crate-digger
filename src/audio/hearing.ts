/** Listening from the page's side: bring a sound to the net's rate and hand it to the worker. */
import type { AudioData } from '@slopfactory/core/dsp';
import { EAR_RATE, KINDS, SIZE } from './ear.ts';

/** One look at a sound: where, what the net made of it, and how much it sounds like each kind. */
export interface Look {
  /** seconds from the start of what was listened to */
  at: number;
  vec: Float32Array;
  scores: Float32Array;
}

let worker: Worker | null = null;
let next = 1;
type Reply = { id: number; starts: number[]; vecs: Float32Array; scores: Float32Array; error?: string };
const waiting = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>();

function begin(): Worker {
  const w = new Worker(new URL('./earWorker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<Reply>) => {
    const p = waiting.get(e.data.id);
    waiting.delete(e.data.id);
    if (e.data.error === undefined) p?.resolve(e.data);
    else p?.reject(new Error(e.data.error));
  };
  w.onerror = (e) => {
    for (const p of waiting.values()) p.reject(new Error(e.message || 'the listener stopped'));
    waiting.clear();
    worker = null;
  };
  return w;
}

/** Listen to [start, end) seconds of some audio, with up to `most` looks spread across it. */
export async function hear(audio: AudioData, start: number, end: number, most: number): Promise<Look[]> {
  const { sampleRate, channels } = audio;
  const [a, b] = [Math.round(start * sampleRate), Math.min(channels[0]!.length, Math.round(end * sampleRate))];
  const n = Math.max(1, b - a);
  // the browser's own resampler: it takes out what would fold back down
  const ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil((n * EAR_RATE) / sampleRate)), EAR_RATE);
  const buf = ctx.createBuffer(channels.length, n, sampleRate);
  channels.forEach((c, i) => buf.copyToChannel(c.subarray(a, b) as Float32Array<ArrayBuffer>, i));
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start();
  const mono = (await ctx.startRendering()).getChannelData(0).slice();
  worker ??= begin();
  const r = await new Promise<Reply>((resolve, reject) => {
    const id = next++;
    waiting.set(id, { resolve, reject });
    worker!.postMessage({ id, model: new URL('models/yamnet.onnx', document.baseURI).href, mono, most }, [mono.buffer]);
  });
  return r.starts.map((s, i) => ({ at: s / EAR_RATE, vec: r.vecs.subarray(i * SIZE, (i + 1) * SIZE), scores: r.scores.subarray(i * KINDS, (i + 1) * KINDS) }));
}
