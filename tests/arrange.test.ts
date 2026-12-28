import { describe, expect, it } from 'vitest';
import { apply, flipAcross, move, resize, rotate } from '../src/affine';
import { App } from '../src/app';
import { nearestOn, pointAt } from '../src/bezier';
import { joinCurves, settle } from '../src/edit';
import { exportBox, toSvg } from '../src/export';
import { type Curve, REFERENCE, type Reference, curveBox, inReference, segments, transformCurve, transformReference } from '../src/model';
import { openProject, pictureIn, saveProject } from '../src/project';
import { type Vec, dist } from '../src/vec';

const near = (a: Vec, b: Vec, slack = 1e-6) => expect(dist(a, b)).toBeLessThan(slack);
const hump = (y = 0) => Array.from({ length: 101 }, (_, i) => ({ x: 100 + i * 3, y: 400 + y - 120 * Math.sin((i / 100) * Math.PI) }));
const samples = (c: Curve) => segments(c).flatMap((s) => Array.from({ length: 21 }, (_, i) => pointAt(s, i / 20)));
const gap = (p: Vec, c: Curve) => Math.min(...segments(c).map((s) => nearestOn(p, s).d));
function halfHull(): App {
  const app = new App(() => {});
  app.addStroke(hump(), 1);
  app.setTool('move');
  return app;
}
const photo: Reference = { image: 'x', x: 500, y: 500, width: 400, height: 200, angle: 0, opacity: 0.4, visible: true, locked: false };

describe('moving, turning, resizing', () => {
  it('does what it says to points', () => {
    near(apply(move({ x: 3, y: 4 }), { x: 1, y: 1 }), { x: 4, y: 5 });
    near(apply(rotate(90, { x: 10, y: 10 }), { x: 20, y: 10 }), { x: 10, y: 20 });
    near(apply(resize(3, { x: 1, y: 1 }), { x: 2, y: 1 }), { x: 4, y: 1 });
    near(apply(flipAcross('x', 5), { x: 1, y: 7 }), { x: 9, y: 7 });
  });
  it('leaves automatic nodes with nothing to correct afterwards', () => {
    const app = halfHull();
    app.setTool('adjust');
    app.select(app.curveId, 1);
    app.setNodeType('auto');
    const c = app.curve!;
    for (const m of [move({ x: 9, y: 2 }), rotate(37, { x: 5, y: 5 }), resize(2.5, { x: 0, y: 0 }), flipAcross('y', 100)]) {
      const t = transformCurve(c, m);
      settle(t, 1).nodes.forEach((n, i) => {
        near(n.hIn, t.nodes[i].hIn);
        near(n.hOut, t.nodes[i].hOut);
      });
    }
  });
  it('is one undo step however far the drag', () => {
    const app = halfHull();
    const before = app.state.drawing;
    for (let i = 1; i < 9; i++) app.previewTransform(move({ x: i, y: i }));
    app.finish();
    expect(curveBox(app.curve!).x0).toBeCloseTo(curveBox(before.curves[0]).x0 + 8);
    expect(app.motion).toBeNull();
    app.undo();
    expect(app.state.drawing).toBe(before);
  });
  it('moves, turns and resizes the picture', () => {
    const t = transformReference(transformReference(photo, rotate(90, { x: 500, y: 500 })), resize(2, { x: 0, y: 0 }));
    for (const [k, v] of Object.entries({ x: 1000, y: 1000, width: 800, height: 400, angle: 90 })) expect(t[k as 'x']).toBeCloseTo(v);
    expect(inReference(t, { x: 1000, y: 1390 })).toBe(true);
    expect(inReference(t, { x: 1390, y: 1000 })).toBe(false);
  });
});

