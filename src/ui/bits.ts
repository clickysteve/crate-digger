import { clock, sourceName } from '../app/credits.ts';
import { RIGHTS_HELP, RIGHTS_LABEL } from '../model/licence.ts';
import type { DigRecord } from '../model/types.ts';
import { sourceById } from '../sources/registry.ts';
import { h } from './dom.ts';
import { sleeveSvg } from './sleeve.ts';

export const stamp = (r: DigRecord, small = false): HTMLElement => h('span', { class: `stamp ${r.licence.rights}${small ? ' small' : ''}`, title: RIGHTS_HELP[r.licence.rights] }, RIGHTS_LABEL[r.licence.rights]);

/** "Unknown" tells nobody anything */
export const byline = (r: DigRecord): string => [r.creator === 'Unknown' ? '' : r.creator, r.date?.slice(0, 4)].filter(Boolean).join(', ') || sourceName(r);

export function sleeve(r: DigRecord): HTMLElement {
  return h('div', { class: 'sleeve', style: `--cat: var(--cat-${r.category})` }, sleeveSvg(r), h('div', { class: 'sleeve-label' }, h('b', {}, r.title), h('span', {}, byline(r))), h('span', { class: 'spine' }, sourceById(r.source)?.code ?? '?'));
}

export interface RowActions {
  onopen: (r: DigRecord) => void;
  current?: string;
}

/** One line of the catalogue. */
export function recordRow(r: DigRecord, a: RowActions, ...extra: (Node | null)[]): HTMLElement {
  return h(
    'li',
    { class: `row-record${a.current === r.uid ? ' on' : ''}`, style: `--cat: var(--cat-${r.category})`, 'data-uid': r.uid },
    h('button', { class: 'row-main', onclick: () => a.onopen(r), 'aria-label': `Listen to ${r.title}` }, h('span', { class: 'mini' }, sleeveSvg(r)), h('span', { class: 'row-text' }, h('b', {}, r.title), h('small', {}, `${byline(r)} · ${sourceName(r)}`)), h('span', { class: 'row-side' }, h('span', { class: 'len' }, r.duration ? clock(r.duration) : '–:––'), stamp(r, true))),
    ...extra,
  );
}
