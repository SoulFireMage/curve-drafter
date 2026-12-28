import { describe, expect, it } from 'vitest';
import { App } from '../src/app';
import { frameOf, inFrame } from '../src/frame';
import { boxAround } from '../src/affine';
import { type Vec, dist } from '../src/vec';
import { type View, fitView, pinchView, resizeView, screenMatrix, settleAngle, toDoc, toDocBy, toScreen, twist, zoomView } from '../src/view';

const close = (a: Vec, b: Vec) => expect(dist(a, b)).toBeLessThan(1e-6);
const v: View = { x: 120, y: -40, scale: 2.5, angle: 35 };
const p = { x: 210, y: 95 };

describe('a turned page', () => {
  it('maps to the screen and back', () => {
    close(toDoc(v, toScreen(v, p)), p);
    const by = { x: 13, y: -7 };
    const start = toScreen(v, p);
    const moved = toDoc(v, { x: start.x + by.x, y: start.y + by.y });
    close({ x: moved.x - p.x, y: moved.y - p.y }, toDocBy(v, by));
    close(toScreen({ x: 0, y: 0, scale: 1, angle: 90 }, { x: 1, y: 0 }), { x: 0, y: 1 }); // clockwise
  });
  it('turns and zooms about the fingers', () => {
    const at = { x: 300, y: 200 };
    const next = zoomView(v, at, { x: 320, y: 190 }, 1.5, -80);
    close(toDoc(next, { x: 320, y: 190 }), toDoc(v, at));
    expect(next.angle).toBe(-80);
    expect(zoomView(v, at, at, 2).angle).toBe(35);
  });
  it('follows both fingers exactly when the angle is theirs', () => {
    const [a0, b0, a1, b1] = [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 150, y: 80 }, { x: 260, y: 290 }];
    const next = pinchView(v, a0, b0, a1, b1, v.angle! + twist(a0, b0, a1, b1));
    close(toDoc(next, a1), toDoc(v, a0));
    close(toDoc(next, b1), toDoc(v, b0));
  });
  it('keeps the middle in the middle when the tablet turns, and Fit straightens it', () => {
    const next = resizeView(v, { w: 800, h: 600 }, { w: 600, h: 900 });
    close(toDoc(next, { x: 300, y: 450 }), toDoc(v, { x: 400, y: 300 }));
    expect(fitView({ x0: 0, y0: 0, x1: 10, y1: 10 }, { w: 100, h: 100 }).angle ?? 0).toBe(0);
  });
  it('settles square, and never counts a half turn the wrong way', () => {
    expect(settleAngle(4)).toBeCloseTo(0);
    expect(settleAngle(-87)).toBe(-90);
    expect(settleAngle(20)).toBe(20);
    expect(settleAngle(200)).toBe(-160);
    const at = (deg: number) => ({ x: Math.cos((deg * Math.PI) / 180), y: Math.sin((deg * Math.PI) / 180) });
    expect(twist({ x: 0, y: 0 }, at(179), { x: 0, y: 0 }, at(-179))).toBeCloseTo(2);
  });
});

