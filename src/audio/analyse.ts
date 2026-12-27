/**
 * Finding the good bits. Four kinds of passage are looked for:
 *   rhythm    a steady pulse: onsets that line up with themselves one beat later
 *   hit       an isolated sound with quiet on both sides
 *   texture   a stretch that holds steady, tonal (a drone) or not (a noise bed), and is unlike the rest
 *   change    the moment the sound turns into something else
 * Envelopes, onsets and the noise-floor gate are The Good Bits' own (src/vendor/goodbits).
 * Pure: runs in a worker in the app and directly in the tests.
 */
import { computePeaksInRange, computeRmsEnvelope, estimateNoiseFloorDb, linToDb, multiBandOnsetStrengthCurve, nonSilentRegions, pickOnsets, resampleLinear, toMono } from '../vendor/goodbits/js/dsp.js';
import { fft } from '../vendor/goodbits/js/dsp/stretch/fft.js';

export type PassageKind = 'rhythm' | 'hit' | 'texture' | 'change';

export interface Passage {
  kind: PassageKind;
  /** seconds from the start of the analysed audio */
  start: number;
  end: number;
  /** 0..1, comparable between kinds */
  score: number;
  /** what was heard, in a few words */
  label: string;
  bpm?: number;
}

export interface Analysis {
  passages: Passage[];
  /** index of the passage to play first, -1 when nothing stood out */
  best: number;
}

const RATE = 22050;
const SIZE = 1024;
const HOP = 512;

const clamp = (x: number, lo = 0, hi = 1): number => Math.max(lo, Math.min(hi, x));
const mean = (xs: ArrayLike<number>, a = 0, b = xs.length): number => {
  let s = 0;
  for (let i = a; i < b; i++) s += xs[i]!;
  return b > a ? s / (b - a) : 0;
};
const sd = (xs: ArrayLike<number>, a: number, b: number): number => {
  const m = mean(xs, a, b);
  let s = 0;
  for (let i = a; i < b; i++) s += (xs[i]! - m) ** 2;
  return b > a ? Math.sqrt(s / (b - a)) : 0;
};

/**
 * The level below which a stretch is only room noise. In a recording that never goes quiet the
 * "floor" is the music itself, so it is never allowed to rule out anything plainly audible.
 */
const audible = (floorDb: number, margin: number): number => Math.max(-55, Math.min(floorDb + margin, -40));

export interface Features {
  hop: number;
  n: number;
  /** dB */
  level: Float32Array;
  /** spectral centroid, octaves above 50 Hz */
  bright: Float32Array;
  /** 0 = a pure tone, 1 = white noise */
  flat: Float32Array;
  /** share of energy below 250 Hz */
  low: Float32Array;
  /** Hz of the strongest partial */
  peakHz: Float32Array;
}

export function features(mono: Float32Array): Features {
  const n = Math.max(0, Math.floor((mono.length - SIZE) / HOP) + 1);
  const out: Features = { hop: HOP / RATE, n, level: new Float32Array(n), bright: new Float32Array(n), flat: new Float32Array(n), low: new Float32Array(n), peakHz: new Float32Array(n) };
  const win = Float32Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  const half = SIZE / 2;
  const hz = RATE / SIZE;
  for (let f = 0; f < n; f++) {
    let e = 0;
    for (let i = 0; i < SIZE; i++) {
      const s = mono[f * HOP + i]!;
      e += s * s;
      re[i] = s * win[i]!;
      im[i] = 0;
    }
    fft(re, im);
    let sum = 0;
    let weighted = 0;
    let logs = 0;
    let lows = 0;
    let top = 0;
    let topBin = 0;
    for (let k = 2; k < half; k++) {
      const p = re[k]! * re[k]! + im[k]! * im[k]! + 1e-12;
      sum += p;
      weighted += p * k * hz;
      logs += Math.log(p);
      if (k * hz < 250) lows += p;
      if (p > top) {
        top = p;
        topBin = k;
      }
    }
    out.level[f] = linToDb(Math.sqrt(e / SIZE));
    out.bright[f] = Math.log2(Math.max(50, weighted / sum) / 50);
    out.flat[f] = Math.exp(logs / (half - 2)) / (sum / (half - 2));
    out.low[f] = lows / sum;
    out.peakHz[f] = topBin * hz;
  }
  return out;
}

