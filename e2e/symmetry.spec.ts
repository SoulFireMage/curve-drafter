import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { type P, centreOf, curves, everyToolReachable, mid, page, pen, penDrag, pinch, ready, settle, setUp, tool, touch, zoom } from './helpers';

test.beforeEach(setUp);

const box = async () => (await settle(), (await curves().first().boundingBox())!);
const axisX = async () => (await centreOf('#axis'))[0];
const rightHalf = (x: number): P[] =>
  Array.from({ length: 31 }, (_, i) => [x + 3 + 120 * Math.sin((i / 30) * Math.PI), mid[1] - 100 * Math.cos((i / 30) * Math.PI)]);

test('one side is drawn and both appear, then either side reshapes both', async ({}, info) => {
  await tool('Symmetry');
  await everyToolReachable();
  const x = await axisX();
  const stroke = rightHalf(x);
  await pen('mousePressed', stroke[0]);
  for (const p of stroke.slice(1)) await pen('mouseMoved', p);
  await settle();
  expect((await page.locator('#ink-mirror').boundingBox())!.x).toBeLessThan(x - 100); // while still drawing
  await pen('mouseReleased', stroke[30]);
  await expect(curves()).toHaveCount(1);
  const a = await box();
  expect(a.x + a.width / 2).toBeCloseTo(x, 0);
  await page.screenshot({ path: info.outputPath('symmetry-draw.png') });

  await tool('Adjust');
  // Add a node by tapping the reflection. It appears on both sides, and the leftmost is the reflected one.
  await penDrag([[a.x, mid[1]]]);
  await expect(page.locator('.node')).toHaveCount(4);
  await settle();
  const nodes = await page.locator('.node').evaluateAll((all) =>
    all.map((e) => e.getBoundingClientRect()).map((r) => [r.x + r.width / 2, r.y + r.height / 2] as [number, number]));
  const left = nodes.reduce((l, n) => (n[0] < l[0] ? n : l));
  await penDrag([left, [left[0] - 8, left[1]], [left[0] - 40, left[1]]]);
  const b = await box();
  expect(b.x).toBeLessThan(a.x - 25);
  expect(b.x + b.width / 2).toBeCloseTo(x, 0);
  await page.screenshot({ path: info.outputPath('symmetry-adjust.png') });
  await tool('Undo');
  await settle();
  expect((await box()).x).toBeCloseTo(a.x, 0);
});

test('symmetry survives a reload, and the sides can be separated', async () => {
  await tool('Symmetry');
  const x = await axisX();
  await penDrag([[x + 60, mid[1] - 80], [x + 90, mid[1]], [x + 60, mid[1] + 80]]);
  await expect(page.locator('#saved')).toHaveText('Saved ✓');
  await page.reload();
  await ready();
  await expect(page.locator('#symmetry')).toHaveAttribute('aria-pressed', 'true');
  const b = await box();
  expect(b.x + b.width / 2).toBeCloseTo(await axisX(), 0);
  await tool('Move');
  await tool('Pick all');
  await tool('Mirror');
  await page.getByRole('menuitem', { name: 'Separate the two sides' }).click();
  await expect(curves()).toHaveCount(2);
});

test('auto-thin thins the pen as the view zooms in, not lines already drawn', async () => {
  await tool('Auto-thin');
  const width = async () => Number(await page.locator('#width-value').textContent());
  const [before, z] = [await width(), await zoom()];
  await penDrag([[mid[0] - 80, mid[1] - 60], [mid[0], mid[1] - 90], [mid[0] + 80, mid[1] - 60]]);
  await pinch(mid, 40, 160);
  expect(await zoom()).toBeGreaterThan(z * 3);
  const after = await width();
  expect(after).toBeLessThan(before / 2.5);
  await penDrag([[mid[0] - 80, mid[1] + 60], [mid[0], mid[1] + 90], [mid[0] + 80, mid[1] + 60]]);
  await expect(curves().nth(0)).toHaveAttribute('stroke-width', String(before));
  await expect(curves().nth(1)).toHaveAttribute('stroke-width', String(after));
});

