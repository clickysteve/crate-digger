/**
 * Just enough MPEG audio to drop the needle in the middle of a long MP3: read frame headers, and
 * find the first real frame in a slice of bytes cut at an arbitrary point.
 */
export interface FrameHeader {
  sampleRate: number;
  bitrate: number;
  channels: number;
  /** bytes, header included */
  length: number;
  samples: number;
}

const RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
const V1L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const V2L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

/** Read a Layer III header at `i`, or null. */
export function frameAt(b: Uint8Array, i: number): FrameHeader | null {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1]! & 0xe0) !== 0xe0) return null;
  const version = (b[i + 1]! >> 3) & 3;
  const layer = (b[i + 1]! >> 1) & 3;
  if (version === 1 || layer !== 1) return null;
  const br = b[i + 2]! >> 4;
  const sr = (b[i + 2]! >> 2) & 3;
  if (br === 0 || br === 15 || sr === 3) return null;
  const sampleRate = RATES[version]![sr]!;
  const bitrate = (version === 3 ? V1L3 : V2L3)[br]! * 1000;
  const samples = version === 3 ? 1152 : 576;
  const length = Math.floor(((samples / 8) * bitrate) / sampleRate) + ((b[i + 2]! >> 1) & 1);
  return { sampleRate, bitrate, channels: b[i + 3]! >> 6 === 3 ? 1 : 2, length, samples };
}

/** The first position from which four frames follow each other exactly, or -1. */
export function findFrames(b: Uint8Array, from = 0, limit = 262_144): number {
  const end = Math.min(b.length - 4, from + limit);
  for (let i = from; i < end; i++) {
    let at = i;
    let first: FrameHeader | null = null;
    let n = 0;
    for (; n < 4; n++) {
      const h = frameAt(b, at);
      if (!h || (first && h.sampleRate !== first.sampleRate)) break;
      first ??= h;
      at += h.length;
      if (at + 4 > b.length) return n > 0 ? i : -1;
    }
    if (n === 4) return i;
  }
  return -1;
}

/** Length of an ID3v2 tag at the start of a file (0 when there is none). */
export function id3Length(b: Uint8Array): number {
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return 0;
  return 10 + ((b[6]! & 127) << 21) + ((b[7]! & 127) << 14) + ((b[8]! & 127) << 7) + (b[9]! & 127);
}

/** Average bit rate over the frames in a slice, for guessing the length of a file nobody described. */
export function averageBitrate(b: Uint8Array, from: number, frames = 400): number {
  let at = from;
  let bytes = 0;
  let seconds = 0;
  for (let n = 0; n < frames; n++) {
    const h = frameAt(b, at);
    if (!h) break;
    bytes += h.length;
    seconds += h.samples / h.sampleRate;
    at += h.length;
  }
  return seconds ? (bytes * 8) / seconds : 0;
}
