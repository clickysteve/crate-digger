/** Two inks and a paper, mixed from a picture, so the page is printed in its record's colours. */
export type Rgb = [number, number, number];
export interface Palette {
  /** the coloured ink: reads on the paper, and the paper reads on it */
  accent: string;
  paper: string;
}

const lum = (c: Rgb): number => {
  const [r, g, b] = c.map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
export const hex = (c: Rgb): string => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
export const unhex = (s: string): Rgb => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) as Rgb;

function hsl(h: number, s: number, l: number): Rgb {
  const f = (n: number): number => {
    const k = (n + h / 30) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}

const CREAM: Rgb = [241, 235, 220];

/** Darken a hue until it is legible, and tint the paper with a little of it. */
export function inks(hue: number, sat: number): Palette {
  // yellow dark enough to read is khaki; an ochre is what a printer would reach for
  const h = hue > 40 && hue < 72 ? 32 : hue;
  const s = Math.min(0.82, Math.max(0.5, sat));
  let l = 0.52;
  let accent = hsl(h, s, l);
  const paper = CREAM.map((v, i) => v * 0.96 + accent[i]! * 0.04) as Rgb;
  while (contrast(accent, paper) < 4.6 && l > 0.1) accent = hsl(h, s, (l -= 0.01));
  return { accent: hex(accent), paper: hex(paper) };
}

function hueOf(r: number, g: number, b: number): { h: number; c: number; s: number } {
  const max = Math.max(r, g, b);
  const c = max - Math.min(r, g, b);
  if (!c) return { h: 0, c: 0, s: 0 };
  const h = max === r ? ((g - b) / c + 6) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
  const l = (2 * max - c) / 510;
  return { h: h * 60, c: c / 255, s: c / 255 / (1 - Math.abs(2 * l - 1) || 1) };
}

export const paletteOf = (accent: string): Palette => {
  const { h, s } = hueOf(...unhex(accent));
  return inks(h, s);
};

/** The colour a picture would be remembered by, or null when it is as good as black and white. */
export function readPalette(px: ArrayLike<number>): Palette | null {
  const BINS = 24;
  const bins = Array.from({ length: BINS }, () => ({ w: 0, s: 0, x: 0, y: 0 }));
  const n = px.length / 4;
  for (let i = 0; i < px.length; i += 4) {
    const { h, c, s } = hueOf(px[i]!, px[i + 1]!, px[i + 2]!);
    if (c < 0.12) continue;
    // old paper and shellac are brown all over: strong colours count for much more than faint ones
    const w = c ** 2.2;
    const b = bins[Math.floor(h / (360 / BINS)) % BINS]!;
    b.w += w;
    b.s += w * Math.min(1, s);
    b.x += w * Math.cos((h * Math.PI) / 180);
    b.y += w * Math.sin((h * Math.PI) / 180);
  }
  const near = (k: number) => [bins[(k + BINS - 1) % BINS]!, bins[k]!, bins[(k + 1) % BINS]!];
  let best = 0;
  let top = 0;
  for (let k = 0; k < BINS; k++) {
    const w = near(k)[0]!.w * 0.5 + near(k)[1]!.w + near(k)[2]!.w * 0.5;
    if (w > top) [top, best] = [w, k];
  }
  if (top / n < 0.004) return null;
  const sum = near(best).reduce((a, b) => ({ w: a.w + b.w, s: a.s + b.s, x: a.x + b.x, y: a.y + b.y }));
  return inks(((Math.atan2(sum.y, sum.x) * 180) / Math.PI + 360) % 360, sum.s / sum.w);
}
