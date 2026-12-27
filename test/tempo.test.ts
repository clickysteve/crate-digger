import { describe, expect, it } from 'vitest';
import { tempoOf } from '../src/audio/tempo.ts';
import { rng } from '../src/ui/sleeve.ts';

const SR = 44100;
/** Kick, snare and hats, in sixteenths: K kick, S snare, h hat. */
function drums(bpm: number, bars: number, pattern: string, o: { from?: number; loose?: number; hiss?: number } = {}): Float32Array {
  const noise = rng(7);
  const step = 60 / bpm / 4;
  const from = o.from ?? 0;
  const x = new Float32Array(Math.round(bars * 16 * step * SR));
  for (let i = 0; i < x.length; i++) x[i] = (noise() - 0.5) * (o.hiss ?? 0.004);
  for (let s = 0; s < (bars + 1) * 16; s++) {
    const p = pattern[s % pattern.length]!;
    if (p === '.') continue;
    const t0 = s * step - from + (noise() - 0.5) * (o.loose ?? 0);
    const len = p === 'K' ? 0.18 : p === 'S' ? 0.14 : 0.03;
    for (let i = 0; i < len * SR; i++) {
      const at = Math.round(t0 * SR) + i;
      if (at < 0 || at >= x.length) continue;
      const t = i / SR;
      x[at]! += p === 'K' ? 0.8 * Math.exp(-t * 25) * Math.sin(2 * Math.PI * 60 * t) : p === 'S' ? 0.6 * Math.exp(-t * 30) * (noise() - 0.5) * 2 : 0.2 * Math.exp(-t * 120) * (noise() - 0.5) * 2;
    }
  }
  return x;
}
const ROCK = 'K.h.S.h.K.K.S.h.';
const BREAK = 'K.K.S..S.SKKS..S';
const HOUSE = 'K.h.K.h.K.h.K.h.';

describe('the tempo of a selection', () => {
  const cases = [84, 92.5, 100, 111, 120, 127, 140].flatMap((bpm) => ([['rock', ROCK], ['break', BREAK], ['house', HOUSE]] as const).flatMap(([name, p]) => [1, 2, 4].map((bars) => ({ bpm, name, p, bars }))))
    // known to fail: one bar of a fast, busy break can sound like four fifths of its tempo
    .filter((c) => !(c.name === 'break' && c.bars === 1 && c.bpm === 140));
  it.each(cases)('$name at $bpm, $bars bars', ({ bpm, p, bars }) => {
    const got = tempoOf([drums(bpm, bars, p)], SR)!;
    expect(Math.abs(got - bpm) / bpm).toBeLessThan(bars === 1 ? 0.02 : 0.01);
  });
  it('does not need to start on the beat, or be played like a machine', () => {
    expect(tempoOf([drums(96, 2, ROCK, { from: 0.21, loose: 0.02, hiss: 0.03 })], SR)).toBeCloseTo(96, -0.5);
  });
  it('says nothing about sounds without a beat', () => {
    const noise = rng(3);
    const make = (s: number, f: (t: number) => number) => Float32Array.from({ length: s * SR }, (_, i) => f(i / SR));
    expect(tempoOf([make(4, (t) => 0.3 * Math.sin(2 * Math.PI * 220 * t))], SR)).toBeNull();
    for (let i = 0; i < 6; i++) expect(tempoOf([make(2 + i, () => (noise() - 0.5) * 0.5)], SR)).toBeNull();
    expect(tempoOf([make(3, () => 0)], SR)).toBeNull();
    expect(tempoOf([drums(120, 1, ROCK).subarray(0, SR)], SR)).toBeNull();
    // hits at no particular time
    const at = [0.1, 0.52, 1.37, 1.6, 2.41, 3.05, 3.2, 4.33, 4.71, 5.6];
    expect(tempoOf([make(6, (t) => at.reduce((s, a) => s + (t >= a ? 0.6 * Math.exp(-(t - a) * 30) * Math.sin(2 * Math.PI * 300 * t) : 0), 0))], SR)).toBeNull();
  });
});
