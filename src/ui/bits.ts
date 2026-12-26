import { clock, sourceName } from '../app/credits.ts';
import { RIGHTS_HELP, RIGHTS_LABEL } from '../model/licence.ts';
import type { DigRecord } from '../model/types.ts';
import { pictureNow } from '../app/artwork.ts';
import { sourceById } from '../sources/registry.ts';
import { h } from './dom.ts';
import { sleeveSvg } from './sleeve.ts';

export const stamp = (r: DigRecord, small = false): HTMLElement => h('span', { class: `stamp ${r.licence.rights}${small ? ' small' : ''}`, title: RIGHTS_HELP[r.licence.rights] }, RIGHTS_LABEL[r.licence.rights]);

/** "Unknown" tells nobody anything */
export const byline = (r: DigRecord): string => [r.creator === 'Unknown' ? '' : r.creator, r.date?.slice(0, 4)].filter(Boolean).join(', ') || sourceName(r);

/** A small cover: drawn at once, with the archive's own picture over it if there turns out to be one. */
export function mini(r: DigRecord): HTMLElement {
  const box = h('span', { class: 'mini', style: `--cat: var(--cat-${r.category})` }, sleeveSvg(r));
  const src = pictureNow(r)?.src ?? sourceById(r.source)?.thumb?.(r);
  if (src) {
    const img = h('img', { alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', src });
    img.addEventListener('error', () => img.remove());
    img.addEventListener('load', () => {
      const [w, hh] = [img.naturalWidth, img.naturalHeight];
      // the Internet Archive answers with a waveform strip or a stock picture when it has nothing
      if (w / hh > 3 || (w === 320 && hh === 220)) img.remove();
    });
    box.append(img);
  }
  return box;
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
    h('button', { class: 'row-main', onclick: () => a.onopen(r), 'aria-label': `Listen to ${r.title}` }, mini(r), h('span', { class: 'row-text' }, h('b', {}, r.title), h('small', {}, [...new Set([byline(r), sourceName(r)])].join(' · '))), h('span', { class: 'row-side' }, h('span', { class: 'len' }, r.duration ? clock(r.duration) : '–:––'), stamp(r, true))),
    ...extra,
  );
}
