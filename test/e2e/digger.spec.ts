import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { readZip } from '@slopfactory/core/export';
import { readTags } from '../../src/audio/wavInfo.ts';
import { archives, BY, PDM, wav } from './mock.ts';

const dig = (p: Page) => p.locator('button.dig');
const title = (p: Page) => p.locator('.card h3');
const ready = async (p: Page) => {
  await expect(p.getByRole('button', { name: '▶ Cut' }).or(p.getByRole('button', { name: '■ Stop' })).first()).toBeEnabled();
  await expect(p.locator('.chip').first()).toBeVisible();
};
const SIX = ['one', 'two', 'three', 'four', 'five', 'six'].map((id) => ({ id, title: `Record ${id}`, licence: BY }));

let errors: string[] = [];
test.beforeEach(({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

test('dig, hear it, dig again, flip back', async ({ page }) => {
  await archives(page, SIX);
  await page.goto('/');
  await dig(page).click();
  await ready(page);
  await expect(page.locator('.card-rights')).toContainText('CC BY 4.0');
  await expect(page.locator('.chip.k-rhythm').first()).toContainText('120 bpm');
  await expect(page.getByRole('button', { name: '■ Stop' })).toBeVisible();
  const first = await title(page).textContent();
  await page.keyboard.press('d');
  await expect(title(page)).not.toHaveText(first!);
  await ready(page);
  await page.keyboard.press('ArrowLeft');
  await expect(title(page)).toHaveText(first!);
});

test('a WAV downloads with its credit inside and the edits applied', async ({ page }) => {
  await archives(page, SIX);
  await page.goto('/');
  await dig(page).click();
  await ready(page);
  await page.locator('.chip.k-rhythm').first().click();
  const save = async () => {
    const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download WAV' }).click()]);
    return { name: d.suggestedFilename(), bytes: new Uint8Array(await readFile(await d.path())) };
  };
  const plain = await save();
  expect(plain.name).toMatch(/^120bpm_record-.*\.wav$/);
  expect(JSON.stringify(readTags(plain.bytes))).toContain('Test Hand');
  expect(JSON.stringify(readTags(plain.bytes))).toContain('creativecommons.org/licenses/by/4.0');
  // an octave up on tape is half as long
  await page.getByLabel('Pitch').fill('12');
  const high = await save();
  expect(high.bytes.length / plain.bytes.length).toBeGreaterThan(0.45);
  expect(high.bytes.length / plain.bytes.length).toBeLessThan(0.55);
});

test('kept cuts survive a reload and export with their credits', async ({ page }) => {
  await archives(page, SIX);
  await page.goto('/');
  await dig(page).click();
  await ready(page);
  await page.keyboard.press('s');
  await expect(page.locator('#toast')).toContainText('Cut kept');
  await page.reload();
  await page.getByRole('button', { name: 'My crates' }).click();
  await expect(page.locator('.cuts li')).toHaveCount(1);
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export crate' }).click()]);
  const files = await readZip(new Uint8Array(await readFile(await d.path())));
  const names = files.map((f) => f.name);
  expect(names.some((n) => n.endsWith('.wav'))).toBe(true);
  expect(new TextDecoder().decode(files.find((f) => f.name.endsWith('CREDITS.txt'))!.data)).toContain('Test Hand');
  // and the cut goes back on the deck
  await page.locator('.cut-name').click();
  await page.getByRole('button', { name: /^On the deck/ }).click();
  await ready(page);
});

test('audition-only recordings play but cannot be saved', async ({ page }) => {
  await archives(page, [{ id: 'nolic', title: 'No licence given' }], { source: 'archive', rights: 'any' });
  await page.goto('/');
  await dig(page).click();
  await ready(page);
  await expect(page.locator('.card-rights')).toContainText(/audition/i);
  await expect(page.getByRole('button', { name: 'Audition only' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Keep cut' })).toBeDisabled();
});

test('a doubtful public-domain claim is questioned once before saving', async ({ page }) => {
  await archives(page, [{ id: 'dubious', title: 'Claimed', licence: PDM, date: '1985' }], { source: 'archive', rights: 'any' });
  await page.goto('/');
  await dig(page).click();
  await ready(page);
  await page.getByRole('button', { name: 'Download WAV' }).click();
  await expect(page.getByRole('dialog')).toContainText('Check first');
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Understood/ }).click()]);
  expect(d.suggestedFilename()).toMatch(/\.wav$/);
  await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download WAV' }).click()]);
});

test('digging again passes over a record that will not load', async ({ page }) => {
  await archives(page, [{ id: 'stuck', title: 'Stuck record', licence: BY, stuck: true }], { source: 'archive' });
  await page.goto('/');
  await dig(page).click();
  await expect(title(page)).toHaveText('Stuck record');
  await expect(dig(page)).toContainText('again to skip');
  await page.unroute('https://archive.org/advancedsearch.php**');
  await page.unroute('https://archive.org/metadata/*');
  await page.unroute('https://archive.org/download/**');
  await archives(page, SIX);
  await dig(page).click();
  await ready(page);
  await expect(title(page)).toContainText('Record');
});

test('a long recording is entered part way and the needle can be dropped again', async ({ page }) => {
  const log = await archives(page, [{ id: 'hour', title: 'An hour of it', licence: BY, long: 3600 }]);
  await page.goto('/');
  await dig(page).click();
  const strip = page.locator('.strip');
  await expect(strip).toContainText('of 1:00:00');
  expect(log.ranges).toHaveLength(1);
  const [from, to] = log.ranges[0]!.match(/\d+/g)!.map(Number) as [number, number];
  expect(from).toBeGreaterThan(0);
  expect(to - from).toBeLessThan(3_000_000);
  await strip.locator('.whole').click({ position: { x: 2, y: 5 } });
  await expect(strip).toContainText('0:00 to 3:00');
  expect(log.ranges[1]).toMatch(/^bytes=0-/);
});

test('search shows what each archive answered, including the one that would not', async ({ page }) => {
  await archives(page, SIX, { source: 'any' });
  await page.goto('/');
  await page.getByRole('navigation').getByRole('button', { name: 'Search' }).click();
  await page.getByRole('searchbox').fill('foghorn');
  await page.keyboard.press('Enter');
  await expect(page.locator('.search-win .records > li')).toHaveCount(6);
  await expect(page.locator('.reports .failed')).toContainText('Freesound');
  await page.locator('.search-win .records > li').nth(2).getByRole('button').first().click();
  // the results stay up, with the record a click away
  await page.getByRole('button', { name: 'On the deck: Record three' }).click();
  await ready(page);
  await expect(title(page)).toHaveText('Record three');
});

test('fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await archives(page, SIX);
  await page.goto('/');
  await dig(page).click();
  await ready(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('a chosen divider stays readable under the pointer', async ({ page }) => {
  await archives(page, SIX);
  await page.goto('/');
  const d = page.getByRole('button', { name: 'Anything', exact: true });
  const colour = () => d.evaluate((e) => getComputedStyle(e).color);
  await page.mouse.move(0, 0);
  const before = await colour();
  await d.hover();
  expect(await colour()).toBe(before);
});

test('the picture comes from the archive and the page takes its colour', async ({ page }) => {
  await archives(page, [{ id: 'pic', title: 'With a cover', licence: BY, cover: true }]);
  await page.goto('/');
  const accent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent'));
  await dig(page).click();
  await ready(page);
  await expect(page.locator('.picture-credit')).toContainText('Picture kept with this recording');
  // the cover is plain blue
  await expect.poll(async () => { const c = await accent(); return parseInt(c.slice(5, 7), 16) - parseInt(c.slice(1, 3), 16); }).toBeGreaterThan(80);
  const box = (await page.locator('.record').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.485, box.y + box.height * 0.5 - 20);
  await expect(page.getByRole('dialog').getByRole('img')).toBeVisible();
});

test('without a picture a sleeve is drawn, and says so', async ({ page }) => {
  await archives(page, SIX);
  await page.goto('/');
  await dig(page).click();
  await ready(page);
  await expect(page.locator('.picture-credit')).toContainText('drawn here');
});

test('dragging along the grooves makes a cut; a click drops the needle', async ({ page }) => {
  await archives(page, SIX);
  await page.goto('/');
  await dig(page).click();
  await ready(page);
  await page.waitForTimeout(900);
  const box = (await page.locator('.record').boundingBox())!;
  const R = Math.min(box.width * 0.445, box.height * 0.44);
  const at = (a: number) => [box.x + box.width * 0.485 + Math.cos(a) * R * 0.7, box.y + box.height * 0.5 + Math.sin(a) * R * 0.7] as const;
  const before = await page.locator('.lcd').textContent();
  await page.mouse.move(...at(1.6));
  await page.mouse.down();
  await page.mouse.move(...at(2), { steps: 4 });
  await page.mouse.move(...at(2.6), { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('.lcd')).not.toHaveText(before!);
  await page.keyboard.press(' ');
  await page.mouse.click(...at(4));
  await expect(page.locator('.transport .live')).toHaveCount(1);
});

test('listening for a beat passes over records without one', async ({ page }) => {
  await archives(page, [...['a', 'b', 'c'].map((id) => ({ id, title: `Drone ${id}`, licence: BY, tone: true })), { id: 'beat', title: 'Has a beat', licence: BY }]);
  await page.goto('/');
  await page.getByLabel('Listen for').selectOption('mid');
  await dig(page).click();
  await ready(page);
  await expect(title(page)).toHaveText('Has a beat');
  await expect(page.locator('.chip.k-rhythm[aria-pressed=true]')).toContainText('bpm');
});

test('year and heard filters are put to the archive', async ({ page }) => {
  const log = await archives(page, SIX.map((i) => ({ ...i, date: '1965' })));
  await page.goto('/');
  await page.getByLabel('Year').first().selectOption('postwar');
  await page.getByLabel('Heard').first().selectOption('rare');
  await dig(page).click();
  await ready(page);
  expect(log.asked.at(-1)).toContain('year:[1950 TO 1979]');
  expect(log.asked.at(-1)).toContain('downloads:[0 TO 50]');
  // nothing here is that old
  await page.getByLabel('Year').first().selectOption('early');
  await dig(page).click();
  await expect(page.locator('#toast')).toContainText(/found nothing/);
});

test('more like this listens, and puts what sounds nearest first', async ({ page }) => {
  await archives(page, [{ id: 'one', title: 'Clicks one', licence: BY }, { id: 'two', title: 'Clicks two', licence: BY }, { id: 'hum', title: 'A hum', licence: BY, tone: true }, { id: 'locked', title: 'Not to be used', tone: true }]);
  await page.goto('/');
  await dig(page).click();
  await ready(page);
  const on = (await title(page).textContent())!;
  await page.getByRole('button', { name: 'More like this' }).click();
  const panel = page.locator('.kindred');
  await expect(panel.getByRole('status')).toContainText(/came closest|none came close/, { timeout: 60_000 });
  const found = await panel.locator('.row-text b').allTextContents();
  expect(found.length).toBeGreaterThan(0);
  expect(found).not.toContain(on);
  expect(found).not.toContain('Not to be used');
  await expect(panel.locator('.why').first()).toContainText(/close/i);
  // trying one keeps the list
  await panel.locator('.row-main').first().click();
  await expect(title(page)).toHaveText(found[0]!);
  await ready(page);
  await expect(panel).toBeVisible();
  await expect(panel.locator('.row-record.on')).toHaveCount(1);
  await page.keyboard.press('m');
  await expect(panel).toBeHidden();
});

test('the attribution can be copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await archives(page, SIX);
  await page.goto('/');
  await dig(page).click();
  await ready(page);
  await page.getByRole('button', { name: 'Copy attribution' }).click();
  await expect(page.locator('#toast')).toContainText('Attribution copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain((await title(page).textContent())!);
});

test('more like this can follow a tag instead, then lets go', async ({ page }) => {
  await archives(page, [...['one', 'two', 'three'].map((id) => ({ id, title: `Record ${id}`, licence: BY, creator: 'Same Hand' })), ...['x', 'y', 'z'].map((id) => ({ id, title: `Other ${id}`, licence: BY, creator: 'Other Hand' }))]);
  await page.goto('/');
  await dig(page).click();
  await ready(page);
  const who = (await page.locator('.by').textContent())!.split(',')[0]!;
  const first = await title(page).textContent();
  await page.keyboard.press('m');
  await page.getByRole('button', { name: `By ${who}` }).click();
  await expect(title(page)).not.toHaveText(first!);
  await expect(page.locator('.by')).toContainText(who);
  await expect(page.locator('.thread')).toContainText(`Following By ${who}, 1 more`);
  await ready(page);
  await page.keyboard.press('d');
  await expect(page.locator('.thread')).toContainText('no more');
  await expect(page.locator('.by')).toContainText(who);
});

test('BBC sounds are left out until asked for, and are never analysed', async ({ page }) => {
  await archives(page, SIX, { source: 'bbc', rights: 'reuse' });
  await page.goto('/');
  await dig(page).click();
  await expect(page.locator('#toast')).toContainText('non-commercial');
  await page.getByLabel('Rights').first().selectOption('some');
  await dig(page).click();
  await expect(title(page)).toContainText('Prison door');
  await expect(page.locator('.chips')).toContainText('do not allow');
  await expect(page.locator('.chip')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Split stems' })).toBeDisabled();
  await expect(page.locator('.card-rights')).toContainText('Non-commercial');
  await expect(page.getByRole('button', { name: 'Download WAV' })).toBeEnabled();
});

test('kept cuts can be played as pads', async ({ page }) => {
  await archives(page, SIX);
  await page.goto('/');
  await dig(page).click();
  await ready(page);
  await page.keyboard.press('s');
  await expect(page.locator('#toast')).toContainText('Cut kept');
  await page.getByRole('navigation').getByRole('button', { name: 'Pads' }).click();
  const pad = page.locator('.pad');
  await expect(pad).toHaveCount(1);
  await page.getByRole('button', { name: 'Loop', exact: true }).last().click();
  await page.keyboard.press('1');
  await expect(pad).toHaveClass(/live/);
  await page.keyboard.press('1');
  await expect(pad).not.toHaveClass(/live/);
  await pad.click();
  await expect(pad).toHaveClass(/live/);
  await page.keyboard.press(' ');
  await expect(pad).not.toHaveClass(/live/);
  // D is a pad here, not a dig
  await page.keyboard.press('d');
  await expect(dig(page)).not.toHaveClass(/busy/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
});

test('whatever starts a selected section, it loops or stops at its end', async ({ page }) => {
  await page.addInitScript(() => {
    const starts: { loop: boolean; length: number; from: number }[] = [];
    Object.assign(window, { starts });
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a) {
      starts.push({ loop: this.loop, length: this.buffer!.duration, from: a[1] ?? 0 });
      return start.apply(this, a);
    };
  });
  const starts = () => page.evaluate(() => (window as unknown as { starts: { loop: boolean; length: number; from: number }[] }).starts);
  const last = async () => (await starts()).at(-1)!;
  await archives(page, SIX);
  await page.goto('/');
  await dig(page).click();
  await ready(page);
  const cut = page.getByRole('button', { name: '▶ Cut' });
  const recording = page.getByRole('button', { name: '▶ Recording' });

  // straight after a dig
  await expect(recording).toBeVisible();
  await expect(cut).toHaveCount(0);
  expect(await last()).toMatchObject({ loop: true });
  expect((await last()).length).toBeLessThan(7);

  // a passage starts once, not again a moment later
  const n = (await starts()).length;
  await page.locator('.chip').last().click();
  await page.waitForTimeout(400);
  expect((await starts()).length).toBe(n + 1);

  // a click inside the selection starts there, and stays inside it
  const wave = page.locator('.wave canvas');
  await wave.scrollIntoViewIfNeeded();
  const box = (await wave.boundingBox())!;
  const x = (f: number) => box.x + box.width * f;
  const y = box.y + box.height * 0.6;
  await recording.click();
  await expect(cut).toBeVisible();
  await page.mouse.click(x(0.5), y);
  await expect(cut).toHaveCount(0);
  expect(await last()).toMatchObject({ loop: true });
  expect((await last()).from).toBeGreaterThan(0.05);

  // a section drawn while the recording runs takes over from it
  await recording.click();
  await expect(cut).toBeVisible();
  await page.mouse.move(x(0.4), y);
  await page.mouse.down();
  await page.mouse.move(x(0.6), y, { steps: 5 });
  await page.mouse.up();
  await expect(cut).toHaveCount(0);
  expect(await last()).toMatchObject({ loop: true, from: 0 });

  // with Loop off it plays through once and stops
  await page.locator('.flags').getByRole('button', { name: 'Loop', exact: true }).click();
  await expect.poll(async () => (await last()).loop).toBe(false);
  await expect(cut).toBeVisible({ timeout: 8000 });
});

test('a link opens from the box or from search, and the recording can be saved', async ({ page }) => {
  await archives(page, SIX);
  await page.goto('/');
  await page.keyboard.press('o');
  const box = page.getByRole('dialog').getByRole('textbox');
  await expect(box).toHaveValue('');
  await box.fill('https://archive.org/details/four');
  await page.keyboard.press('Enter');
  await ready(page);
  await expect(page.locator('.card')).toContainText('Open at Internet Archive');
  await expect(page.getByRole('button', { name: '■ Stop' })).toBeVisible();
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^Save WAV/ }).click()]);
  expect(d.suggestedFilename()).toMatch(/_archive\.wav$/);
  expect((await readFile(await d.path())).length).toBeGreaterThan(300_000);
  await page.getByRole('navigation').getByRole('button', { name: 'Search' }).click();
  await page.getByRole('searchbox').fill('archive.org/details/two');
  await page.keyboard.press('Enter');
  await expect(page.locator('.dug')).toHaveText('2 of 2 dug');
  await ready(page);
});

test('a file of your own opens, is timed, and is still there after a reload', async ({ page }) => {
  await archives(page, SIX);
  await page.goto('/');
  await page.getByLabel('Open a sound file').setInputFiles({ name: 'my_break.wav', mimeType: 'audio/wav', buffer: await wav() });
  await ready(page);
  await expect(title(page)).toHaveText('my break');
  // a cut drawn by hand, matching no passage, has its own tempo found
  const wave = page.locator('.wave canvas');
  await page.getByRole('button', { name: 'All', exact: true }).click();
  const b = (await wave.boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.03, b.y + b.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.47, b.y + b.height * 0.6, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.chip[aria-pressed=true]')).toHaveCount(0);
  await expect(page.locator('.lcd')).toContainText('120 BPM');
  await page.getByRole('button', { name: 'Download WAV' }).click();
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Understood/ }).click()]);
  expect(d.suggestedFilename()).toMatch(/^120bpm_my-break_file_/);
  await page.keyboard.press('k');
  await expect(page.locator('#toast')).toContainText('Kept in');
  await page.reload();
  await page.getByRole('button', { name: 'My crates' }).click();
  await page.getByRole('button', { name: 'Listen to my break' }).click();
  await page.getByRole('button', { name: /^On the deck/ }).click();
  await ready(page);
  await page.screenshot({ path: 'test-results/own.png' });
});
