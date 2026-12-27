/** More like this: what the sound was taken for, and what has been found that sounds like it. */
import type { Match, Progress } from '../app/kindred.ts';
import { clock } from '../app/credits.ts';
import { closeness } from '../audio/likeness.ts';
import type { Lead } from '../model/types.ts';
import { recordRow } from './bits.ts';
import { h } from './dom.ts';

export interface KindredActions {
  open(m: Match): void;
  follow(l: Lead): void;
  close(): void;
}

export function kindredView(act: KindredActions) {
  const heading = h('h3', {}, 'More like this');
  const says = h('p', { role: 'status' });
  const list = h('ul', { class: 'rows' });
  const tags = h('p', { class: 'leads', hidden: true });
  const el = h('section', { class: 'kindred', 'aria-label': 'More like this', hidden: true }, h('div', { class: 'kindred-top' }, heading, h('button', { onclick: () => act.close() }, 'Close')), says, list, tags);
  return {
    el,
    begin(): void {
      el.hidden = false;
      says.textContent = 'Listening to your selection… the first time, this fetches the listener (about 8 MB).';
      list.replaceChildren();
      tags.hidden = true;
    },
    say(text: string): void {
      says.textContent = text;
    },
    show(p: Progress, current?: string): void {
      const sounds = p.sounds?.length ? `Sounds like: ${p.sounds.join(', ')}. ` : 'Hard to put a name to. ';
      says.textContent = sounds + (p.done ? (p.matches.length ? `Heard ${p.tried} recordings; these came closest.` : `Heard ${p.tried} recordings and none came close. Try a different selection.`) : p.tried ? `Heard ${p.tried} so far…` : 'Looking for others…');
      list.replaceChildren(...p.matches.map((m) => {
        const row = recordRow(m.record, { onopen: () => act.open(m), ...(current ? { current } : {}) });
        row.querySelector('.row-text')!.append(h('small', { class: 'why' }, [closeness(m.place.score), m.heard.join(', '), `from ${clock(m.offset + m.place.start)}`].filter(Boolean).join(' · ')));
        return row;
      }));
    },
    tags(leads: Lead[]): void {
      tags.hidden = !leads.length;
      tags.replaceChildren(h('span', { class: 'dim' }, 'Or by its tags:'), ...leads.map((l) => h('button', { onclick: () => act.follow(l) }, l.label)));
    },
    close(): void {
      el.hidden = true;
    },
  };
}
