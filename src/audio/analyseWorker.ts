import { analyse } from './analyse.ts';

onmessage = (e: MessageEvent<{ id: number; channels: Float32Array[]; sampleRate: number }>) => {
  const { id, channels, sampleRate } = e.data;
  try {
    postMessage({ id, result: analyse(channels, sampleRate) });
  } catch (err) {
    postMessage({ id, error: (err as Error).message });
  }
};
