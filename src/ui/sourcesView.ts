import type { Source } from '../model/types.ts';
import { RIGHTS_HELP } from '../model/licence.ts';
import { getToken, setToken } from '../sources/freesound.ts';
import { stamp } from './bits.ts';
import { h, link, toast, win } from './dom.ts';
import type { DigRecord, Rights } from '../model/types.ts';

function tokenForm(): HTMLElement {
  const input = h('input', { type: 'password', autocomplete: 'off', value: getToken(), placeholder: 'API token', 'aria-label': 'Freesound API token' });
  return h(
    'form',
    { class: 'row', onsubmit: (e: Event) => { e.preventDefault(); setToken(input.value); toast(input.value.trim() ? 'Token saved in this browser only.' : 'Token removed.'); } },
    input,
    h('button', { type: 'submit' }, 'Save'),
    link('https://freesound.org/apiv2/apply', 'Get a token ↗', 'btn'),
  );
}

export function sourcesView(sources: readonly Source[]) {
  const fake = (rights: Rights): DigRecord => ({ licence: { rights } }) as DigRecord;
  return {
    el: win(
      'Sources & rights',
      [
        h('p', {}, 'Your browser talks to each archive directly. Nothing you search for, play or cut passes through any server of ours.'),
        ...sources.map((s) =>
          h('article', { class: 'source' }, h('h3', {}, link(s.homepage, `${s.label} ↗`)), h('p', {}, s.blurb), h('p', { class: 'dim' }, s.access), h('p', { class: 'dim' }, `Crates: ${s.crates.map((c) => c.label).join(', ')}.`), s.id === 'freesound' ? tokenForm() : null),
        ),
        h('h3', { class: 'rights-title' }, 'What the stamps mean'),
        h('dl', { class: 'legend' }, (['reuse', 'noncommercial', 'check', 'audition'] as Rights[]).map((r) => h('div', {}, h('dt', {}, stamp(fake(r))), h('dd', {}, RIGHTS_HELP[r])))),
        h('p', { class: 'dim' }, 'Stamps repeat what the archive publishes. They are a guide, not legal advice: a recording can be free while the song on it is not, and the rules differ between countries. Check the source page before a release.'),
      ],
      { class: 'sources-win' },
    ),
  };
}