describe('mirror and join', () => {
  it('turns half a hull into one closed, symmetrical outline', () => {
    const app = halfHull();
    app.mirrorCopy('below');
    expect(app.state.drawing.curves).toHaveLength(2);
    expect(app.canJoin).toBe(true);
    app.join(5);
    const [hull] = app.state.drawing.curves;
    expect(app.state.drawing.curves).toHaveLength(1);
    expect(hull.closed).toBe(true);
    const box = curveBox(hull);
    const flip = flipAcross('y', (box.y0 + box.y1) / 2);
    for (const p of samples(hull)) expect(gap(apply(flip, p), hull)).toBeLessThan(0.01);
  });
  it('joins at the nearest ends whichever way the lines were drawn', () => {
    const line = (a: Vec, b: Vec): Curve => {
      const app = new App(() => {});
      app.addLine(a, b, 1);
      return app.curve!;
    };
    const [o, m, m2, e] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 102, y: 0 }, { x: 100, y: 90 }];
    for (const a of [line(o, m), line(m, o)]) {
      for (const b of [line(m2, e), line(e, m2)]) {
        const j = joinCurves(a, b, 10);
        expect(j.nodes).toHaveLength(3);
        expect(j.closed).toBe(false);
        near(j.nodes[1].p, { x: 101, y: 0 });
      }
    }
    const far = joinCurves(line(o, m), line({ x: 150, y: 50 }, { x: 300, y: 50 }), 10);
    expect(far.nodes).toHaveLength(4); // a straight side bridges the gap
    near(far.nodes[2].p, { x: 150, y: 50 });
  });
  it('flips in place and undoes', () => {
    const app = halfHull();
    const before = curveBox(app.curve!);
    app.flip('y');
    const after = curveBox(app.curve!);
    expect(after.y0).toBeCloseTo(before.y0);
    app.flip('y');
    near(app.curve!.nodes[0].p, { x: 100, y: 400 }, 1);
  });
});

describe('cloning', () => {
  const at = (app: App, i: number) => app.state.drawing.curves[i].nodes[0].p;
  it('repeats the step the last clone was moved by', () => {
    const app = halfHull();
    app.clone(10);
    app.previewTransform(move({ x: 30, y: -10 })); // 40 across and 0 down in all
    app.finish();
    app.clone(10);
    app.clone(10);
    const { x, y } = at(app, 0);
    [1, 2, 3].forEach((n) => near(at(app, n), { x: x + 40 * n, y }));
    app.undo();
    app.undo();
    expect(app.state.drawing.curves).toHaveLength(2);
    app.clone(10); // undo hasn't forgotten the step
    near(at(app, 2), { x: x + 80, y });
  });
  it('repeats turns and resizes too, making a fan', () => {
    const app = halfHull();
    const hub = { x: 500, y: 900 };
    app.clone(0);
    app.previewTransform(rotate(15, hub));
    app.finish();
    app.previewTransform(resize(0.9, hub));
    app.finish();
    app.clone(0);
    app.clone(0);
    const start = at(app, 0);
    near(at(app, 3), apply(resize(0.9 ** 3, hub), apply(rotate(45, hub), start)));
  });
  it('starts afresh with a different line, and works from Adjust', () => {
    const app = halfHull();
    app.clone(10);
    app.previewTransform(move({ x: 200, y: 0 }));
    app.finish();
    app.setTool('adjust');
    app.select('curve-1', null);
    app.clone(10);
    expect(app.tool).toBe('move');
    near(at(app, 2), { x: at(app, 0).x + 10, y: at(app, 0).y + 10 });
    expect(app.state.drawing.curves.map((c) => c.name)).toEqual(['Curve 1', 'Curve 1 copy', 'Curve 1 copy 2']);
  });
  it('forgets the step when the clone is deleted or joined', () => {
    const app = halfHull();
    app.clone(10);
    app.previewTransform(move({ x: 200, y: 0 }));
    app.finish();
    app.deletePicked();
    app.addLine({ x: 0, y: 0 }, { x: 50, y: 0 }, 1); // takes the deleted clone's number
    expect(app.curveId).toBe('curve-2');
    expect(app.repeats).toBe(false);
    app.clone(10);
    near(at(app, 2), { x: at(app, 1).x + 10, y: at(app, 1).y + 10 });
    app.pick(['curve-3', 'curve-2']);
    app.join(1);
    expect(app.repeats).toBe(false);
  });
  it('forgets the step when the clone is moved along with other lines', () => {
    const app = halfHull();
    app.clone(10);
    app.pickAll();
    app.previewTransform(move({ x: 30, y: 0 }));
    app.finish();
    app.pick(['curve-2']);
    expect(app.repeats).toBe(false);
  });
  it('the grid cannot drop one end of a line onto the other', () => {
    for (const on of [false, true]) {
      const app = new App(() => {});
      app.setSymmetry({ on });
      app.setGrid({ size: 50, snap: true });
      app.addLine({ x: 800, y: 100 }, { x: 850, y: 100 }, 1);
      app.setTool('adjust');
      const i = app.curve!.nodes.findIndex((n) => n.p.x > 801);
      app.select(app.curveId, i);
      app.previewNodeMove(i, { x: -40, y: 0 }, 1);
      app.finish();
      near(app.curve!.nodes[i].p, { x: 810, y: 100 });
    }
  });
  it('steps several lines together', () => {
    const app = halfHull();
    app.addLine({ x: 0, y: 0 }, { x: 50, y: 0 }, 1);
    app.pickAll();
    app.clone(10);
    app.clone(10);
    expect(app.state.drawing.curves).toHaveLength(6);
    near(at(app, 4), { x: at(app, 0).x + 20, y: at(app, 0).y + 20 });
  });
});

