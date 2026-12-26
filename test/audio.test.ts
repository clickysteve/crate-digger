import { describe, expect, it, vi } from 'vitest';
import { applyTransform } from '@slopfactory/core/dsp';
import { encodeWav16, levelStats, wavInfo } from '@slopfactory/core/export';
import { analyse, choose, type PassageKind } from '../src/audio/analyse.ts';
import { cutLength, defaultCut, renderCut, repairCut } from '../src/audio/fragment.ts';
import { planWindow, read, WINDOW_SECONDS } from '../src/audio/loader.ts';
import { averageBitrate, findFrames, frameAt, id3Length } from '../src/audio/mp3.ts';
import { readTags, tagWav } from '../src/audio/wavInfo.ts';
import { rng } from '../src/ui/sleeve.ts';

const SR = 22050;
const signal = (seconds: number, f: (t: number, i: number) => number): Float32Array => Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => f(i / SR, i));
const kinds = (x: Float32Array): PassageKind[] => analyse([x], SR).passages.map((p) => p.kind);

/** MPEG-1 Layer III, 128 kb/s, 44.1 kHz stereo: 417-byte frames (no padding) */
const frames = (n: number): Uint8Array => {
  const b = new Uint8Array(417 * n);
  for (let i = 0; i < n; i++) b.set([0xff, 0xfb, 0x90, 0x00], i * 417);
  return b;
};

describe('entering an MP3 anywhere', () => {
  it('reads a header', () => expect(frameAt(frames(1), 0)).toMatchObject({ sampleRate: 44100, bitrate: 128000, channels: 2, length: 417 }));
  it('finds the first real frame, past a false sync', () => {
    const b = new Uint8Array(100 + 417 * 6);
    b.set([0xff, 0xfb, 0x90, 0x00], 10);
    b.set(frames(6), 100);
    expect(findFrames(b)).toBe(100);
    expect(findFrames(new Uint8Array(5000))).toBe(-1);
  });
  it('measures the bit rate and skips tags', () => {
    expect(averageBitrate(frames(20), 0)).toBeCloseTo(127706, -3);
    expect(id3Length(new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 1, 0]))).toBe(138);
  });
  it('plans a window inside the file', () => {
    expect(planWindow(5e6, 200, { at: 0.9 })).toMatchObject({ whole: true, offset: 0 });
    const long = { bytes: 57.6e6, seconds: 3600 };
    expect(planWindow(long.bytes, long.seconds, { at: 1 }).to).toBe(long.bytes - 1);
    const mid = planWindow(long.bytes, long.seconds, { offset: 1000 });
    expect(mid.offset).toBe(1000);
    expect((mid.to - mid.from) / 16000).toBeCloseTo(WINDOW_SECONDS, 0);
    expect(planWindow(long.bytes, long.seconds, { offset: -50 }).offset).toBe(0);
  });
});

describe('finding the good bits', () => {
  const noise = rng(1);
  const hiss = (): number => (noise() - 0.5) * 0.002;
  it('hears a pulse and its tempo', () => {
    const x = signal(16, (t) => hiss() + 0.8 * Math.exp(-(t % 0.5) * 30) * Math.sin(2 * Math.PI * 180 * t));
    const p = analyse([x], SR).passages.filter((q) => q.kind === 'rhythm');
    expect(p.length).toBeGreaterThan(0);
    expect(p[0]!.bpm).toBeCloseTo(120, 0);
    expect(p[0]!.end - p[0]!.start).toBeCloseTo(4, 1);
  });
  it('hears isolated sounds and where they are', () => {
    const at = [2, 5.5, 9.2];
    const x = signal(12, (t) => hiss() + at.reduce((s, a) => s + (t >= a ? 0.7 * Math.exp(-(t - a) * 14) * Math.sin(2 * Math.PI * 700 * t) : 0), 0));
    const p = analyse([x], SR).passages.filter((q) => q.kind === 'hit');
    expect(p).toHaveLength(3);
    p.forEach((q, i) => expect(Math.abs(q.start - at[i]!)).toBeLessThan(0.04));
  });
  it('hears a held tone, and the moment it turns to noise', () => {
    const x = signal(24, (t) => (t < 12 ? 0.3 * Math.sin(2 * Math.PI * 220 * t) : (noise() - 0.5) * 0.6));
    const { passages } = analyse([x], SR);
    expect(passages.some((p) => p.kind === 'texture' && /tone around 2\d\d Hz/.test(p.label))).toBe(true);
    const turn = passages.find((p) => p.kind === 'change')!;
    expect(turn.start).toBeLessThan(12);
    expect(turn.end).toBeGreaterThan(12);
    expect(turn.label).toMatch(/noise|brighter/);
  });
  it('makes nothing of silence or a scrap', () => {
    expect(kinds(new Float32Array(SR * 10))).toEqual([]);
    expect(kinds(new Float32Array(100))).toEqual([]);
  });
  it('does not hear a pulse in plain noise', () => expect(kinds(signal(20, () => (noise() - 0.5) * 0.5))).not.toContain('rhythm'));
  it('offers no two passages over the same ground', () => {
    const p = (start: number, score: number) => ({ kind: 'texture' as const, start, end: start + 5, score, label: '' });
    expect(choose([p(0, 0.5), p(1, 0.9), p(10, 0.4)]).map((x) => x.start)).toEqual([1, 10]);
  });
  it('searches six minutes in a reasonable time', () => {
    const x = signal(360, (t) => (noise() - 0.5) * 0.3 * (1 + Math.sin(t)));
    const t0 = performance.now();
    analyse([x], SR);
    expect(performance.now() - t0).toBeLessThan(10_000);
  });
});

