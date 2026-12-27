/**
 * The dig. Picks crates at random, asks a few at once, and keeps a short queue of playable
 * records nobody asked for. DIG only ever takes the next one off the front, so it is quick.
 */
import { eraYears, matches } from '../model/filters.ts';
import { allows } from '../model/licence.ts';
import type { Crate, DigRecord, Filters, Source } from '../model/types.ts';
import { freesoundCanDig, getToken } from '../sources/freesound.ts';
import { isAbort, SourceError } from '../sources/http.ts';

export interface Pick {
  source: Source;
  crate: Crate;
}

const overlap = (a: [number, number], b: [number, number]): boolean => a[0] <= b[1] && b[0] <= a[1];

/** Crates worth trying under these filters, with their odds. */
export function eligible(sources: readonly Source[], f: Filters): (Pick & { weight: number })[] {
  return sources
    .filter((s) => (f.source === 'any' || s.id === f.source) && s.ready().ok && allows(f.rights, s.best ?? 'reuse') && (s.id !== 'freesound' || freesoundCanDig()) && (f.heard === 'any' || !!s.counts?.()) && (f.sound === 'any' || !s.noAnalysis))
    .flatMap((source) =>
      source.crates
        .filter((c) => (f.category === 'any' || c.category === f.category) && !(f.rights === 'reuse' && c.rights === 'any') && (f.era === 'any' || !c.years || overlap(c.years, eraYears(f.era))))
        .map((crate) => {
          let weight = crate.weight ?? 1;
          // a crate of mostly doubtful licences yields little under a strict filter: visit it less
          if (!(crate.rights === 'reuse' || allows(f.rights, crate.rights === 'any' ? 'audition' : 'check'))) weight *= 0.4;
          // most of the BBC's sounds and many of the rest carry no date
          if (f.era !== 'any' && !crate.years && source.id !== 'archive' && source.id !== 'commons') weight *= 0.3;
          // leave most of the ten free searches a day for searches someone typed
          if (source.id === 'freesound' && !getToken() && f.source === 'any') weight *= 0.2;
          return { source, crate, weight };
        }),
    );
}

export function weightedPicks<T extends { weight: number }>(xs: readonly T[], n: number, random: () => number): T[] {
  const left = [...xs];
  const out: T[] = [];
  while (out.length < n && left.length) {
    let r = random() * left.reduce((a, x) => a + x.weight, 0);
    let i = 0;
    while (i < left.length - 1 && (r -= left[i]!.weight) > 0) i++;
    out.push(left.splice(i, 1)[0]!);
  }
  return out;
}

const SEEN_KEY = 'crate-digger.seen';
const SEEN_MAX = 3000;

function noCrate(f: Filters): string {
  if (f.heard === 'rare' && f.source !== 'any' && f.source !== 'archive') return 'That archive does not say how often things are heard. Look in the Internet Archive, or let go of “rarely heard”.';
  if (f.source === 'bbc' && f.rights === 'reuse') return 'BBC sounds are for non-commercial use only. Let those through under Rights to dig here.';
  if (f.sound !== 'any' && f.source === 'bbc') return 'The BBC does not allow its sounds to be analysed, so they cannot be listened through for you.';
  return 'No crate matches these filters. Loosen the rights, year, source or kind.';
}

export class Digger {
  queue: DigRecord[] = [];
  private seen: Set<string>;
  private filling: Promise<void> | null = null;
  private stop = new AbortController();
  private lastError: Error | null = null;
  onqueue: () => void = () => {};

  constructor(
    private sources: readonly Source[],
    public filters: Filters,
    private random: () => number = Math.random,
    private storage: Pick2 | null = globalThis.localStorage ?? null,
  ) {
    let had: string[] = [];
    try {
      had = JSON.parse(storage?.getItem(SEEN_KEY) ?? '[]') as string[];
    } catch {
      /* start afresh */
    }
    this.seen = new Set(Array.isArray(had) ? had : []);
  }

  setFilters(f: Filters): void {
    this.filters = f;
    this.stop.abort();
    this.stop = new AbortController();
    this.filling = null;
    // nobody heard these, so they may come up again
    for (const r of this.queue) this.seen.delete(r.uid);
    this.queue = [];
    this.onqueue();
  }

