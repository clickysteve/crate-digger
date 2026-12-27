/** Search every archive at once. Each answers in its own time and is reported on separately. */
import { matches } from '../model/filters.ts';
import { allows } from '../model/licence.ts';
import type { DigRecord, Filters, Source } from '../model/types.ts';
import { isAbort, pick } from '../sources/http.ts';
import { asLink } from '../sources/registry.ts';
import { recordRow } from './bits.ts';
import { h, page } from './dom.ts';

/** Words that lead somewhere, for when none come to mind. */
const DARTS = ['foghorn', 'glass harmonica', 'loom', 'whirligig', 'auctioneer', 'ice', 'pump organ', 'telegraph', 'hydrophone', 'steam calliope', 'beekeeping', 'yodel', 'tape loop', 'dawn chorus', 'typewriter', 'ferry', 'musical saw', 'weather balloon', 'fairground', 'bowed cymbal', 'lighthouse', 'cicada', 'hypnosis', 'arcade', 'cement mixer', 'stylophone', 'cave', 'metronome', 'geyser', 'sleeper train', 'counting', 'clapping', 'sewing machine', 'monks', 'pinball', 'kettle', 'swamp', 'bagpipe', 'relay', 'demonstration record'];

interface Leg {
  source: Source;
  state: 'asking' | 'done' | 'failed';
  records: DigRecord[];
  total?: number | undefined;
  next?: number | undefined;
  message?: string;
}

export function searchView(filterBar: HTMLElement, o: { sources: readonly Source[]; filters: () => Filters; current: () => string | undefined; open: (r: DigRecord) => void; openLink: (text: string) => void }) {
  const input = h('input', { type: 'search', placeholder: 'foghorn, pump organ… or paste a link', 'aria-label': 'Search the archives' });
  const reports = h('ul', { class: 'reports', 'aria-live': 'polite' });
  const results = h('ul', { class: 'records' });
  const more = h('button', { hidden: true, onclick: () => void run(false) }, 'More from the archives');
  const form = h('form', { class: 'row searchbox', onsubmit: (e: Event) => { e.preventDefault(); void run(true); } }, input, h('button', { class: 'primary', type: 'submit' }, 'Search'), h('button', { type: 'button', title: 'Search for something at random', onclick: () => { input.value = pick(DARTS, Math.random); void run(true); } }, 'Throw a dart'));
  const el = page('Search the archives', [form, filterBar, reports, results, more], { class: 'search-win' });

  let legs: Leg[] = [];
  let asked = '';
  let abort = new AbortController();

  function draw(): void {
    const f = o.filters();
    // take turns between archives, so the biggest one does not bury the rest
    const lists = legs.map((l) => l.records.filter((r) => matches(r, f) !== false));
    const seen = new Set<string>();
    const mixed: DigRecord[] = [];
    for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) for (const l of lists) if (l[i] && !seen.has(l[i]!.uid)) seen.add(l[i]!.uid), mixed.push(l[i]!);
    const shown = mixed.filter((r) => matches(r, f) === true);
    const measuring = mixed.length - shown.length;
    results.replaceChildren(...shown.map((r) => recordRow(r, { onopen: o.open, ...(o.current() ? { current: o.current()! } : {}) })));
    reports.replaceChildren(
      ...legs.map((l, i) => h('li', { class: l.state }, h('b', {}, l.source.label), ' ', l.state === 'asking' ? 'looking…' : l.message ? l.message : `${lists[i]!.length}${l.total && l.total > l.records.length ? ` of ${l.total.toLocaleString('en-GB')}` : ''}`)),
      ...(measuring ? [h('li', { class: 'asking' }, `checking the length of ${measuring} more…`)] : []),
      ...(legs.length && legs.every((l) => l.state !== 'asking') && !mixed.length ? [h('li', {}, 'Nothing turned up. Try fewer words, or loosen the rights filter.')] : []),
    );
    more.hidden = !legs.some((l) => l.next !== undefined) || legs.some((l) => l.state === 'asking');
  }

  /** Some archives list recordings without their length: look it up when it matters, a few at a time. */
  async function measure(leg: Leg, signal: AbortSignal): Promise<void> {
    if (o.filters().length === 'any') return;
    const todo = leg.records.filter((r) => matches(r, o.filters()) === null);
    const work = async (): Promise<void> => {
      for (let r = todo.shift(); r && !signal.aborted; r = todo.shift()) {
        const at = leg.records.indexOf(r);
        try {
          const full = await leg.source.resolve(r, { signal, random: () => 0 });
          if (full.duration) leg.records[at] = full;
          else leg.records.splice(at, 1);
        } catch {
          if (signal.aborted) return;
          leg.records.splice(leg.records.indexOf(r), 1);
        }
        draw();
      }
    };
    await Promise.all([work(), work(), work()]);
  }

  async function run(fresh: boolean): Promise<void> {
    const text = input.value.trim();
    if (fresh && asLink(text)) return o.openLink(text);
    if (fresh) {
      abort.abort();
      abort = new AbortController();
      asked = text;
      const f = o.filters();
      legs = text ? o.sources.filter((s) => f.source === 'any' || s.id === f.source).map((source): Leg => (allows(f.rights, source.best ?? 'reuse') ? { source, state: 'asking', records: [], next: 0 } : { source, state: 'done', records: [], message: 'non-commercial only, so left out by your rights filter' })) : [];
    }
    const { signal } = abort;
    const going = legs.filter((l) => l.next !== undefined);
    for (const l of going) l.state = 'asking';
    draw();
    await Promise.all(
      going.map(async (leg) => {
        try {
          const page = await leg.source.search(asked, o.filters(), leg.next!, { signal, random: Math.random });
          if (signal.aborted) return;
          leg.records.push(...page.records);
          leg.total = page.total;
          leg.next = page.next;
          leg.state = 'done';
          draw();
          await measure(leg, signal);
        } catch (e) {
          if (signal.aborted || isAbort(e)) return;
          leg.state = 'failed';
          leg.message = (e as Error).message;
          leg.next = undefined;
        }
        draw();
      }),
    );
  }

  return {
    el,
    focus: () => input.focus(),
    redraw: draw,
    /** filters changed: the archives themselves filter by rights and source, so ask again */
    refilter: () => (asked ? void run(true) : draw()),
  };
}
