/** Where to dig next: the kinds, the filters, and everything already dug this visit. */
import { pictureNow } from '../app/artwork.ts';
import { CATEGORIES } from '../model/categories.ts';
import type { CategoryId, DigRecord, Filters } from '../model/types.ts';
import { mini } from './bits.ts';
import { ask, h } from './dom.ts';

export interface DigActions {
  dig(): void;
  /** -1 back, 1 forward */
  flip(by: number): void;
  /** straight to one already dug */
  goto(index: number): void;
  divider(c: CategoryId | 'any'): void;
  /** put on a recording by its web address */
  openLink(text: string): void;
  /** choose a file from this computer */
  pickFile(): void;
  /** back to digging anywhere */
  unfollow(): void;
}

export function digView(filterBar: HTMLElement, act: DigActions) {
  const note = h('span', { class: 'dug' });
  const back = h('button', { onclick: () => act.flip(-1), 'aria-label': 'Previous record' }, '←');
  const forward = h('button', { onclick: () => act.flip(1), 'aria-label': 'Next record' }, '→');
  const button = h('button', { class: 'dig', onclick: () => act.dig() }, h('span', {}, ''), h('b', {}, 'Dig'));
  const tabs = [{ id: 'any' as const, label: 'Anything', hint: 'every crate' }, ...CATEGORIES].map((c) => ({
    id: c.id,
    b: h('button', { class: 'divider', title: c.hint, onclick: () => act.divider(c.id) }, c.label),
  }));
  const dividers = h('div', { class: 'dividers', role: 'group', 'aria-label': 'Dig in' }, tabs.map((t) => t.b));
  const strip = h('ol', { class: 'trail', 'aria-label': 'Dug this visit' });
  const history = h('div', { class: 'history' }, back, strip, forward, note);
  const threadText = h('span', {});
  const thread = h('p', { class: 'thread', hidden: true }, threadText, h('button', { onclick: () => act.unfollow() }, 'Dig anywhere'));
  const askLink = async (): Promise<void> => {
    const text = await ask({ title: 'Open a link', text: 'Paste the address of a recording at the Internet Archive, Wikimedia Commons, Freesound, Zenodo, NASA or BBC Sound Effects.', ok: 'Open', value: '', hint: 'https://archive.org/details/…', max: 2000 });
    if (text?.trim()) act.openLink(text);
  };
  const own = h('div', { class: 'open-own' }, h('h3', {}, 'Open'), h('button', { onclick: () => void askLink(), title: 'A recording from any of the archives, by its web address (O)' }, 'A link'), h('button', { onclick: () => act.pickFile(), title: 'You can also drop a file anywhere on the page. It is not uploaded.' }, 'A file'));
  const el = h('section', { class: 'dig-in', 'aria-label': 'Where to dig' }, history, thread, h('h3', {}, 'Dig in'), dividers, filterBar, own);
  let drawn = '';

  return {
    el,
    button,
    askLink: () => void askLink(),
    update(s: { trail: DigRecord[]; filters: Filters; busy: boolean; pos: number; heard: number; thread: { label: string; left: number } | null }): void {
      thread.hidden = !s.thread;
      if (s.thread) threadText.textContent = `Following ${s.thread.label}, ${s.thread.left || 'no'} more to dig. `;
      const count = s.trail.length;
      history.hidden = !count;
      note.textContent = count ? `${s.pos + 1} of ${count} dug` : '';
      back.disabled = s.pos <= 0;
      button.classList.toggle('busy', s.busy);
      button.querySelector('span')!.textContent = s.busy ? (s.heard ? `Listened to ${s.heard} so far…` : 'Digging… again to skip') : '';
      const from = Math.max(0, Math.min(s.pos - 5, count - 9));
      const key = `${s.trail.map((r) => r.uid + (pictureNow(r) ? '+' : '')).join()}|${s.pos}`;
      if (key !== drawn)
        strip.replaceChildren(...s.trail.slice(from, from + 9).map((r, i) => h('li', {}, h('button', { 'aria-current': from + i === s.pos ? 'true' : null, 'aria-label': `Back to ${r.title}`, title: r.title, onclick: () => act.goto(from + i) }, mini(r)))));
      drawn = key;
      for (const { id, b } of tabs) b.setAttribute('aria-pressed', String(s.filters.category === id));
    },
  };
}
