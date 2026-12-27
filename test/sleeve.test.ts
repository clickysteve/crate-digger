import { describe, expect, it } from 'vitest';
import { contrast, inks, readPalette, unhex } from '../src/app/palette.ts';
import { artFromFiles } from '../src/sources/archive.ts';
import { articles } from '../src/sources/commons.ts';
import { spectrumOf } from '../src/sources/freesound.ts';
import { pictureWords } from '../src/sources/nasa.ts';
import { wind } from '../src/ui/wind.ts';

const flat = (r: number, g: number, b: number, n = 100): number[] => Array.from({ length: n }, () => [r, g, b, 255]).flat();

describe('inks from a picture', () => {
  it('are legible whatever the hue', () => {
    for (let h = 0; h < 360; h += 5) for (const s of [0, 0.5, 1]) {
      const p = inks(h, s);
      expect(contrast(unhex(p.accent), unhex(p.paper)), `hue ${h}`).toBeGreaterThanOrEqual(4.5);
      // the fixed greys must read on every paper too
      for (const c of ['#14130f', '#57524a', '#a93226', '#266541', '#855600', '#855600', '#2c7149']) expect(contrast(unhex(c), unhex(p.paper)), `${c} at hue ${h}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('follow the strong colour, not the background', () => {
    const [r, , b] = unhex(readPalette([...flat(215, 205, 185, 90), ...flat(30, 60, 200, 10)])!.accent);
    expect(b).toBeGreaterThan(r);
  });
  it('leave black and white pictures to the kind of material', () => expect(readPalette([...flat(20, 20, 20), ...flat(230, 230, 230)])).toBeNull());
});

describe('winding', () => {
  it('goes there and back', () => {
    for (const total of [0.5, 8, 180]) {
      const w = wind(total);
      for (let k = 0.01; k < 1; k += 0.07) expect(w.timeAt(w.angleAt(k * total))).toBeCloseTo(k * total, 4);
    }
  });
  it('starts at the top and runs clockwise', () => {
    const w = wind(180);
    expect(w.angleAt(0)).toBeCloseTo(-Math.PI / 2, 1);
    expect(w.angleAt(90)).toBeCloseTo(Math.PI / 2, 1);
  });
});

describe('choosing a picture', () => {
  const f = (name: string, format = 'JPEG', source = 'original') => ({ name, format, source });
  it('prefers the cover to the back, and never the waveform', () => {
    const files = [f('a.png', 'PNG', 'derivative'), f('a_spectrogram.png', 'Spectrogram', 'derivative'), f('back.jpg'), f('front.jpg'), f('front_thumb.jpg', 'JPEG Thumb', 'derivative'), f('__ia_thumb.jpg', 'Item Tile')];
    expect(artFromFiles('x', files)).toMatchObject({ kind: 'own', urls: [expect.stringContaining('x%2Ffront.jpg'), 'https://archive.org/download/x/front.jpg'] });
    expect(artFromFiles('x', files.slice(0, 2))?.kind).toBe('spectrum');
    expect(artFromFiles('x', [files[0]!, files[5]!])).toBeNull();
  });
  it('finds the label of the side that is on', () => expect(artFromFiles('x', [f('Side One.jpg'), f('Side Two.jpg')], 'https://archive.org/download/x/Side Two.mp3')?.urls[0]).toContain('Two'));
  it('reads Wikipedia use: articles only, English first', () => expect(articles([{ wiki: 'de.wikipedia.org', title: 'Glocke', ns: '0' }, { wiki: 'en.wikipedia.org', title: 'Talk', ns: '1' }, { wiki: 'en.wikipedia.org', title: 'Bell', ns: '0' }]).map((a) => a.title)).toEqual(['Bell', 'Glocke']));
  it('knows where Freesound keeps its drawings', () => {
    expect(spectrumOf('https://cdn.freesound.org/previews/415/415209_5121236-hq.mp3')).toBe('https://cdn.freesound.org/displays/415/415209_5121236_spec_L.jpg');
    expect(spectrumOf('https://example.org/x.mp3')).toBeUndefined();
  });
  it('looks NASA photographs up by the words that matter', () => expect(pictureWords('Apollo 11 Audio Highlights')).toEqual(['Apollo', '11']));
});
