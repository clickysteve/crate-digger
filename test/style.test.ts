import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync('src/ui/style.css', 'utf8');
const ink = (v: string): string => new RegExp(`--${v}: (#[0-9a-f]{6})`).exec(css)![1]!;
const lum = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string): number => {
  const [x, y] = [lum(ink(a)), lum(ink(b))].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};
const inks = [...css.matchAll(/--((?:cat|k|stem)-[a-z]+): #/g)].map((m) => m[1]!);

it.each(['ink', 'dim', 'activity', 'good', 'warn', ...inks])('%s is readable on paper', (v) => expect(contrast(v, 'paper')).toBeGreaterThanOrEqual(4.5));
it('the counter is readable', () => expect(contrast('lcd-text', 'lcd-bg')).toBeGreaterThanOrEqual(4.5));
