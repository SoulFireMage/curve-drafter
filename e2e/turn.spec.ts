// Turning the page with two fingers, then drawing and editing on it.
import { expect, test } from '@playwright/test';
import { type P, centreOf, curves, mid, page, penDrag, pinch, settle, setUp, shape, tool, touch, view, wave, zoom } from './helpers';

test.beforeEach(setUp);

const angle = async () => Number(/rotate\((.*?)\)/.exec((await view())!)![1]);
/** Two fingers either side of the middle, twisted clockwise by this many degrees. */
async function turnPage(degrees: number, spread = 120, end = spread) {
  const at = (deg: number, r: number): P[] => {
    const a = (deg * Math.PI) / 180;
    return [[mid[0] - r * Math.cos(a), mid[1] - r * Math.sin(a)], [mid[0] + r * Math.cos(a), mid[1] + r * Math.sin(a)]];
  };
  await touch('touchStart', at(0, spread));
  const steps = Math.max(8, Math.ceil(Math.abs(degrees) / 4));
  for (let i = 1; i <= steps; i++) await touch('touchMove', at((degrees * i) / steps, spread + ((end - spread) * i) / steps));
  await touch('touchEnd', []);
  await settle();
}
const straighten = () => page.locator('#straighten');

test('two fingers turn the page, and Straighten or Fit puts it square', async ({}, info) => {
  await penDrag(wave());
  await turnPage(50, 100, 150);
  expect(await angle()).toBeCloseTo(40, 0); // the first 10 degrees are what it takes to start
  const zoomed = await zoom();
  await expect(straighten()).toHaveText('Straighten 40°');
  await page.screenshot({ path: info.outputPath('turned.png') });
  await straighten().click();
  await settle();
  expect(await angle()).toBe(0);
  expect(await zoom()).toBeCloseTo(zoomed, 3);
  await expect(straighten()).toBeHidden();
  await turnPage(-60);
  expect(await angle()).toBeCloseTo(-50, 0);
  await tool('Fit');
  await settle();
  expect(await angle()).toBe(0);
});

test('an ordinary pinch never tilts the page, and it settles square near a quarter turn', async () => {
  await turnPage(7, 80, 200);
  expect(await angle()).toBe(0);
  await pinch(mid, 80, 160);
  expect(await angle()).toBe(0);
  await turnPage(97);
  expect(await angle()).toBe(90);
});

test('sliding two fingers quickly never tilts the page', async () => {
  const at = (dx: number, dy: number): P[] => [[mid[0] - 50 + dx, mid[1] + dy], [mid[0] + 50 + dx, mid[1] + dy]];
  await touch('touchStart', at(0, 0));
  for (const [dx, dy] of [[0, 25], [0, 60], [10, 20], [30, -40], [0, -90]]) await touch('touchMove', at(dx, dy));
  await touch('touchEnd', []);
  expect(await angle()).toBe(0);
});

test('one finger circling the other turns the page', async () => {
  const at = (deg: number): P[] => [mid, [mid[0] + 150 * Math.cos((deg * Math.PI) / 180), mid[1] + 150 * Math.sin((deg * Math.PI) / 180)]];
  await touch('touchStart', at(0));
  for (let d = 4; d <= 60; d += 4) await touch('touchMove', at(d));
  await touch('touchEnd', []);
  expect(Math.abs((await angle()) - 50)).toBeLessThan(5);
});

/** Exact finger events, one inner list per screen refresh, in the order given. */
async function fingers(frames: ['pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', number, number, number][][]) {
  await page.evaluate(async ({ frames, x, y }) => {
    const svg = document.querySelector<SVGSVGElement>('#canvas')!;
    svg.setPointerCapture = () => {};
    for (const frame of frames) {
      for (const [type, pointerId, dx, dy] of frame) {
        svg.dispatchEvent(new PointerEvent(type, { pointerId, pointerType: 'touch', clientX: x + dx, clientY: y + dy, bubbles: true, cancelable: true }));
      }
      await new Promise((done) => requestAnimationFrame(done));
    }
  }, { frames, x: mid[0], y: mid[1] });
  await settle();
}
const down: Parameters<typeof fingers>[0][0] = [['pointerdown', 1, -50, 0], ['pointerdown', 2, 50, 0]];

