/** Asks the real archives. Run by hand (`npm run test:live`) when something seems to have changed. */
import { expect, it } from 'vitest';
import { DEFAULT_FILTERS } from '../../src/model/filters.ts';
import { recordFromLink, SOURCES } from '../../src/sources/registry.ts';

// Freesound is left out: anonymous access is about ten searches a day, and the app needs them more
// Zenodo is left out too: it answers browsers and refuses programs like this one, so look at it in the app
for (const s of SOURCES.filter((x) => !['freesound', 'zenodo'].includes(x.id))) {
  it.concurrent(`${s.label} answers a dig with something playable`, async () => {
    const ctx = { random: Math.random };
    const found = await s.dig(s.crates[0]!, DEFAULT_FILTERS, ctx);
    expect(found.length).toBeGreaterThan(0);
    const tried = await Promise.allSettled(found.slice(0, 5).map((r) => s.resolve(r, ctx)));
    const ok = tried.flatMap((t) => (t.status === 'fulfilled' ? [t.value] : []));
    expect(ok.length).toBeGreaterThan(0);
    expect(ok[0]!.tracks![0]!.url).toMatch(/^https:/);
    expect(ok[0]!.licence.label).toBeTruthy();
  }, 45_000);
}

const some = { ...DEFAULT_FILTERS, rights: 'some' as const };
const named = (id: string) => SOURCES.flatMap((s) => s.crates.map((c) => ({ s, c }))).find((x) => x.c.id === id)!;
const ctx = { random: Math.random };
const tell = (what: string, xs: { title: string; date?: string; licence: { rights: string } }[]) => console.log(`${what}: ${xs.length}\n${xs.slice(0, 5).map((r) => `   ${r.title.slice(0, 70)} | ${r.date ?? '-'} | ${r.licence.rights}`).join('\n')}`);

it.concurrent.each(['films', 'adverts', 'percussion', 'folk', 'b-machines', 'b-wildlife', 'b-bells'])('crate %s has something in it', async (id) => {
  const { s, c } = named(id);
  const found = await s.dig(c, some, ctx);
  tell(id, found);
  expect(found.length).toBeGreaterThan(3);
}, 45_000);

it.concurrent('Commons has recordings by year', async () => {
  const { s, c } = named('c-effects');
  const lots = await Promise.all(['early', 'postwar'].map((era) => s.dig(c, { ...some, era: era as 'early' }, ctx)));
  lots.forEach((l) => tell('Commons by era', l));
  expect(lots.flat().length).toBeGreaterThan(0);
}, 45_000);

it.concurrent.each(['aporee', 'early-78s', 'films', 'c-effects', 'b-wildlife', 'n-launch'])('threads from %s lead somewhere', async (id) => {
  const { s, c } = named(id);
  const r = (await s.dig(c, some, ctx))[0]!;
  const leads = await s.leads!(r, ctx);
  expect(leads.length).toBeGreaterThan(0);
  const found = [];
  // one at a time: these are guests' manners
  for (const l of leads.slice(0, 4)) {
    const f = await s.follow!(l, some, ctx).catch((e: Error & { code?: string }) => {
      if (e.code !== 'busy') throw e;
      console.log(e.message);
      return [];
    });
    found.push(...f.filter((x) => x.uid !== r.uid));
    console.log(`${id}: “${r.title.slice(0, 50)}” > ${l.label}: ${f.length} (${f.slice(0, 2).map((x) => x.title.slice(0, 40)).join(' / ')})`);
  }
  expect(found.length).toBeGreaterThan(0);
}, 45_000);

it.concurrent('BBC animals have pictures', async () => {
  const { s, c } = named('b-wildlife');
  const r = (await s.dig(c, some, ctx)).find((x) => x.title.includes(':'))!;
  const a = await s.art!(r, ctx);
  console.log(r.title, a);
  expect(a?.urls[0]).toMatch(/^https:/);
}, 45_000);

it.concurrent.each([['archive', 'BafflingSignals', 'https://archive.org/details/BafflingSignals/022.bafflingSignals.mp3'], ['bbc', '07027101', 'https://sound-effects.bbcrewind.co.uk/search?q=07027101']])('a link to %s opens', async (source, id, url) => {
  const r = await recordFromLink(url, ctx);
  expect(r).toMatchObject({ source, id });
  expect(r.tracks![r.track]!.url).toMatch(/^https:/);
  if (source === 'archive') expect(r.tracks![r.track]!.url).toContain('022.');
}, 45_000);

it.concurrent.each(['c-effects', 'n-launch'])('a page dug from %s opens again by its link', async (id) => {
  const { s, c } = named(id);
  const r = (await s.dig(c, some, ctx))[0]!;
  expect((await recordFromLink(r.pageUrl, ctx)).uid).toBe(r.uid);
}, 45_000);