describe('moving things on a turned page', () => {
  const size = { w: 800, h: 600 };
  const picked = () => {
    const app = new App(() => {});
    app.addLine({ x: 100, y: 100 }, { x: 300, y: 200 }, 1);
    app.setTool('move');
    app.pickAll();
    if (!app.pickedCurves.length) app.pickAll();
    return app;
  };
  it('the frame turns with the page and still surrounds the line', () => {
    const app = picked();
    for (const angle of [0, 30, 90, -135, 180]) {
      const view = zoomView({ x: 0, y: 0, scale: 1 }, { x: 200, y: 150 }, { x: 400, y: 300 }, 1, angle);
      const f = frameOf(app, view, size)!;
      expect(f.corners).toHaveLength(4);
      for (const q of [{ x: 100, y: 100 }, { x: 300, y: 200 }, { x: 110, y: 195 }]) expect(inFrame(f, toScreen(view, q))).toBe(true);
      expect(inFrame(f, toScreen(view, { x: 60, y: 150 }))).toBe(false);
      expect(f.turner.x).toBeGreaterThanOrEqual(24);
      expect(f.turner.y).toBeGreaterThanOrEqual(24);
    }
  });
  it('the turning handle stays within reach when zoomed in close', () => {
    const app = picked();
    for (const angle of [0, 45, 90, 180, -60]) {
      const view = zoomView({ x: 0, y: 0, scale: 1 }, { x: 200, y: 150 }, { x: 400, y: 300 }, 20, angle);
      const { turner } = frameOf(app, view, size)!;
      expect(turner.x).toBeGreaterThan(23.9);
      expect(turner.x).toBeLessThan(776.1);
      expect(turner.y).toBeGreaterThan(23.9);
      expect(turner.y).toBeLessThan(576.1);
    }
  });
  it('the turning handle keeps clear of buttons over the drawing', () => {
    const app = picked();
    const view = zoomView({ x: 0, y: 0, scale: 1 }, { x: 200, y: 150 }, { x: 200, y: 56 }, 0.1, -90);
    const button = { x0: 8, y0: 32, x1: 160, y1: 80 };
    expect(frameOf(app, view, size)!.turner.x).toBeLessThan(160);
    expect(frameOf(app, view, { ...size, covered: [button] })!.turner.x).toBeGreaterThan(200);
  });
  it('the turning handle fits between toolbars when both ends are off screen', () => {
    const app = picked();
    const covered = [{ x0: 0, y0: 0, x1: 800, y1: 69 }, { x0: 0, y0: 471, x1: 800, y1: 600 }];
    for (const angle of [0, 15, -40, 180]) {
      const view = zoomView({ x: 0, y: 0, scale: 1 }, { x: 200, y: 150 }, { x: 400, y: 300 }, 12, angle);
      const { turner } = frameOf(app, view, { ...size, covered })!;
      expect(turner.y).toBeGreaterThan(69);
      expect(turner.y).toBeLessThan(471);
    }
  });
  it('in a corner of the screen, the turning handle leaves the middle of the frame free to drag', () => {
    const app = picked();
    const view = zoomView({ x: 0, y: 0, scale: 1 }, { x: 200, y: 150 }, { x: 740, y: 540 }, 0.1, 45);
    const f = frameOf(app, view, size)!;
    expect(dist(f.turner, toScreen(view, { x: 200, y: 150 }))).toBeGreaterThan(40);
    expect(Math.max(f.turner.x - 776, f.turner.y - 576)).toBeLessThan(0.1);
  });
  it('the turning handle uses another part of the frame when its middle is under a panel', () => {
    const app = new App(() => {});
    app.addLine({ x: 350, y: 200 }, { x: 950, y: 400 }, 1);
    app.setTool('move');
    if (!app.pickedCurves.length) app.pickAll();
    const panel = { x0: 460, y0: 0, x1: 800, y1: 600 };
    const { turner, corners } = frameOf(app, { x: 0, y: 0, scale: 1 }, { ...size, covered: [panel] })!;
    expect(turner.x).toBeGreaterThan(24);
    expect(turner.x).toBeLessThan(460);
    for (const c of corners) expect(dist(turner, c)).toBeGreaterThan(40);
  });
  it('a box picks what is inside it as seen on screen', () => {
    const app = picked();
    app.pick([]);
    const view: View = { x: 400, y: 100, scale: 1, angle: 45 };
    const ends = [{ x: 100, y: 100 }, { x: 300, y: 200 }].map((q) => toScreen(view, q));
    const box = boxAround(ends);
    app.pickInside({ x0: box.x0 + 5, y0: box.y0 - 5, x1: box.x1 + 5, y1: box.y1 + 5 }, screenMatrix(view));
    expect(app.pickedCurves).toHaveLength(0);
    app.pickInside({ x0: box.x0 - 5, y0: box.y0 - 5, x1: box.x1 + 5, y1: box.y1 + 5 }, screenMatrix(view));
    expect(app.pickedCurves).toHaveLength(1);
  });
});
