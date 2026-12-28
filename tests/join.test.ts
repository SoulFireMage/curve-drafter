import { describe, expect, it } from 'vitest';
import { apply, move, reflection, resize, rotate } from '../src/affine';
import { App } from '../src/app';
import { freeEnds, endsPair } from '../src/edit';
import { type Curve, curveBox, otherSide } from '../src/model';
import { type Vec, dist } from '../src/vec';

const near = (a: Vec, b: Vec, slack = 1e-6) => expect(dist(a, b)).toBeLessThan(slack);
const make = (symmetry = false) => {
  const app = new App(() => {});
  if (symmetry) app.setSymmetry({ on: true });
  return { app, mid: app.state.drawing.width / 2 };
};
const has = (c: Curve, p: Vec) => expect(Math.min(...c.nodes.map((n) => dist(n.p, p)))).toBeLessThan(1e-6);
const join = (app: App, a: Vec, b: Vec) => {
  app.setTool('adjust');
  app.pick([]);
  app.toggleJoining();
  app.tapJoin(a, 20, 5);
  app.tapJoin(b, 20, 5);
};

describe('joining two chosen ends', () => {
  it('joins exactly those ends, not the nearest ones, in one undo step', () => {
    const { app } = make();
    app.setStyle({ strokeWidth: 6 }, 1);
    app.addLine({ x: 100, y: 100 }, { x: 300, y: 100 }, 1);
    app.addLine({ x: 320, y: 100 }, { x: 500, y: 200 }, 1);
    const before = app.state.drawing;
    join(app, { x: 100, y: 100 }, { x: 500, y: 200 });
    expect(app.joining).toBeNull();
    expect(app.state.drawing.curves).toHaveLength(1);
    const c = app.curve!;
    expect(c.id).toBe('curve-1');
    expect(c.nodes).toHaveLength(4);
    near(c.nodes[0].p, { x: 300, y: 100 });
    near(c.nodes[1].p, { x: 100, y: 100 });
    near(c.nodes[2].p, { x: 500, y: 200 });
    near(c.nodes[3].p, { x: 320, y: 100 });
    app.undo();
    expect(app.state.drawing).toBe(before);
  });
  it('ends that nearly touch become one selected node', () => {
    const { app } = make();
    app.addLine({ x: 100, y: 100 }, { x: 300, y: 100 }, 1);
    app.addLine({ x: 302, y: 100 }, { x: 500, y: 200 }, 1);
    join(app, { x: 300, y: 100 }, { x: 302, y: 100 });
    expect(app.curve!.nodes).toHaveLength(3);
    near(app.curve!.nodes[app.state.node!].p, { x: 301, y: 100 });
  });
  it('starts from the selected node when that is an end', () => {
    const { app } = make();
    app.addLine({ x: 100, y: 100 }, { x: 300, y: 100 }, 1);
    app.addLine({ x: 100, y: 300 }, { x: 300, y: 300 }, 1);
    app.setTool('adjust');
    const at = app.curve!.nodes.findIndex((n) => n.p.x === 300);
    app.select(app.curveId, at);
    app.toggleJoining();
    near(app.joining!.first!.p, { x: 300, y: 300 });
    app.tapJoin({ x: 300, y: 100 }, 20, 5);
    expect(app.state.drawing.curves).toHaveLength(1);
  });
  it('a tap on a line means its nearer end, and a second tap on the same end lets go', () => {
    const { app } = make();
    app.addLine({ x: 100, y: 100 }, { x: 300, y: 100 }, 1);
    app.setTool('adjust');
    app.pick([]);
    app.toggleJoining();
    app.tapJoin({ x: 230, y: 102 }, 20, 5);
    near(app.joining!.first!.p, { x: 300, y: 100 });
    app.tapJoin({ x: 300, y: 100 }, 20, 5);
    expect(app.joining!.first).toBeNull();
    app.tapJoin({ x: 900, y: 900 }, 20, 5);
    expect(app.joining!.first).toBeNull();
  });
  it('the two ends of one line make a loop', () => {
    const { app } = make();
    app.addLine({ x: 100, y: 100 }, { x: 300, y: 100 }, 1);
    app.setTool('adjust');
    app.addNodeAt({ x: 200, y: 100 });
    app.previewNodeMove(1, { x: 0, y: 80 });
    app.finish();
    join(app, { x: 100, y: 100 }, { x: 300, y: 100 });
    expect(app.curve!.closed).toBe(true);
  });
  it('never offers hidden, locked, closed or already joined ends', () => {
    const { app, mid } = make(true);
    app.addLine({ x: mid, y: 100 }, { x: mid + 200, y: 300 }, 1);
    app.setTool('adjust');
    app.pick([]);
    app.toggleJoining();
    expect(app.joinTargets.map((e) => Math.round(e.p.x - mid)).sort((a, b) => a - b)).toEqual([-200, 200]);
    app.changeCurve('curve-1', { locked: true });
    expect(app.anyFreeEnd).toBe(false);
  });
  it('joins ends lying exactly on each other with two taps in the same place', () => {
    const { app } = make();
    app.addLine({ x: 100, y: 100 }, { x: 300, y: 100 }, 1);
    app.addLine({ x: 300, y: 100 }, { x: 400, y: 300 }, 1);
    join(app, { x: 300, y: 100 }, { x: 300, y: 100 });
    expect(app.state.drawing.curves).toHaveLength(1);
    expect(app.curve!.nodes).toHaveLength(3);
  });
  it('a bent line with two nodes can close, but a straight one cannot', () => {
    const { app } = make();
    app.addStroke(Array.from({ length: 61 }, (_, i) => ({ x: 100 + i * 3, y: 300 - 40 * Math.sin((i / 60) * Math.PI) })), 1);
    app.changeCurve('curve-1', { nodes: [app.curve!.nodes[0], app.curve!.nodes[app.curve!.nodes.length - 1]] } as Partial<Curve>);
    const [a, b] = app.curve!.nodes;
    join(app, a.p, b.p);
    expect(app.curve!.closed).toBe(true);
    const { app: s } = make();
    s.addLine({ x: 100, y: 100 }, { x: 300, y: 100 }, 1);
    join(s, { x: 100, y: 100 }, { x: 300, y: 100 });
    expect(s.curve?.closed ?? false).toBe(false);
  });
  it('a wrong tap never joins something else', () => {
    const { app } = make();
    app.addLine({ x: 100, y: 100 }, { x: 400, y: 100 }, 1);
    app.addLine({ x: 420, y: 100 }, { x: 700, y: 100 }, 1);
    app.setTool('adjust');
    app.pick([]);
    app.toggleJoining();
    app.tapJoin({ x: 400, y: 100 }, 24, 22);
    app.tapJoin({ x: 300, y: 100 }, 24, 22); // the same line again: let go
    expect(app.joining!.first).toBeNull();
    expect(app.state.drawing.curves).toHaveLength(2);

    const { app: b, mid } = make(true);
    b.addLine({ x: mid + 100, y: 100 }, { x: mid + 100, y: 500 }, 1);
    b.setTool('adjust');
    b.pick([]);
    const before = b.state.drawing;
    b.toggleJoining();
    b.tapJoin({ x: mid + 100, y: 100 }, 24, 22);
    b.tapJoin({ x: mid - 100, y: 500 }, 24, 22); // no single line can do that
    expect(b.state.drawing).toBe(before);
    expect(b.joining!.first).not.toBeNull();
  });
  it('a one-curve loop that ends where it began can close', () => {
    const { app } = make();
    app.addLine({ x: 100, y: 100 }, { x: 300, y: 100 }, 1);
    const p = { x: 100, y: 100 };
    const loop = (hOut: Vec, hIn: Vec): Curve => ({
      ...app.curve!,
      nodes: [{ p, hIn: p, hOut, type: 'free' }, { p, hIn, hOut: p, type: 'free' }],
    });
    const pairs = (c: Curve) => endsPair(c, freeEnds(c)[0], c, freeEnds(c)[1]);
    expect(pairs(loop({ x: 200, y: 0 }, { x: 0, y: 0 }))).toBe(true);
    expect(pairs(loop({ x: 200, y: 100 }, { x: 150, y: 100 }))).toBe(false);
  });
  it('is given up by undo and by changing tool', () => {
    const { app } = make();
    app.addLine({ x: 100, y: 100 }, { x: 300, y: 100 }, 1);
    app.setTool('adjust');
    for (const stop of [() => app.undo(), () => app.setTool('draw')]) {
      app.redo();
      app.setTool('adjust');
      app.toggleJoining();
      expect(app.joining).not.toBeNull();
      stop();
      expect(app.joining).toBeNull();
    }
  });
});

