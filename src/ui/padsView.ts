/** The cuts in the open crate, laid out to be played by hand. */
import type { Pads } from '../audio/pads.ts';
import { clock } from '../app/credits.ts';
import type { Cut, Library } from '../app/library.ts';
import type { DigRecord } from '../model/types.ts';
import { h, page, select, toast } from './dom.ts';

/** Four rows of four, by where the keys are rather than what is printed on them. */
const KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyZ', 'KeyX', 'KeyC', 'KeyV'];
const PER_PAGE = KEYS.length;

export function padsView(lib: Library, pads: Pads) {
  const tools = h('div', { class: 'row pad-tools' });
  const grid = h('div', { class: 'pads', role: 'group', 'aria-label': 'Pads' });
  const el = page('Pads', [tools, grid, h('p', { class: 'dim pad-keys' }, 'Play them with the keys shown, a finger or the mouse. Space stops everything. Each crate has its own set, sixteen to a bank.')], { class: 'pads-win' });
  let from = 0;
  let shown: { cut: Cut; b: HTMLButtonElement }[] = [];

  const all = (): { cut: Cut; record: DigRecord }[] => lib.crate.items.flatMap((i) => i.cuts.map((cut) => ({ cut, record: i.record })));

  function hit(i: number): void {
    const p = shown[i];
    if (!p || p.b.disabled) return;
    void pads.hit(p.cut.id, p.cut.sample).then((ok) => {
      if (ok) return;
      p.b.disabled = true;
      toast('The audio of this cut is no longer in the browser. Open it from My crates to make it again.', true);
    });
  }

  function sync(): void {
    for (const p of shown) p.b.classList.toggle('live', pads.on(p.cut.id));
    tools.querySelector('.stop')?.toggleAttribute('disabled', !shown.some((p) => pads.on(p.cut.id)));
  }

  function draw(): void {
    const cuts = all();
    if (from >= cuts.length) from = 0;
    const here = cuts.slice(from, from + PER_PAGE);
    pads.keep(here.map((c) => c.cut.sample));
    const pages = Math.ceil(cuts.length / PER_PAGE);
    tools.replaceChildren(
      select('Crate', lib.collections.map((c) => ({ id: c.id, label: c.name })), lib.crate.id, (id) => { pads.stop(); from = 0; lib.select(id); }),
      h('button', { class: 'toggle', 'aria-pressed': String(pads.loop), title: 'Hit once to start a loop, again to stop it', onclick: () => { pads.stop(); pads.loop = !pads.loop; draw(); } }, 'Loop'),
      h('button', { class: 'stop', onclick: () => pads.stop() }, 'Stop all'),
      ...(pages > 1 ? [h('button', { onclick: () => { pads.stop(); from = (from + PER_PAGE) % (pages * PER_PAGE); draw(); } }, `Bank ${from / PER_PAGE + 1} of ${pages}: next`)] : []),
    );
    shown = here.map(({ cut, record }, i) => {
      const key = KEYS[i]!.replace(/^(Digit|Key)/, '');
      const b = h(
        'button',
        {
          class: 'pad',
          style: `--cat: var(--cat-${record.category})`,
          title: cut.name,
          'aria-label': `Pad ${key}: ${record.title}`,
          // on the way down, not on release: this is an instrument
          onpointerdown: (e: PointerEvent) => { if (e.button === 0) hit(i); },
          // a click with no pointer behind it is Enter, Space or a screen reader
          onclick: (e: MouseEvent) => { if (e.detail === 0) hit(i); },
        },
        h('kbd', {}, key),
        h('b', {}, record.title),
        h('small', {}, `${/^\d+(?=bpm)/.exec(cut.name)?.[0].concat(' bpm, ') ?? ''}${cut.length.toFixed(1)}s from ${clock(cut.offset + cut.settings.start)}${cut.settings.stems ? `, ${cut.settings.stems.join(' + ')}` : ''}`),
      );
      return { cut, b };
    });
    grid.replaceChildren(...shown.map((p) => p.b));
    if (!cuts.length) grid.replaceChildren(h('p', { class: 'dim empty-note' }, 'Nothing to play yet. Keep a cut (S) and it lands on a pad here, in the crate that is open.'));
    sync();
    if (!el.hidden) for (const p of shown) void pads.load(p.cut.sample);
  }

  pads.onchange = sync;
  draw();
  return {
    el,
    draw,
    /** True when the key belongs to a pad, whether or not there is one there. */
    key(e: KeyboardEvent): boolean {
      const i = KEYS.indexOf(e.code);
      if (i < 0) return false;
      if (!e.repeat) hit(i);
      return true;
    },
  };
}
