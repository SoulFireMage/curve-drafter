import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { curves, everyToolReachable, mid, page, penDrag, ready, setUp, settle, tool, wave } from './helpers';

test.beforeEach(setUp);

const row = (n: number) => page.locator(`#layers li[data-id="layer-${n - 1}"]`);
const press = (name: string) => page.locator('#lines-panel').getByRole('button', { name, exact: true }).click();
const choose = async (name: string) => {
  await page.locator('#layer').click();
  await page.getByRole('menuitemradio', { name, exact: true }).click();
};

test('draws on the chosen layer, which can be hidden and comes back after a reload', async ({}, info) => {
  await penDrag(wave(-60));
  await choose('Layer 2');
  await penDrag(wave(60));
  await expect(page.locator('#layer-name')).toHaveText('Layer 2');
  await everyToolReachable();
  await page.screenshot({ path: info.outputPath('draw.png') });

  await tool('Layers');
  await expect(row(2)).toHaveClass(/current/);
  await expect(row(2).locator('.name')).toHaveCSS('color', 'rgb(20, 63, 148)'); // readable on its pale background
  await expect(page.locator('#line-list h3')).toHaveText(['Layer 2', 'Layer 1']);
  await page.screenshot({ path: info.outputPath('panel.png') });
  await press('Hide Layer 2');
  await expect(curves().nth(1)).toBeHidden();
  await expect(curves().nth(0)).toBeVisible();
  await expect(row(3)).toHaveClass(/current/); // drawing moved on, so a new line can't vanish
  await expect(page.locator('#saved')).toHaveText('Saved ✓');
  await page.reload();
  await ready();
  await expect(curves().nth(1)).toBeHidden();
  await expect(page.locator('#layer-name')).toHaveText('Layer 3');
  await page.locator('#layer').click();
  await expect(page.getByRole('menuitemradio', { name: 'Layer 2 (hidden)' })).toBeDisabled();
});

test('a locked layer stays out of the way of the pen', async () => {
  await penDrag(wave());
  await tool('Layers');
  await press('Lock Layer 1');
  await press('Close');
  await tool('Adjust');
  await penDrag([[mid[0] - 200, mid[1]]]);
  await settle();
  await expect(page.locator('#overlay .node')).toHaveCount(0);
  await tool('Layers');
  await press('Unlock Layer 1');
  await press('Draw on Layer 1');
  await press('Close');
  await penDrag([[mid[0] - 200, mid[1]]]);
  await expect(page.locator('#overlay .node').first()).toBeVisible();
});

test('moves lines to another layer and renames it', async ({}, info) => {
  await penDrag(wave(-60));
  await penDrag(wave(60));
  await tool('Move');
  await tool('Pick all');
  await tool('Layers');
  await press('Move here, to Layer 2');
  await press('Draw on Layer 2');
  await press('Rename Layer 2');
  await page.locator('#line-name').fill('A rather long name for some fine hull detail');
  await page.locator('#line-name').press('Enter');
  await expect(row(2)).toContainText('A rather long name');
  await press('Hide Layer 1');
  await expect(curves().nth(0)).toBeVisible();
  await expect(curves().nth(1)).toBeVisible();
  await page.screenshot({ path: info.outputPath('renamed.png') });
  await press('Close');
  await tool('Draw');
  await everyToolReachable();
  // Even the longest name leaves the whole menu on screen.
  await tool('Layers');
  await press('Rename A rather long name for some fine hull detail');
  await page.locator('#line-name').fill('W'.repeat(80));
  await page.locator('#line-name').press('Enter');
  await press('Close');
  await page.locator('#layer').click();
  const menu = (await page.locator('#layer-menu').boundingBox())!;
  expect(menu.x).toBeGreaterThanOrEqual(0);
  expect(menu.x + menu.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(menu.width).toBeLessThan(400);
  await page.screenshot({ path: info.outputPath('longname.png') });
});

test('fine lines over a thick one can be adjusted by themselves', async ({}, info) => {
  const across = (dy: number): [number, number][] => [[mid[0] - 200, mid[1] + dy], [mid[0], mid[1] + dy], [mid[0] + 200, mid[1] + dy]];
  await tool('Line');
  await choose('Layer 2');
  await penDrag(across(6));
  await choose('Layer 1');
  await penDrag(across(0));
  for (let i = 0; i < 4; i++) await page.locator('#thicker').click();
  const thick = await curves().nth(0).getAttribute('d');
  const fine = await curves().nth(1).getAttribute('d');

  await tool('Adjust');
  await expect(page.locator('#all-layers')).toBeHidden(); // its menu is shut
  await choose('Layer 2');
  await expect(page.locator('#overlay .node')).toHaveCount(0);
  await everyToolReachable();
  const on: [number, number] = [mid[0] - 60, mid[1] - 1]; // nearer the middle of the thick line
  await penDrag([on]);
  await expect(page.locator('#overlay .node').first()).toBeVisible();
  await page.screenshot({ path: info.outputPath('only.png') });
  await penDrag([[mid[0] - 200, mid[1] + 6], [mid[0] - 200, mid[1] + 40], [mid[0] - 200, mid[1] + 80]]);
  await settle();
  expect(await curves().nth(0).getAttribute('d')).toBe(thick);
  expect(await curves().nth(1).getAttribute('d')).not.toBe(fine);

  await tool('Move');
  await everyToolReachable();
  await expect(page.getByRole('button', { name: 'Pick none' })).toBeVisible(); // the fine line is all there is here
  await page.locator('#layer').click();
  await page.screenshot({ path: info.outputPath('menu.png') });
  await page.getByRole('menuitemradio', { name: 'All layers' }).click();
  await expect(page.locator('#layer-name')).toHaveText('All layers');
  await everyToolReachable();
  await tool('Pick all');
  await expect(page.getByRole('button', { name: 'Pick none' })).toBeVisible();
  await penDrag([[mid[0], mid[1]], [mid[0], mid[1] + 30], [mid[0], mid[1] + 60]]);
  await settle();
  expect(await curves().nth(0).getAttribute('d')).not.toBe(thick);

  // Drawing always goes on one layer, and the choice for picking outlasts a reload.
  await tool('Draw');
  await expect(page.locator('#layer-name')).toHaveText('Layer 2');
  await expect(page.locator('#saved')).toHaveText('Saved ✓');
  await page.reload();
  await ready();
  await tool('Adjust');
  await expect(page.locator('#layer-name')).toHaveText('All layers');
  await everyToolReachable();
});

test('the keyboard keeps its place when a layer row changes', async () => {
  await tool('Layers');
  await press('Hide Layer 1');
  await expect(row(2)).toHaveClass(/current/);
  await row(2).getByRole('button', { name: 'Rename Layer 2' }).focus();
  await page.keyboard.press('Control+z'); // Layer 1 is current again, so this row loses its Rename button
  await expect(row(1)).toHaveClass(/current/);
  await expect(row(2).locator('button').first()).toBeFocused();
});

test("a line whose id looks like a layer's isn't mistaken for one", async () => {
  await penDrag(wave());
  await expect(page.locator('#saved')).toHaveText('Saved ✓');
  await tool('File');
  const [saved] = await Promise.all([page.waitForEvent('download'), page.locator('#save-file').click()]);
  const text = readFileSync(await saved.path(), 'utf8').replaceAll('"curve-1"', '"layer-0"');
  await page.locator('#picker').setInputFiles({ name: 'odd.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.locator('#file-panel')).toBeHidden();
  await tool('Layers');
  await page.locator('#line-list').getByRole('button', { name: /^Hide/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#line-list').getByRole('button', { name: /^Show/ })).toBeFocused();
});
