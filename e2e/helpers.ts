// Drives the built app with real pen and touch events through the browser's input pipeline.
// It cannot judge pen feel; that is what the tablet is for.
import { type CDPSession, type Page, expect } from '@playwright/test';

export type P = [number, number];
export let cdp: CDPSession;
export let page: Page;
export let mid: P;

/** Each spec file runs this before every test. */
export const setUp = async ({ page: p }: { page: Page }) => {
  page = p;
  cdp = await page.context().newCDPSession(page);
  await page.goto('./');
  await ready();
  const b = (await page.locator('#canvas').boundingBox())!;
  mid = [b.x + b.width / 2, b.y + b.height / 2];
};

export const ready = () => expect(page.locator('html[data-ready] #world')).toHaveAttribute('transform', /scale/);

export const pen = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', [x, y]: P) =>
  cdp.send('Input.dispatchMouseEvent', {
    type, x, y, pointerType: 'pen', button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
  });
export const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', points: P[]) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });

export async function penDrag(points: P[]) {
  await pen('mousePressed', points[0]);
  for (const p of points.slice(1)) await pen('mouseMoved', p);
  await pen('mouseReleased', points[points.length - 1]);
}
export async function pinch(centre: P, from: number, to: number) {
  const at = (r: number): P[] => [[centre[0] - r, centre[1]], [centre[0] + r, centre[1]]];
  await touch('touchStart', at(from));
  for (let i = 1; i <= 6; i++) await touch('touchMove', at(from + ((to - from) * i) / 6));
  await touch('touchEnd', []);
}
export const settle = () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
export const view = async () => (await settle(), page.locator('#world').getAttribute('transform'));
export const zoom = async () => Number(/scale\((.*)\)/.exec((await view())!)![1]);
export const curves = () => page.locator('#curves path');
export const shape = async () => (await settle(), curves().first().getAttribute('d'));
export const wave = (dy = 0): P[] => Array.from({ length: 41 }, (_, i) => [mid[0] - 200 + i * 10, mid[1] + dy + 70 * Math.sin(i / 6)]);
export const tool = (name: string) => page.getByRole('button', { name, exact: true }).click();
export const centreOf = async (selector: string): Promise<P> => {
  await settle();
  const b = (await page.locator(selector).first().boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2];
};

export async function everyToolReachable() {
  await settle();
  const bad = await page.evaluate(() => {
    const vv = window.visualViewport!;
    const out: string[] = [];
    if (vv.scale !== 1) out.push(`page zoomed to ${vv.scale}`);
    for (const el of document.querySelectorAll<HTMLElement>('.bar button, #track')) {
      if (!el.offsetParent) continue; // belongs to another tool
      const r = el.getBoundingClientRect();
      const inside = r.left >= 0 && r.top >= 0 && r.right <= vv.width + 0.5 && r.bottom <= vv.height + 0.5;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!inside || !(hit === el || el.contains(hit)) || r.height < 44 || r.width < 44) out.push(el.id || el.textContent!);
    }
    return out;
  });
  expect(bad).toEqual([]);
}

