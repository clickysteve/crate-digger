import { CATEGORIES } from '../model/categories.ts';
import type { CategoryId, DigRecord, Filters } from '../model/types.ts';
import { sleeve } from './bits.ts';
import { h, win } from './dom.ts';

export interface DigActions {
  dig(): void;
  /** -1 back, 1 forward */
  flip(by: number): void;
  divider(c: CategoryId | 'any'): void;
}

const BEHIND = 5;

export function digView(filterBar: HTMLElement, act: DigActions) {
  const stack = h('div', { class: 'stack', 'aria-live': 'polite' });
  const note = h('span', { class: 'note' });
  const back = h('button', { onclick: () => act.flip(-1), 'aria-label': 'Previous record' }, '◀ Back');
  const forward = h('button', { onclick: () => act.flip(1), 'aria-label': 'Next record' }, 'Next ▶');
  const button = h('button', { class: 'dig', onclick: () => act.dig() }, h('b', {}, 'DIG'), h('span', {}, 'Lucky dip'));
  const tabs = [{ id: 'any' as const, label: 'Anything', hint: 'every crate' }, ...CATEGORIES].map((c) => ({
    id: c.id,
    b: h('button', { class: 'divider', style: c.id === 'any' ? '--cat: var(--ink)' : `--cat: var(--cat-${c.id})`, title: c.hint, onclick: () => act.divider(c.id) }, c.label),
  }));
  const dividers = h('div', { class: 'dividers', role: 'group', 'aria-label': 'Dividers' }, tabs.map((t) => t.b));
  const el = win('The crate', [h('div', { class: 'crate' }, stack, h('div', { class: 'lip' }, back, h('span', {}, 'Handle with care'), forward)), button, dividers, filterBar], { class: 'dig-win', note });
  let front = '';

  return {
    el,
    update(s: { current: DigRecord | null; upcoming: DigRecord[]; filters: Filters; busy: boolean; pos: number; count: number }): void {
      note.textContent = s.count ? `${s.pos + 1} of ${s.count} dug` : '';
      back.disabled = s.pos <= 0;
      button.classList.toggle('busy', s.busy);
      button.querySelector('span')!.textContent = s.busy ? 'Digging… again to skip' : 'Lucky dip';
      const cards: HTMLElement[] = [];
      for (let i = BEHIND; i >= 1; i--) {
        const r = s.upcoming[i - 1];
        // sleeves you have not reached yet show only their top edge
        cards.push(h('div', { class: 'behind', style: `--i:${i}` }, r ? sleeve(r) : h('div', { class: 'sleeve blank' })));
      }
      if (s.current) {
        const fresh = s.current.uid !== front;
        cards.push(h('div', { class: `front${fresh ? ' fresh' : ''}` }, sleeve(s.current)));
        front = s.current.uid;
      } else cards.push(h('div', { class: 'front empty' }, h('div', { class: 'sleeve blank' }, h('p', {}, 'Real recordings from real archives, in no particular order.'))));
      stack.replaceChildren(...cards);
      for (const { id, b } of tabs) b.setAttribute('aria-pressed', String(s.filters.category === id));
    },
  };
}
