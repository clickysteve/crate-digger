/** The listening station: one record on the deck, its passages, and the cut being made from it. */
import { WorkerTransformRunner, type AudioData } from '@slopfactory/core/dsp';
import transformWorkerUrl from '@slopfactory/core/transform-worker.js?url';
import type { Analysis, Passage } from '../audio/analyse.ts';
import { analyseInBackground, tempoInBackground } from '../audio/analyser.ts';
import { boostOf, cutLength, defaultCut, renderCut, repairCut, type CutSettings } from '../audio/fragment.ts';
import { loadTrack, WHOLE_SECONDS, type Loaded } from '../audio/loader.ts';
import { Deck } from '../audio/player.ts';
import { sounds } from '../model/filters.ts';
import type { DigRecord, SoundId } from '../model/types.ts';
import { isAbort } from '../sources/http.ts';
import { split, type Stems, type Step } from '../stems/splitter.ts';
import { STEMS, tidyStems, type Stem } from '../stems/stems.ts';
import { sourceById } from '../sources/registry.ts';
import { findNearestZeroCrossing, toMono } from '../vendor/goodbits/js/dsp.js';

/** A record fetched and listened to, ready to go on. */
export interface Ready {
  record: DigRecord;
  loaded: Loaded;
  mono: Float32Array;
  analysis: Analysis;
}

export interface OpenOptions {
  /** 0..1 */
  at?: number;
  /** seconds */
  offset?: number;
  play?: boolean;
  cut?: CutSettings;
  hifi?: boolean;
  /** already fetched */
  ready?: Ready;
  /** what the listener was looking for: start there if it is in it */
  sound?: SoundId;
}

export type Change = 'record' | 'progress' | 'cut' | 'deck' | 'stems' | 'tempo';

function addUp(parts: AudioData[]): AudioData {
  if (parts.length === 1) return parts[0]!;
  const channels = parts[0]!.channels.map((_, c) => {
    const sum = parts[0]!.channels[c]!.slice();
    for (const p of parts.slice(1)) {
      const x = p.channels[c]!;
      for (let i = 0; i < sum.length; i++) sum[i]! += x[i]!;
    }
    return sum;
  });
  return { sampleRate: parts[0]!.sampleRate, channels };
}

const transformer = new WorkerTransformRunner(() => new Worker(transformWorkerUrl, { type: 'module' }));

export class Station {
  record: DigRecord | null = null;
  loaded: Loaded | null = null;
  mono: Float32Array = new Float32Array(0);
  passages: Passage[] = [];
  cut: CutSettings = defaultCut();
  loop = true;
  hifi = false;
  busy = false;
  progress = 0;
  error: string | null = null;
  /** the stretch on the deck, taken apart */
  stems: Stems | null = null;
  /** how far a split has got, while one is under way */
  splitting: Step | null = null;
  /** beats per minute of the cut as recorded, before any pitching; null when it has no steady beat */
  tempo: number | null = null;
  readonly deck = new Deck();
  onchange: (what: Change) => void = () => {};

  private abort: AbortController | null = null;
  private ahead: { uid: string; abort: AbortController; ready: Promise<Ready> } | null = null;
  private redo: ReturnType<typeof setTimeout> | null = null;
  private timing: ReturnType<typeof setTimeout> | null = null;
  private timed = '';
  private take = 0;
  private splitAbort: AbortController | null = null;
  /** what the lanes that are on add up to; the recording itself when they all are */
  private mixed: AudioData | null = null;
  private found = new Map<string, Analysis>();

  constructor() {
    this.deck.onchange = () => this.onchange('deck');
  }

