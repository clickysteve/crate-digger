/**
 * The tempo of one selected stretch. The search for good bits looks at six seconds at a time; a cut
 * is often a bar or two, so this asks a different question: of every tempo from 70 to 170, at which
 * one do the onsets best line up with themselves one, two, three... beats later?
 * Pure: runs in the analysis worker in the app and directly in the tests.
 */
import { multiBandOnsetStrengthCurve, pickOnsets, resampleLinear, toMono } from '../vendor/goodbits/js/dsp.js';

const RATE = 22050;
/** in anything shorter, a few hits line up by chance as often as not (a bar at 150 is 1.6 seconds) */
const LEAST = 1.59;
/** plenty to tell a tempo by */
const MOST = 40;
const LOW = 70;
const HIGH = 170;

/** Beats per minute to a tenth, or null when there is no steady beat to be found. */
export function tempoOf(channels: Float32Array[], sampleRate: number): number | null {
  const t = strongestBeat(channels, sampleRate);
  return t && t.fit >= believable(t.length) * (t.whole ? 0.65 : 1) ? Math.round(t.bpm * 10) / 10 : null;
}

/**
 * The fit a real beat should beat. Random hits line up by chance far more easily in two seconds
 * (95 in 100 score under 0.6) than in six (under 0.15), while a live drummer over six scores 0.2.
 * A selection exactly 4, 8, 16... beats long is evidence in itself, so it is believed sooner.
 */
const believable = (seconds: number): number => Math.max(0.17, Math.min(0.45, 0.95 / seconds));

/** The likeliest tempo, and how well the onsets fit it (1 is a perfect repeat), before asking if it is believable. */
export function strongestBeat(channels: Float32Array[], sampleRate: number): { bpm: number; fit: number; length: number; whole: boolean } | null {
  const full = toMono(channels.map((c) => c.subarray(0, Math.round(MOST * sampleRate))));
  const mono = sampleRate === RATE ? full : resampleLinear(full, sampleRate, RATE);
  const length = mono.length / RATE;
  if (length < LEAST) return null;
  // silence in front, so a hit on the very first sample still counts as an onset
  const pad = Math.round(RATE * 0.05);
  const padded = new Float32Array(mono.length + pad);
  padded.set(mono, pad);
  const { times, diffs } = multiBandOnsetStrengthCurve(padded, RATE, 20, 10);
  const hop = times[1] ?? 0.01;
  if (pickOnsets(times, diffs, 1.6, 0.09).length < 4) return null;

  const n = diffs.length;
  // one enormous hit must not outvote the rest, and onsets a hair apart should still meet
  const cap = [...diffs].sort((a, b) => a - b)[Math.floor(n * 0.985)]! || 1;
  const c = diffs.map((v) => Math.min(v, cap));
  const x = c.map((v, i) => 0.25 * (c[i - 1] ?? 0) + 0.5 * v + 0.25 * (c[i + 1] ?? 0));
  const m = x.reduce((s, v) => s + v, 0) / n;
  for (let i = 0; i < n; i++) x[i]! -= m;
  const zero = x.reduce((s, v) => s + v * v, 0);
  if (!zero) return null;
  const reach = Math.floor(n * 0.8);
  const ac = new Float64Array(reach + 2);
  for (let lag = 1; lag < ac.length; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += x[i]! * x[i + lag]!;
    ac[lag] = (s / zero) * (n / (n - lag));
  }
  const at = (lag: number): number => {
    const i = Math.floor(lag);
    return ac[i]! + (ac[i + 1]! - ac[i]!) * (lag - i);
  };

  let best = { bpm: 0, score: 0, fit: 0, whole: false };
  for (let bpm = LOW; bpm <= HIGH; bpm += 0.1) {
    const beat = 60 / bpm / hop;
    let sum = 0;
    let weight = 0;
    for (let k = 1; k <= 8 && k * beat < reach; k++) {
      // whole bars repeat most faithfully; the longest lags rest on the least evidence
      const w = (k % 4 === 0 ? 1.5 : k % 2 === 0 ? 1.2 : 1) * (1 - (k * beat) / n);
      sum += w * at(k * beat);
      weight += w;
    }
    if (!weight) continue;
    const fit = sum / weight;
    // between a tempo and its double, people mostly tap the one nearer 115
    // and a loop cut to length holds 4, 8, 16... beats
    const beats = Math.log2((length * bpm) / 60);
    const whole = beats > 1.5 && Math.abs(beats - Math.round(beats)) < 0.015;
    const score = fit * (whole ? 1.5 : 1) * Math.exp(-0.5 * (Math.log2(bpm / 115) / 0.7) ** 2);
    if (score > best.score) best = { bpm, score, fit, whole };
  }
  return best.bpm ? { bpm: best.bpm, fit: best.fit, length, whole: best.whole } : null;
}
