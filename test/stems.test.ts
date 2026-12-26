import { describe, expect, it } from 'vitest';
import { separate, type Nets } from '../src/stems/separate.ts';
import { STEMS, stemsLabel, tidyStems } from '../src/stems/stems.ts';

const noise = (n: number, seed: number) => Float32Array.from({ length: n }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.8);
const db = (a: Float32Array, b: Float32Array) => {
  let d = 0;
  let p = 0;
  for (let i = 0; i < a.length; i++) (d += (a[i]! - b[i]!) ** 2), (p += b[i]! ** 2);
  return 10 * Math.log10(d / p);
};
/** stands in for the nets: uneven guesses that change with frequency */
const guess: Nets = async (m) => Object.fromEntries(STEMS.map((s, k) => [s, m.map((v, i) => v * (0.1 + ((i * (k + 3)) % 17) / 17))])) as never;

describe('splitting into stems', () => {
  it('gives stems that add up to the recording, in stereo', async () => {
    const mix = [noise(60_000, 1), noise(60_000, 2)];
    const out = await separate(mix, guess);
    for (const c of [0, 1]) {
      const sum = Float32Array.from(mix[c]!, (_, i) => STEMS.reduce((a, s) => a + out[s][c]![i]!, 0));
      expect(db(sum, mix[c]!)).toBeLessThan(-100);
    }
  });
  it('keeps the channels apart, and the blocks joined', async () => {
    const n = 44100 * 13; // more than one block
    const mix = [noise(n, 3), new Float32Array(n)];
    const all: Nets = async (m) => Object.fromEntries(STEMS.map((s) => [s, s === 'drums' ? m : new Float32Array(m.length)])) as never;
    let steps = 0;
    const out = await separate(mix, all, () => steps++);
    expect(steps).toBe(2);
    expect(db(out.drums[0]!, mix[0]!)).toBeLessThan(-60);
    expect(Math.max(...out.drums[1]!.subarray(0, 50_000).map(Math.abs))).toBeLessThan(1e-6);
  });
  it('keeps mono mono', async () => expect((await separate([noise(5000, 4)], guess)).bass).toHaveLength(1));
  it('treats all or none as the whole recording', () => {
    expect(tidyStems([...STEMS])).toBeNull();
    expect(tidyStems([])).toBeNull();
    expect(tidyStems(['vocals', 'drums', 'nonsense'])).toEqual(['drums', 'vocals']);
    expect(stemsLabel(['drums', 'bass', 'other'])).toBe('no vocals');
  });
});