describe('joining symmetrical lines by their ends', () => {
  it('joins whichever sides were tapped, and keeps both sides matching', () => {
    const { app, mid } = make(true);
    app.addLine({ x: mid + 100, y: 100 }, { x: mid + 100, y: 200 }, 1);
    app.addLine({ x: mid + 100, y: 300 }, { x: mid + 100, y: 400 }, 1);
    join(app, { x: mid + 100, y: 200 }, { x: mid - 100, y: 300 });
    const c = app.curve!;
    expect(c.mirror).not.toBeNull();
    has(c, { x: mid + 100, y: 200 });
    has(c, { x: mid - 100, y: 300 });
  });
  it('asks which side is meant when starting from a selected end', () => {
    const { app, mid } = make(true);
    app.addLine({ x: mid + 100, y: 100 }, { x: mid + 100, y: 200 }, 1);
    app.setTool('adjust');
    app.select(app.curveId, 0);
    app.toggleJoining();
    expect(app.joining!.first).toBeNull();
  });
  it('bridges a short tick to the centre line instead of doing nothing', () => {
    const { app, mid } = make(true);
    app.addLine({ x: mid, y: 100 }, { x: mid + 10, y: 100 }, 1);
    app.setTool('adjust');
    app.toggleJoining();
    app.tapJoin({ x: mid + 10, y: 100 }, 4, 12);
    app.tapJoin({ x: mid - 10, y: 100 }, 4, 12);
    expect(app.curve!.nodes).toHaveLength(3);
  });
  it('ends meet only when the whole gap is small', () => {
    for (const [half, nodes] of [[15, 3], [8, 2]]) {
      const { app, mid } = make(true);
      app.addLine({ x: mid + half, y: 100 }, { x: mid + half + 60, y: 400 }, 0.1);
      app.setTool('adjust');
      app.pick([]);
      app.toggleJoining();
      app.tapJoin({ x: mid + half, y: 100 }, 4, 22);
      app.tapJoin({ x: mid - half, y: 100 }, 4, 22);
      expect(app.curve!.nodes).toHaveLength(nodes);
    }
  });
  it('an end and its own reflection meet in the middle', () => {
    const { app, mid } = make(true);
    app.addLine({ x: mid + 100, y: 100 }, { x: mid + 100, y: 200 }, 1);
    join(app, { x: mid + 100, y: 100 }, { x: mid - 100, y: 100 });
    has(app.curve!, { x: mid, y: 100 });
    has(app.curve!, { x: mid + 100, y: 100 });
    expect(app.curve!.nodes).toHaveLength(3);
  });
  it('is not offered between a symmetrical line and an ordinary one', () => {
    const { app, mid } = make(true);
    app.addLine({ x: mid + 100, y: 100 }, { x: mid + 100, y: 200 }, 1);
    app.setSymmetry({ on: false });
    app.addLine({ x: mid + 100, y: 300 }, { x: mid + 100, y: 400 }, 1);
    app.setTool('adjust');
    app.pick([]);
    app.toggleJoining();
    app.tapJoin({ x: mid + 100, y: 300 }, 20, 5);
    expect(app.joinTargets.every((e) => e.id === 'curve-2')).toBe(true);
  });
});