test('fingers reported unevenly do not tilt the page', async () => {
  const [, x0, y0] = /translate\((\S+) (\S+)\)/.exec((await view())!)!.map(Number);
  await fingers([down, [['pointermove', 2, 50, 1]], [['pointermove', 1, -50, 31], ['pointermove', 2, 50, 31]], [['pointermove', 2, 50, 60], ['pointermove', 1, -50, 60]], [['pointermove', 1, -50, 100]], [['pointermove', 2, 50, 100]], [['pointermove', 1, -50, 60]], [['pointermove', 2, 50, 60]], [['pointerup', 1, -50, 60], ['pointerup', 2, 50, 60]]]);
  expect(await angle()).toBe(0);
  // The page went where the fingers did, and nowhere else.
  const [, x1, y1] = /translate\((\S+) (\S+)\)/.exec((await view())!)!.map(Number);
  expect([x1 - x0, y1 - y0]).toEqual([expect.closeTo(0, 3), expect.closeTo(60, 3)]);
});

test('a flick so fast that one finger seems to pass the other does not tilt the page', async () => {
  for (const order of [[1, 2], [2, 1]]) {
    const at = (type: 'pointermove' | 'pointerup', dx: number) => order.map((id) => [type, id, (id === 1 ? -50 : 50) + dx, 0] as [typeof type, number, number, number]);
    await fingers([down, at('pointermove', 150), at('pointermove', 0), at('pointermove', -130), at('pointerup', -130)]);
    expect(await angle()).toBe(0);
  }
});

test('a fast slide after more than half a turn keeps the angle, whichever finger is heard first', async () => {
  const results: number[] = [];
  for (const order of [[1, 2], [2, 1]]) {
    const at = (type: 'pointermove' | 'pointerup', deg: number, dx: number, dy: number) =>
      order.map((id) => {
        const a = ((deg + (id === 1 ? 180 : 0)) * Math.PI) / 180;
        return [type, id, 50 * Math.cos(a) + dx, 50 * Math.sin(a) + dy] as [typeof type, number, number, number];
      });
    const along = (220 * Math.PI) / 180;
    const [dx, dy] = [150 * Math.cos(along) - 10 * Math.sin(along), 150 * Math.sin(along) + 10 * Math.cos(along)];
    const turning = Array.from({ length: 22 }, (_, i) => at('pointermove', (i + 1) * 10, 0, 0));
    await fingers([down, ...turning, at('pointermove', 220, dx, dy), at('pointerup', 220, dx, dy)]);
    results.push(await angle());
    await tool('Fit');
  }
  expect(results).toEqual([expect.closeTo(-150, 1), expect.closeTo(-150, 1)]); // 220, less 10, is -150
});

test('the turning handle moves out from under a side panel', async () => {
  await penDrag(wave());
  await tool('Move');
  await turnPage(100);
  await tool('Page');
  await settle();
  const panel = (await page.locator('#page-panel').boundingBox())!;
  const [x] = await centreOf('.turner');
  expect(x).toBeLessThan(panel.x);
});

test('the turning handle moves out from under the update button when it appears', async () => {
  await penDrag(wave());
  await tool('Move');
  const place = async () => (await page.locator('#update').boundingBox())!;
  const show = (on: boolean) => page.locator('#update').evaluate((e, value) => e.style.setProperty('display', value, 'important'), on ? 'inline-flex' : 'none');
  await show(true);
  const u = await place();
  await show(false);
  // Drag the line until its turning handle is where the button will be.
  const t = await centreOf('.turner');
  const from = await centreOf('#frame');
  const by: P = [u.x + u.width / 2 - t[0], u.y + u.height / 2 - t[1]];
  await touch('touchStart', [from]);
  for (const k of [0.1, 0.5, 1]) await touch('touchMove', [[from[0] + by[0] * k, from[1] + by[1] * k]]);
  await touch('touchEnd', []);
  await show(true);
  await expect.poll(async () => {
    const [x, y] = await centreOf('.turner');
    return x > u.x && x < u.x + u.width && y > u.y && y < u.y + u.height;
  }).toBe(false);
});

