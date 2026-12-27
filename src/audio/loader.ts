/**
 * Getting a recording onto the deck. Short ones are fetched whole; of a long one only a few
 * minutes are fetched, from wherever the needle is dropped, with an HTTP Range request.
 */
import { browserDecode, decodeSample, type DecodedSample } from '@slopfactory/core/sampler';
import type { Track } from '../model/types.ts';
import { isAbort, sizeOf, SourceError, withTimeout } from '../sources/http.ts';
import { fetchAudio, localId } from '../sources/local.ts';
import { averageBitrate, findFrames, frameAt, id3Length } from './mp3.ts';

/** a recording up to this long is fetched whole */
export const WHOLE_SECONDS = 360;
/** how much of a longer one is fetched at a time */
export const WINDOW_SECONDS = 180;
const MAX_WINDOW_BYTES = 9 * 1024 * 1024;
const MAX_WHOLE_BYTES = 80 * 1024 * 1024;
/** a WAV up to this size is fetched whole */
const BIG_WAV = 40 * 1024 * 1024;
const STALL = 60_000;
/** when a server is slow, a long recording's window is cut short once this much has arrived */
const PATIENCE = 5000;
const ENOUGH_SECONDS = 40;

/** The stretch of a recording that is on the deck. */
export interface Loaded {
  audio: DecodedSample;
  /** seconds into the whole recording at which `audio` starts */
  offset: number;
  /** length of the whole recording (estimated when the archive does not say) */
  total: number;
  whole: boolean;
  /** true when offset and total are worked out from byte positions, so a second or two out */
  approximate: boolean;
  format: string;
}

export interface LoadOptions {
  /** where to drop the needle, 0..1 through the recording; only matters when it is long */
  at?: number;
  /** or in seconds, to come back to a place exactly */
  offset?: number;
  /** seconds from there that must arrive, however slow the server (a saved cut lives inside them) */
  need?: number;
  signal?: AbortSignal;
  progress?: (fraction: number) => void;
}

export interface Plan {
  whole: boolean;
  from: number;
  to: number;
  offset: number;
}

/** Which bytes to fetch. Pure, so it can be tested. */
export function planWindow(bytes: number, seconds: number, opts: { at?: number; offset?: number }): Plan {
  if (seconds <= WHOLE_SECONDS) return { whole: true, from: 0, to: bytes - 1, offset: 0 };
  const rate = bytes / seconds;
  const span = Math.min(WINDOW_SECONDS, MAX_WINDOW_BYTES / rate);
  const last = seconds - span;
  const offset = Math.max(0, Math.min(last, opts.offset ?? (opts.at ?? 0) * last));
  const from = Math.floor(offset * rate);
  return { whole: false, from, to: Math.min(bytes - 1, Math.floor(from + span * rate)), offset };
}

/** Where the samples of a WAV start and what they are, from its first bytes; null if it is not plain PCM. */
export function wavHead(b: Uint8Array): { fmt: Uint8Array; data: number; block: number; rate: number } | null {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const id = (i: number): string => String.fromCharCode(...b.subarray(i, i + 4));
  if (b.length < 44 || !/^R(IFF|F64)$/.test(id(0)) || id(8) !== 'WAVE') return null;
  let fmt: Uint8Array | null = null;
  for (let i = 12; i + 8 <= b.length; ) {
    const size = d.getUint32(i + 4, true);
    if (id(i) === 'fmt ') fmt = b.slice(i, i + 8 + size);
    if (id(i) === 'data') {
      if (!fmt || fmt.length < 24) return null;
      const f = new DataView(fmt.buffer);
      const [kind, block, rate] = [f.getUint16(8, true), f.getUint16(20, true), f.getUint32(12, true)];
      return [1, 3, 0xfffe].includes(kind) && block && rate ? { fmt, data: i + 8, block, rate } : null;
    }
    i += 8 + size + (size % 2);
  }
  return null;
}

/** Part of a very long WAV, made into a WAV of its own. */
async function wavWindow(url: string, bytes: number, opts: LoadOptions): Promise<{ wav: Uint8Array; offset: number; total: number } | null> {
  const head = wavHead((await read(url, { ...opts, progress: undefined }, [0, 131_071])).bytes);
  if (!head) return null;
  const perSecond = head.block * head.rate;
  const total = (bytes - head.data) / perSecond;
  const span = Math.min(WINDOW_SECONDS, BIG_WAV / perSecond, total);
  const last = total - span;
  // to the sample, so coming back to a place finds exactly the same sound
  const frame = Math.round(Math.max(0, Math.min(last, opts.offset ?? (opts.at ?? 0) * last)) * head.rate);
  const from = head.data + frame * head.block;
  const got = (await read(url, opts, [from, Math.min(bytes, from + Math.floor(span * head.rate) * head.block) - 1], perSecond * Math.max(ENOUGH_SECONDS, (opts.need ?? 0) + 2))).bytes;
  const body = got.subarray(0, got.length - (got.length % head.block));
  const wav = new Uint8Array(12 + head.fmt.length + 8 + body.length);
  const d = new DataView(wav.buffer);
  const put = (s: string, at: number): void => wav.set([...s].map((c) => c.charCodeAt(0)), at);
  put('RIFF', 0);
  d.setUint32(4, wav.length - 8, true);
  put('WAVE', 8);
  wav.set(head.fmt, 12);
  put('data', 12 + head.fmt.length);
  d.setUint32(16 + head.fmt.length, body.length, true);
  wav.set(body, 20 + head.fmt.length);
  return { wav, offset: frame / head.rate, total };
}