describe('making a cut', () => {
  const audio = { sampleRate: SR, channels: [signal(4, (t) => 0.25 * Math.sin(2 * Math.PI * 440 * t))] };
  const run = (c: object) => renderCut(audio, { ...defaultCut(1, 2), ...c }, async (a, t) => applyTransform(a, t));
  const hz = (x: Float32Array): number => {
    let n = 0;
    for (let i = 2001; i < 12000; i++) if (x[i - 1]! < 0 && x[i]! >= 0) n++;
    return (n * SR) / 9999;
  };
  it('cuts to length, normalises and fades to silence', async () => {
    const out = await run({ fadeIn: 20, fadeOut: 20 });
    expect(out.channels[0]).toHaveLength(SR);
    expect(levelStats(out.channels).peakDb).toBeCloseTo(-0.5, 1);
    expect(out.channels[0]![0]).toBeCloseTo(0);
    expect(out.channels[0]!.at(-1)).toBeCloseTo(0);
  });
  it('leaves the level alone when asked, and the source alone always', async () => {
    const before = audio.channels[0]!.slice();
    expect(levelStats((await run({ normalise: false })).channels).peak).toBeCloseTo(0.25, 2);
    expect(audio.channels[0]).toEqual(before);
  });
  it('tape pitch changes the length; keep-length pitch does not', async () => {
    const tape = await run({ pitch: 12 });
    expect(tape.channels[0]!.length / SR).toBeCloseTo(0.5, 1);
    const keep = await run({ pitch: 7, pitchMode: 'keep' });
    expect(keep.channels[0]!.length / SR).toBeCloseTo(1, 1);
    expect(hz(keep.channels[0]!)).toBeCloseTo(440 * 2 ** (7 / 12), -1.5);
    expect(cutLength({ ...defaultCut(0, 2), pitch: 12 })).toBe(1);
  });
  it('repairs impossible settings', () => {
    expect(repairCut({ start: 9, end: 2, pitch: 99, fadeIn: -4 }, 4)).toMatchObject({ start: 2, end: 4, pitch: 24, fadeIn: 0 });
    const tiny = repairCut({ start: 4, end: 4 }, 4);
    expect(tiny.end - tiny.start).toBeCloseTo(0.01);
  });
  it('writes the credit into a WAV that still reads', async () => {
    const wav = await encodeWav16([new Float32Array(101)], SR);
    const tagged = tagWav(wav, { title: 'Glocke é', artist: 'P', copyright: 'CC BY', source: 'https://x', comment: 'c' });
    expect(wavInfo(tagged)).toMatchObject({ frames: 101, riffSize: tagged.length - 8 });
    expect(readTags(tagged)).toEqual({ title: 'Glocke é', artist: 'P', copyright: 'CC BY', source: 'https://x', comment: 'c' });
  });
});

describe('a slow server', () => {
  const slow = (chunks: number) => new Response(new ReadableStream({ async pull(c) { if (chunks-- > 0) c.enqueue(new Uint8Array(1000)); else c.close(); } }), { status: 206 });
  it('cuts a long window short once there is enough, but never before', async () => {
    vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValue(10_000);
    vi.stubGlobal('fetch', async () => slow(50));
    expect((await read('https://x', {}, [0, 49_999], 20_000)).bytes.length).toBe(20_000);
    vi.spyOn(performance, 'now').mockReturnValue(0);
    expect((await read('https://x', {}, [0, 49_999], 20_000)).bytes.length).toBe(50_000);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
});