test('a quick twist still counts when the fingers lift at once', async () => {
  await fingers([down, [['pointermove', 2, 50, 10], ['pointermove', 2, 50, 60], ['pointerup', 2, 50, 60], ['pointerup', 1, -50, 0]]]);
  expect(await angle()).toBeCloseTo((Math.atan2(60, 100) * 180) / Math.PI - 10, 1);
});

test('a twist Android calls off is put back, and stays back', async () => {
  await fingers([down, [['pointermove', 2, 50, 40]], [['pointercancel', 2, 50, 40]], [['pointerdown', 3, 50, 0]], [['pointermove', 3, 80, 0]], [['pointerup', 3, 80, 0], ['pointerup', 1, -50, 0]]]);
  expect(await angle()).toBe(0);
});

test('a new pair of fingers must twist afresh', async () => {
  await turnPage(40);
  const turned = await angle();
  expect(turned).toBeCloseTo(30, 0);
  // Lift one finger, put it down elsewhere, and twist only slightly. The browser's own simulation can't lift just one.
  await page.evaluate(([x, y]) => {
    const svg = document.querySelector<SVGSVGElement>('#canvas')!;
    svg.setPointerCapture = () => {};
    const send = (type: string, pointerId: number, clientX: number, clientY: number) =>
      svg.dispatchEvent(new PointerEvent(type, { pointerId, pointerType: 'touch', clientX, clientY, bubbles: true, cancelable: true }));
    send('pointerdown', 71, x - 100, y);
    send('pointerdown', 72, x + 100, y);
    for (const d of [10, 20, 30, 40, 50]) send('pointermove', 72, x + 100, y + d); // 14 degrees: turning
    send('pointerup', 72, x + 100, y + 50);
    send('pointerdown', 73, x - 100, y + 150);
    for (const d of [7, 14, 20]) send('pointermove', 73, x - 100 - d, y + 150); // under 8 degrees: not a turn
    send('pointerup', 73, x - 120, y + 150);
    send('pointerup', 71, x - 100, y);
  }, mid);
  await settle();
  // 14 degrees of twist by the first pair, less the 10 it takes to start. The second pair adds nothing.
  expect(await angle()).toBeCloseTo(turned + (Math.atan2(50, 200) * 180) / Math.PI - 10, 1);
});

test('drawing on a turned page puts the line under the pen', async () => {
  await turnPage(70);
  const points = wave();
  await penDrag(points);
  await expect(curves()).toHaveCount(1);
  await settle();
  const box = (await curves().first().boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - mid[0])).toBeLessThan(12);
  expect(box.width).toBeGreaterThan(360);
  expect(box.width).toBeLessThan(430);
});

test('nodes and picked lines follow the pen on a turned page', async () => {
  await penDrag(wave());
  await turnPage(100);
  await tool('Adjust');
  const node = await centreOf('.node');
  const to: P = [node[0] + 60, node[1] + 40];
  await penDrag([node, [node[0] + 20, node[1] + 10], to, to]);
  const after = await centreOf('.node');
  expect(Math.hypot(after[0] - to[0], after[1] - to[1])).toBeLessThan(6.5); // a drag starts once the pen has gone 6

  await tool('Move');
  const from = await centreOf('#frame');
  const before = await shape();
  await penDrag([from, [from[0] + 30, from[1]], [from[0] + 90, from[1] + 20], [from[0] + 90, from[1] + 20]]);
  const now = await centreOf('#frame');
  expect(Math.hypot(now[0] - from[0] - 90, now[1] - from[1] - 20)).toBeLessThan(6.5); // a drag starts once the pen has gone 6
  expect(await shape()).not.toBe(before);
});

test('a palm that twists the page just before the pen lands is undone', async () => {
  const before = await view();
  const at = (deg: number): P[] => {
    const a = (deg * Math.PI) / 180;
    return [[mid[0] - 90 * Math.cos(a), mid[1] - 90 * Math.sin(a)], [mid[0] + 90 * Math.cos(a), mid[1] + 90 * Math.sin(a)]];
  };
  await touch('touchStart', at(0));
  for (const d of [8, 16, 24]) await touch('touchMove', at(d));
  await penDrag(wave());
  await touch('touchEnd', []);
  expect(await view()).toBe(before);
});
