import type { CategoryId } from './types.ts';

export interface Category {
  id: CategoryId;
  label: string;
  hint: string;
}

/** Divider cards, in crate order. Each has a colour, --cat-<id>, in style.css. */
export const CATEGORIES: readonly Category[] = [
  { id: 'shellac', label: 'Wax & shellac', hint: 'cylinders, 78s and other early records' },
  { id: 'field', label: 'Field recordings', hint: 'places, weather, crowds, creatures' },
  { id: 'airwaves', label: 'Airwaves', hint: 'shortwave, numbers stations, old radio' },
  { id: 'effects', label: 'Effects & machines', hint: 'foley, engines, clanks, beeps' },
  { id: 'instruments', label: 'Odd instruments', hint: 'bells, gongs, music boxes, gamelan' },
  { id: 'experimental', label: 'Tapes & noise', hint: 'netlabels, cassettes, drones, electronics' },
  { id: 'voices', label: 'Voices', hint: 'speeches, stories, found talk' },
  { id: 'films', label: 'Old films', hint: 'soundtracks of adverts, training and school films' },
  { id: 'space', label: 'Space & science', hint: 'missions, launches, radio from the sky' },
];

export const categoryLabel = (id: CategoryId): string => CATEGORIES.find((c) => c.id === id)?.label ?? id;

const HINTS: [CategoryId, RegExp][] = [
  ['space', /\b(nasa|apollo|gemini|spacecraft|space ?flight|rocket|launch|astronaut|voyager|vlf|sferics|sonification|satellite|planet)/i],
  ['airwaves', /\b(shortwave|short wave|numbers station|ham radio|radio|broadcast|transmission|morse|khz|mhz)/i],
  ['shellac', /\b(78 ?rpm|cylinder|shellac|phonograph|gramophone|edison|victor talking)/i],
  ['field', /\b(field.?recording|soundscape|ambien(t|ce) (sound|record)|birdsong|birds?|frogs?|insects?|rain|thunder|storm|forest|river|sea|waves|wind|street|market|atmosphere|nature)\b/i],
  ['instruments', /\b(bells?|gongs?|gamelan|music ?box|carillon|kalimba|mbira|zither|theremin|organ|flute|drums?|percussion|cymbal|singing bowl|instrument)\b/i],
  ['effects', /\b(sfx|sound.?effects?|foley|engine|machine|motor|door|click|beep|alarm|siren|metal|impact|glitch|mechanical|train)\b/i],
  ['voices', /\b(speech|speaking|voice|spoken|interview|lecture|sermon|poe(m|try)|oral history|reading|talk)\b/i],
];

/** A best guess for search results, from whatever words the archive gives. */
export function guessCategory(text: string, fallback: CategoryId = 'experimental'): CategoryId {
  return HINTS.find(([, re]) => re.test(text))?.[0] ?? fallback;
}
