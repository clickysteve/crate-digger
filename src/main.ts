import './ui/style.css';
import { cutFileName, sourceName } from './app/credits.ts';
import { Digger } from './app/digger.ts';
import { crateZip, cutToWav, download } from './app/exporter.ts';
import { Library, type Cut } from './app/library.ts';
import { Station, type OpenOptions } from './app/station.ts';
import { CATEGORIES } from './model/categories.ts';
import { DEFAULT_FILTERS, LENGTHS } from './model/filters.ts';
import type { DigRecord, Filters } from './model/types.ts';
import { isAbort } from './sources/http.ts';
import { SOURCES } from './sources/registry.ts';
import { haveModel } from './stems/splitter.ts';
import type { Stem } from './stems/stems.ts';
import { cratesView } from './ui/cratesView.ts';
import { digView } from './ui/digView.ts';
import { ask, h, select, toast } from './ui/dom.ts';
import { searchView } from './ui/searchView.ts';
import { sourcesView } from './ui/sourcesView.ts';
import { stationView } from './ui/stationView.ts';

const CATEGORY_OPTIONS = CATEGORIES.map(({ id, label }) => ({ id, label }));
const FILTER_KEY = 'crate-digger.filters';
function savedFilters(): Filters {
  try {
    const f = { ...DEFAULT_FILTERS, ...(JSON.parse(localStorage.getItem(FILTER_KEY) ?? '{}') as Partial<Filters>) };
    return f.source === 'any' || SOURCES.some((s) => s.id === f.source) ? f : { ...DEFAULT_FILTERS };
  } catch {
    return { ...DEFAULT_FILTERS };
  }
}

const lib = new Library(localStorage);
const station = new Station();
let filters = savedFilters();
const digger = new Digger(SOURCES, filters);

/** Everything dug this visit, so you can flip back. */
interface Dug {
  record: DigRecord;
  offset?: number;
  at: number;
}
const trail: Dug[] = [];
let pos = -1;
let digging = false;
/** counts presses, so a newer one can overtake a dig still waiting on a slow archive */
let press = 0;
/** where the needle will land in each queued record, fixed early so it can be fetched ahead */
const landing = new Map<string, number>();
const landingFor = (r: DigRecord): number => {
  if (!landing.has(r.uid)) landing.set(r.uid, 0.08 + Math.random() * 0.8);
  return landing.get(r.uid)!;
};

const bars: (() => void)[] = [];
function filterBar(withCategory: boolean): HTMLElement {
  const el = h('div', { class: 'filters' });
  const draw = (): void => {
    el.replaceChildren(
      select('Source', [{ id: 'any', label: 'Every archive' }, ...SOURCES.map((s) => ({ id: s.id, label: s.label }))], filters.source, (v) => setFilters({ source: v })),
      select('Length', LENGTHS, filters.length, (v) => setFilters({ length: v })),
      select('Rights', [{ id: 'reuse', label: 'Reuse OK only' }, { id: 'some', label: '+ check first, non-commercial' }, { id: 'any', label: '+ audition only' }], filters.rights, (v) => setFilters({ rights: v })),
      ...(withCategory ? [select('Kind', [{ id: 'any', label: 'Anything' }, ...CATEGORY_OPTIONS], filters.category, (v) => setFilters({ category: v }))] : []),
    );
  };
  bars.push(draw);
  draw();
  return el;
}


function setFilters(f: Partial<Filters>): void {
  const onlyKind = Object.keys(f).every((k) => k === 'category');
  filters = { ...filters, ...f };
  localStorage.setItem(FILTER_KEY, JSON.stringify(filters));
  digger.setFilters(filters);
  for (const b of bars) b();
  drawDig();
  if (onlyKind) search.redraw();
  else search.refilter();
}

const dig = digView(filterBar(false), {
  dig: () => void doDig(),
  flip: (by) => void flip(by),
  divider: (category) => {
    setFilters({ category });
    void doDig();
  },
});
const search = searchView(filterBar(true), { sources: SOURCES, filters: () => filters, current: () => station.record?.uid, open: (r) => void put(r, { at: 0, play: true }) });
const crates = cratesView(lib, {
  current: () => station.record?.uid,
  open: (r, cut) => void put(r, cut ? { offset: cut.offset, cut: cut.settings, play: true } : { at: 0, play: true }),
  exportCrate: () => void exportCrate(),
  downloadCut: (c) => void downloadKept(c),
});
const sources = sourcesView(SOURCES);
const deck = stationView(station, lib, { keepRecord, keepCut: () => void keepCut(), downloadCut: (only) => void downloadCut(only), split: () => void splitOrStop(), reopen });

function drawDig(): void {
  // sleeves you flipped back past are the next ones up
  const upcoming = [...trail.slice(pos + 1).map((d) => d.record), ...digger.queue].slice(0, 5);
  dig.update({ current: trail[pos]?.record ?? null, upcoming, filters, busy: digging, pos, count: trail.length });
}

