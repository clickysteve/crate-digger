/**
 * A cut: a stretch of a recording and what to do to it. Rendering is one pure function, used for
 * the audition and the export alike, so what you hear is the file you get.
 *
 *   cut → reverse → pitch → normalise → fades
 */
import { identityTransform, type AudioData, type SampleTransform } from '@slopfactory/core/dsp';
import { peakOf } from '@slopfactory/core/sampler';
import { tidyStems, type Stem } from '../stems/stems.ts';
import { applyFades } from '../vendor/goodbits/js/dsp.js';

export interface CutSettings {
  /** seconds from the start of the audio on the deck */
  start: number;
  end: number;
  /** semitones, -24..24 */
  pitch: number;
  /** tape: pitch and speed move together. keep: the length stays put (Good Bits' stretch) */
  pitchMode: 'tape' | 'keep';
  normalise: boolean;
  /** ms */
  fadeIn: number;
  fadeOut: number;
  reverse: boolean;
  /** cut from these stems only; absent means the recording as it was */
  stems?: Stem[];
}

export const NORMALISE_DB = -0.5;
export const MIN_CUT = 0.01;
export const MAX_CUT = 120;

export const defaultCut = (start = 0, end = 0): CutSettings => ({ start, end, pitch: 0, pitchMode: 'tape', normalise: true, fadeIn: 3, fadeOut: 10, reverse: false });

/** Repair settings from storage, or from a drag that went off the edge. */
export function repairCut(c: Partial<CutSettings>, duration: number): CutSettings {
  const num = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
  const d = defaultCut();
  const a = num(c.start, 0, duration, 0);
  const b = num(c.end, 0, duration, duration);
  let [start, end] = a <= b ? [a, b] : [b, a];
  end = Math.min(end, start + MAX_CUT);
  if (end - start < MIN_CUT) {
    end = Math.min(duration, start + MIN_CUT);
    start = Math.max(0, end - MIN_CUT);
  }
  const stems = tidyStems(c.stems);
  return {
    ...(stems ? { stems } : {}),
    start,
    end,
    pitch: num(c.pitch, -24, 24, 0),
    pitchMode: c.pitchMode === 'keep' ? 'keep' : 'tape',
    normalise: c.normalise !== false,
    fadeIn: num(c.fadeIn, 0, 5000, d.fadeIn),
    fadeOut: num(c.fadeOut, 0, 5000, d.fadeOut),
    reverse: c.reverse === true,
  };
}

/** Core's sample transform for these settings, or null when pitch and reverse are off. */
export function transformFor(c: CutSettings): SampleTransform | null {
  if (!c.pitch && !c.reverse) return null;
  return {
    ...identityTransform(),
    enabled: true,
    pitch: c.pitch,
    reverse: c.reverse ? 'pre' : 'none',
    // varispeed alone changes the length by 2^(-st/12); stretching by the inverse first cancels it
    ratio: c.pitchMode === 'keep' ? 2 ** (c.pitch / 12) : 1,
  };
}

export type Transformer = (audio: AudioData, t: SampleTransform) => Promise<AudioData>;

export async function renderCut(audio: AudioData, c: CutSettings, transform: Transformer): Promise<AudioData> {
  const a = Math.round(c.start * audio.sampleRate);
  const b = Math.max(a + 1, Math.round(c.end * audio.sampleRate));
  let out: AudioData = { sampleRate: audio.sampleRate, channels: audio.channels.map((ch) => ch.slice(a, b)) };
  const t = transformFor(c);
  if (t) out = await transform(out, t);
  if (c.normalise) {
    const peak = peakOf(out.channels);
    if (peak > 1e-5) {
      const g = 10 ** (NORMALISE_DB / 20) / peak;
      out = { sampleRate: out.sampleRate, channels: out.channels.map((ch) => ch.map((v) => v * g)) };
    }
  }
  const ms = out.sampleRate / 1000;
  applyFades(out.channels, Math.round(c.fadeIn * ms), Math.round(c.fadeOut * ms));
  return out;
}

/** What normalising does to this stretch, so the rest of the recording can be heard at the same level. */
export function boostOf(audio: AudioData, c: CutSettings): number {
  if (!c.normalise) return 1;
  const a = Math.round(c.start * audio.sampleRate);
  const peak = peakOf(audio.channels.map((ch) => ch.subarray(a, Math.max(a + 1, Math.round(c.end * audio.sampleRate)))));
  return peak > 1e-5 ? 10 ** (NORMALISE_DB / 20) / peak : 1;
}

/** How long the rendered cut will be. */
export const cutLength = (c: CutSettings): number => (c.end - c.start) * (c.pitchMode === 'tape' ? 2 ** (-c.pitch / 12) : 1);
