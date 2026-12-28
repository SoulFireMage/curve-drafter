// Full screen: an almost blank page, with the toolbars a tap away.
import { expect, test } from '@playwright/test';
import { curves, everyToolReachable, mid, page, penDrag, setUp, tool, view, wave } from './helpers';

test.beforeEach(setUp);

const app = () => page.locator('#app');
const strip = () => page.locator('#strip-tools');
const isFull = () => page.evaluate(() => !!document.fullscreenElement);
const canvas = async () => (await page.locator('#canvas').boundingBox())!;
const screen = () => page.evaluate(() => [innerWidth, innerHeight]);

test('clears everything away, and the toolbars come back over the drawing without moving it', async ({}, info) => {
  await penDrag(wave());
  await tool('Full screen');
  await expect.poll(isFull).toBe(true);
  await expect(page.locator('.bar').first()).toBeHidden();
  await expect(page.locator('.bar').last()).toBeHidden();
  await expect(page.locator('#hint')).toBeHidden();
  const b = await canvas();
  expect([b.width, b.height]).toEqual(await screen());
  await page.screenshot({ path: info.outputPath('full-clear.png') });

  const before = await view();
  await strip().click();
  await everyToolReachable();
  expect(await view()).toBe(before);
  await page.screenshot({ path: info.outputPath('full-tools.png') });
  await strip().click();
  await expect(page.locator('#top')).toBeHidden();
  await page.locator('#strip-undo').click();
  await expect(curves()).toHaveCount(0);
  await expect(page.locator('#strip-undo')).toBeDisabled();

  await strip().click();
  await tool('Full screen');
  await expect.poll(isFull).toBe(false);
  await expect(app()).not.toHaveAttribute('data-full');
  await everyToolReachable();
});

test('starting a line puts the toolbars away, but Adjust keeps them', async () => {
  await tool('Full screen');
  await expect.poll(isFull).toBe(true);
  await strip().click();
  await penDrag(wave());
  await expect(curves()).toHaveCount(1);
  await expect(app()).toHaveAttribute('data-full', 'clear');
  await strip().click();
  await tool('Adjust');
  await expect(strip()).toHaveText('Adjust');
  await page.locator('.node').nth(1).click();
  await expect(app()).toHaveAttribute('data-full', 'tools');
  await expect(page.locator('#sharp')).toBeEnabled();
});

test('menus and side panels keep clear of the toolbars', async () => {
  await tool('Full screen');
  await expect.poll(isFull).toBe(true);
  await strip().click();
  const between = async (selector: string) => {
    const [top, bottom, box] = await Promise.all(['#top', '#bottom', selector].map(async (q) => (await page.locator(q).boundingBox())!));
    expect(box.y).toBeGreaterThanOrEqual(top.y + top.height - 1);
    expect(box.y + box.height).toBeLessThanOrEqual(bottom.y + 1);
  };
  await page.locator('#colour').click();
  await between('#colours');
  await page.getByRole('button', { name: 'Red', exact: true }).click();
  await tool('Page');
  await between('#page-panel');
});

test('a long menu scrolls between the toolbars on a short screen', async () => {
  await penDrag(wave());
  await tool('Move');
  if ((await page.locator('#pick-all').textContent()) === 'Pick all') await tool('Pick all');
  await page.setViewportSize({ width: 1024, height: 500 });
  await tool('Full screen');
  await expect.poll(isFull).toBe(true);
  await strip().click();
  await page.locator('#mirror').click();
  const last = page.locator('#mirror-menu button').last();
  await last.scrollIntoViewIfNeeded();
  const [item, bottom] = [(await last.boundingBox())!, (await page.locator('#bottom').boundingBox())!];
  expect(item.y + item.height).toBeLessThanOrEqual(bottom.y + 1);
});

test('Fit shows the whole page, with nothing over its edges', async () => {
  await tool('Full screen');
  await expect.poll(isFull).toBe(true);
  await strip().click();
  await tool('Fit');
  await expect(app()).toHaveAttribute('data-full', 'clear');
  const [sheet, [w, h]] = [(await page.locator('#page').boundingBox())!, await screen()];
  expect(sheet.x).toBeGreaterThan(0);
  expect(sheet.y).toBeGreaterThan(0);
  expect(sheet.x + sheet.width).toBeLessThan(w);
  expect(sheet.y + sheet.height).toBeLessThan(h);
});

test('hints, saving and updates each have their own place', async () => {
  await tool('Full screen');
  await expect.poll(isFull).toBe(true);
  await strip().click();
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('#update')!.hidden = false;
    document.querySelector('#saved')!.textContent = 'Saved, but without the picture';
  });
  const [hint, saved, update, bottom] = await Promise.all(['#hint', '#saved', '#update', '#bottom'].map(async (q) => (await page.locator(q).boundingBox())!));
  expect(hint.y).toBeGreaterThan(Math.max(saved.y + saved.height, update.y + update.height));
  expect(hint.y + hint.height).toBeLessThan(bottom.y);
  expect(saved.x + saved.width).toBeLessThan(update.x);
});

test('leaving full screen another way brings the toolbars back', async () => {
  await tool('Full screen');
  await expect.poll(isFull).toBe(true);
  await page.evaluate(() => document.exitFullscreen()); // as the Back gesture does
  await expect(page.locator('#top')).toBeVisible();
  await everyToolReachable();
});

test('still clears our own toolbars where the browser refuses', async () => {
  await page.evaluate(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new TypeError('no'));
  });
  await tool('Full screen');
  await expect(page.locator('#top')).toBeHidden();
  await penDrag([[mid[0] - 50, mid[1]], [mid[0], mid[1] - 30], [mid[0] + 50, mid[1]]]);
  await expect(curves()).toHaveCount(1);
  await strip().click();
  await tool('Full screen');
  await everyToolReachable();
});