test('lines go down to 0.1 wide, and Export can keep them visible', async () => {
  const thinner = page.locator('#thinner');
  for (let i = 0; i < 9; i++) await thinner.click(); // 3 is the tenth width up
  await expect(page.locator('#width-value')).toHaveText('0.1');
  await expect(thinner).toBeDisabled();
  await penDrag([[mid[0] - 100, mid[1]], [mid[0], mid[1] - 60], [mid[0] + 100, mid[1]]]);
  await expect(curves()).toHaveAttribute('stroke-width', '0.1');
  await tool('Export');
  const keep = page.locator('#keep-thin');
  await expect(keep).toBeVisible();
  await keep.click();
  await expect(keep).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('No line will be thinner than 2 pixels.')).toBeVisible();
  // The faintest pixel of the picture must be about as dark as the ink, not a grey ghost.
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()]);
  const data = (await readFile((await file.path())!)).toString('base64');
  const darkest = await page.evaluate(async (d) => {
    const img = new Image();
    img.src = `data:image/png;base64,${d}`;
    await img.decode();
    const c = document.createElement('canvas');
    [c.width, c.height] = [img.width, img.height];
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const px = g.getImageData(Math.floor(img.width / 2), 0, 1, img.height).data;
    let low = 255;
    for (let i = 0; i < px.length; i += 4) low = Math.min(low, px[i]);
    return low;
  }, data);
  expect(darkest).toBeLessThan(90);
});

test('every Mirror choice can be reached on a short screen', async () => {
  await page.setViewportSize({ width: 1024, height: 540 });
  await tool('Symmetry');
  const x = await axisX();
  const canvas = (await page.locator('#canvas').boundingBox())!;
  const y = canvas.y + canvas.height / 2;
  await penDrag([[x + 60, y - 40], [x + 90, y], [x + 60, y + 40]]);
  await tool('Move');
  await tool('Mirror');
  // The drawing area clips whatever sticks out, so the menu must fit inside it and scroll.
  const menu = (await page.locator('#mirror-menu').boundingBox())!;
  const area = (await page.locator('#canvas').boundingBox())!;
  expect(menu.y).toBeGreaterThanOrEqual(area.y);
  expect(menu.y + menu.height).toBeLessThanOrEqual(area.y + area.height);
  await page.getByRole('menuitem', { name: 'Separate the two sides' }).click();
  await expect(curves()).toHaveCount(2);
});

test('a node drag with a single, late movement is not lost', async () => {
  await penDrag([[mid[0] - 100, mid[1]], [mid[0], mid[1] - 60], [mid[0] + 100, mid[1]]]);
  await tool('Adjust');
  const [x, y] = await centreOf('.node');
  await pen('mousePressed', [x, y]);
  await pen('mouseReleased', [x - 50, y]);
  const [nx] = await centreOf('.node');
  expect(nx).toBeLessThan(x - 35);
});

test('a palm that rests, then shifts as the pen lands, does not move the view', async () => {
  const view = () => page.locator('#world').getAttribute('transform');
  await settle();
  const before = await view();
  await touch('touchStart', [[mid[0], mid[1] + 100]]);
  await page.waitForTimeout(1300);
  await touch('touchMove', [[mid[0] + 20, mid[1] + 115]]);
  await touch('touchMove', [[mid[0] + 40, mid[1] + 130]]);
  await settle();
  expect(await view()).not.toBe(before);
  await pen('mousePressed', mid);
  await settle();
  expect(await view()).toBe(before);
  await pen('mouseReleased', mid);
  await touch('touchEnd', []);
});