export async function read(url: string, opts: LoadOptions, range?: [number, number], enough = Infinity): Promise<{ bytes: Uint8Array; status: number }> {
  let res: Response;
  try {
    res = await fetchAudio(url, { signal: withTimeout(opts.signal, STALL), credentials: 'omit', ...(range ? { headers: { Range: `bytes=${range[0]}-${range[1]}` } } : {}) });
  } catch (e) {
    if (opts.signal?.aborted || isAbort(e)) throw e;
    throw new SourceError('offline', 'The archive’s audio server did not answer.');
  }
  if (res.status === 410 && localId(url)) throw new SourceError('unplayable', 'This file is no longer in the browser. Open it again from your computer.');
  if (res.status === 429) throw new SourceError('limit', 'The archive is limiting downloads just now. Give it a minute.');
  if (res.status === 401 || res.status === 403) throw new SourceError('unplayable', 'The archive does not allow this recording to be fetched.');
  if (!res.ok) throw new SourceError('unplayable', `The audio could not be fetched (${res.status}).`);
  const cap = range ? range[1] - range[0] + 1 : MAX_WHOLE_BYTES;
  if (range && res.status === 200 && range[0] > 0) {
    await res.body?.cancel();
    throw new SourceError('unplayable', 'This archive’s server cannot start in the middle of a recording.');
  }
  const expected = Math.min(cap, Number(res.headers.get('content-length')) || cap);
  const reader = res.body!.getReader();
  const parts: Uint8Array[] = [];
  const started = performance.now();
  let got = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      opts.progress?.(Math.min(1, got / expected));
      if (got >= enough && got < cap && performance.now() - started > PATIENCE) {
        await reader.cancel();
        break;
      }
      if (got >= cap) {
        await reader.cancel();
        if (!range) throw new SourceError('unplayable', 'This file is too big to open in a browser.');
        break;
      }
    }
  } catch (e) {
    if (e instanceof SourceError || opts.signal?.aborted) throw e;
    throw new SourceError('offline', 'The connection to the archive dropped part way through.');
  }
  const bytes = new Uint8Array(got);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  return { bytes, status: res.status };
}

async function decode(bytes: Uint8Array, format: string, seconds: number): Promise<DecodedSample> {
  const start = format === 'mp3' ? findFrames(bytes, id3Length(bytes)) : -1;
  const rate = start >= 0 ? frameAt(bytes, start)!.sampleRate : 0;
  return decodeSample(bytes.buffer as ArrayBuffer, `recording.${format}`, {
    maxBytes: MAX_WHOLE_BYTES,
    maxSeconds: Math.max(900, seconds * 1.5),
    // keep an MP3's own sample rate instead of resampling everything to 44.1 kHz
    decode: async (b) => {
      if (!rate || rate === 44100) return browserDecode(b);
      const buf = await new OfflineAudioContext(1, 1, rate).decodeAudioData(b.slice(0));
      return { sampleRate: buf.sampleRate, channels: Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i).slice()) };
    },
  });
}

export async function loadTrack(track: Track, opts: LoadOptions = {}): Promise<Loaded> {
  const { url, format } = track;
  let bytes = track.bytes ?? 0;
  let seconds = track.duration ?? 0;

  if (format === 'mp3' && (!seconds || seconds > WHOLE_SECONDS)) {
    if (!bytes) bytes = (await sizeOf(url, opts.signal)) ?? 0;
    if (bytes && !seconds) {
      // no length published: read a little from the start and work it out from the bit rate
      const head = (await read(url, { ...opts, progress: undefined }, [0, 131_071])).bytes;
      const tag = id3Length(head);
      const at = tag < head.length ? findFrames(head, tag) : -1;
      const rate = at >= 0 ? averageBitrate(head, at) : 128_000;
      seconds = ((bytes - tag) * 8) / (rate || 128_000);
    }
  }

  const plan = format === 'mp3' && bytes ? planWindow(bytes, seconds, opts) : null;
  if (plan && !plan.whole) {
    let b = (await read(url, opts, [plan.from, plan.to], (bytes / seconds) * Math.max(ENOUGH_SECONDS, (opts.need ?? 0) + 2))).bytes;
    const at = findFrames(b, plan.from === 0 ? Math.min(id3Length(b), b.length) : 0);
    if (at < 0) throw new SourceError('unplayable', 'No audio could be found at that point in the recording.');
    b = b.slice(at);
    return { audio: await decode(b, format, WINDOW_SECONDS), offset: plan.offset, total: seconds, whole: false, approximate: true, format };
  }

  if (format === 'wav' && bytes > BIG_WAV) {
    const w = await wavWindow(url, bytes, opts);
    if (w) return { audio: await decode(w.wav, format, WINDOW_SECONDS), offset: w.offset, total: w.total, whole: false, approximate: false, format };
  }
  if (!plan && seconds > 1800) throw new SourceError('unplayable', 'This one is only published as a single very long file, too big to open here.');
  const b = (await read(url, opts)).bytes;
  const audio = await decode(b, format, seconds || 1800);
  return { audio, offset: 0, total: audio.duration, whole: true, approximate: false, format };
}
