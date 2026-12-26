/**
 * Spleeter's signal processing: everything around the neural nets, which only ever see magnitudes.
 *
 *   STFT → (nets estimate each stem's magnitude) → ratio masks → masks × original spectrum → iSTFT
 *
 * The four masks add up to one, so the four stems add up to the recording. Works through the
 * recording 512 frames at a time, so memory does not grow with the spectrogram. Pure.
 */
import { fft } from '../vendor/goodbits/js/dsp/stretch/fft.js';
import { STEMS, type Stem } from './stems.ts';

export const RATE = 44100;
const N = 4096;
const HOP = 1024;
/** frames the nets take at once: about 12 seconds */
export const FRAMES = 512;
/** frequency bins they look at, up to 11 kHz; above that the average mask is used */
export const BINS = 1024;
const HALF = N / 2;
const PAD = N - HOP;
const EPS = 1e-10;
/** a periodic Hann window squared and overlapped four times always adds up to this */
const OVERLAP = 1.5;

const WINDOW = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));

/** Magnitudes in, [channel][frame][bin] flat, always two channels; each stem's estimate out. */
export type Nets = (magnitudes: Float32Array<ArrayBuffer>) => Promise<Record<Stem, Float32Array>>;

export const blocksIn = (samples: number): number => Math.ceil(Math.ceil((PAD + samples) / HOP) / FRAMES);

/** One or two channels at 44.1 kHz in; the same number out, per stem. */
export async function separate(channels: Float32Array[], nets: Nets, progress: (done: number, of: number) => void = () => {}): Promise<Record<Stem, Float32Array<ArrayBuffer>[]>> {
  const mono = channels.length === 1;
  const [left, right] = [channels[0]!, channels[1] ?? channels[0]!];
  const length = left.length;
  const frames = Math.ceil((PAD + length) / HOP);
  const blocks = blocksIn(length);
  const out = Object.fromEntries(STEMS.map((s) => [s, Array.from({ length: mono ? 1 : 2 }, () => new Float32Array(length))])) as Record<Stem, Float32Array<ArrayBuffer>[]>;

  // left and right go through one complex FFT together; kept for the block being worked on
  const specRe = Array.from({ length: FRAMES }, () => new Float64Array(N));
  const specIm = Array.from({ length: FRAMES }, () => new Float64Array(N));
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const maskL = new Float64Array(HALF + 1);
  const maskR = new Float64Array(HALF + 1);

  for (let block = 0; block < blocks; block++) {
    const here = Math.min(FRAMES, frames - block * FRAMES);
    const mag = new Float32Array(2 * FRAMES * BINS);
    for (let f = 0; f < here; f++) {
      const zr = specRe[f]!;
      const zi = specIm[f]!;
      const from = (block * FRAMES + f) * HOP - PAD;
      for (let i = 0; i < N; i++) {
        const at = from + i;
        const inside = at >= 0 && at < length;
        zr[i] = inside ? left[at]! * WINDOW[i]! : 0;
        zi[i] = inside ? right[at]! * WINDOW[i]! : 0;
      }
      fft(zr, zi);
      for (let k = 0; k < BINS; k++) {
        const m = (N - k) % N;
        // pull the two real signals' spectra apart
        mag[f * BINS + k] = Math.hypot(zr[k]! + zr[m]!, zi[k]! - zi[m]!) / 2;
        mag[(FRAMES + f) * BINS + k] = Math.hypot(zi[k]! + zi[m]!, zr[m]! - zr[k]!) / 2;
      }
    }

    const est = await nets(mag);
    const power = new Float32Array(mag.length);
    for (const s of STEMS) for (let i = 0; i < power.length; i++) power[i]! += est[s][i]! * est[s][i]!;

    for (const s of STEMS) {
      const e = est[s];
      for (let f = 0; f < here; f++) {
        for (const [mask, base] of [[maskL, f * BINS], [maskR, (FRAMES + f) * BINS]] as const) {
          let sum = 0;
          for (let k = 0; k < BINS; k++) {
            const v = e[base + k]!;
            sum += mask[k] = (v * v + EPS / 4) / (power[base + k]! + EPS);
          }
          mask.fill(sum / BINS, BINS);
        }
        const zr = specRe[f]!;
        const zi = specIm[f]!;
        for (let k = 0; k <= HALF; k++) {
          const m = (N - k) % N;
          const lr = ((zr[k]! + zr[m]!) / 2) * maskL[k]!;
          const li = ((zi[k]! - zi[m]!) / 2) * maskL[k]!;
          const rr = ((zi[k]! + zi[m]!) / 2) * maskR[k]!;
          const ri = ((zr[m]! - zr[k]!) / 2) * maskR[k]!;
          // conjugated, so a forward FFT does the inverse
          re[k] = lr - ri;
          im[k] = -(li + rr);
          re[m] = lr + ri;
          im[m] = -(rr - li);
        }
        fft(re, im);
        const from = (block * FRAMES + f) * HOP - PAD;
        const a = Math.max(0, -from);
        const b = Math.min(N, length - from);
        const L = out[s][0]!;
        const R = out[s][1];
        for (let i = a; i < b; i++) {
          const w = WINDOW[i]! / (N * OVERLAP);
          L[from + i]! += re[i]! * w;
          if (R) R[from + i]! -= im[i]! * w;
        }
      }
    }
    progress(block + 1, blocks);
  }
  return out;
}