/** Strongest repeat of an onset curve against itself, as beats per minute. */
export function pulse(curve: ArrayLike<number>, a: number, b: number, hop: number): { bpm: number; strength: number } {
  const m = mean(curve, a, b);
  const x: number[] = [];
  for (let i = a; i < b; i++) x.push(curve[i]! - m);
  const zero = x.reduce((s, v) => s + v * v, 0) || 1;
  const lagMin = Math.round(60 / 180 / hop);
  const lagMax = Math.min(x.length >> 1, Math.round(60 / 55 / hop));
  let best = 0;
  let bestLag = 0;
  const ac: number[] = [];
  for (let lag = lagMin - 1; lag <= lagMax + 1; lag++) {
    let s = 0;
    for (let i = 0; i + lag < x.length; i++) s += x[i]! * x[i + lag]!;
    ac[lag] = (s / zero) * (x.length / (x.length - lag));
  }
  for (let lag = lagMin; lag <= lagMax; lag++) {
    const v = ac[lag]!;
    if (v > best && v >= ac[lag - 1]! && v >= ac[lag + 1]!) {
      best = v;
      bestLag = lag;
    }
  }
  if (!bestLag) return { bpm: 0, strength: 0 };
  // a parabola through the peak gives a finer tempo than the 10 ms grid
  const [l, c, r] = [ac[bestLag - 1]!, ac[bestLag]!, ac[bestLag + 1]!];
  const shift = l + r - 2 * c ? (0.5 * (l - r)) / (l + r - 2 * c) : 0;
  let bpm = 60 / ((bestLag + clamp(shift, -0.5, 0.5)) * hop);
  while (bpm < 70) bpm *= 2;
  while (bpm > 170) bpm /= 2;
  return { bpm, strength: clamp(best) };
}

function rhythms(mono: Float32Array, floorDb: number, level: { times: number[]; vals: number[] }): Passage[] {
  const { times, diffs } = multiBandOnsetStrengthCurve(mono, RATE, 20, 10);
  const hop = times[1] ?? 0.01;
  const WIN = Math.round(6 / hop);
  const out: Passage[] = [];
  if (times.length < WIN) return out;
  const hits = pickOnsets(times, diffs, 1.6, 0.09);
  for (let a = 0; a + WIN <= times.length; a += Math.round(1.5 / hop)) {
    if (linToDb(mean(level.vals, a, a + WIN)) < audible(floorDb, 6)) continue;
    const { bpm, strength } = pulse(diffs, a, a + WIN, hop);
    const t0 = a * hop;
    const inside = hits.filter((t) => t >= t0 && t < t0 + 6);
    if (strength < 0.22 || inside.length < 6) continue;
    // start on the strongest onset in the first beat, and last a whole number of beats
    const beat = 60 / bpm;
    let start = t0;
    let peak = -1;
    for (let i = a; i < a + Math.round(beat / hop) && i < diffs.length; i++) {
      if (diffs[i]! > peak) {
        peak = diffs[i]!;
        start = times[i]!;
      }
    }
    start = Math.max(0, start - 0.005);
    const beats = beat * 8 <= 6.5 ? 8 : 4;
    const end = start + beat * beats;
    if (end * RATE > mono.length) continue;
    out.push({ kind: 'rhythm', start, end, score: clamp(0.35 + strength * 0.85), label: `pulse, about ${Math.round(bpm)} bpm`, bpm: Math.round(bpm * 10) / 10 });
  }
  return out;
}

function isolated(level: { times: number[]; vals: number[] }, floorDb: number, total: number): Passage[] {
  const top = Math.max(...level.vals.map(linToDb));
  const range = top - floorDb;
  if (range < 14) return [];
  const gate = floorDb + Math.max(8, range * 0.3);
  const regions = nonSilentRegions(level.times, level.vals, gate, 0.12);
  const out: Passage[] = [];
  regions.forEach(([a, b], i) => {
    const before = a - (regions[i - 1]?.[1] ?? 0);
    const after = (regions[i + 1]?.[0] ?? total) - b;
    const len = b - a;
    if (len < 0.04 || len > 4 || before < 0.2 || after < 0.2) return;
    const hop = level.times[1] ?? 0.01;
    let peak = -180;
    for (let k = Math.floor(a / hop); k < b / hop && k < level.vals.length; k++) peak = Math.max(peak, linToDb(level.vals[k]!));
    // a speck in the last of a note dying away is clear of the silence, but nobody would call it a hit.
    // something short is mostly one sound, so there it has to be nearly as loud as the loudest
    if (peak < top - (total < 30 ? 10 : 30)) return;
    const over = peak - floorDb;
    const room = clamp(Math.min(before, after) / 1.2);
    out.push({
      kind: 'hit',
      start: Math.max(0, a - 0.01),
      end: Math.min(total, b + Math.min(0.25, after * 0.6)),
      score: clamp(0.25 + over / 90 + room * 0.25),
      label: `${len < 1 ? `${Math.round(len * 100) / 100}s hit` : `${len.toFixed(1)}s sound`}, ${Math.round(over)} dB clear`,
    });
  });
  return out;
}

