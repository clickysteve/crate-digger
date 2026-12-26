/** Splits one recording: signal processing here, the nets in workers of their own. */
import { separate } from './separate.ts';
import { STEMS, type Stem } from './stems.ts';

interface Net {
  ask(m: object, transfer?: Transferable[]): Promise<{ y?: Record<Stem, Float32Array> }>;
}

function net(): Net {
  const w = new Worker(new URL('./netWorker.ts', import.meta.url), { type: 'module' });
  let n = 0;
  const waiting = new Map<number, { resolve: (v: { y?: Record<Stem, Float32Array> }) => void; reject: (e: Error) => void }>();
  w.onmessage = (e: MessageEvent<{ id: number; y?: Record<Stem, Float32Array>; error?: string }>) => {
    const p = waiting.get(e.data.id);
    waiting.delete(e.data.id);
    if (e.data.error) p?.reject(new Error(e.data.error));
    else p?.resolve(e.data);
  };
  w.onerror = (e) => {
    for (const p of waiting.values()) p.reject(new Error(e.message || 'the separator stopped'));
    waiting.clear();
  };
  return { ask: (m, t = []) => new Promise((resolve, reject) => { waiting.set(++n, { resolve, reject }); w.postMessage({ id: n, ...m }, t); }) };
}

async function hasGpu(): Promise<boolean> {
  try {
    const { gpu } = navigator as unknown as { gpu?: { requestAdapter(): Promise<{ info?: { isFallbackAdapter?: boolean } } | null> } };
    const a = await gpu?.requestAdapter();
    return !!a && !a.info?.isFallbackAdapter;
  } catch {
    return false;
  }
}

async function start(models: Record<Stem, ArrayBuffer>, gpu: boolean): Promise<Net[]> {
  const cores = navigator.hardwareConcurrency || 2;
  const count = gpu || cores < 4 ? 1 : cores < 8 ? 2 : 4;
  const nets = Array.from({ length: count }, net);
  await Promise.all(nets.map((x, i) => x.ask({ gpu, models: Object.fromEntries(STEMS.filter((_, k) => k % count === i).map((s) => [s, models[s]])) })));
  return nets;
}

let nets: Net[] | null = null;
let onGpu = false;

onmessage = async (e: MessageEvent<{ models?: Record<Stem, ArrayBuffer>; channels: Float32Array[]; cpuOnly?: boolean }>) => {
  const { models, channels, cpuOnly } = e.data;
  try {
    if (!nets) {
      onGpu = !cpuOnly && (await hasGpu());
      nets = await start(models!, onGpu).catch((err) => {
        if (!onGpu) throw err;
        // a graphics card the runtime cannot use: the processor will do
        onGpu = false;
        return start(models!, false);
      });
    }
    const pool = nets;
    const stems = await separate(
      channels,
      async (x) => Object.assign({}, ...(await Promise.all(pool.map((n) => n.ask({ x })))).map((r) => r.y)) as Record<Stem, Float32Array>,
      (done, of) => postMessage({ progress: done / of }),
    );
    postMessage({ stems, gpu: onGpu }, { transfer: STEMS.flatMap((s) => stems[s].map((c) => c.buffer)) });
  } catch (err) {
    postMessage({ error: (err as Error).message || String(err) });
  }
};
