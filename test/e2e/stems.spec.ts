import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { readTags } from '../../src/audio/wavInfo.ts';
import { archives, BY } from './mock.ts';

const ITEMS = ['one', 'two', 'three'].map((id) => ({ id, title: `Record ${id}`, licence: BY }));
const split = (p: Page) => p.getByRole('button', { name: 'Split stems' });
const open = async (page: Page) => {
  await archives(page, ITEMS);
  await page.goto('/');
  await page.locator('button.dig').click();
  await expect(split(page)).toBeEnabled();
};

test('asks before downloading the model, and takes no for an answer', async ({ page }) => {
  await open(page);
  await split(page).click();
  await expect(page.getByRole('dialog')).toContainText('100 MB');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.lanes')).toBeHidden();
  // the model's host is not mocked here, so saying yes fails, and says so
  await split(page).click();
  await page.getByRole('button', { name: 'Download and split' }).click();
  await expect(page.locator('#toast')).toContainText('could not be downloaded');
  await expect(split(page)).toBeEnabled();
});

test('stops when told to, and when another record is dug', async ({ page }) => {
  await open(page);
  await page.route('https://huggingface.co/**', () => {}); // never answers
  for (const stop of [() => page.getByRole('button', { name: /^Stop \(/ }).click(), () => page.locator('button.dig').click()]) {
    await split(page).click();
    await page.getByRole('button', { name: 'Download and split' }).click();
    await expect(page.getByRole('button', { name: /^Stop \(fetching/ })).toBeVisible();
    await stop();
    await expect(split(page)).toBeEnabled();
  }
  await expect(page.locator('#toast')).toBeHidden();
});

test.describe('with the real model', () => {
  const dir = process.env.SPLEETER;
  test.skip(!dir, 'set SPLEETER to a folder holding the four .fp16.onnx files');
  const model = (page: Page) => page.route('https://huggingface.co/**', (r) => r.fulfill({ body: readFileSync(`${dir}/${new URL(r.request().url()).pathname.split('/').pop()}`), headers: { 'access-control-allow-origin': '*' } }));

  test('splits, cuts from the lanes that are on, saves one stem, and restores a kept cut', async ({ page }) => {
    test.setTimeout(60_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await open(page);
    await model(page); // after the mocks, whose last rule refuses everything else
    await split(page).click();
    await page.getByRole('button', { name: 'Download and split' }).click();
    await expect(page.locator('.lane')).toHaveCount(4);
    await expect(page.locator('.lanes')).toBeVisible({ timeout: 40_000 });
    const drums = page.getByRole('button', { name: 'Drums', exact: true });
    const bass = page.getByRole('button', { name: 'Bass', exact: true });
    await expect(drums).toHaveAttribute('aria-pressed', 'true');

    const whole = await page.locator('.chips').textContent();
    await page.getByRole('button', { name: 'Drums alone' }).click();
    await expect(bass).toHaveAttribute('aria-pressed', 'false');
    // passages are looked for again, in the drums only
    await expect(page.locator('.chip').first()).toBeVisible();
    expect(await page.locator('.chips').textContent()).not.toBe(whole);
    const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download bass as WAV' }).click()]);
    expect(d.suggestedFilename()).toContain('_bass_');
    expect(JSON.stringify(readTags(new Uint8Array(await readFile(await d.path()))))).toContain('bass split out with Spleeter');

    // the last lane cannot be switched off into silence
    await drums.click();
    await expect(bass).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Drums alone' }).click();
    await page.keyboard.press('s');
    await expect(page.locator('#toast')).toContainText('Cut kept');

    // the model is remembered, so this time nothing is asked
    await page.reload();
    await page.getByRole('button', { name: 'My crates' }).click();
    await expect(page.locator('.cut-name')).toContainText('_drums_');
    await page.locator('.cut-name').click();
    await page.getByRole('button', { name: /^On the deck/ }).click();
    await expect(page.locator('.lanes')).toBeVisible({ timeout: 40_000 });
    await expect(bass).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('button', { name: 'Join stems' }).click();
    await expect(page.locator('.lanes')).toBeHidden();
    expect(errors).toEqual([]);
  });
});