async function put(r: DigRecord, o: OpenOptions): Promise<boolean> {
  const stems = o.cut?.stems;
  try {
    // a cut made from stems needs them split again before it can be heard as it was
    const landed = await station.open(r, stems ? { ...o, play: false } : o);
    if (landed && stems) {
      const { loaded } = station;
      if (await splitUp()) {
        station.setLanes(stems);
        if (o.play) void station.playCut();
      } else if (station.loaded === loaded) toast('This is the whole recording. The saved cut used only some of its stems.');
    }
    return landed;
  } catch (e) {
    if (!isAbort(e)) toast((e as Error).message, true);
    return false;
  }
}

/** Split what is on the deck, asking first if the model has yet to be downloaded. */
async function splitUp(): Promise<boolean> {
  const { loaded } = station;
  if (!loaded) return false;
  if (!(await haveModel())) {
    const ok = await ask({ title: 'Split into stems', text: 'This takes a recording apart into drums, bass, vocals and the rest, using Deezer’s Spleeter. It downloads about 100 MB from Hugging Face and this site, once, and keeps the model in this browser. The recording itself is not sent anywhere.', ok: 'Download and split' });
    if (!ok || station.loaded !== loaded) return false;
  }
  try {
    return await station.split();
  } catch (e) {
    toast((e as Error).message, true);
    return false;
  }
}

function splitOrStop(): void {
  if (station.stems) station.join();
  else if (station.splitting) station.cancelSplit();
  else void splitUp();
}

async function doDig(): Promise<void> {
  const mine = ++press;
  digging = true;
  drawDig();
  // inside the click, before anything is awaited, or the browser will not allow sound
  void station.deck.wake();
  station.stop();
  station.skip();
  try {
    // a record that will not play is skipped, not shown
    for (let tries = 0; tries < 4; tries++) {
      const r = await digger.next();
      if (mine !== press) return digger.putBack(r);
      const at = landingFor(r);
      trail.push({ record: r, at });
      pos = trail.length - 1;
      drawDig();
      try {
        const landed = await station.open(r, { at, play: true });
        if (landed) remember();
        break;
      } catch (e) {
        if (mine !== press) return;
        trail.pop();
        pos = trail.length - 1;
        if (tries === 3) throw e;
      }
    }
  } catch (e) {
    if (mine === press && !isAbort(e)) toast((e as Error).message, true);
  } finally {
    if (mine === press) {
      digging = false;
      drawDig();
      lookAhead();
    }
  }
}

/** Note exactly where the needle landed, so flipping back finds the same place. */
function remember(): void {
  const d = trail[pos];
  if (d && station.record?.uid === d.record.uid && station.loaded) {
    d.record = station.record;
    d.offset = station.loaded.offset;
  }
}

function lookAhead(): void {
  const next = pos === trail.length - 1 ? digger.queue[0] : undefined;
  if (next && !station.busy) station.prefetch(next, landingFor(next));
}

async function flip(by: number): Promise<void> {
  if (by > 0 && pos >= trail.length - 1) return doDig();
  const d = trail[pos + by];
  if (!d) return;
  press++;
  digging = false;
  pos += by;
  drawDig();
  await put(d.record, { ...(d.offset !== undefined ? { offset: d.offset } : { at: d.at }), play: true });
}

function reopen(o: { at?: number; offset?: number; track?: number; hifi?: boolean }): void {
  const r = station.record;
  if (!r) return;
  if (o.track !== undefined) {
    const duration = r.tracks?.[o.track]?.duration;
    const { duration: _, ...rest } = r;
    void put({ ...rest, track: o.track, ...(duration ? { duration } : {}) }, { at: 0, play: true });
  } else if (o.hifi !== undefined) void put(r, { hifi: o.hifi, cut: station.cut });
  else void put(r, { ...o, play: true }).then((ok) => ok && remember());
}

function keepRecord(): void {
  if (!station.record) return;
  if (lib.crate.items.some((i) => i.record.uid === station.record!.uid)) return toast(`Already in “${lib.crate.name}”.`);
  lib.keep(station.record);
  toast(`Kept in “${lib.crate.name}”.`);
}

const checked = new Set<string>();
/** Doubtful claims get one question per record, not one per click. */
async function mayExport(r: DigRecord): Promise<boolean> {
  if (r.licence.rights === 'audition') {
    toast('This one is for listening only, so it cannot be exported.', true);
    return false;
  }
  if (r.licence.rights !== 'check' || checked.has(r.uid)) return true;
  const ok = await ask({ title: 'Check first', text: `${r.licence.note ?? ''} Look into it at ${sourceName(r)} before you release anything made with it.`, ok: 'Understood, save it' });
  if (ok) checked.add(r.uid);
  return !!ok;
}

async function makeCut(only?: Stem): Promise<{ name: string; wav: Uint8Array<ArrayBuffer>; length: number; record: DigRecord; offset: number } | null> {
  const { record, loaded, cut } = station;
  if (!record || !loaded || !(await mayExport(record))) return null;
  // settings are read once, so a slider moved meanwhile cannot make the tag disagree with the sound
  const settings = { ...cut, ...(only ? { stems: [only] } : {}) };
  const bpm = station.passageOfCut()?.bpm;
  const audio = await station.render(only);
  return { name: cutFileName(record, settings, loaded.offset, bpm), wav: await cutToWav(audio, record, settings, loaded.offset), length: audio.channels[0]!.length / audio.sampleRate, record, offset: loaded.offset };
}

