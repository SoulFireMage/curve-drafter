import { describe, expect, it } from 'vitest';
import { App } from '../src/app';
import { fitView, pinchView, resizeView, toDoc, toScreen } from '../src/view';

const stroke = (y: number) => Array.from({ length: 100 }, (_, i) => ({ x: i * 4, y: y + 60 * Math.sin(i / 14) }));

describe('undo', () => {
  it('returns to the start after 20 varied edits, and forward again', () => {
    const app = new App(() => {});
    const start = app.state.drawing;
    for (let i = 0; i < 5; i++) {
      app.addStroke(stroke(i * 50), 1);
      app.previewDetail(70);
      app.previewDetail(80 + i); // still one step
      app.finish();
      app.previewNodeMove(1, { x: 1, y: 1 });
      app.previewNodeMove(1, { x: 9, y: 4 }); // still one step
      app.finish();
      app.previewHandleMove(1, 'hOut', { x: 7, y: -7 });
      app.finish();
    }
    const end = app.state.drawing;
    for (let i = 0; i < 20; i++) app.undo();
    expect(app.state.drawing).toEqual(start);
    expect(app.canUndo).toBe(false);
    for (let i = 0; i < 20; i++) app.redo();
    expect(app.state.drawing).toEqual(end);
    expect(app.canRedo).toBe(false);
  });
  it('leaves no trace of a cancelled drag', () => {
    const app = new App(() => {});
    app.addStroke(stroke(0), 1);
    const before = app.state;
    app.previewNodeMove(0, { x: 50, y: 50 });
    app.cancel();
    expect(app.state).toBe(before);
  });
});

describe('Detail', () => {
  it('refits a new curve, but not one that has been edited', () => {
    const app = new App(() => {});
    app.addStroke(stroke(0), 1);
    const few = app.curve!.nodes.length;
    app.previewDetail(100);
    app.finish();
    expect(app.curve!.nodes.length).toBeGreaterThan(few);
    app.previewNodeMove(0, { x: 1, y: 0 });
    app.finish();
    const edited = app.curve;
    app.previewDetail(0);
    expect(app.curve).toBe(edited);
    app.undo();
    app.previewDetail(50); // the edit is gone, so it refits again
    expect(app.curve!.nodes.length).toBe(few);
  });
});

describe('view', () => {
  const v = { x: 30, y: -10, scale: 1.5 };
  it('keeps what is under each finger under it while pinching', () => {
    const [a0, b0, a1, b1] = [{ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 80, y: 150 }, { x: 330, y: 150 }];
    const w = pinchView(v, a0, b0, a1, b1);
    expect(w.scale).toBeCloseTo(3.75);
    expect(toScreen(w, toDoc(v, a0)).x).toBeCloseTo(a1.x);
    expect(toScreen(w, toDoc(v, b0)).x).toBeCloseTo(b1.x);
  });
  it('fits even a huge page, and zooms on from there without a jump', () => {
    const f = fitView({ x0: 0, y0: 0, x1: 20000, y1: 20000 }, { w: 800, h: 900 });
    expect(20000 * f.scale).toBeLessThan(800);
    const [a, b] = [{ x: 100, y: 100 }, { x: 200, y: 100 }];
    expect(pinchView(f, a, b, a, { x: 202, y: 100 }).scale / f.scale).toBeCloseTo(1.02);
    expect(pinchView(f, a, b, a, { x: 150, y: 100 }).scale).toBe(f.scale);
    const wider = pinchView(f, a, b, a, { x: 260, y: 100 });
    expect(pinchView(wider, a, { x: 260, y: 100 }, a, b).scale).toBeCloseTo(f.scale); // and back again
  });
  it('fits the page and keeps the centre on rotation', () => {
    const f = fitView({ x0: 0, y0: 0, x1: 1600, y1: 1000 }, { w: 800, h: 900 });
    expect(toScreen(f, { x: 800, y: 500 })).toEqual({ x: 400, y: 450 });
    const r = resizeView(v, { w: 800, h: 1000 }, { w: 1280, h: 500 });
    expect(toDoc(r, { x: 640, y: 250 })).toEqual(toDoc(v, { x: 400, y: 500 }));
  });
});
