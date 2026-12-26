/** Asks the real archives. Run by hand (`npm run test:live`) when something seems to have changed. */
import { expect, it } from 'vitest';
import { DEFAULT_FILTERS } from '../../src/model/filters.ts';
import { SOURCES } from '../../src/sources/registry.ts';

// Freesound is left out: anonymous access is about ten searches a day, and the app needs them more
for (const s of SOURCES.filter((x) => x.id !== 'freesound')) {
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
