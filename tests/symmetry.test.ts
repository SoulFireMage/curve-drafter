import { describe, expect, it } from 'vitest';
import { apply, flipAcross, footOn, reflection, rotate } from '../src/affine';
import { App } from '../src/app';
import { nearestOn, pointAt } from '../src/bezier';
import { addNode, outlines, settle } from '../src/edit';
import { exportBox, toSvg } from '../src/export';
import { type Curve, curveBox, otherSide, segments, transformCurve } from '../src/model';
import { openProject, saveProject } from '../src/project';
import { type Vec, dist, sub, unit } from '../src/vec';

const near = (a: Vec, b: Vec, slack = 1e-6) => expect(dist(a, b)).toBeLessThan(slack);
const samples = (c: Curve) => segments(c).flatMap((s) => Array.from({ length: 21 }, (_, i) => pointAt(s, i / 20)));
const gap = (p: Vec, c: Curve) => Math.min(...segments(c).map((s) => nearestOn(p, s).d));

/** Symmetry on, about the middle of the page. */
function symmetrical(): { app: App; mid: number } {
  const app = new App(() => {});
  app.setSymmetry({ on: true });
  return { app, mid: app.state.drawing.width / 2 };
}
/** The right half of an ellipse, top to bottom, starting and ending `off` from the centre line. */
const half = (mid: number, off = 0) =>
  Array.from({ length: 101 }, (_, i) => ({
    x: mid + off + 200 * Math.sin((i / 100) * Math.PI),
    y: 500 - 150 * Math.cos((i / 100) * Math.PI),
  }));
/** The lines that symmetry stands for must trace exactly what is shown. */
function sameShape(c: Curve) {
  const parts = outlines(c);
  for (const side of [c, otherSide(c)!]) {
    for (const p of samples(side)) expect(Math.min(...parts.map((o) => gap(p, o)))).toBeLessThan(0.01);
  }
}

describe('drawing with symmetry', () => {
  it('reflects in any centre line', () => {
    near(apply(reflection([{ x: 5, y: 0 }, { x: 5, y: 9 }]), { x: 1, y: 7 }), { x: 9, y: 7 });
    near(apply(reflection([{ x: 0, y: 0 }, { x: 3, y: 3 }]), { x: 1, y: 7 }), { x: 7, y: 1 });
    near(footOn([{ x: 0, y: 0 }, { x: 3, y: 3 }], { x: 0, y: 4 }), { x: 2, y: 2 });
  });
  it('links new lines only while it is on, and never links a line drawn along the centre', () => {
    const { app, mid } = symmetrical();
    app.addLine({ x: mid + 50, y: 100 }, { x: mid + 90, y: 200 }, 1);
    expect(app.curve!.mirror).not.toBeNull();
    app.addLine({ x: mid + 3, y: 100 }, { x: mid - 3, y: 900 }, 1);
    expect(app.curve!.mirror).toBeNull();
    app.setSymmetry({ on: false });
    app.addLine({ x: mid + 50, y: 100 }, { x: mid + 90, y: 200 }, 1);
    expect(app.curve!.mirror).toBeNull();
  });
  it('makes ends near the centre line meet it, flowing straight across', () => {
    const { app, mid } = symmetrical();
    app.addStroke(half(mid, 6), 1);
    const { nodes } = app.curve!;
    const end = nodes[nodes.length - 1];
    expect(nodes[0].p.x).toBeCloseTo(mid);
    expect(end.p.x).toBeCloseTo(mid);
    expect(nodes[0].hOut.y).toBeCloseTo(nodes[0].p.y);
    expect(end.hIn.y).toBeCloseTo(end.p.y);
  });
  it('keeps a pointed nose pointed, until told to be round', () => {
    const { app, mid } = symmetrical();
    app.addLine({ x: mid, y: 100 }, { x: mid + 200, y: 500 }, 1);
    const at = app.curve!.nodes.findIndex((n) => Math.abs(n.p.x - mid) < 1e-6);
    expect(app.curve!.nodes[at].type).toBe('vector');
    app.setTool('adjust');
    app.select(app.curveId, at);
    app.setNodeType('aligned');
    const n = app.curve!.nodes[at];
    expect((at === 0 ? n.hOut : n.hIn).y).toBeCloseTo(n.p.y);
  });
  it('leaves ends that are not near the centre line alone', () => {
    const { app, mid } = symmetrical();
    app.addStroke(half(mid, 40), 1);
    expect(app.curve!.nodes[0].p.x).toBeGreaterThan(mid + 30);
    expect(outlines(app.curve!)).toHaveLength(2);
  });
  it('taps, boxes and added nodes work on either side', () => {
    const { app, mid } = symmetrical();
    app.addStroke(half(mid), 1);
    const far = { x: mid - 200, y: 500 };
    expect(app.curveNear(far, 5)).toBe(app.curveId);
    const box = curveBox(app.curve!);
    expect(box.x0 + box.x1).toBeCloseTo(2 * mid);
    app.setTool('adjust');
    const before = app.curve!.nodes.length;
    app.addNodeAt(far);
    expect(app.curve!.nodes).toHaveLength(before + 1);
    near(app.curve!.nodes[app.state.node!].p, { x: mid + 200, y: 500 }, 3);
  });
});