  async prepare(r: DigRecord, o: OpenOptions, signal: AbortSignal, progress?: (f: number) => void): Promise<Ready> {
    const source = sourceById(r.source);
    const record = r.tracks?.length ? r : await source!.resolve(r, { signal, random: Math.random });
    const track = record.tracks![record.track] ?? record.tracks![0]!;
    const file = o.hifi && track.lossless ? { name: track.name, ...(track.duration ? { duration: track.duration } : {}), ...track.lossless } : track;
    const loaded = await loadTrack(file, { signal, ...(o.at !== undefined ? { at: o.at } : {}), ...(o.offset !== undefined ? { offset: o.offset } : {}), ...(o.cut ? { need: o.cut.end } : {}), ...(progress ? { progress } : {}) });
    const { channels, sampleRate } = loaded.audio;
    const analysis = source?.noAnalysis ? { passages: [], best: -1 } : await analyseInBackground(channels, sampleRate).catch((): Analysis => ({ passages: [], best: -1 }));
    signal.throwIfAborted();
    return { record: { ...record, duration: record.duration ?? loaded.total }, loaded, mono: toMono(channels), analysis };
  }

  /** Fetch and search the next record while this one plays. */
  prefetch(r: DigRecord, at: number): void {
    if (this.ahead?.uid === r.uid) return;
    this.ahead?.abort.abort();
    const abort = new AbortController();
    const ready = this.prepare(r, { at }, abort.signal);
    ready.catch(() => {});
    this.ahead = { uid: r.uid, abort, ready };
  }

  /** Put a record on. Resolves false if something else was put on first. */
  async open(r: DigRecord, o: OpenOptions = {}): Promise<boolean> {
    this.abort?.abort();
    const mine = (this.abort = new AbortController());
    this.deck.stop();
    this.take++;
    this.forgetStems();
    const ahead = this.ahead?.uid === r.uid ? this.ahead : null;
    if (!ahead) this.ahead?.abort.abort();
    this.ahead = null;
    this.record = r;
    this.loaded = null;
    this.mono = new Float32Array(0);
    this.passages = [];
    this.cut = defaultCut();
    this.retime();
    this.busy = true;
    this.progress = 0;
    this.error = null;
    this.hifi = !!o.hifi;
    this.onchange('record');
    try {
      const got = o.ready ?? (ahead && o.offset === undefined && !o.hifi
        ? await ahead.ready
        : await this.prepare(r, o, mine.signal, (f) => {
            this.progress = f;
            if (this.abort === mine) this.onchange('progress');
          }));
      if (this.abort !== mine) return false;
      this.record = got.record;
      this.loaded = got.loaded;
      this.mono = got.mono;
      this.passages = got.analysis.passages;
      this.found.set('', got.analysis);
      const d = got.loaded.audio.duration;
      const best = (o.sound && o.sound !== 'any' ? this.passages.filter((p) => sounds(o.sound!, p)).sort((a, b) => b.score - a.score)[0] : undefined) ?? this.passages[got.analysis.best];
      const { stems: _, ...whole } = o.cut ?? defaultCut();
      this.cut = o.cut ? repairCut(whole, d) : defaultCut(best?.start ?? 0, best?.end ?? Math.min(d, 8));
      this.cut = repairCut(this.cut, d);
      this.retime();
      this.busy = false;
      this.onchange('record');
      // start on the interesting part, and stay in it
      if (o.play) await this.playCut();
      return true;
    } catch (e) {
      if (this.abort !== mine) return false;
      this.busy = false;
      this.error = isAbort(e) ? 'Stopped.' : (e as Error).message;
      this.onchange('record');
      throw e;
    }
  }

  /** Where in the recording the sound being heard comes from, or null in silence. */
  heardAt(): number | null {
    const { deck, cut } = this;
    if (!deck.playing) return null;
    const pos = deck.position();
    if (deck.playing.what === 'recording') return pos;
    // the cut's own clock runs at the pitched speed, and backwards when reversed
    const through = Math.min(cut.end - cut.start, pos * (cut.pitchMode === 'tape' ? 2 ** (cut.pitch / 12) : 1));
    return cut.reverse ? cut.end - through : cut.start + through;
  }

  get long(): boolean {
    return !!this.loaded && !this.loaded.whole && this.loaded.total > WHOLE_SECONDS;
  }

