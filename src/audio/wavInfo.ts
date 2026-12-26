/**
 * Where a sample came from, written inside the WAV itself: a RIFF LIST/INFO chunk after the
 * audio, which samplers skip and file browsers, DAWs and tag editors read.
 */
export interface WavTags {
  title: string;
  artist: string;
  copyright: string;
  source: string;
  comment: string;
  date?: string;
}

const IDS: [keyof WavTags, string][] = [
  ['title', 'INAM'],
  ['artist', 'IART'],
  ['copyright', 'ICOP'],
  ['source', 'ISRC'],
  ['comment', 'ICMT'],
  ['date', 'ICRD'],
];

export function tagWav(wav: Uint8Array, tags: WavTags): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const text = (s: string): Uint8Array => enc.encode(s);
  const chunks: Uint8Array[] = [];
  let size = 4;
  for (const [key, id] of IDS) {
    const v = tags[key];
    if (!v) continue;
    const data = text(`${v}\0`);
    const c = new Uint8Array(8 + data.length + (data.length % 2));
    c.set(text(id));
    new DataView(c.buffer).setUint32(4, data.length, true);
    c.set(data, 8);
    chunks.push(c);
    size += c.length;
  }
  const pad = wav.length % 2;
  const out = new Uint8Array(wav.length + pad + 8 + size);
  out.set(wav);
  const dv = new DataView(out.buffer);
  let at = wav.length + pad;
  out.set(text('LIST'), at);
  dv.setUint32(at + 4, size, true);
  out.set(text('INFO'), at + 8);
  at += 12;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  dv.setUint32(4, out.length - 8, true);
  return out;
}

/** Read the INFO chunk back (tests, and the curious). */
export function readTags(wav: Uint8Array): Partial<WavTags> {
  const dv = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const id = (i: number): string => String.fromCharCode(...wav.subarray(i, i + 4));
  const out: Partial<WavTags> = {};
  for (let i = 12; i + 8 <= wav.length; ) {
    const size = dv.getUint32(i + 4, true);
    if (id(i) === 'LIST' && id(i + 8) === 'INFO') {
      for (let j = i + 12; j + 8 <= i + 8 + size; ) {
        const n = dv.getUint32(j + 4, true);
        const key = IDS.find(([, x]) => x === id(j))?.[0];
        if (key) out[key] = new TextDecoder().decode(wav.subarray(j + 8, j + 7 + n));
        j += 8 + n + (n % 2);
      }
    }
    i += 8 + size + (size % 2);
  }
  return out;
}