describe('separating and exporting', () => {
  it('gives one closed outline when both ends meet the centre line', () => {
    const { app, mid } = symmetrical();
    app.addStroke(half(mid), 1);
    const [o, ...rest] = outlines(app.curve!);
    expect(rest).toEqual([]);
    expect(o.closed).toBe(true);
    sameShape(app.curve!);
  });
  it('gives one open line when only one end meets it, whichever end that is', () => {
    const { app, mid } = symmetrical();
    const pts = half(mid).slice(0, 60);
    for (const stroke of [pts, [...pts].reverse()]) {
      app.addStroke(stroke, 1);
      const parts = outlines(app.curve!);
      expect(parts).toHaveLength(1);
      expect(parts[0].closed).toBe(false);
      sameShape(app.curve!);
    }
  });
  it('separates into lines that no longer affect each other, in one undo step', () => {
    const { app, mid } = symmetrical();
    app.addStroke(half(mid, 60), 1);
    app.setTool('move');
    const before = app.state.drawing;
    app.unlink();
    const { curves } = app.state.drawing;
    expect(curves).toHaveLength(2);
    expect(new Set(curves.map((c) => c.id)).size).toBe(2);
    expect(curves.every((c) => c.mirror === null)).toBe(true);
    app.undo();
    expect(app.state.drawing).toEqual(before);
  });
  it('links an ordinary line afterwards', () => {
    const app = new App(() => {});
    app.addLine({ x: 100, y: 100 }, { x: 200, y: 300 }, 1);
    app.setTool('move');
    app.link(1);
    expect(app.curve!.mirror).not.toBeNull();
  });
  it('exports both sides', () => {
    const { app, mid } = symmetrical();
    app.addStroke(half(mid, 60), 1);
    const box = exportBox(app.state.drawing, 'drawing')!;
    expect(box.x0 + box.x1).toBeCloseTo(2 * mid);
    const svg = toSvg(app.state.drawing, 'drawing');
    expect(svg.match(/<path /g)).toHaveLength(2);
    const ids = [...svg.matchAll(/<path id="([^"]*)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(2);
  });
  it('is kept in files, and files from before it still open', () => {
    const { app, mid } = symmetrical();
    app.addStroke(half(mid), 1);
    const text = saveProject(app.state.drawing);
    expect(openProject(text)).toEqual(app.state.drawing);
    const old = JSON.parse(text);
    delete old.drawing.symmetry;
    delete old.drawing.curves[0].mirror;
    const opened = openProject(JSON.stringify(old));
    expect(opened.symmetry.on).toBe(false);
    expect(opened.curves[0].mirror).toBeNull();
  });
  it('turns with its centre line, so the sides still match', () => {
    const { app, mid } = symmetrical();
    app.addStroke(half(mid), 1);
    const m = rotate(30, { x: 0, y: 0 });
    const turned = transformCurve(app.curve!, m);
    otherSide(turned)!.nodes.forEach((n, i) => near(n.p, apply(m, otherSide(app.curve!)!.nodes[i].p)));
  });
});

describe('joining symmetrical lines', () => {
  it('works even when they were drawn on opposite sides', () => {
    const { app, mid } = symmetrical();
    app.addLine({ x: mid + 50, y: 100 }, { x: mid + 100, y: 200 }, 1);
    app.addLine({ x: mid - 100, y: 200 }, { x: mid - 60, y: 300 }, 1);
    app.setTool('move');
    app.pickAll();
    expect(app.canJoin).toBe(true);
    app.join(5);
    expect(app.state.drawing.curves).toHaveLength(1);
    expect(app.curve!.nodes).toHaveLength(3);
    const xs = app.curve!.nodes.map((n) => Math.sign(n.p.x - mid));
    expect(new Set(xs).size).toBe(1);
  });
  it('is not offered between a symmetrical line and an ordinary one', () => {
    const { app, mid } = symmetrical();
    app.addLine({ x: mid + 50, y: 100 }, { x: mid + 100, y: 200 }, 1);
    app.setSymmetry({ on: false });
    app.addLine({ x: mid + 100, y: 200 }, { x: mid + 60, y: 300 }, 1);
    app.setTool('move');
    app.pickAll();
    expect(app.canJoin).toBe(false);
  });
});