  private forgetStems(): void {
    this.splitAbort?.abort();
    this.splitAbort = null;
    this.splitting = null;
    this.stems = null;
    this.mixed = null;
    this.found.clear();
  }

  /** What is heard and cut: the recording, or the lanes that are on. */
  get source(): AudioData {
    return this.mixed ?? this.loaded!.audio;
  }

  laneOn(s: Stem): boolean {
    return this.cut.stems?.includes(s) ?? true;
  }

  /** Why this record may not be analysed, if its archive says so. */
  get noAnalysis(): string | undefined {
    return this.record ? sourceById(this.record.source)?.noAnalysis : undefined;
  }

  /** Take the recording on the deck apart. Resolves false if it was cancelled. */
  async split(): Promise<boolean> {
    if (!this.loaded || this.stems || this.splitting) return !!this.stems;
    if (this.noAnalysis) throw new Error(`${this.noAnalysis} That includes splitting them.`);
    const mine = (this.splitAbort = new AbortController());
    const step = (s: Step): void => {
      if (this.splitAbort !== mine) return;
      this.splitting = s;
      this.onchange('stems');
    };
    try {
      const stems = await split(this.loaded.audio, mine.signal, step);
      if (this.splitAbort !== mine) return false;
      this.stems = stems;
      return true;
    } catch (e) {
      if (this.splitAbort !== mine || isAbort(e)) return false;
      throw e;
    } finally {
      if (this.splitAbort === mine) {
        this.splitAbort = null;
        this.splitting = null;
        this.onchange('stems');
      }
    }
  }

  cancelSplit(): void {
    this.splitAbort?.abort();
    this.splitAbort = null;
    this.splitting = null;
    this.onchange('stems');
  }

  /** Put the recording back together. */
  join(): void {
    this.setLanes([...STEMS]);
    this.stems = null;
    this.onchange('stems');
  }

  /** Choose which lanes are heard, and look for good bits in just those. */
  setLanes(on: Stem[]): void {
    if (!this.stems || !this.loaded) return;
    const stems = tidyStems(on);
    const { stems: _, ...rest } = this.cut;
    this.cut = stems ? { ...rest, stems } : rest;
    this.mixed = stems ? addUp(stems.map((s) => this.stems![s])) : null;
    this.mono = toMono(this.source.channels);
    this.retime();
    const key = stems?.join() ?? '';
    const known = this.found.get(key);
    this.passages = known?.passages ?? [];
    this.onchange('stems');
    // carry on from the same place, with the new lanes
    const playing = this.deck.playing?.what;
    if (playing === 'recording') void this.playFrom(this.deck.position());
    else if (playing === 'cut') void this.playCut();
    if (known) return;
    const { channels, sampleRate } = this.source;
    const { found } = this;
    const { loaded } = this;
    void analyseInBackground(channels, sampleRate).then(
      (a) => {
        if (this.loaded !== loaded || !this.stems) return;
        found.set(key, a);
        if ((this.cut.stems?.join() ?? '') !== key) return;
        this.passages = a.passages;
        this.onchange('stems');
      },
      () => {},
    );
  }

  setCut(c: Partial<CutSettings>, snap = false): void {
    if (!this.loaded) return;
    const { duration } = this.loaded.audio;
    const { sampleRate } = this.source;
    const next = { ...this.cut, ...c };
    if (snap) {
      const near = (t: number): number => findNearestZeroCrossing(this.mono, Math.max(0, Math.min(this.mono.length - 1, Math.round(t * sampleRate))), Math.round(0.004 * sampleRate)) / sampleRate;
      next.start = near(next.start);
      next.end = near(next.end);
    }
    this.cut = repairCut(next, duration);
    this.retime();
    this.onchange('cut');
    if (c.normalise !== undefined && this.deck.playing?.what === 'recording') this.deck.boost = boostOf(this.source, this.cut);
    if (this.deck.playing?.what === 'cut') {
      if (this.redo) clearTimeout(this.redo);
      this.redo = setTimeout(() => {
        if (this.deck.playing?.what === 'cut') void this.playCut();
      }, 140);
    }
  }