async function downloadCut(only?: Stem): Promise<void> {
  try {
    const c = await makeCut(only);
    if (!c) return;
    download(c.name, c.wav, 'audio/wav');
    toast(`Saved ${c.name}, credit included.`);
  } catch (e) {
    toast(`The cut could not be made: ${(e as Error).message}`, true);
  }
}

async function keepCut(): Promise<void> {
  try {
    const settings = { ...station.cut };
    const c = await makeCut();
    if (!c) return;
    await lib.keepCut(c.record, { name: c.name, settings, offset: c.offset, length: c.length }, c.wav);
    toast(`Cut kept in “${lib.crate.name}”.`);
  } catch (e) {
    toast(`The cut could not be kept: ${(e as Error).message}`, true);
  }
}

async function downloadKept(c: Cut): Promise<void> {
  const s = await lib.samples.get(c.sample).catch(() => null);
  if (!s) return toast('The audio of this cut is no longer in the browser. Open it to make it again.', true);
  download(c.name, new Uint8Array(s.bytes), 'audio/wav');
}

async function exportCrate(): Promise<void> {
  try {
    const z = await crateZip(lib, lib.crate);
    download(z.name, z.bytes, 'application/zip');
    toast(`Saved ${z.name}: ${z.cuts} cut${z.cuts === 1 ? '' : 's'} and the credits.${z.missing ? ` ${z.missing} had lost their audio.` : ''}`, z.missing > 0);
  } catch (e) {
    toast(`The crate could not be exported: ${(e as Error).message}`, true);
  }
}

// ------------------------------------------------------------------ page

const VIEWS = [
  { id: 'dig', label: 'Dig', el: dig.el },
  { id: 'search', label: 'Search', el: search.el },
  { id: 'crates', label: 'My crates', el: crates.el },
  { id: 'sources', label: 'Sources', el: sources.el },
] as const;
type ViewId = (typeof VIEWS)[number]['id'];
const tabs = VIEWS.map((v) => h('button', { onclick: () => show(v.id) }, v.label));

function show(id: ViewId): void {
  VIEWS.forEach((v, i) => {
    v.el.hidden = v.id !== id;
    tabs[i]!.setAttribute('aria-pressed', String(v.id === id));
  });
  if (id === 'search') search.redraw();
  if (id === 'crates') crates.draw();
}

const volume = h('input', { type: 'range', min: '0', max: '1', step: '0.01', value: '0.85', 'aria-label': 'Volume', oninput: () => (station.deck.volume = Number(volume.value) ** 2) });
station.deck.volume = 0.85 ** 2;

document.querySelector('#app')!.append(
  h('header', { class: 'menubar' }, h('h1', {}, 'Crate Digger'), h('nav', {}, tabs), h('label', { class: 'volume' }, h('span', {}, 'Vol'), volume), h('a', { class: 'home', href: 'https://slopfactory.allmyfriendsaresynths.com/' }, 'Slop Factory')),
  h('main', {}, h('div', { class: 'left' }, VIEWS.map((v) => v.el)), deck.el),
  h('footer', {}, h('span', {}, 'D dig'), h('span', {}, '← → flip'), h('span', {}, 'Space play / stop'), h('span', {}, 'C cut'), h('span', {}, 'L loop'), h('span', {}, 'X split stems'), h('span', {}, '1-9 passages'), h('span', {}, 'K keep'), h('span', {}, 'S keep cut'), h('span', {}, 'W download')),
);

digger.onqueue = () => {
  drawDig();
  if (!digging) lookAhead();
};
lib.onchange = () => {
  crates.draw();
  deck.kept();
};
station.onchange = (what) => {
  deck.update(what);
  if (what === 'record') {
    if (!search.el.hidden) search.redraw();
    if (!crates.el.hidden) crates.draw();
  }
};

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
  const t = e.target as HTMLElement;
  if (t.matches('input:not([type=range]), select, textarea')) return;
  const onButton = t.matches('button, a');
  const k = e.key.toLowerCase();
  const slide = t.matches('input[type=range]');
  if (k === ' ' && !onButton) {
    e.preventDefault();
    if (station.deck.playing) station.stop();
    else void station.playCut();
  } else if (k === 'd') void doDig();
  else if (k === 'arrowleft' && !slide) void flip(-1);
  else if (k === 'arrowright' && !slide) void flip(1);
  else if (k === 'c') void station.playCut();
  else if (k === 'l') station.setLoop(!station.loop);
  else if (k === 'x') splitOrStop();
  else if (k === 'k') keepRecord();
  else if (k === 's') void keepCut();
  else if (k === 'w') void downloadCut();
  else if (/^[1-9]$/.test(k)) deck.selectPassage(Number(k) - 1);
});

show('dig');
deck.update('record');
drawDig();
// have something waiting before the first press
void digger.fill().then(lookAhead);