  /** Do not turn this one up again. */
  see(uid: string): void {
    this.seen.add(uid);
    while (this.seen.size > SEEN_MAX) this.seen.delete(this.seen.values().next().value!);
    try {
      this.storage?.setItem(SEEN_KEY, JSON.stringify([...this.seen]));
    } catch {
      /* remembering is a nicety */
    }
  }

  /** Ask a few crates at once and queue what comes back, resolved and playable. */
  fill(want = 5): Promise<void> {
    if (this.queue.length >= want) return Promise.resolve();
    if (!this.filling) {
      const mine: Promise<void> = this.fillNow(want).finally(() => {
        // new filters may have started another by now
        if (this.filling === mine) this.filling = null;
      });
      this.filling = mine;
    }
    return this.filling;
  }

  private async fillNow(want: number): Promise<void> {
    const { signal } = this.stop;
    this.lastError = null;
    const picks = weightedPicks(eligible(this.sources, this.filters), 3, this.random);
    if (!picks.length) {
      this.lastError = new SourceError('failed', noCrate(this.filters));
      return;
    }
    await Promise.all(
      picks.map(async ({ source, crate }) => {
        try {
          const found = await source.dig(crate, this.filters, { signal, random: this.random });
          let kept = 0;
          // resolve a few from each crate, so no single crate fills the queue
          for (const r of found.slice(0, 10)) {
            if (signal.aborted || kept >= 2 || this.queue.length >= want + 3) return;
            if (this.seen.has(r.uid) || matches(r, this.filters) === false) continue;
            try {
              const full = { ...(await source.resolve(r, { signal, random: this.random })), crate: r.crate ?? crate.label };
              // unknown even now: let it through unless a length was asked for
              const ok = matches(full, this.filters);
              if (signal.aborted) return;
              if (ok === false || (ok === null && this.filters.length !== 'long') || this.seen.has(full.uid)) continue;
              this.see(full.uid);
              this.queue.push(full);
              kept++;
              this.onqueue();
            } catch (e) {
              if (isAbort(e)) return;
              if (!(e instanceof SourceError && e.code === 'unplayable')) this.lastError = e as Error;
            }
          }
        } catch (e) {
          if (!isAbort(e)) this.lastError = e as Error;
        }
      }),
    );
  }

  /** The next record. Waits only if the queue is empty. */
  async next(): Promise<DigRecord> {
    const { signal } = this.stop;
    for (let tries = 0; tries < 4 && !this.queue.length; tries++) {
      const filled = this.fill();
      // the first record to turn up will do; no need to wait for the slowest archive
      await Promise.race([filled, this.arrival()]);
      if (signal.aborted) throw new DOMException('filters changed', 'AbortError');
      if (!this.queue.length) await filled;
      if (signal.aborted) throw new DOMException('filters changed', 'AbortError');
    }
    const r = this.queue.shift();
    if (!r) throw this.lastError ?? new SourceError('failed', 'Dug and found nothing this time. Dig again, or loosen the filters.');
    // two in a row from one crate is no surprise, so bring something different forward
    if (this.queue[0]?.crate === r.crate) {
      const other = this.queue.findIndex((q) => q.crate !== r.crate);
      if (other > 0) this.queue.unshift(...this.queue.splice(other, 1));
    }
    this.onqueue();
    if (this.queue.length < 3) void this.fill();
    return r;
  }

  /** Return a record nobody got to hear. */
  putBack(r: DigRecord): void {
    this.queue.unshift(r);
    this.onqueue();
  }

  private arrival(): Promise<void> {
    const { signal } = this.stop;
    return new Promise((resolve) => {
      const t = setInterval(() => {
        if (this.queue.length || signal.aborted) {
          clearInterval(t);
          resolve();
        }
      }, 40);
      setTimeout(() => {
        clearInterval(t);
        resolve();
      }, 45_000);
    });
  }
}

type Pick2 = { getItem(k: string): string | null; setItem(k: string, v: string): void };