  /** Find the tempo of a cut from the lanes that are on, or from one stem alone. */
  async tempoOf(cut: CutSettings, only?: Stem): Promise<number | null> {
    if (!this.loaded || this.noAnalysis) return null;
    const { channels, sampleRate } = only && this.stems ? this.stems[only] : this.source;
    const [a, b] = [Math.round(cut.start * sampleRate), Math.round(cut.end * sampleRate)];
    // a copy: what is sent to the worker is taken from here
    return tempoInBackground(channels.map((c) => c.slice(a, b)), sampleRate).catch(() => null);
  }

  /** The cut or its lanes changed: once it settles, listen for its tempo. */
  private retime(): void {
    const { cut, loaded } = this;
    const key = loaded ? `${cut.start}|${cut.end}|${cut.stems?.join() ?? ''}|${this.record?.uid}|${this.record?.track}|${loaded.offset}` : '';
    if (key === this.timed) return;
    this.timed = key;
    this.tempo = null;
    if (this.timing) clearTimeout(this.timing);
    if (!loaded) return;
    this.timing = setTimeout(() => {
      void this.tempoOf(cut).then((bpm) => {
        if (this.timed !== key) return;
        this.tempo = bpm;
        this.onchange('tempo');
      });
    }, 200);
  }

  /** The cut as it will be saved, from the lanes that are on or from one alone. */
  render(only?: Stem): Promise<AudioData> {
    if (!this.loaded) return Promise.reject(new Error('Nothing on the deck.'));
    return renderCut(only && this.stems ? this.stems[only] : this.source, this.cut, (a, t) => transformer.run(a, t));
  }

  /** Finish drawing a cut by hand. If the recording was running, the cut takes over from it. */
  settleCut(): void {
    this.setCut({}, true);
    if (this.deck.playing?.what === 'recording') void this.playCut();
  }

  /** Play the cut, from its beginning or from a time in the recording that falls inside it. */
  async playCut(at?: number): Promise<void> {
    if (!this.loaded) return;
    // this play already has the latest settings, so a restart still waiting would only stutter
    if (this.redo) clearTimeout(this.redo);
    this.redo = null;
    const mine = ++this.take;
    await this.deck.wake();
    const audio = await this.render();
    if (mine !== this.take) return;
    const { cut } = this;
    const through = at === undefined ? 0 : cut.reverse ? cut.end - at : at - cut.start;
    // the way back from heardAt
    const from = Math.max(0, Math.min(cutLength(cut) - 0.01, through / (cut.pitchMode === 'tape' ? 2 ** (cut.pitch / 12) : 1)));
    await this.deck.play(audio, 'cut', { loop: this.loop, from });
  }

  async playFrom(t: number): Promise<void> {
    if (!this.loaded) return;
    this.take++;
    await this.deck.play(this.source, 'recording', { from: Math.max(0, Math.min(t, this.loaded.audio.duration - 0.05)), boost: boostOf(this.source, this.cut) });
  }

  /** Give up on a record that is still loading. */
  skip(): void {
    if (!this.busy) return;
    this.abort?.abort();
    this.abort = null;
    this.busy = false;
    this.error = 'Flipped past before it had loaded.';
    this.onchange('record');
  }

  stop(): void {
    this.take++;
    this.deck.stop();
  }

  setLoop(on: boolean): void {
    this.loop = on;
    if (this.deck.playing?.what === 'cut') void this.playCut();
    this.onchange('cut');
  }

  /** The passage the cut was made from, if its ends have not been moved far. */
  passageOfCut(): Passage | undefined {
    return this.passages.find((p) => Math.abs(p.start - this.cut.start) < 0.05 && Math.abs(p.end - this.cut.end) < 0.05);
  }
}
