import { analyse } from './analyse.ts';
import { tempoOf } from './tempo.ts';

onmessage = (e: MessageEvent<{ id: number; what: 'passages' | 'tempo'; channels: Float32Array[]; sampleRate: number }>) => {
  const { id, what, channels, sampleRate } = e.data;
  try {
    postMessage({ id, result: what === 'tempo' ? tempoOf(channels, sampleRate) : analyse(channels, sampleRate) });
  } catch (err) {
    postMessage({ id, error: (err as Error).message });
  }
};
