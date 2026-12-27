/** Pictures for records: asked of the archive, read into memory, and their colours taken. */
import type { Art, DigRecord } from '../model/types.ts';
import { withTimeout } from '../sources/http.ts';
import { sourceById } from '../sources/registry.ts';
import { sleeveUrl } from '../ui/sleeve.ts';
import { paletteOf, readPalette, type Palette } from './palette.ts';

export interface Picture {
  image: CanvasImageSource;
  width: number;
  height: number;
  palette: Palette;
  /** null when the archive had nothing and the sleeve was drawn here */
  art: Art | null;
  /** something an <img> can show at any size */
  src: string;
}

/** One ink per kind of material, for records whose picture has no colour of its own. */
const KIND_INK: Record<DigRecord['category'], string> = { shellac: '#8a2f5e', field: '#2c7149', airwaves: '#1d6a86', effects: '#c2481c', instruments: '#8f5d00', experimental: '#6a3fa0', voices: '#3b5a8c', films: '#7a4a12', space: '#2f4d8f' };
export const kindPalette = (r: Pick<DigRecord, 'category'>): Palette => paletteOf(KIND_INK[r.category]);

const KEEP = 16;
const kept = new Map<string, Promise<Picture>>();
const ready = new Map<string, Picture>();
// a box of several discs can have a label for each
const key = (r: DigRecord): string => `${r.uid}|${(r.tracks?.length ?? 0) > 1 ? r.track : ''}`;
const byUrl = new Map<string, Promise<Picture | null>>();

function loadImage(src: string): Promise<HTMLImageElement> {
  const i = new Image();
  i.src = src;
  return i.decode().then(() => i);
}

function sample(image: CanvasImageSource): Uint8ClampedArray {
  const c = new OffscreenCanvas(56, 56);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 56, 56);
  g.drawImage(image, 0, 0, 56, 56);
  return g.getImageData(0, 0, 56, 56).data;
}

/** A sleeve nobody ever printed, for a recording nobody ever photographed. */
async function drawn(r: DigRecord): Promise<Picture> {
  const palette = kindPalette(r);
  const src = sleeveUrl(r, palette);
  return { image: await loadImage(src), width: 1000, height: 1000, palette, art: null, src };
}

async function fetchPicture(r: DigRecord, art: Art): Promise<Picture | null> {
  for (const url of art.urls) {
    try {
      const res = await fetch(url, { signal: withTimeout(undefined, 12_000), credentials: 'omit' });
      if (!res.ok) continue;
      const src = URL.createObjectURL(await res.blob());
      try {
        const image = await loadImage(src);
        const [width, height] = [image.naturalWidth, image.naturalHeight];
        // a sliver is a waveform or a banner, not a picture
        if (Math.min(width, height) >= 60 && width / height < 4 && height / width < 4) return { image, width, height, palette: readPalette(sample(image)) ?? kindPalette(r), art, src };
      } catch {
        // not an image after all
      }
      URL.revokeObjectURL(src);
    } catch {
      // out of reach: try the next
    }
  }
  return null;
}

function fetched(r: DigRecord, art: Art): Promise<Picture | null> {
  const k = art.urls[0]!;
  let p = byUrl.get(k);
  if (!p) {
    byUrl.set(k, (p = fetchPicture(r, art)));
    if (byUrl.size > KEEP) byUrl.delete(byUrl.keys().next().value!);
    // a failure may be passing, so it is not remembered
    void p.then((x) => x ?? byUrl.delete(k));
  }
  return p;
}

/** Never fails: when the archive has no picture, or will not give it up, one is drawn. */
export function picture(r: DigRecord): Promise<Picture> {
  const k = key(r);
  let p = kept.get(k);
  if (!p) {
    p = (async () => {
      const ctx = { signal: withTimeout(undefined, 12_000), random: Math.random };
      const art = await sourceById(r.source)?.art?.(r, ctx).catch(() => null);
      const got = (art && (await fetched(r, art).catch(() => null))) || (await drawn(r));
      ready.set(k, got);
      return got;
    })();
    kept.set(k, p);
    if (kept.size > KEEP) {
      const old = kept.keys().next().value!;
      kept.delete(old);
      ready.delete(old);
    }
  }
  return p;
}

export const pictureNow = (r: DigRecord): Picture | undefined => ready.get(key(r));
