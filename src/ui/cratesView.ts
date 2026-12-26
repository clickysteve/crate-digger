import { clock } from '../app/credits.ts';
import type { Cut, Library } from '../app/library.ts';
import type { DigRecord } from '../model/types.ts';
import { recordRow } from './bits.ts';
import { ask, h, toast, page } from './dom.ts';

export function cratesView(lib: Library, o: { current: () => string | undefined; open: (r: DigRecord, cut?: Cut) => void; exportCrate: () => void; downloadCut: (c: Cut) => void }) {
  const tabs = h('div', { class: 'dividers', role: 'group', 'aria-label': 'Your crates' });
  const tools = h('div', { class: 'row' });
  const list = h('ul', { class: 'records' });
  const el = page('My crates', [tabs, tools, list], { class: 'crates-win' });

  function draw(): void {
    const c = lib.crate;
    tabs.replaceChildren(
      ...lib.collections.map((x) => h('button', { class: 'divider', style: '--cat: var(--ink)', 'aria-pressed': String(x.id === c.id), onclick: () => lib.select(x.id) }, `${x.name} (${x.items.length})`)),
      h('button', { class: 'divider new', onclick: async () => { const n = await ask({ title: 'New crate', text: 'Records and cuts you keep go into the crate that is open.', ok: 'Make it', value: '' }); if (n !== null) lib.create(n); } }, '+ New crate'),
    );
    tools.replaceChildren(
      h('button', { class: 'primary', disabled: !c.items.length, onclick: o.exportCrate, title: 'Every cut as a WAV, with a credits file' }, 'Export crate (ZIP)'),
      h('button', { onclick: async () => { const n = await ask({ title: 'Rename crate', text: 'What is this crate called?', ok: 'Rename', value: c.name }); if (n) lib.rename(c.id, n); } }, 'Rename'),
      h('button', { onclick: async () => { const cuts = c.items.reduce((a, i) => a + i.cuts.length, 0); if (await ask({ title: 'Delete crate', text: `“${c.name}” holds ${c.items.length} record${c.items.length === 1 ? '' : 's'} and ${cuts} cut${cuts === 1 ? '' : 's'}. Deleting it cannot be undone.`, ok: 'Delete it' })) void lib.remove(c.id); } }, 'Delete'),
    );
    const others = lib.collections.filter((x) => x.id !== c.id);
    list.replaceChildren(
      ...(c.items.length ? [] : [h('li', { class: 'dim empty-note' }, 'This crate is empty. Keep record bookmarks what is on the deck; Keep cut saves the fragment you made.')]),
      ...c.items.map((i) =>
        recordRow(
          i.record,
          { onopen: (r) => o.open(r), ...(o.current() ? { current: o.current()! } : {}) },
          i.cuts.length
            ? h('ul', { class: 'cuts' }, i.cuts.map((cut) => h('li', {}, h('button', { class: 'cut-name', onclick: () => o.open(i.record, cut), title: 'Put this cut back on the deck' }, `✂ ${cut.name}`), h('span', { class: 'dim' }, cut.length < 60 ? `${cut.length.toFixed(2)}s` : clock(cut.length)), h('button', { class: 'small', onclick: () => o.downloadCut(cut) }, 'WAV'), h('button', { class: 'small', 'aria-label': `Remove cut ${cut.name}`, onclick: () => void lib.dropCut(c.id, i.record.uid, cut.id).then(() => toast('Cut removed.')) }, '✕'))))
            : null,
          h(
            'div',
            { class: 'row row-tools' },
            others.length ? h('select', { 'aria-label': `Move ${i.record.title} to another crate`, onchange: (e: Event) => lib.move(c.id, i.record.uid, (e.target as HTMLSelectElement).value) }, h('option', { value: '' }, 'Move to…'), others.map((x) => h('option', { value: x.id }, x.name))) : null,
            h('button', { class: 'small', onclick: async () => { if (!i.cuts.length || (await ask({ title: 'Remove record', text: `This also deletes its ${i.cuts.length} saved cut${i.cuts.length === 1 ? '' : 's'}.`, ok: 'Remove' }))) void lib.drop(c.id, i.record.uid); } }, 'Remove'),
          ),
        ),
      ),
    );
  }
  draw();
  return { el, draw };
}
