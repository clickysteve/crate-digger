/**
 * Record sleeves nobody ever printed. Each recording gets its own cover, drawn from its id, in
 * the manner of library-music and folkways sleeves: two inks and plain shapes. They stand in
 * wherever an archive has no picture.
 */
import type { DigRecord } from '../model/types.ts';

export function hash(s: string): number {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619);
  return x >>> 0;
}

export function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Draw = (r: () => number) => string;
const S = 200;
const n = (x: number): string => x.toFixed(1);
const I = 'var(--ink)';
const C = 'var(--cat)';
const P = 'var(--paper)';

const DRAWINGS: Draw[] = [
  // grooves
  (r) => {
    const [cx, cy] = [40 + r() * 120, 60 + r() * 100];
    const step = 5 + Math.floor(r() * 6);
    let s = '';
    for (let i = 14; i > 0; i--) s += `<circle cx="${n(cx)}" cy="${n(cy)}" r="${i * step}" fill="${i % 2 ? C : P}"/>`;
    return s + `<circle cx="${n(cx)}" cy="${n(cy)}" r="${step}" fill="${I}"/>`;
  },
  // level bars
  (r) => {
    const w = [8, 10, 20][Math.floor(r() * 3)]!;
    let s = '';
    for (let x = 0; x < S; x += w) {
      const y = 20 + r() * 150;
      s += `<rect x="${x}" y="${n(y)}" width="${w - 2}" height="${n(S - y)}" fill="${r() < 0.18 ? I : C}"/>`;
    }
    return s;
  },
  // punched card
  (r) => {
    let s = '';
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) if (r() < 0.45) s += r() < 0.5 ? `<circle cx="${x * 20 + 10}" cy="${y * 20 + 10}" r="7" fill="${r() < 0.2 ? I : C}"/>` : `<rect x="${x * 20 + 3}" y="${y * 20 + 3}" width="14" height="14" fill="${C}"/>`;
    return s;
  },
  // moiré
  (r) => {
    const a = r() * 180;
    let s = '';
    for (const [turn, ink] of [[a, C], [a + 8 + r() * 25, I]] as const) {
      s += `<g transform="rotate(${n(turn)} 100 100)" stroke="${ink}" stroke-width="3">`;
      for (let x = -60; x < 260; x += 9) s += `<path d="M${x} -60V260"/>`;
      s += '</g>';
    }
    return s;
  },
  // a sun over water
  (r) => {
    const y = 90 + r() * 50;
    let s = `<circle cx="${n(50 + r() * 100)}" cy="${n(y)}" r="${n(35 + r() * 30)}" fill="${C}"/><rect y="${n(y)}" width="200" height="200" fill="${P}"/>`;
    for (let k = 0; k < 9; k++) s += `<path d="M0 ${n(y + 6 + k * 12)} q25 ${n(-6 - r() * 8)} 50 0 t50 0 t50 0 t50 0" fill="none" stroke="${k % 3 ? C : I}" stroke-width="${2 + (k % 3)}"/>`;
    return s;
  },
  // quarter-circle tiles
  (r) => {
    let s = '';
    for (let y = 0; y < 4; y++)
      for (let x = 0; x < 4; x++) {
        const t = Math.floor(r() * 5);
        s += `<g transform="translate(${x * 50} ${y * 50}) rotate(${Math.floor(r() * 4) * 90} 25 25)">${t === 4 ? '' : `<path d="M0 0H50A50 50 0 0 1 0 50Z" fill="${t === 0 ? I : C}"/>`}${t === 2 ? `<path d="M0 0H25A25 25 0 0 1 0 25Z" fill="${P}"/>` : ''}</g>`;
      }
    return s;
  },
  // a trace
  (r) => {
    let s = '';
    for (let k = 0; k < 12; k++) {
      let d = `M0 ${30 + k * 14}`;
      for (let x = 8; x <= 200; x += 8) d += `L${x} ${n(30 + k * 14 - Math.max(0, r() * 42 * Math.exp(-(((x - 100) / 38) ** 2)) - 1))}`;
      s += `<path d="${d}V${32 + k * 14}H0Z" fill="${P}" stroke="${k % 4 ? C : I}" stroke-width="2"/>`;
    }
    return s;
  },
];

// built only from numbers and fixed strings, never from archive text
function markup(r: Pick<DigRecord, 'uid'>): string {
  const random = rng(hash(r.uid));
  const draw = DRAWINGS[Math.floor(random() * DRAWINGS.length)]!;
  return `<rect width="${S}" height="${S}" fill="${P}"/>${draw(random)}`;
}

export function sleeveSvg(r: Pick<DigRecord, 'uid'>): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${S} ${S}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = markup(r);
  return svg;
}

/** The same sleeve as an image that stands on its own, with its inks mixed in. */
export function sleeveUrl(r: Pick<DigRecord, 'uid'>, p: { accent: string; paper: string }): string {
  const inked = markup(r).replaceAll(I, '#14130f').replaceAll(C, p.accent).replaceAll(P, p.paper);
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 ${S} ${S}">${inked}</svg>`)}`;
}