it('a bend that doubles straight back does not flip when mirrored or reversed', () => {
  const app = new App(() => {});
  app.addLine({ x: 100, y: 100 }, { x: 300, y: 100 }, 1);
  let c = addNode(app.curve!, { x: 200, y: 100 }).curve;
  c = { ...c, nodes: c.nodes.map((n, i) => (i === 1 ? { ...n, type: 'auto' as const } : i === 2 ? { ...n, p: { x: 100, y: 100 } } : n)) };
  c = settle(c, 1);
  const flipped = transformCurve(c, flipAcross('y', 0));
  near(settle(flipped, 1).nodes[1].hOut, flipped.nodes[1].hOut);
  const back = { ...c, nodes: [...c.nodes].reverse().map((n) => ({ ...n, hIn: n.hOut, hOut: n.hIn })) };
  near(settle(back, 1).nodes[1].hOut, back.nodes[1].hOut);
  expect(dist(unit(sub(c.nodes[1].hOut, c.nodes[1].p)), { x: 0, y: 0 })).toBeCloseTo(1);
});

describe('where the two sides meet', () => {
  const arc = (mid: number) =>
    Array.from({ length: 101 }, (_, i) => ({ x: mid + 150 * Math.sin((i / 100) * Math.PI), y: 500 - 150 * Math.cos((i / 100) * Math.PI) }));

  it('an arc that starts and ends exactly on the centre line keeps its other side', () => {
    const { app, mid } = symmetrical();
    app.addStroke(arc(mid), 1);
    expect(app.curve!.mirror).not.toBeNull();
    expect(curveBox(app.curve!).x0).toBeLessThan(mid - 140);
  });
  it('a short tick beside the centre line meets it with its nearer end only', () => {
    const { app, mid } = symmetrical();
    app.addLine({ x: mid + 2, y: 100 }, { x: mid + 10, y: 100 }, 1);
    app.addStroke(Array.from({ length: 9 }, (_, i) => ({ x: mid + 10 - i, y: 200 })), 1);
    expect(app.state.drawing.curves).toHaveLength(2);
    for (const c of app.state.drawing.curves) {
      const xs = c.nodes.map((n) => n.p.x - mid).sort((a, b) => a - b);
      expect(xs[0]).toBeCloseTo(0);
      expect(xs[xs.length - 1]).toBeGreaterThan(6);
    }
  });
  it('an unsteady tick is not flattened, but a line drawn beside the centre line does land on it', () => {
    const { app, mid } = symmetrical();
    app.addLine({ x: mid + 2, y: 100 }, { x: mid + 10, y: 101 }, 1);
    expect(Math.max(...app.curve!.nodes.map((n) => n.p.x - mid))).toBeCloseTo(10);
    app.addStroke(Array.from({ length: 9 }, (_, i) => ({ x: mid + 10 - i, y: 200 + i / 8 })), 1);
    expect(Math.max(...app.curve!.nodes.map((n) => n.p.x - mid))).toBeGreaterThan(6);
    app.addStroke(Array.from({ length: 21 }, (_, i) => ({ x: mid + 5, y: 300 + i * 10 })), 1);
    expect(app.curve!.mirror).toBeNull();
    app.curve!.nodes.forEach((n) => expect(n.p.x).toBeCloseTo(mid));
  });
  it('linking a line just beside the centre line keeps both sides apart', () => {
    const app = new App(() => {});
    const mid = app.state.drawing.width / 2;
    app.addLine({ x: mid + 10, y: 100 }, { x: mid + 10, y: 300 }, 1);
    app.setTool('move');
    app.link(1);
    expect(app.curve!.mirror).not.toBeNull();
    app.unlink();
    expect(app.state.drawing.curves.map((c) => Math.round(c.nodes[0].p.x - mid)).sort((a, b) => a - b)).toEqual([-10, 10]);
  });
  it('the two sides stay joined when the grid does not line up with the centre line', () => {
    const { app } = symmetrical();
    app.setSymmetry({ at: 825 });
    app.setGrid({ size: 50, snap: true });
    app.addLine({ x: 827, y: 104 }, { x: 1000, y: 300 }, 1);
    const at = app.curve!.nodes.findIndex((n) => n.p.x < 900);
    near(app.curve!.nodes[at].p, { x: 825, y: 100 });
    app.setTool('adjust');
    app.select(app.curveId, at);
    app.previewNodeMove(at, { x: 3, y: 60 }, 1);
    app.finish();
    near(app.curve!.nodes[at].p, { x: 825, y: 150 });
  });
  it('Detail keeps a line drawn beside the centre line on it', () => {
    const { app, mid } = symmetrical();
    app.addStroke(Array.from({ length: 21 }, (_, i) => ({ x: mid + 5, y: 300 + i * 10 })), 1);
    app.previewDetail(90);
    app.finish();
    app.curve!.nodes.forEach((n) => expect(n.p.x).toBeCloseTo(mid));
  });
  it('dragging the far end of a line up to its other end does not squash it to a dot', () => {
    const { app, mid } = symmetrical();
    app.addLine({ x: mid, y: 100 }, { x: mid + 50, y: 100 }, 1);
    app.setTool('adjust');
    const i = app.curve!.nodes.findIndex((n) => n.p.x > mid + 1);
    app.select(app.curveId, i);
    app.previewNodeMove(i, { x: -40, y: 0 }, 1);
    app.finish();
    near(app.curve!.nodes[i].p, { x: mid + 10, y: 100 });
  });
  it('the shared node cannot be deleted from under both sides', () => {
    const { app, mid } = symmetrical();
    app.addLine({ x: mid, y: 100 }, { x: mid + 200, y: 500 }, 1);
    app.setTool('adjust');
    app.select(app.curveId, app.curve!.nodes.findIndex((n) => Math.abs(n.p.x - mid) < 1e-6));
    const before = app.state.drawing;
    app.deleteNode();
    expect(app.state.drawing).toBe(before);
  });
  it('Join uses only ends that are free', () => {
    const { app, mid } = symmetrical();
    app.addStroke(arc(mid), 1);
    app.addStroke(arc(mid).map((p) => ({ x: p.x, y: p.y + 400 })), 1);
    app.setTool('move');
    app.pickAll();
    expect(app.canJoin).toBe(false);

    const { app: b, mid: m } = symmetrical();
    b.addLine({ x: m, y: 100 }, { x: m + 200, y: 200 }, 1);
    b.addLine({ x: m + 30, y: 110 }, { x: m, y: 600 }, 1);
    b.setTool('move');
    b.pickAll();
    b.join(5);
    expect(b.state.drawing.curves).toHaveLength(1);
    const c = b.curve!;
    expect(c.closed).toBe(false);
    expect(c.nodes.map((n) => Math.round(n.p.x - m)).filter((x) => x === 0)).toHaveLength(2);
    expect(Math.round(c.nodes[0].p.x - m)).toBe(0);
    expect(Math.round(c.nodes[c.nodes.length - 1].p.x - m)).toBe(0);
  });
  it('linking an existing slanted line makes a corner that Round can smooth', () => {
    const app = new App(() => {});
    const mid = app.state.drawing.width / 2;
    app.addStroke(Array.from({ length: 101 }, (_, i) => ({ x: mid + i * 2, y: 100 + i * 2 + 20 * Math.sin(i / 20) })), 1);
    app.setTool('move');
    app.link(1);
    expect(app.curve!.nodes[0].type).toBe('free');
    app.setTool('adjust');
    app.select(app.curveId, 0);
    app.setNodeType('aligned');
    expect(app.curve!.nodes[0].hOut.y).toBeCloseTo(app.curve!.nodes[0].p.y);
  });
  it('snaps the side being dragged, even when the centre line is off the grid', () => {
    const { app } = symmetrical();
    app.setSymmetry({ at: 830 });
    app.setGrid({ size: 50 });
    app.addLine({ x: 1000, y: 100 }, { x: 1100, y: 300 }, 1);
    app.setGrid({ snap: true });
    app.setTool('adjust');
    app.select(app.curveId, 0);
    app.previewNodeMove(0, { x: -20, y: 0 }, 1, reflection(app.curve!.mirror!));
    app.finish();
    expect(otherSide(app.curve!)!.nodes[0].p.x).toBeCloseTo(650);
  });
  it('can be shrunk over and over and still be opened', () => {
    const { app, mid } = symmetrical();
    app.addStroke(arc(mid), 1);
    let c = app.curve!;
    for (let i = 0; i < 6; i++) c = transformCurve(c, { a: 0.02, b: 0, c: 0, d: 0.02, e: 0, f: 0 });
    expect(() => openProject(saveProject({ ...app.state.drawing, curves: [c] }))).not.toThrow();
  });
  it('only files with linked sides need the newer version', () => {
    const { app, mid } = symmetrical();
    expect(JSON.parse(saveProject(app.state.drawing)).version).toBe(1);
    app.addStroke(arc(mid), 1);
    expect(JSON.parse(saveProject(app.state.drawing)).version).toBe(2);
  });
});