describe('picking', () => {
  it('never picks or keeps hidden or locked lines', () => {
    const app = halfHull();
    app.clone(20);
    app.clone(20);
    app.changeCurve('curve-1', { locked: true });
    app.changeCurve('curve-2', { visible: false });
    app.pick([]);
    app.pickAll();
    expect(app.state.picked).toEqual(['curve-3']);
    expect(app.allPicked).toBe(true);
    app.pickInside({ x0: -1e4, y0: -1e4, x1: 1e4, y1: 1e4 });
    expect(app.state.picked).toEqual(['curve-3']);
    app.changeCurve('curve-3', { locked: true });
    expect(app.state.picked).toEqual([]);
    app.deletePicked();
    expect(app.state.drawing.curves).toHaveLength(3);
  });
  it('drops a many-line selection that undo brings back outside the Move tool', () => {
    const app = halfHull();
    app.mirrorCopy('below');
    app.join(5);
    app.setTool('adjust');
    app.undo();
    expect(app.state.drawing.curves).toHaveLength(2);
    expect(app.state.picked).toEqual([]);
    const before = app.state.drawing;
    app.setStyle({ strokeWidth: 12 });
    expect(app.state.drawing).toBe(before);
  });
  it('a box picks only what is wholly inside it', () => {
    const app = halfHull();
    app.pick([]);
    app.pickInside({ x0: 90, y0: 200, x1: 300, y1: 500 });
    expect(app.state.picked).toEqual([]);
    app.pickInside({ x0: 90, y0: 200, x1: 410, y1: 500 });
    expect(app.state.picked).toEqual(['curve-1']);
  });
  it('reorders one place at a time and stops at the ends', () => {
    const app = halfHull();
    app.clone(5);
    const ids = () => app.state.drawing.curves.map((c) => c.id);
    app.reorder('curve-1', 1);
    expect(ids()).toEqual(['curve-2', 'curve-1']);
    app.reorder('curve-1', 1);
    expect(ids()).toEqual(['curve-2', 'curve-1']);
  });
});

describe('grid', () => {
  it('snaps lines, nodes and moves, but not freehand strokes', () => {
    const app = new App(() => {});
    app.setGrid({ snap: true, size: 50 });
    app.addLine({ x: 12, y: 61 }, { x: 240, y: 99 }, 1);
    near(app.curve!.nodes[0].p, { x: 0, y: 50 });
    near(app.curve!.nodes[1].p, { x: 250, y: 100 });
    app.previewNodeMove(1, { x: 20, y: 40 });
    app.finish();
    near(app.curve!.nodes[1].p, { x: 250, y: 150 });
    app.setTool('move');
    expect(app.snapMove({ x: 30, y: 10 })).toEqual({ x: 50, y: 0 });
    app.addStroke(hump(3), 1);
    expect(app.curve!.nodes[0].p.y).toBeCloseTo(403, 0);
  });
});

