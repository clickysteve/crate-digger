import type { PassageKind } from '../audio/analyse.ts';
import { cutLength } from '../audio/fragment.ts';
import { clock, creditLine, sourceName } from '../app/credits.ts';
import type { Station } from '../app/station.ts';
import type { Library } from '../app/library.ts';
import { STEMS, type Stem } from '../stems/stems.ts';
import { categoryLabel } from '../model/categories.ts';
import type { AudioFile, Lead } from '../model/types.ts';
import { isOwnFile } from '../sources/files.ts';
import { byline, stamp } from './bits.ts';
import { h, link, toast } from './dom.ts';
import { Waveform } from './waveform.ts';

const KIND_LABEL: Record<PassageKind, string> = { rhythm: 'Rhythm', hit: 'Hit', texture: 'Texture', change: 'Change' };

export interface StationActions {
  keepRecord(): void;
  keepCut(): void;
  /** all that is heard, or one stem alone */
  downloadCut(only?: Stem): void;
  /** the whole recording, as the archive has it */
  saveRecording(file: AudioFile, progress: (fraction: number) => void): Promise<void>;
  /** start splitting, or stop */
  split(): void;
  /** threads from this record to others */
  leads(): Promise<Lead[]>;
  follow(l: Lead): void;
  /** put the same record on again, somewhere else or in another form */
  reopen(o: { at?: number; offset?: number; track?: number; hifi?: boolean }): void;
}

const seconds = (s: number): string => (s < 60 ? `${s.toFixed(s < 10 ? 3 : 2)}s` : `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`);
const mb = (b?: number): string => (b ? `${(b / 1048576).toFixed(b < 1e7 ? 1 : 0)} MB` : '');