describe('auto-thin', () => {
  const start = (width = 6) => {
    const app = new App(() => {});
    app.setStyle({ strokeWidth: width }, 1);
    app.setThin(true, 1);
    return app;
  };
  const draw = (app: App, zoom: number, y = 100) => app.addLine({ x: 100, y }, { x: 300, y }, 1 / zoom);

  it('thins with the zoom, through the offered widths, down to 0.1', () => {
    const app = start();
    const widths = [1, 1.5, 2, 3, 4, 6, 12, 30, 1000].map((z) => app.penStyle(z).strokeWidth);
    expect(widths).toEqual([6, 4, 3, 2, 1.5, 1, 0.5, 0.2, 0.1]);
  });
  it('never changes lines already drawn', () => {
    const app = start();
    draw(app, 1);
    draw(app, 3, 200);
    expect(app.state.drawing.curves.map((c) => c.strokeWidth)).toEqual([6, 2]);
  });
  it('choosing a width sets it for this zoom, and leaves lines drawn at another zoom alone', () => {
    const app = start();
    draw(app, 1);
    app.setStyle({ strokeWidth: 3 }, 3);
    expect(app.state.drawing.curves[0].strokeWidth).toBe(6);
    expect(app.penStyle(3).strokeWidth).toBe(3);
    expect(app.penStyle(1).strokeWidth).toBe(8); // 9 is not offered
    for (const w of [4, 6, 8]) app.setStyle({ strokeWidth: w }, 3); // stepping through 6 must not catch hold of it
    expect(app.state.drawing.curves[0].strokeWidth).toBe(6);
  });
  it('the newest line still follows Width after being restyled in Adjust', () => {
    const app = new App(() => {});
    draw(app, 1);
    app.setTool('adjust');
    app.setStyle({ strokeWidth: 8 }, 1);
    app.setTool('draw');
    app.setStyle({ strokeWidth: 4 }, 1);
    expect(app.state.drawing.curves[0].strokeWidth).toBe(4);
  });
  it('leaves the newest line alone when Auto-thin came on after it was drawn', () => {
    const app = new App(() => {});
    app.setStyle({ strokeWidth: 3 }, 1);
    draw(app, 1);
    app.setThin(true, 3);
    expect(app.penStyle(1).strokeWidth).toBe(8);
    app.setStyle({ strokeWidth: 6 }, 1);
    expect(app.state.drawing.curves[0].strokeWidth).toBe(3);
  });
  it('the newest line follows several width changes in a row', () => {
    const app = start();
    draw(app, 3);
    for (const w of [3, 4, 6]) app.setStyle({ strokeWidth: w }, 3);
    expect(app.state.drawing.curves[0].strokeWidth).toBe(6);
  });
  it('leaves the newest line alone after thinning and switching off', () => {
    const app = start();
    draw(app, 1);
    app.setThin(false, 3);
    app.setStyle({ strokeWidth: 3 }, 3);
    expect(app.state.drawing.curves[0].strokeWidth).toBe(6);
  });
  it('keeps the current width when switched off', () => {
    const app = start();
    app.setThin(false, 3);
    expect(app.penStyle(1).strokeWidth).toBe(2);
    expect(app.penStyle(3).strokeWidth).toBe(2);
  });
});

it('cancelling a Detail change puts the slider back too', () => {
  const app = new App(() => {});
  app.addStroke(half(500), 1);
  const was = app.detail;
  app.previewDetail(100);
  app.cancel();
  expect(app.detail).toBe(was);
});

it('of two lines one on top of the other, a tap picks the upper', () => {
  const app = new App(() => {});
  app.setStyle({ strokeWidth: 24 }, 1);
  app.addLine({ x: 100, y: 100 }, { x: 300, y: 100 }, 1);
  app.addLine({ x: 100, y: 100 }, { x: 300, y: 100 }, 1);
  expect(app.curveNear({ x: 200, y: 100 }, 5)).toBe(app.state.drawing.curves[1].id);
});