describe('moving symmetrical lines', () => {
  const windowAt = (x = 100) => {
    const { app, mid } = make(true);
    app.addLine({ x: mid + x, y: 100 }, { x: mid + x + 40, y: 200 }, 1);
    app.setTool('move');
    app.pick([]);
    return { app, mid };
  };
  const drag = (app: App, m: Parameters<App['previewTransform']>[0]) => (app.previewTransform(m), app.finish());

  it('the tapped half follows the pen and the other mirrors it', () => {
    for (const side of [1, -1]) {
      const { app, mid } = windowAt();
      app.togglePick('curve-1', { x: mid + side * 120, y: 150 });
      const box = app.pickedBox!;
      expect(Math.sign((box.x0 + box.x1) / 2 - mid)).toBe(side); // the frame is round that half alone
      drag(app, move({ x: side * 30, y: 5 }));
      const all = curveBox(app.curve!);
      expect(all.x0 + all.x1).toBeCloseTo(2 * mid);
      expect(all.x1).toBeCloseTo(mid + 170);
      expect(app.pickedBox!.x0).toBeCloseTo(box.x0 + side * 30);
      app.undo();
      expect(curveBox(app.curve!).x1).toBeCloseTo(mid + 140);
    }
  });
  it('turning and resizing match too', () => {
    const { app, mid } = windowAt();
    app.togglePick('curve-1', { x: mid - 120, y: 150 });
    const before = otherSide(app.curve!)!.nodes[0].p;
    const hub = { x: mid - 120, y: 150 };
    drag(app, rotate(30, hub));
    drag(app, resize(2, hub));
    near(otherSide(app.curve!)!.nodes[0].p, apply(resize(2, hub), apply(rotate(30, hub), before)));
    const axis = reflection(app.curve!.mirror!);
    near(apply(axis, { x: mid + 1, y: 7 }), { x: mid - 1, y: 7 }); // the centre line has not moved
  });
  it('moves together when asked, or when the sides meet in the middle', () => {
    const { app, mid } = windowAt();
    app.togglePick('curve-1', { x: mid + 120, y: 150 });
    app.setMatched(false);
    drag(app, move({ x: 30, y: 0 }));
    let all = curveBox(app.curve!);
    expect(all.x0 + all.x1).toBeCloseTo(2 * mid + 60);

    const { app: b, mid: m } = make(true);
    b.addLine({ x: m, y: 100 }, { x: m + 40, y: 200 }, 1);
    b.setTool('move');
    expect(b.canMatch).toBe(false);
    drag(b, move({ x: 30, y: 0 }));
    all = curveBox(b.curve!);
    expect(all.x0 + all.x1).toBeCloseTo(2 * m + 60);
  });
  it('lines drawn on opposite sides move the same way when picked together', () => {
    const { app, mid } = windowAt();
    app.addLine({ x: mid - 100, y: 300 }, { x: mid - 140, y: 400 }, 1);
    app.setTool('move');
    app.pickAll();
    const w = app.pickedBox!;
    expect(w.x1 - w.x0).toBeCloseTo(40);
    drag(app, move({ x: 20, y: 0 }));
    const [a, b] = app.state.drawing.curves.map(curveBox);
    expect(a.x1 - a.x0).toBeCloseTo(b.x1 - b.x0);
  });
  it('clones repeat in step on both sides', () => {
    const { app, mid } = windowAt();
    app.togglePick('curve-1', { x: mid - 120, y: 150 });
    app.clone(0);
    drag(app, move({ x: -50, y: 0 }));
    app.clone(0);
    expect(app.state.drawing.curves.map((c) => Math.round(curveBox(c).x1 - mid))).toEqual([140, 190, 240]);
    expect(app.state.drawing.curves.map((c) => Math.round(mid - curveBox(c).x0))).toEqual([140, 190, 240]);
  });
  it('knows which half the pen is on, each about its own centre line', () => {
    const { app, mid } = windowAt(20);
    app.togglePick('curve-1', { x: mid + 40, y: 150 });
    expect(app.onOtherHalf({ x: mid + 40, y: 150 }, 24, true)).toBe(false);
    expect(app.onOtherHalf({ x: mid - 40, y: 150 }, 24, true)).toBe(true); // even inside the frame
    app.setSymmetry({ at: 300 });
    app.addLine({ x: 500, y: 100 }, { x: 540, y: 200 }, 1); // reflected near x = 80
    app.setTool('move');
    app.pickAll();
    const [first, second] = app.state.drawing.curves.map((c) => otherSide(c)!.nodes[0].p);
    app.pickedBox; // settles which halves lead
    const flips = [first, second].map((p) => app.onOtherHalf(p, 5, false));
    const own = app.state.drawing.curves.map((c) => app.onOtherHalf(c.nodes[0].p, 5, false));
    flips.forEach((f, i) => expect(f).toBe(!own[i])); // exactly one half of each leads
  });
  it('undo brings back which half was leading, so Clone still repeats', () => {
    const { app, mid } = windowAt();
    app.togglePick('curve-1', { x: mid - 120, y: 150 });
    app.clone(0);
    drag(app, move({ x: -50, y: 0 }));
    app.clone(0);
    app.pick([]);
    app.undo();
    expect(app.pickedBox!.x1).toBeLessThan(mid);
    expect(app.repeats).toBe(true);
  });
  it('halves used before are forgotten when something else is picked', () => {
    const { app, mid } = make(true);
    app.addLine({ x: mid + 100, y: 100 }, { x: mid + 140, y: 200 }, 1);
    app.setTool('move');
    expect(app.pickedBox!.x0).toBeGreaterThan(mid);
    app.addLine({ x: mid - 100, y: 300 }, { x: mid - 140, y: 400 }, 1);
    app.setTool('move');
    expect(app.pickedBox!.x1).toBeLessThan(mid);
    app.pickAll();
    expect(app.pickedBox!.x1 - app.pickedBox!.x0).toBeCloseTo(40);
  });
  it('keeps the same half leading when it is dragged across the centre line', () => {
    const { app, mid } = windowAt(20);
    app.togglePick('curve-1', { x: mid + 40, y: 150 });
    drag(app, move({ x: -100, y: 0 }));
    expect(app.pickedBox!.x0).toBeCloseTo(mid - 80);
  });
  it('a box round one half picks the line by that half', () => {
    const { app, mid } = windowAt();
    app.pickInside({ x0: mid - 200, y0: 50, x1: mid - 50, y1: 250 });
    expect(app.state.picked).toEqual(['curve-1']);
    expect(app.pickedBox!.x1).toBeLessThan(mid);
  });
  it('the centre line can still be put through picked lines', () => {
    const { app, mid } = windowAt();
    app.pickAll();
    app.centreOnPicked();
    expect(app.state.drawing.symmetry.at).toBeCloseTo(mid);
  });
});
