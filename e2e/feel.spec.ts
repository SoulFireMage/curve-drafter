import { expect, test } from '@playwright/test';
import { type P, centreOf, curves, everyToolReachable, mid, page, pen, penDrag, pinch, settle, shape, tool, touch, view, wave, zoom, setUp } from './helpers';

test.beforeEach(setUp);

test('pen draws an editable curve; undo and redo work', async () => {
  await penDrag(wave());
  await expect(curves()).toHaveCount(1);
  const nodes = await page.locator('.node').count();
  expect(nodes).toBeGreaterThan(2);
  expect(nodes).toBeLessThan(9);
  await tool('Undo');
  await expect(curves()).toHaveCount(0);
  await tool('Redo');
  await expect(curves()).toHaveCount(1);
});

test('nodes and handles drag, one undo step each', async () => {
  await penDrag(wave());
  await tool('Adjust');
  const original = await shape();
  const [x, y] = await centreOf('.node >> nth=1');
  await penDrag([[x, y], [x + 3, y + 2]]); // under the threshold: a tap, which shows the handles
  expect(await shape()).toBe(original);
  await expect(page.locator('.handle')).toHaveCount(2);
  await penDrag([[x, y], [x + 8, y], [x + 30, y + 25], [x + 48, y + 40]]);
  const moved = await centreOf('.node >> nth=1');
  expect(moved[0] - x).toBeCloseTo(40, 0);
  expect(moved[1] - y).toBeCloseTo(40, 0);
  const afterNode = await shape();
  const [hx, hy] = await centreOf('.handle[data-side=hOut]');
  await penDrag([[hx, hy], [hx + 10, hy + 10], [hx + 30, hy + 40]]);
  expect(await shape()).not.toBe(afterNode);
  await tool('Undo');
  expect(await shape()).toBe(afterNode);
  await tool('Undo');
  expect(await shape()).toBe(original);
});

test('fingers only navigate, and pinch works in both tools', async () => {
  await penDrag(wave());
  const original = await shape();
  for (const name of ['Draw', 'Adjust']) {
    await tool(name);
    const before = await view();
    await touch('touchStart', [mid]);
    for (let i = 1; i <= 5; i++) await touch('touchMove', [[mid[0] + i * 12, mid[1] + i * 8]]);
    await touch('touchEnd', []);
    expect(await view()).not.toBe(before);
    const z = await zoom();
    await pinch(mid, 60, 150);
    expect((await zoom()) / z).toBeCloseTo(2.5, 1);
  }
  await expect(curves()).toHaveCount(1);
  expect(await shape()).toBe(original);
});

test('a palm makes no marks and does not move the view', async () => {
  const before = await view();
  const line = wave();
  // Palm lands first and slides a little, then the pen comes down while it rests there.
  const palm: P = [mid[0] + 150, mid[1] + 180];
  await touch('touchStart', [palm]);
  await touch('touchMove', [[palm[0] + 10, palm[1] + 10]]);
  await touch('touchMove', [[palm[0] + 20, palm[1] + 10]]);
  await pen('mousePressed', line[0]);
  for (const [i, p] of line.entries()) {
    await pen('mouseMoved', p);
    if (i % 8 === 0) await touch('touchMove', [[palm[0] + 20 + i, palm[1] + 10]]);
  }
  await pen('mouseReleased', line[40]);
  await touch('touchMove', [[palm[0] + 90, palm[1]]]);
  await touch('touchEnd', []);
  expect(await view()).toBe(before);
  await expect(curves()).toHaveCount(1);
});

test('a palm on a toolbar presses nothing while the pen is down', async () => {
  await penDrag(wave());
  const undo = await centreOf('#undo');
  const line = wave(40);
  await pen('mousePressed', line[0]);
  for (const p of line.slice(0, 20)) await pen('mouseMoved', p);
  await touch('touchStart', [undo]);
  await touch('touchEnd', []);
  for (const p of line.slice(20)) await pen('mouseMoved', p);
  await pen('mouseReleased', line[40]);
  await expect(curves()).toHaveCount(2);
});

test('a cancelled pen leaves nothing behind', async () => {
  await pen('mousePressed', mid);
  await pen('mouseMoved', [mid[0] + 60, mid[1]]);
  await page.locator('#canvas').evaluate((svg) => {
    // The browser gives the pen the mouse pointer's id here; try the plausible ones.
    for (let pointerId = 0; pointerId < 20; pointerId++) {
      svg.dispatchEvent(new PointerEvent('pointercancel', { pointerId, pointerType: 'pen' }));
    }
  });
  await pen('mouseReleased', [mid[0] + 60, mid[1]]);
  await expect(curves()).toHaveCount(0);
  await expect(page.locator('#ink')).toHaveAttribute('d', '');
  await penDrag(wave()); // and the next stroke is fine
  await expect(curves()).toHaveCount(1);
});

test('landing and lifting hooks are trimmed', async () => {
  const [x, y] = mid;
  const body: P[] = Array.from({ length: 31 }, (_, i) => [x - 150 + i * 10, y]);
  await penDrag([[x - 146, y + 5], [x - 148, y + 3], ...body, [x + 148, y - 3], [x + 146, y - 5]]);
  await settle();
  const b = (await curves().first().boundingBox())!;
  expect(b.height).toBeLessThan(4); // the line's own thickness and no more
  await expect(page.locator('.node')).toHaveCount(2);
});

test('Detail refits the new curve in one undo step', async () => {
  await penDrag(wave());
  await settle();
  const few = await page.locator('.node').count();
  const b = (await page.locator('#detail').boundingBox())!;
  const at = (k: number): P => [b.x + b.width * k, b.y + b.height / 2];
  await penDrag([at(0.5), at(0.7), at(0.9), at(0.99)]);
  await expect.poll(() => page.locator('.node').count()).toBeGreaterThan(few);
  await tool('Undo');
  await expect(page.locator('.node')).toHaveCount(few);
  await touch('touchStart', [at(0.5)]);
  for (const k of [0.4, 0.2, 0.02]) await touch('touchMove', [at(k)]);
  await touch('touchEnd', []);
  await expect.poll(() => page.locator('.node').count()).toBeLessThan(few);
  await tool('Undo');
  await expect(page.locator('.node')).toHaveCount(few);
});

test('every tool stays reachable at any zoom, and Fit always returns', async () => {
  await penDrag(wave());
  for (const name of ['Draw', 'Line', 'Adjust']) {
    await tool(name);
    await everyToolReachable();
  }
  await tool('Fit to screen');
  const fitted = await view();
  for (const [from, to, limit] of [[40, 300, 40], [300, 40, 0.1]]) {
    for (let i = 0; i < 6; i++) await pinch(mid, from, to);
    expect(await zoom()).toBeCloseTo(limit, 5);
    await everyToolReachable();
    await tool('Fit to screen');
    expect(await view()).toBe(fitted);
  }
});

test('a pinch that starts on a toolbar zooms nothing', async () => {
  const before = await view();
  const bar = await centreOf('#bottom');
  await pinch(bar, 40, 200);
  expect(await view()).toBe(before);
  await everyToolReachable();
});

test('rotating keeps the drawing, the view centre and the tools', async () => {
  await penDrag(wave());
  await pinch(mid, 60, 150);
  const original = await shape();
  const z = await zoom();
  const { width, height } = page.viewportSize()!;
  await page.setViewportSize({ width: height, height: width });
  expect(await zoom()).toBe(z);
  expect(await shape()).toBe(original);
  await everyToolReachable();
});