export function stationView(st: Station, lib: Library, act: StationActions) {
  const wave = new Waveform(st);
  const status = h('p', { class: 'status', role: 'status' });
  const card = h('div', { class: 'card' });
  const strip = h('div', { class: 'strip' });
  const chips = h('div', { class: 'chips' });

  const lcd = h('output', { class: 'lcd' });
  const slider = (label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, show: (v: number) => string) => {
    const out = h('output', {});
    const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label, oninput: () => set(Number(input.value)), ondblclick: () => set(0) });
    return {
      el: h('label', { class: 'slide' }, h('span', {}, label), input, out),
      sync() {
        input.value = String(get());
        out.textContent = show(get());
      },
    };
  };
  const pitch = slider('Pitch', -24, 24, 1, () => st.cut.pitch, (v) => st.setCut({ pitch: v }), (v) => `${v > 0 ? '+' : ''}${v} st`);
  // fades feel right on a curve: fine control at the short end
  const toMs = (v: number): number => Math.round(v * v * 5000);
  const fadeIn = slider('Fade in', 0, 1, 0.01, () => Math.sqrt(st.cut.fadeIn / 5000), (v) => st.setCut({ fadeIn: toMs(v) }), () => `${st.cut.fadeIn} ms`);
  const fadeOut = slider('Fade out', 0, 1, 0.01, () => Math.sqrt(st.cut.fadeOut / 5000), (v) => st.setCut({ fadeOut: toMs(v) }), () => `${st.cut.fadeOut} ms`);
  const sliders = [pitch, fadeIn, fadeOut];

  const toggle = (label: string, on: () => boolean, set: (v: boolean) => void, title = '') => {
    const b = h('button', { class: 'toggle', title, onclick: () => set(!on()) }, label);
    return { el: b, sync: () => b.setAttribute('aria-pressed', String(on())) };
  };
  const tape = toggle('Tape', () => st.cut.pitchMode === 'tape', () => st.setCut({ pitchMode: 'tape' }), 'Pitch and speed move together, like a record at the wrong speed');
  const keep = toggle('Keep length', () => st.cut.pitchMode === 'keep', () => st.setCut({ pitchMode: 'keep' }), 'Change the pitch without changing the length');
  const norm = toggle('Normalise', () => st.cut.normalise, (v) => st.setCut({ normalise: v }), 'Bring the loudest point up to -0.5 dB');
  const rev = toggle('Reverse', () => st.cut.reverse, (v) => st.setCut({ reverse: v }));
  const loop = toggle('Loop', () => st.loop, (v) => st.setLoop(v), 'Loop the cut while auditioning (L)');
  const toggles = [tape, keep, norm, rev, loop];

  const playRecord = h('button', { class: 'big', onclick: () => (st.deck.playing?.what === 'recording' ? st.stop() : void st.playFrom(st.cut.start)) });
  const playCut = h('button', { class: 'big primary', onclick: () => (st.deck.playing?.what === 'cut' ? st.stop() : void st.playCut()) });
  const keepRecord = h('button', { onclick: () => act.keepRecord(), title: 'Bookmark this record (K)' });
  const keepCut = h('button', { onclick: () => act.keepCut(), title: 'Save this cut to your crate (S)' }, 'Keep cut');
  const save = h('button', { class: 'primary', onclick: () => act.downloadCut(), title: 'Download this cut as a WAV (W)' }, 'Download WAV');
  const leads = h('div', { class: 'leads', role: 'group', 'aria-label': 'More like this', hidden: true });
  const more = h('button', { onclick: () => void pull(), title: 'Records by the same hand, from the same place or about the same thing (M)', 'aria-expanded': 'false' }, 'More like this');
  async function pull(): Promise<void> {
    const r = st.record;
    if (!leads.hidden) return fold();
    if (!r) return;
    leads.hidden = false;
    more.setAttribute('aria-expanded', 'true');
    leads.replaceChildren(h('span', { class: 'dim' }, 'Looking for threads…'));
    const found = await act.leads().catch(() => null);
    if (st.record?.uid !== r.uid) return;
    leads.replaceChildren(
      ...(found?.length ? found.map((l) => h('button', { onclick: () => { fold(); act.follow(l); } }, l.label)) : [h('span', { class: 'dim' }, found ? 'Nothing here leads anywhere.' : 'The archive did not answer. Try again in a moment.')]),
    );
  }
  function fold(): void {
    leads.hidden = true;
    more.setAttribute('aria-expanded', 'false');
  }
  const needsAudio = [playRecord, playCut, keepCut, save];

  const splitButton = h('button', { onclick: () => (st.stems ? st.join() : act.split()) });
  const setLane = (s: Stem, on: boolean): void => {
    const now = STEMS.filter((x) => (x === s ? on : st.laneOn(x)));
    // turning the last one off would leave silence
    st.setLanes(now.length ? now : [...STEMS]);
  };
  const alone = (s: Stem): boolean => st.cut.stems?.length === 1 && st.laneOn(s);
  const laneRows = STEMS.map((s) => {
    const name = `${s[0]!.toUpperCase()}${s.slice(1)}`;
    const on = h('button', { class: 'lane-name', title: `Hear and cut ${s}, or leave them out`, onclick: () => setLane(s, !st.laneOn(s)) }, name);
    const solo = h('button', { class: 'small', 'aria-label': `${name} alone`, title: `Only ${s}`, onclick: () => st.setLanes(alone(s) ? [...STEMS] : [s]) }, 'Solo');
    const wav = h('button', { class: 'small', 'aria-label': `Download ${s} as WAV`, title: `This cut, ${s} alone, as a WAV`, onclick: () => act.downloadCut(s) }, 'WAV');
    return { s, on, solo, wav, el: h('div', { class: 'lane', style: `--stem: var(--stem-${s})` }, on, solo, wav) };
  });
  const lanes = h('div', { class: 'lanes', role: 'group', 'aria-label': 'Stems' }, laneRows.map((r) => r.el));
  const waves = h('div', { class: 'waves' }, lanes, wave.el);

  const deckArea = h(
    'div',
    { class: 'deck' },
    chips,
    strip,
    h('div', { class: 'wavebar' }, lcd, h('span', { class: 'wavetools' }, h('button', { onclick: () => wave.zoom(0.5), 'aria-label': 'Zoom in' }, '+'), h('button', { onclick: () => wave.zoom(2), 'aria-label': 'Zoom out' }, '−'), h('button', { onclick: () => wave.toCut() }, 'Cut'), h('button', { onclick: () => wave.fit() }, 'All'))),
    waves,
    h('div', { class: 'edit' }, pitch.el, fadeIn.el, fadeOut.el),
    h('div', { class: 'flags' }, splitButton, loop.el, rev.el, norm.el, tape.el, keep.el),
  );
  const transport = h('div', { class: 'transport' }, playCut, playRecord, save, keepCut);
  const idle = h('div', { class: 'idle' }, h('p', { class: 'title' }, 'Something you have never heard'), h('p', {}, 'Real recordings from public archives, in no particular order. Press Dig and one will turn up, with the needle already on the part that sounds most interesting.'));
  const el = h('section', { class: 'station', id: 'station', 'aria-label': 'On the deck' }, idle, card, deckArea);

  /** One button for each copy the archive has. */
  function saver(f: AudioFile): HTMLElement {
    const label = `Save ${f.format.toUpperCase()} ${mb(f.bytes)}`.trim();
    const b = h('button', { disabled: st.record?.licence.rights === 'audition', title: 'Download the whole recording, just as the archive has it', onclick: async () => {
      b.disabled = true;
      b.textContent = 'Saving…';
      await act.saveRecording(f, (x) => (b.textContent = `Saving ${Math.round(x * 100)}%`));
      b.disabled = false;
      b.textContent = label;
    } }, label);
    return b;
  }

  function drawCard(): void {
    const r = st.record;
    idle.hidden = !!r;
    for (const x of [card, deckArea]) x.hidden = !r;
    if (!r) return;
    const track = r.tracks?.[r.track];
    const heard = r.plays === undefined ? '' : r.plays === 0 ? 'Never downloaded' : `Heard ${r.plays.toLocaleString('en-GB')} time${r.plays === 1 ? '' : 's'}`;
    const facts = [sourceName(r), r.crate ?? categoryLabel(r.category), r.place, r.date && r.date.length > 4 ? r.date : '', r.duration ? clock(r.duration) : '', heard];
    const n = r.title.length;
    card.replaceChildren(
      h('h3', { class: `title ${n > 90 ? 'tiny' : n > 48 ? 'small' : n > 26 ? 'mid' : ''}`, title: r.title }, r.title),
      h('p', { class: 'by', hidden: byline(r) === sourceName(r) }, byline(r)),
      h('p', { class: 'facts' }, facts.filter(Boolean).join('. '), '. ', r.pageUrl ? link(r.pageUrl, `Open at ${sourceName(r)} ↗`) : null),
      h(
        'div',
        { class: 'card-rights' },
        stamp(r),
        h('span', {}, r.licence.url ? link(r.licence.url, r.licence.label, 'lic') : h('span', { class: 'lic' }, r.licence.label), r.licence.conditions.length ? `. ${r.licence.conditions.join('. ')}.` : '. No conditions.'),
        h('button', { onclick: () => void navigator.clipboard.writeText(creditLine(r)).then(() => toast('Credit line copied.'), () => toast('The browser would not allow copying.', true)) }, 'Copy credit'),
      ),
      h(
        'div',
        { class: 'card-more' },
        keepRecord,
        isOwnFile(r) ? null : more,
        ...(track && !isOwnFile(r) ? [saver(track), track.lossless ? saver(track.lossless) : null] : []),
        r.tracks && r.tracks.length > 1
          ? h('label', { class: 'field inline' }, h('span', {}, `Track (${r.tracks.length})`), h('select', { onchange: (e: Event) => act.reopen({ track: Number((e.target as HTMLSelectElement).value) }) }, r.tracks.map((t, i) => h('option', { value: String(i), selected: i === r.track }, `${i + 1}. ${t.name}${t.duration ? ` (${clock(t.duration)})` : ''}`))))
          : null,
        track?.lossless && st.loaded?.whole ? h('button', { class: 'toggle', 'aria-pressed': String(st.hifi), title: 'Swap the MP3 for the archive’s lossless copy', onclick: () => act.reopen({ hifi: !st.hifi }) }, `Lossless ${mb(track.lossless.bytes)}`.trim()) : null,
        r.description || r.licence.note ? h('details', {}, h('summary', {}, 'Sleeve notes'), r.description ? h('p', {}, r.description) : null, r.licence.note ? h('p', { class: 'dim' }, r.licence.note) : null) : null,
      ),
      leads,
    );
  }

  /** Long recordings: where the needle is in the whole thing, and a place to drop it again. */
  function drawStrip(): void {
    const l = st.loaded;
    strip.hidden = !st.long || !l;
    if (!l || strip.hidden) return;
    const go = (e: MouseEvent): void => {
      const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
      act.reopen({ offset: Math.max(0, ((e.clientX - b.left) / b.width) * l.total - l.audio.duration / 2) });
    };
    strip.replaceChildren(
      h('span', {}, `${clock(l.offset)} to ${clock(l.offset + l.audio.duration)} of ${clock(l.total)}`),
      h('div', { class: 'whole', onclick: go, title: 'Click anywhere to drop the needle there' }, h('i', { style: `left:${(l.offset / l.total) * 100}%;width:${Math.max(0.8, (l.audio.duration / l.total) * 100)}%` })),
      h('button', { onclick: () => act.reopen({ at: Math.random() }) }, 'Drop the needle'),
    );
  }

  function drawChips(): void {
    const on = st.passageOfCut();
    chips.replaceChildren(
      ...(st.busy ? [] : st.passages.length ? [] : [h('span', { class: 'dim' }, st.loaded ? st.noAnalysis ? `${st.noAnalysis} Drag across the waveform to make your own cut.` : 'Nothing stood out. Drag across the waveform to make your own cut.' : '')]),
      ...st.passages.map((p, i) =>
        h(
          'button',
          {
            class: `chip k-${p.kind}`,
            'aria-pressed': String(p === on),
            title: `${KIND_LABEL[p.kind]}: ${p.label}, at ${clock(p.start + (st.loaded?.offset ?? 0))}`,
            onclick: () => {
              st.setCut({ start: p.start, end: p.end });
              wave.toCut(0.35);
              void st.playCut();
            },
          },
          h('i', {}, String(i + 1)),
          h('span', {}, p.label),
          h('small', {}, clock(p.start + (st.loaded?.offset ?? 0))),
        ),
      ),
    );
  }

  function sync(): void {
    const ready = !!st.loaded && !st.busy;
    const locked = st.record?.licence.rights === 'audition';
    transport.hidden = !st.record;
    for (const b of needsAudio) b.disabled = !ready;
    keepCut.disabled = save.disabled = !ready || locked;
    save.textContent = locked ? 'Audition only' : 'Download WAV';
    const kept = !!st.record && lib.holds(st.record.uid);
    keepRecord.textContent = kept ? 'Kept ✓' : 'Keep record';
    keepRecord.setAttribute('aria-pressed', String(kept));
    const what = st.deck.playing?.what;
    playRecord.textContent = what === 'recording' ? '■ Stop' : '▶ Recording';
    playCut.textContent = what === 'cut' ? '■ Stop' : '▶ Cut';
    playRecord.classList.toggle('live', what === 'recording');
    playCut.classList.toggle('live', what === 'cut');
    for (const s of [...sliders, ...toggles]) s.sync();
    waves.classList.toggle('split', !!st.stems);
    lanes.hidden = !st.stems;
    splitButton.disabled = !ready || !!st.noAnalysis;
    const pct = Math.round((st.splitting?.progress ?? 0) * 100);
    splitButton.textContent = st.stems ? 'Join stems' : st.splitting ? `Stop (${st.splitting.doing === 'model' ? 'fetching' : 'splitting'} ${pct}%)` : 'Split stems';
    splitButton.title = st.noAnalysis ? st.noAnalysis : st.stems ? 'Back to one waveform (X)' : 'Take drums, bass, vocals and the rest apart (X)';
    for (const r of laneRows) {
      r.on.setAttribute('aria-pressed', String(st.laneOn(r.s)));
      r.solo.setAttribute('aria-pressed', String(alone(r.s)));
      r.wav.disabled = !ready || locked;
    }
    const bpm = st.passageOfCut()?.bpm ?? st.tempo;
    lcd.textContent = ready ? `${seconds(st.cut.start)} → ${seconds(st.cut.end)}   ${seconds(cutLength(st.cut))}${bpm ? `   ${Math.round(st.cut.pitchMode === 'tape' ? bpm * 2 ** (st.cut.pitch / 12) : bpm)} BPM` : ''}` : '--';
    status.textContent = st.error ?? (st.busy ? (st.progress >= 1 ? 'Listening for the good bits…' : st.progress > 0 ? `Fetching ${Math.round(st.progress * 100)}%` : 'Reaching the archive…') : st.loaded ? `${st.loaded.format.toUpperCase()} · ${(st.loaded.audio.sampleRate / 1000).toFixed(1)} kHz ${st.loaded.audio.channels.length === 1 ? 'mono' : 'stereo'}` : '');
    el.classList.toggle('busy', st.busy);
    status.classList.toggle('failed', !!st.error);
  }

  return {
    el,
    wave,
    status,
    transport,
    update(what: string): void {
      if (what === 'record') {
        fold();
        drawCard();
        drawStrip();
        drawChips();
        wave.fit();
        if (st.loaded) wave.toCut(0.35);
      }
      if (what === 'cut' || (what === 'stems' && !st.splitting)) drawChips();
      sync();
      if (what !== 'progress' && what !== 'tempo') wave.draw();
    },
    more: () => void pull(),
    /** something changed in My Crates */
    kept: sync,
    selectPassage(i: number): void {
      chips.querySelectorAll<HTMLButtonElement>('.chip')[i]?.click();
    },
  };
}
