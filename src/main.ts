import './ui/style.css';
import { cutFileName, recordingFileName, sourceName } from './app/credits.ts';
import { Digger } from './app/digger.ts';
import { crateZip, cutToWav, download, fetchRecording } from './app/exporter.ts';
import { seek, type Match } from './app/kindred.ts';
import { Library, type Cut } from './app/library.ts';
import { picture, pictureNow, kindPalette, type Picture } from './app/artwork.ts';
import { Station, type OpenOptions } from './app/station.ts';
import { CATEGORIES } from './model/categories.ts';
import { DEFAULT_FILTERS, ERAS, LENGTHS, RARE, SOUNDS } from './model/filters.ts';
import { Sifter, type Found } from './app/sifter.ts';
import { defaultCut } from './audio/fragment.ts';
import { Pads } from './audio/pads.ts';
import { allows } from './model/licence.ts';
import type { AudioFile, DigRecord, Filters, Lead } from './model/types.ts';
import { isAbort } from './sources/http.ts';
import { ACCEPT, isOwnFile, keepFile, recordFromFile } from './sources/files.ts';
import { useStore } from './sources/local.ts';
import { recordFromLink, sourceById, SOURCES } from './sources/registry.ts';
import { haveModel } from './stems/splitter.ts';
import type { Stem } from './stems/stems.ts';
import { cratesView } from './ui/cratesView.ts';
import { kindredView } from './ui/kindredView.ts';
import { digView } from './ui/digView.ts';
import { padsView } from './ui/padsView.ts';
import { ask, h, link, select, toast } from './ui/dom.ts';
import { RecordView } from './ui/recordView.ts';
import { sleeveUrl } from './ui/sleeve.ts';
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
useStore(lib.samples);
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

const sifter = new Sifter(digger, (r, at, signal) => station.prepare(r, { at }, signal), landingFor, filters.sound);
/** records like one you liked, dug before anything else */
let thread: { label: string; left: DigRecord[] } | null = null;

const bars: (() => void)[] = [];
function filterBar(withCategory: boolean): HTMLElement {
  const el = h('div', { class: 'filters' });
  const draw = (): void => {
    el.replaceChildren(
      select('Source', [{ id: 'any', label: 'Every archive' }, ...SOURCES.map((s) => ({ id: s.id, label: s.label }))], filters.source, (v) => setFilters({ source: v })),
      select('Length', LENGTHS, filters.length, (v) => setFilters({ length: v })),
      select('Year', ERAS, filters.era, (v) => setFilters({ era: v })),
      select('Heard', [{ id: 'any', label: 'Any amount' }, { id: 'rare', label: `${RARE} times or fewer` }], filters.heard, (v) => setFilters({ heard: v })),
      select('Rights', [{ id: 'reuse', label: 'Reuse OK only' }, { id: 'some', label: '+ check first, non-commercial' }, { id: 'any', label: '+ audition only' }], filters.rights, (v) => setFilters({ rights: v })),
      // a search cannot listen to its results, so this one is for digging only
      ...(withCategory ? [] : [select('Listen for', SOUNDS, filters.sound, (v) => setFilters({ sound: v }))]),
      ...(withCategory ? [select('Kind', [{ id: 'any', label: 'Anything' }, ...CATEGORY_OPTIONS], filters.category, (v) => setFilters({ category: v }))] : []),
    );
  };
  bars.push(draw);
  draw();
  return el;
}


function setFilters(f: Partial<Filters>): void {
  const onlyKind = Object.keys(f).every((k) => k === 'category' || k === 'sound');
  filters = { ...filters, ...f };
  localStorage.setItem(FILTER_KEY, JSON.stringify(filters));
  digger.setFilters(filters);
  sifter.reset(filters.sound);
  thread = null;
  for (const b of bars) b();
  drawDig();
  if (onlyKind) search.redraw();
  else search.refilter();
}

