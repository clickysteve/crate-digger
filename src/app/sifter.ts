/**
 * Digging by ear. No archive can be asked for "something with a beat", so records are fetched and
 * listened to, a couple at a time, and the ones without it are passed over.
 */
import { sounds } from '../model/filters.ts';
import type { DigRecord, SoundId } from '../model/types.ts';
import { isAbort } from '../sources/http.ts';
import type { Digger } from './digger.ts';
import type { Ready } from './station.ts';

export interface Found {
  record: DigRecord;
  at: number;
  ready: Ready;
}

/** each one held is minutes of decoded audio, so not many */
const AHEAD = 1;
const AT_ONCE = 2;
/** a dig gives up after hearing this many in vain */
const PATIENCE = 24;

export class Sifter {
  private found: Found[] = [];
  private workers = 0;
  private misses = 0;
  private stop = new AbortController();
  private error: Error | null = null;
  private waiting: (() => void)[] = [];
  /** heard since the last find */
  heard = 0;
  onheard: () => void = () => {};

  constructor(
    private digger: Pick<Digger, 'next'>,
    private listen: (r: DigRecord, at: number, signal: AbortSignal) => Promise<Ready>,
    private landing: (r: DigRecord) => number,
    public sound: SoundId = 'any',
  ) {}

  /** Start afresh: the filters changed. */
  reset(sound: SoundId): void {
    this.sound = sound;
    this.stop.abort();
    this.stop = new AbortController();
    this.found = [];
    this.workers = 0;
    this.misses = this.heard = 0;
    this.error = null;
    this.tell();
  }

  private tell(): void {
    for (const w of this.waiting.splice(0)) w();
    this.onheard();
  }

  /** Keep a couple ready for the next press. */
  fill(): void {
    if (this.sound === 'any') return;
    // a worker with nothing to do would leave at once, and this would start another, for ever
    if (this.found.length >= AHEAD || this.misses >= PATIENCE) return;
    while (this.workers < AT_ONCE) void this.work(this.stop.signal);
  }

  private async work(signal: AbortSignal): Promise<void> {
    this.workers++;
    try {
      while (!signal.aborted && this.found.length < AHEAD && this.misses < PATIENCE) {
        const record = await this.digger.next();
        if (signal.aborted) return;
        const at = this.landing(record);
        try {
          const ready = await this.listen(record, at, AbortSignal.any([signal, AbortSignal.timeout(25_000)]));
          if (signal.aborted) return;
          if (ready.analysis.passages.some((p) => sounds(this.sound, p))) {
            this.found.push({ record: ready.record, at, ready });
            this.misses = 0;
          } else this.misses++;
        } catch {
          // would not load, or took too long: on to the next
          if (signal.aborted) return;
          this.misses++;
        }
        this.heard++;
        this.tell();
      }
    } catch (e) {
      if (!signal.aborted && !isAbort(e)) this.error = e as Error;
    } finally {
      if (!signal.aborted) {
        this.workers--;
        this.tell();
      }
    }
  }

  async next(): Promise<Found> {
    const { signal } = this.stop;
    this.error = null;
    this.misses = this.heard = 0;
    this.fill();
    while (!this.found.length) {
      if (signal.aborted) throw new DOMException('filters changed', 'AbortError');
      if (!this.workers) throw this.error ?? new Error(`Listened to ${this.heard} records and none had that in it. Dig again, or try another sound.`);
      await new Promise<void>((r) => this.waiting.push(r));
    }
    const f = this.found.shift()!;
    this.fill();
    return f;
  }

  /** Return one nobody got to hear. */
  putBack(f: Found): void {
    this.found.unshift(f);
  }
}
