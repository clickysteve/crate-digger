/** Runs the net in ear.ts off the main thread. */
import type { InferenceSession, Tensor } from 'onnxruntime-web';
import { BINS, FRAMES, KINDS, looks, SIZE, spectra } from './ear.ts';

type Ort = { InferenceSession: typeof InferenceSession; Tensor: typeof Tensor; env: { wasm: { numThreads?: number } } };
let ready: Promise<{ ort: Ort; session: InferenceSession }> | null = null;

async function load(model: string): Promise<{ ort: Ort; session: InferenceSession }> {
  const [ort, res] = await Promise.all([import('onnxruntime-web/wasm') as unknown as Promise<Ort>, fetch(model)]);
  if (!res.ok) throw new Error(`the sound model is missing (${res.status})`);
  ort.env.wasm.numThreads = 1;
  return { ort, session: await ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), { executionProviders: ['wasm'] }) };
}

onmessage = async (e: MessageEvent<{ id: number; model: string; mono: Float32Array; most: number }>) => {
  const { id, model, mono, most } = e.data;
  try {
    ready ??= load(model);
    ready.catch(() => (ready = null));
    const { ort, session } = await ready;
    const starts = looks(mono.length, most);
    const vecs = new Float32Array(starts.length * SIZE);
    const scores = new Float32Array(starts.length * KINDS);
    // a few at a time, to keep memory down
    for (let i = 0; i < starts.length; i += 8) {
      const some = starts.slice(i, i + 8);
      const out = await session.run({ mag: new ort.Tensor('float32', spectra(mono, some), [some.length, FRAMES, BINS]) });
      vecs.set(out['vec']!.data as Float32Array, i * SIZE);
      scores.set(out['scores']!.data as Float32Array, i * KINDS);
    }
    postMessage({ id, starts, vecs, scores }, { transfer: [vecs.buffer, scores.buffer] });
  } catch (err) {
    postMessage({ id, error: (err as Error).message || String(err) });
  }
};