const dig = digView(filterBar(false), {
  dig: () => void doDig(),
  flip: (by) => void flip(by),
  goto: (i) => i !== pos && void flip(i - pos),
  divider: (category) => {
    setFilters({ category });
    void doDig();
  },
  openLink: (text) => void openLink(text),
  pickFile: () => picker.click(),
  unfollow: () => {
    thread = null;
    void doDig();
  },
});
const search = searchView(filterBar(true), { sources: SOURCES, filters: () => filters, current: () => station.record?.uid, open: (r) => void put(r, { at: 0, play: true }), openLink: (text) => void openLink(text) });
const crates = cratesView(lib, {
  current: () => station.record?.uid,
  open: (r, cut) => void put(r, cut ? { offset: cut.offset, cut: cut.settings, play: true } : { at: 0, play: true }),
  exportCrate: () => void exportCrate(),
  downloadCut: (c) => void downloadKept(c),
});
const sources = sourcesView(SOURCES);
const kindred = kindredView({ open: (m) => void openMatch(m), follow: (l) => void follow(l), close: closeKindred });
const deck = stationView(station, lib, { keepRecord: () => void keepRecord(), keepCut: () => void keepCut(), downloadCut: (only) => void downloadCut(only), saveRecording, split: () => void splitOrStop(), reopen, more: () => void moreLikeThis(), kindred: kindred.el });
const pads = new Pads(station.deck, lib.samples);
const padBoard = padsView(lib, pads);
let view = 'dig';

function drawDig(): void {
  dig.update({ trail: trail.map((d) => d.record), filters, busy: digging, pos, heard: digging && !thread ? sifter.heard : 0, thread: thread && { label: thread.label, left: thread.left.length } });
}

/** Find something chosen by hand and put it on, ahead of any dig still under way. */
async function openOwn(find: () => Promise<DigRecord>): Promise<void> {
  const mine = ++press;
  digging = false;
  drawDig();
  void station.deck.wake();
  try {
    const record = await find();
    if (mine !== press) return;
    trail.push({ record, at: 0 });
    pos = trail.length - 1;
    show('dig');
    drawDig();
    if (await put(record, { at: 0, play: true })) remember();
  } catch (e) {
    if (mine === press) toast((e as Error).message, true);
  }
}

function openLink(text: string): Promise<void> {
  toast('Looking it up…');
  return openOwn(() => recordFromLink(text, { random: Math.random }));
}

const picker = h('input', { type: 'file', accept: ACCEPT, hidden: true, 'aria-label': 'Open a sound file', onchange: () => {
  const file = picker.files?.[0];
  picker.value = '';
  if (file) void openOwn(() => recordFromFile(file));
} });
const carriesFile = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files');
addEventListener('dragover', (e) => {
  if (!carriesFile(e)) return;
  e.preventDefault();
  document.body.classList.add('dropping');
});
addEventListener('dragleave', (e) => !e.relatedTarget && document.body.classList.remove('dropping'));
addEventListener('drop', (e) => {
  document.body.classList.remove('dropping');
  if (!carriesFile(e)) return;
  e.preventDefault();
  const file = e.dataTransfer!.files[0];
  if (file) void openOwn(() => recordFromFile(file));
});

async function saveRecording(file: AudioFile, progress: (fraction: number) => void): Promise<void> {
  const { record } = station;
  if (!record || !(await mayExport(record))) return;
  try {
    const name = recordingFileName(record, file.format);
    download(name, await fetchRecording(file, progress));
    toast(`Saved ${name}.`);
  } catch (e) {
    toast((e as Error).message, true);
  }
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
  if (station.noAnalysis) return toast(station.noAnalysis, true);
  if (station.stems) station.join();
  else if (station.splitting) station.cancelSplit();
  else void splitUp();
}

/** the search for sounds like the one on the deck, while there is one */
let seeking: AbortController | null = null;
let showKindred: () => void = () => {};

function closeKindred(): void {
  seeking?.abort();
  seeking = null;
  showKindred = () => {};
  kindred.close();
}