it('a drag that snaps back to where it began is not an edit', () => {
  const app = new App(() => {});
  app.setGrid({ snap: true });
  app.addLine({ x: 0, y: 0 }, { x: 100, y: 0 }, 1);
  app.setTool('move');
  const before = app.state;
  app.previewTransform(move(app.snapMove({ x: 80, y: 0 })));
  app.previewTransform(move(app.snapMove({ x: 9, y: 9 })));
  app.finish();
  app.previewTransform(rotate(0, { x: 7, y: 3 }));
  app.finish();
  app.previewNodeMove(1, { x: 9, y: 9 });
  app.finish();
  expect(app.state).toBe(before);
});

it('slow work waits for the pen to lift', async () => {
  const app = halfHull();
  let done = false;
  app.setBusy(true);
  const work = app.idle().then(() => (done = true));
  await Promise.resolve();
  expect(done).toBe(false);
  app.setBusy(false);
  await work;
  await app.idle(); // and doesn't wait at all when it is already up
});

describe('the reference picture', () => {
  it('can be moved and removed, and undone, and is never exported', () => {
    const app = halfHull();
    const before = toSvg(app.state.drawing, 'drawing');
    app.setReference(photo);
    app.pick([REFERENCE]);
    app.previewTransform(move({ x: 10, y: 0 }));
    app.finish();
    expect(app.state.drawing.reference!.x).toBe(510);
    expect(toSvg(app.state.drawing, 'drawing')).toBe(before);
    expect(exportBox(app.state.drawing, 'drawing').x1).toBeLessThan(500);
    app.deletePicked();
    expect(app.state.drawing.reference).toBeNull();
    app.undo();
    expect(app.state.drawing.reference!.x).toBe(510);
    app.setReference({ ...app.state.drawing.reference!, locked: true });
    expect(app.referencePicked).toBe(false);
  });
  it('travels in the project file, and older files without one still open', () => {
    const app = halfHull();
    app.setReference(photo);
    app.setGrid({ show: true });
    const text = saveProject(app.state.drawing, 'data:image/png;base64,AAAA');
    expect(openProject(text)).toEqual(app.state.drawing);
    expect(pictureIn(text)).toBe('data:image/png;base64,AAAA');
    expect(pictureIn(saveProject(app.state.drawing, 'javascript:alert(1)'))).toBeNull();
    const old = JSON.parse(text);
    delete old.drawing.reference;
    delete old.drawing.grid;
    delete old.picture;
    const opened = openProject(JSON.stringify(old));
    expect(opened.reference).toBeNull();
    expect(opened.grid.snap).toBe(false);
  });
});

it('returns to the start after 20 varied stage 3 edits', () => {
  const app = halfHull();
  const start = app.state.drawing;
  const drag = (m: Parameters<App['previewTransform']>[0]) => () => (app.previewTransform(m), app.finish());
  const edits = [
    drag(move({ x: 5, y: 5 })), drag(rotate(20, { x: 0, y: 0 })), drag(resize(1.5, { x: 0, y: 0 })), () => app.flip('x'),
    () => app.clone(9), () => app.mirrorCopy('left'), () => app.pickAll(), drag(move({ x: 1, y: 0 })),
    () => app.changeCurve('curve-1', { name: 'Hull' }), () => app.changeCurve('curve-1', { visible: false }),
    () => app.changeCurve('curve-2', { locked: true }), () => app.reorder('curve-1', 1), () => app.setGrid({ show: true }),
    () => app.setGrid({ size: 20 }), () => app.setPage(900, 900), () => app.setReference(photo),
    () => (app.previewReference({ opacity: 0.9 }), app.finish()), () => (app.pick(['curve-3']), app.setStyle({ strokeWidth: 8 })),
    () => app.deletePicked(), () => app.setReference(null), () => app.addLine({ x: 0, y: 0 }, { x: 60, y: 0 }, 1),
  ];
  let steps = 0;
  for (const edit of edits) {
    const before = app.state.drawing;
    edit();
    if (app.state.drawing !== before) steps++;
  }
  expect(steps).toBe(20); // everything but picking
  for (let i = 0; i < 20; i++) app.undo();
  expect(app.state.drawing).toBe(start);
});
