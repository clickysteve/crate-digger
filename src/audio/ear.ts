/**
 * What a sound is like, as numbers that can be compared. YAMNet, a small net from Google that has
 * heard two million clips, listens to a second at a time and gives 1024 numbers for it, and a score
 * for each of 521 kinds of sound. Its first steps, the spectra, are taken here.
 */
import { fft } from '../vendor/goodbits/js/dsp/stretch/fft.js';

export const EAR_RATE = 16000;
export const FRAMES = 96;
export const BINS = 257;
export const KINDS = 521;
export const SIZE = 1024;
/** samples in one look: 96 frames of 25 ms, 10 ms apart */
export const PATCH = 15600;
const WIN = 400;
const HOP = 160;

const hann = Float32Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN));

/** Where to look in `n` samples: evenly spread, `most` looks at the outside. */
export function looks(n: number, most: number): number[] {
  const last = Math.max(0, n - PATCH);
  const count = Math.max(1, Math.min(most, Math.ceil(last / (PATCH / 2)) + 1));
  return Array.from({ length: count }, (_, i) => (count > 1 ? Math.round((last * i) / (count - 1)) : 0));
}

/** Magnitude spectra of each look, ready for the net. A sound shorter than a look is repeated to fill it. */
export function spectra(mono: Float32Array, starts: number[]): Float32Array<ArrayBuffer> {
  const out = new Float32Array(starts.length * FRAMES * BINS);
  const re = new Float64Array(512);
  const im = new Float64Array(512);
  const n = mono.length;
  starts.forEach((s, p) => {
    for (let f = 0; f < FRAMES; f++) {
      re.fill(0);
      im.fill(0);
      for (let i = 0; i < WIN; i++) re[i] = (n ? mono[(s + f * HOP + i) % n]! : 0) * hann[i]!;
      fft(re, im);
      const at = (p * FRAMES + f) * BINS;
      for (let k = 0; k < BINS; k++) out[at + k] = Math.hypot(re[k]!, im[k]!);
    }
  });
  return out;
}