test('the lines list keeps the keyboard in place', async () => {
  await penDrag([[mid[0] - 100, mid[1]], [mid[0], mid[1] - 60], [mid[0] + 100, mid[1]]]);
  await tool('Layers');
  const hide = page.locator('#line-list li button').nth(1);
  await hide.focus();
  await page.keyboard.press('Enter');
  await settle();
  await expect(page.locator('#line-list li button').nth(1)).toBeFocused();
  // Moved to the top, its Up button no longer applies, but focus stays on the line.
  await page.keyboard.press('Escape');
  await penDrag([[mid[0] - 100, mid[1] + 90], [mid[0], mid[1] + 40], [mid[0] + 100, mid[1] + 90]]);
  if (!(await page.locator('#lines-panel').isVisible())) await tool('Layers');
  await page.locator('#line-list li').nth(1).locator('button').first().click();
  const up = page.locator('#line-list').getByRole('button', { name: 'Up', exact: true });
  await up.focus();
  await page.keyboard.press('Enter');
  await settle();
  await expect(page.locator('#line-list li').first().locator('button').first()).toBeFocused();
});

test('two ends are tapped and become one line', async ({}, info) => {
  const [x, y] = mid;
  await penDrag([[x - 150, y - 60], [x - 100, y - 90], [x - 50, y - 60]]);
  await penDrag([[x + 50, y + 60], [x + 100, y + 90], [x + 150, y + 60]]);
  await tool('Adjust');
  await everyToolReachable();
  await tool('Join');
  await settle();
  await expect(page.locator('.end').first()).toBeVisible();
  await page.screenshot({ path: info.outputPath('join.png') });
  const ends = await page.locator('.end').evaluateAll((all) =>
    all.map((e) => e.getBoundingClientRect()).map((r) => [r.x + r.width / 2, r.y + r.height / 2] as [number, number]));
  const by = (to: P) => ends.reduce((b, e) => (Math.hypot(e[0] - to[0], e[1] - to[1]) < Math.hypot(b[0] - to[0], b[1] - to[1]) ? e : b));
  // The later line's nearer end may already be chosen, so begin from nothing.
  if (await page.locator('.end.chosen').count()) await penDrag([await centreOf('.end.chosen')]);
  await penDrag([by([x - 50, y - 60])]);
  await expect(page.locator('.end.chosen')).toHaveCount(1);
  await penDrag([by([x + 50, y + 60])]);
  await expect(curves()).toHaveCount(1);
  await expect(page.locator('.end')).toHaveCount(0);
  await expect(page.locator('.node.chosen')).toHaveCount(1);
  await tool('Undo');
  await expect(curves()).toHaveCount(2);
});

test('dragging either half of a symmetrical line moves the other to match', async ({}, info) => {
  await tool('Symmetry');
  const x = await axisX();
  const y = mid[1];
  await penDrag([[x + 80, y - 40], [x + 110, y], [x + 80, y + 40]]);
  await tool('Move');
  await everyToolReachable();
  await expect(page.locator('#matched')).toHaveAttribute('aria-pressed', 'true');
  const a = await box();
  // One half has the frame. Tapping the other only unpicks the line, and tapping again picks it by that half.
  const first = await centreOf('#frame');
  const other: P = [2 * x - first[0], y];
  await penDrag([[other[0] + (other[0] > x ? 15 : -15), y]]);
  await expect(page.locator('#frame')).toHaveCount(0);
  await penDrag([[other[0] + (other[0] > x ? 15 : -15), y]]);
  const frame = await centreOf('#frame');
  expect(Math.sign(frame[0] - x)).toBe(Math.sign(other[0] - x));
  // Drag the half without the frame outwards.
  const side = frame[0] < x ? 1 : -1;
  const at: P = [x + side * 95, y];
  await penDrag([at, [at[0] + side * 6, y], [at[0] + side * 46, y]]);
  const b = await box();
  expect(b.width).toBeCloseTo(a.width + 80, 0);
  expect(b.x + b.width / 2).toBeCloseTo(x, 0);
  await page.screenshot({ path: info.outputPath('matched.png') });
  await tool('Keep centred');
  await expect(page.locator('#matched')).toHaveAttribute('aria-pressed', 'false');
  await penDrag([[x, y], [x + 6, y], [x + 36, y]]);
  const c = await box();
  expect(c.width).toBeCloseTo(b.width, 0);
  expect(c.x - b.x).toBeCloseTo(30, 0);
});
