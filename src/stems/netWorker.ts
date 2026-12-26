/** Runs some of the four nets. On a GPU one of these runs them all; without one, several share them out. */
import type { InferenceSession, Tensor } from 'onnxruntime-web';
import { BINS, FRAMES } from './separate.ts';
import type { Stem } from './stems.ts';

type Ort = { InferenceSession: typeof InferenceSession; Tensor: typeof Tensor; env: { wasm: { numThreads?: number } } };
let ort: Ort;
const sessions = new Map<Stem, InferenceSession>();

onmessage = async (e: MessageEvent<{ id: number; gpu?: boolean; models?: Partial<Record<Stem, ArrayBuffer>>; x?: Float32Array<ArrayBuffer> }>) => {
  const { id, gpu, models, x } = e.data;
  try {
    if (models) {
      ort = (gpu ? await import('onnxruntime-web/webgpu') : await import('onnxruntime-web/wasm')) as unknown as Ort;
      // more threads need headers that a static host does not send
      ort.env.wasm.numThreads = 1;
      for (const [s, bytes] of Object.entries(models) as [Stem, ArrayBuffer][]) sessions.set(s, await ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: [gpu ? 'webgpu' : 'wasm'] }));
      postMessage({ id });
      return;
    }
    const y: Partial<Record<Stem, Float32Array>> = {};
    const input = new ort.Tensor('float32', x!, [2, 1, FRAMES, BINS]);
    for (const [s, session] of sessions) {
      const r = await session.run({ x: input });
      y[s] = (await r['y']!.getData()) as Float32Array;
      r['y']!.dispose();
    }
    postMessage({ id, y });
  } catch (err) {
    postMessage({ id, error: (err as Error).message || String(err) });
  }
};