/** Listen to the selection, then to what might be like it. */
async function moreLikeThis(): Promise<void> {
  if (seeking) return closeKindred();
  const { record, loaded, cut } = station;
  if (!record || !loaded) return;
  const mine = (seeking = new AbortController());
  const { signal } = mine;
  kindred.begin();
  void Promise.resolve(sourceById(record.source)?.leads?.(record, { random: Math.random, signal })).then((l) => !signal.aborted && kindred.tags(l ?? []), () => {});
  if (station.noAnalysis) return kindred.say(`${station.noAnalysis} So this one cannot be listened to for you, but it can be followed by its tags.`);
  const passage = station.passageOfCut();
  try {
    await seek(
      { record, audio: station.source, start: cut.start, end: cut.end, bpm: passage?.bpm ?? station.tempo, ...(passage ? { kind: passage.kind } : {}) },
      { sources: SOURCES, rights: filters.rights, met: new Set(trail.map((d) => d.record.uid)), prepare: (r, at, s) => station.prepare(r, { at }, s) },
      signal,
      (p) => {
        showKindred = () => kindred.show(p, station.record?.uid);
        showKindred();
      },
    );
  } catch (e) {
    if (!signal.aborted) kindred.say(`It could not be listened to: ${(e as Error).message}`);
  }
}

/** Put on something that sounded alike, at the part that did. */
async function openMatch(m: Match): Promise<void> {
  const mine = ++press;
  digging = false;
  const known = trail.findIndex((d) => d.record.uid === m.record.uid);
  if (known < 0) trail.push({ record: m.record, at: 0, offset: m.offset });
  pos = known < 0 ? trail.length - 1 : known;
  digger.see(m.record.uid);
  drawDig();
  void station.deck.wake();
  if ((await put(m.record, { offset: m.offset, cut: defaultCut(m.place.start, m.place.end), play: true })) && mine === press) remember();
}

/** Follow a thread from the record on the deck: what it leads to is dug first. */
async function follow(lead: Lead): Promise<void> {
  const from = station.record;
  const source = from && sourceById(from.source);
  if (!from || !source?.follow) return;
  closeKindred();
  toast(`Following ${lead.label}…`);
  try {
    const met = new Set(trail.map((d) => d.record.uid));
    // the thread was chosen by hand, so of the filters only the rights still hold
    const left = (await source.follow(lead, filters, { random: Math.random })).filter((r) => r.uid !== from.uid && !met.has(r.uid) && allows(filters.rights, r.licence.rights));
    if (station.record?.uid !== from.uid) return;
    if (!left.length) return toast('That thread leads nowhere new under this rights filter.', true);
    thread = { label: lead.label, left: left.slice(0, 12).map((r) => ({ ...r, crate: lead.label })) };
    void doDig();
  } catch (e) {
    toast((e as Error).message, true);
  }
}