function textures(f: Features, floorDb: number): Passage[] {
  const w = Math.round(5 / f.hop);
  const out: Passage[] = [];
  if (f.n < w) return out;
  const all = { bright: mean(f.bright), flat: mean(f.flat), low: mean(f.low) };
  for (let a = 0; a + w <= f.n; a += Math.round(1.25 / f.hop)) {
    const b = a + w;
    const level = mean(f.level, a, b);
    if (level < audible(floorDb, 4)) continue;
    const steady = clamp(1 - sd(f.level, a, b) / 6) * clamp(1 - sd(f.bright, a, b) / 0.9);
    if (steady < 0.35) continue;
    const flat = mean(f.flat, a, b);
    const bright = mean(f.bright, a, b);
    const odd = clamp(Math.abs(bright - all.bright) / 1.5 + Math.abs(flat - all.flat) * 3 + Math.abs(mean(f.low, a, b) - all.low) * 1.2);
    const tonal = clamp(1 - flat * 12);
    const hz = [...f.peakHz.subarray(a, b)].sort((x, y) => x - y)[w >> 1]!;
    const label = tonal > 0.6 ? `held tone around ${Math.round(hz)} Hz` : flat > 0.25 ? 'steady noise bed' : bright < 2.5 ? 'dark, steady texture' : 'steady texture';
    out.push({ kind: 'texture', start: a * f.hop, end: b * f.hop, score: clamp(0.2 + steady * 0.3 + odd * 0.4 + tonal * 0.15), label });
  }
  return out;
}

function changes(f: Features, floorDb: number): Passage[] {
  const w = Math.round(2.5 / f.hop);
  const out: Passage[] = [];
  if (f.n < w * 2 + 2) return out;
  const nov = new Float32Array(f.n);
  // running totals, so each step costs the same however wide the comparison
  const sum = (xs: Float32Array): Float64Array => {
    const s = new Float64Array(xs.length + 1);
    for (let i = 0; i < xs.length; i++) s[i + 1] = s[i]! + xs[i]!;
    return s;
  };
  const lev = sum(f.level.map((v) => Math.max(v, floorDb)));
  const [bri, fla, low] = [sum(f.bright), sum(f.flat), sum(f.low)];
  /** mean of the stretch after i, less the mean of the stretch before */
  const step = (s: Float64Array, i: number): number => (s[i + w]! - 2 * s[i]! + s[i - w]!) / w;
  const parts = (i: number): [number, string, string][] => [
    [step(bri, i) / 1.5, 'turns brighter', 'turns darker'],
    [step(fla, i) * 3, 'breaks into noise', 'settles into a tone'],
    [step(low, i), 'the low end arrives', 'the low end drops out'],
    [step(lev, i) / 20, 'gets louder', 'drops down'],
  ];
  for (let i = w; i + w < f.n; i++) nov[i] = parts(i).reduce((s, [v]) => s + Math.abs(v), 0);
  const m = mean(nov, w, f.n - w);
  const s = sd(nov, w, f.n - w);
  for (let i = w + 1; i + w + 1 < f.n; i++) {
    const v = nov[i]!;
    if (v < 0.45 || v < m + 1.5 * s || v < nov[i - 1]! || v < nov[i + 1]!) continue;
    const t = i * f.hop;
    const [by, up, down] = parts(i).reduce((a, b) => (Math.abs(b[0]) > Math.abs(a[0]) ? b : a));
    out.push({ kind: 'change', start: Math.max(0, t - 1), end: Math.min(f.n * f.hop, t + 3.5), score: clamp(0.3 + v * 0.35), label: by > 0 ? up : down });
  }
  return out;
}

/** Keep the best, spread out: no two that mostly cover the same ground, and a mix of kinds. */
export function choose(all: Passage[], max = 12, perKind = 4): Passage[] {
  const kept: Passage[] = [];
  const count = new Map<PassageKind, number>();
  for (const p of [...all].sort((a, b) => b.score - a.score)) {
    if (kept.length >= max) break;
    if ((count.get(p.kind) ?? 0) >= perKind) continue;
    const clash = kept.some((k) => {
      const shared = Math.min(k.end, p.end) - Math.max(k.start, p.start);
      return shared > 0.5 * Math.min(k.end - k.start, p.end - p.start) && !(p.kind === 'hit' && k.kind !== 'hit');
    });
    if (clash) continue;
    kept.push(p);
    count.set(p.kind, (count.get(p.kind) ?? 0) + 1);
  }
  return kept.sort((a, b) => a.start - b.start);
}

export function analyse(channels: Float32Array[], sampleRate: number): Analysis {
  const full = toMono(channels);
  const mono = sampleRate === RATE ? full : resampleLinear(full, sampleRate, RATE);
  const total = mono.length / RATE;
  if (total < 0.2) return { passages: [], best: -1 };
  const level = computeRmsEnvelope(mono, RATE, 20, 10);
  const floorDb = Math.max(-75, estimateNoiseFloorDb(level.vals, 0.1));
  const f = features(mono);
  const passages = choose([...rhythms(mono, floorDb, level), ...isolated(level, floorDb, total), ...textures(f, floorDb), ...changes(f, floorDb)]);
  let best = -1;
  passages.forEach((p, i) => {
    if (best < 0 || p.score > passages[best]!.score) best = i;
  });
  return { passages, best };
}

/** Peaks for drawing `bins` columns of [start, end) seconds. */
export function peaks(mono: Float32Array, sampleRate: number, start: number, end: number, bins: number): Float32Array {
  return computePeaksInRange(mono, start * sampleRate, end * sampleRate, bins) as Float32Array;
}