async function doDig(): Promise<void> {
  closeKindred();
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
      const followed = thread?.left.shift();
      const sifted: Found | null = !followed && filters.sound !== 'any' ? await sifter.next() : null;
      const r = followed ?? sifted?.record ?? (await digger.next());
      if (mine !== press) {
        if (followed) thread?.left.unshift(followed);
        else if (sifted) sifter.putBack(sifted);
        else digger.putBack(r);
        return;
      }
      if (followed) digger.see(r.uid);
      const at = sifted?.at ?? landingFor(r);
      trail.push({ record: r, at });
      pos = trail.length - 1;
      drawDig();
      try {
        const landed = await station.open(r, { at, play: true, ...(sifted ? { ready: sifted.ready, sound: filters.sound } : {}) });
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
  if (thread && !thread.left.length) thread = null;
  const following = thread?.left[0];
  if (!following && filters.sound !== 'any') return;
  const next = pos === trail.length - 1 ? (following ?? digger.queue[0]) : undefined;
  if (!next || station.busy) return;
  station.prefetch(next, landingFor(next));
  void picture(next);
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

async function keepRecord(): Promise<void> {
  const { record } = station;
  if (!record) return;
  if (lib.crate.items.some((i) => i.record.uid === record.uid)) return toast(`Already in “${lib.crate.name}”.`);
  try {
    // a file of your own has no archive to come back to, so its audio is kept too
    await keepFile(record, lib.samples);
  } catch (e) {
    return toast(`The file could not be kept: ${(e as Error).message}`, true);
  }
  lib.keep(record);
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
  const ok = await ask({ title: 'Check first', text: `${r.licence.note ?? ''} ${isOwnFile(r) ? 'Find out' : `Look into it at ${sourceName(r)}`} before you release anything made with it.`, ok: 'Understood, save it' });
  if (ok) checked.add(r.uid);
  return !!ok;
}

async function makeCut(only?: Stem): Promise<{ name: string; wav: Uint8Array<ArrayBuffer>; length: number; record: DigRecord; offset: number } | null> {
  const { record, loaded, cut } = station;
  if (!record || !loaded || !(await mayExport(record))) return null;
  // settings are read once, so a slider moved meanwhile cannot make the tag disagree with the sound
  const settings = { ...cut, ...(only ? { stems: [only] } : {}) };
  const passage = station.passageOfCut()?.bpm;
  // a stem on its own is asked first; a bass line or a voice may keep no time that can be heard
  const [audio, alone, all] = await Promise.all([station.render(only), only ? station.tempoOf(settings, only) : null, passage ?? station.tempoOf(settings)]);
  const bpm = alone ?? all ?? undefined;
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
    await keepFile(c.record, lib.samples);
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
  { id: 'dig', label: 'Record', el: h('div', { class: 'now' }, deck.el, dig.el) },
  { id: 'search', label: 'Search', el: search.el },
  { id: 'crates', label: 'My crates', el: crates.el },
  { id: 'pads', label: 'Pads', el: padBoard.el },
  { id: 'sources', label: 'Sources', el: sources.el },
] as const;
type ViewId = (typeof VIEWS)[number]['id'];
const tabs = VIEWS.map((v) => h('button', { onclick: () => show(v.id) }, v.label));

function show(id: ViewId): void {
  VIEWS.forEach((v, i) => {
    v.el.hidden = v.id !== id;
    tabs[i]!.setAttribute('aria-pressed', String(v.id === id));
  });
  document.body.dataset.view = view = id;
  if (id !== 'pads') pads.stop();
  else {
    station.stop();
    padBoard.draw();
  }
  if (id === 'search') search.redraw();
  if (id === 'crates') crates.draw();
}

const volume = h('input', { type: 'range', min: '0', max: '1', step: '0.01', value: '0.85', 'aria-label': 'Volume', oninput: () => (station.deck.volume = Number(volume.value) ** 2) });
station.deck.volume = 0.85 ** 2;

// ------------------------------------------------------------------ the picture and its colours

const record = new RecordView(station, { look: () => lookAt(shown) });
const credit = h('p', { class: 'picture-credit' });
let shown: Picture | null = null;

function lookAt(p: Picture | null): void {
  if (!p?.art) return;
  const d = h('dialog', { class: 'look', 'aria-label': p.art.caption }, h('img', { src: p.src, alt: p.art.caption }), h('p', {}, `${p.art.caption}. `, link(p.art.page, 'See it at its source ↗')), h('form', { method: 'dialog' }, h('button', {}, 'Close')));
  d.addEventListener('click', (e) => e.target === d && d.close());
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
}

function print(p: Picture | null, inks = p?.palette): void {
  shown = p;
  record.show(p);
  if (inks) for (const [k, v] of [['--accent', inks.accent], ['--paper', inks.paper]] as const) document.documentElement.style.setProperty(k, v);
  credit.replaceChildren(...(p ? [p.art ? link(p.art.page, `${p.art.caption} ↗`) : h('span', {}, 'No picture came with this, so its sleeve was drawn here')] : []));
}

async function dress(): Promise<void> {
  const r = station.record;
  if (!r) return;
  const now = pictureNow(r);
  if (now) return print(now);
  // a new record waits on bare ink; the same one keeps its picture until a better one arrives
  if (r.uid !== dressed) print(null, kindPalette(r));
  dressed = r.uid;
  const p = await picture(r);
  if (station.record?.uid === r.uid && station.record.track === r.track) print(p);
  drawDig();
}
let dressed = '';

/** Before the first dig: a sleeve of our own. */
async function blankSleeve(): Promise<void> {
  const r = { uid: 'crate-digger:3', category: 'effects' as const };
  const palette = kindPalette(r);
  const image = new Image();
  image.src = sleeveUrl(r, palette);
  await image.decode();
  if (station.record) return;
  print({ image, width: 1000, height: 1000, palette, art: null, src: image.src });
  credit.replaceChildren();
}

const onDeck = h('button', { class: 'on-deck', onclick: () => show('dig') });

document.body.append(picker);
document.querySelector('#app')!.append(
  h('div', { class: 'cover' }, record.el, credit, deck.status),
  h(
    'div',
    { class: 'column' },
    h('header', {}, h('h1', {}, 'Crate Digger'), h('nav', {}, tabs), h('label', { class: 'volume' }, h('span', {}, 'Vol'), volume)),
    h('main', {}, VIEWS.map((v) => v.el)),
    h('footer', {}, h('p', {}, 'Keys: D dig, M more like this, ← → flip, Space play or stop, C cut, L loop, X split stems, 1-9 good bits, O open a link, K keep record, S keep cut, W download'), h('a', { href: 'https://slopfactory.allmyfriendsaresynths.com/' }, 'Slop Factory')),
    h('div', { class: 'bar' }, onDeck, dig.button, deck.transport),
  ),
);

digger.onqueue = () => {
  drawDig();
  if (!digging) lookAhead();
};
sifter.onheard = () => digging && drawDig();
lib.onchange = () => {
  crates.draw();
  if (view === 'pads') padBoard.draw();
  deck.kept();
};
station.onchange = (what) => {
  if (what !== 'progress') record.draw();
  deck.update(what);
  if (what === 'record') {
    showKindred();
    onDeck.textContent = station.record ? `On the deck: ${station.record.title}` : '';
    if (station.loaded) record.landed();
    void dress();
    if (!search.el.hidden) search.redraw();
    if (!crates.el.hidden) crates.draw();
  }
};

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
  const t = e.target as HTMLElement;
  if (t.matches('input:not([type=range]), select, textarea')) return;
  const onButton = t.matches('button, a');
  if (view === 'pads' && padBoard.key(e)) return e.preventDefault();
  const k = e.key.toLowerCase();
  const slide = t.matches('input[type=range]');
  if (k === ' ' && !onButton) {
    e.preventDefault();
    if (view === 'pads') pads.stop();
    if (station.deck.playing || view === 'pads') station.stop();
    else void station.playCut();
  } else if (k === 'd') void doDig();
  else if (k === 'arrowleft' && !slide) void flip(-1);
  else if (k === 'arrowright' && !slide) void flip(1);
  else if (k === 'c') void station.playCut();
  else if (k === 'l') station.setLoop(!station.loop);
  else if (k === 'x') splitOrStop();
  else if (k === 'm') void moreLikeThis();
  else if (k === 'k') void keepRecord();
  else if (k === 'o') {
    // or the O would be typed into the box it opens
    e.preventDefault();
    dig.askLink();
  }
  else if (k === 's') void keepCut();
  else if (k === 'w') void downloadCut();
  else if (/^[1-9]$/.test(k)) deck.selectPassage(Number(k) - 1);
});

show('dig');
void blankSleeve();
deck.update('record');
drawDig();
// have something waiting before the first press
void digger.fill().then(lookAhead);
