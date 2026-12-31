import { describe, expect, it } from 'vitest';
import { extent, nearestOn, pointAt } from '../src/bezier';
import { addNode, closeCurve, deleteNode, openCurve, setNodeType, settle } from '../src/edit';
import { fitStroke } from '../src/fit';
import { type Curve, type CurveNode, type NodeType, moveNode, segments } from '../src/model';
import { type Vec, dist, sub, turnDeg } from '../src/vec';

const curve = (nodes: readonly CurveNode[], closed = false): Curve => ({
  id: 'c', name: 'c', curveType: 'bezier', nodes, closed, stroke: '#000000', strokeWidth: 1, visible: true, locked: false, layer: 0, mirror: null,
});
const wave = curve(fitStroke(Array.from({ length: 200 }, (_, i) => ({ x: i * 3, y: 100 * Math.sin(i / 32) })), 1, 80));
const at = (x: number, y: number, type: NodeType): CurveNode => ({ p: { x, y }, hIn: { x, y }, hOut: { x, y }, type });
const build = (type: NodeType, closed = true): Curve => {
  let c = curve([at(0, 0, type), at(100, 0, type), at(120, 80, type), at(-10, 90, type)], closed);
  for (let i = 0; i < 4; i++) c = settle(c, i);
  return c;
};
const samples = (c: Curve): Vec[] => segments(c).flatMap((s) => Array.from({ length: 41 }, (_, i) => pointAt(s, i / 40)));
const deviation = (a: Curve, b: Curve): number =>
  Math.max(...samples(a).map((p) => Math.min(...segments(b).map((s) => nearestOn(p, s).d))));

describe('adding a node', () => {
  it('never changes the shape, for any mix of node types, open or closed', () => {
    const cases = [wave, build('auto'), build('vector'), build('auto', false), setNodeType(build('auto'), 1, 'vector'), setNodeType(build('vector'), 0, 'auto')];
    for (const c of cases) {
      segments(c).forEach((s, i) => {
        const r = addNode(c, pointAt(s, 0.37));
        expect(r.curve.nodes).toHaveLength(c.nodes.length + 1);
        expect(dist(r.curve.nodes[r.node].p, pointAt(s, 0.37))).toBeLessThan(1e-4);
        expect(r.node).toBe(i + 1);
        expect(deviation(c, r.curve)).toBeLessThan(1e-4);
        // And it stays that way: no node is left waiting to spring back when recalculated.
        let again = r.curve;
        for (let k = 0; k < again.nodes.length; k++) again = settle(again, k);
        expect(deviation(c, again)).toBeLessThan(1e-3);
      });
    }
  });
});

it('adds a node where the pen is, even close to the end of a very long line', () => {
  let c = curve([at(0, 0, 'vector'), at(1000, 0, 'vector')]);
  c = settle(c, 0);
  const r = addNode(c, { x: 1, y: 0 });
  expect(r.curve.nodes[1].p.x).toBeCloseTo(1, 3);
});

describe('node types', () => {
  it('leaves segments that do not touch the node alone', () => {
    for (const type of ['auto', 'aligned', 'vector', 'free'] as const) {
      const c = setNodeType(wave, 1, type);
      c.nodes.forEach((n, i) => i !== 1 && expect(n).toBe(wave.nodes[i]));
    }
  });
  it('makes round nodes smooth and sharp ones aim at their neighbours', () => {
    const v = setNodeType(wave, 1, 'vector').nodes;
    expect(turnDeg(sub(v[1].hOut, v[1].p), sub(v[2].p, v[1].p))).toBeLessThan(1e-6);
    expect(turnDeg(sub(v[1].hIn, v[1].p), sub(v[0].p, v[1].p))).toBeLessThan(1e-6);
    for (const type of ['auto', 'aligned'] as const) {
      const n = setNodeType(curve(v), 1, type).nodes[1];
      expect(turnDeg(sub(n.p, n.hIn), sub(n.hOut, n.p))).toBeLessThan(1e-6);
    }
    expect(setNodeType(wave, 1, 'free').nodes[1].hOut).toEqual(wave.nodes[1].hOut);
  });
  it('keeps automatic neighbours up to date when a node moves', () => {
    const c = build('auto');
    const m = settle(moveNode(c, 0, { x: 40, y: 40 }), 0);
    expect(m.nodes[1].hIn).not.toEqual(c.nodes[1].hIn);
    expect(m.nodes[2]).toBe(c.nodes[2]);
    const lone = settle(moveNode(wave, 1, { x: 9, y: 9 }), 1);
    lone.nodes.forEach((n, i) => i !== 1 && expect(n).toBe(wave.nodes[i]));
  });
  it('copes with a line that doubles straight back', () => {
    const c = settle(curve([at(0, 0, 'auto'), at(100, 0, 'auto'), at(0, 0, 'auto')]), 1);
    for (const v of [c.nodes[1].hIn, c.nodes[1].hOut]) expect(Number.isFinite(v.x + v.y)).toBe(true);
  });
});

describe('deleting a node', () => {
  it('puts back the line it was added to', () => {
    segments(wave).forEach((s) => {
      const r = addNode(wave, pointAt(s, 0.37));
      const back = deleteNode(r.curve, r.node)!;
      expect(back.nodes).toHaveLength(wave.nodes.length);
      expect(deviation(wave, back)).toBeLessThan(0.5);
    });
  });
  it('works at ends and in loops, and says when nothing is left', () => {
    const short = deleteNode(wave, 0)!;
    expect(short.nodes[0].p).toEqual(wave.nodes[1].p);
    expect(short.nodes[0].hIn).toEqual(short.nodes[0].p);
    for (let i = 0; i < 4; i++) expect(deleteNode(build('auto'), i)!.nodes).toHaveLength(3);
    expect(deleteNode(curve([at(0, 0, 'vector'), at(9, 0, 'vector')]), 0)).toBeNull();
  });
});

describe('closing and opening', () => {
  const ring = curve(fitStroke(Array.from({ length: 100 }, (_, i) => ({ x: 100 * Math.cos(i / 16), y: 100 * Math.sin(i / 16) })), 1, 50));
  it('merges near ends into one smooth node', () => {
    const c = closeCurve(ring, 22);
    expect(c.closed).toBe(true);
    expect(c.nodes).toHaveLength(ring.nodes.length - 1);
    expect(c.nodes[0].type).toBe('aligned');
    expect(deviation(ring, c)).toBeLessThan(12);
  });
  it('joins far ends with a straight side and leaves the rest alone', () => {
    const c = closeCurve(wave, 22);
    expect(c.nodes).toHaveLength(wave.nodes.length);
    expect(segments(c).slice(0, -1)).toEqual(segments(wave));
    const [a, b, d, e] = segments(c).at(-1)!;
    expect(turnDeg(sub(b, a), sub(e, a))).toBeLessThan(1e-6);
    expect(turnDeg(sub(d, a), sub(e, a))).toBeLessThan(1e-6);
  });
  it('opens at any node without changing the shape', () => {
    const c = build('auto');
    for (let i = 0; i < 4; i++) {
      const o = openCurve(c, i);
      expect(o.nodes).toHaveLength(5);
      expect(o.nodes[0].p).toEqual(c.nodes[i].p);
      expect(deviation(c, o)).toBeLessThan(1e-3);
    }
  });
});

it('finds the true extent of a cubic', () => {
  expect(extent(0, 10, 10, 0)).toEqual([0, 7.5]);
  expect(extent(0, 1, 2, 3)).toEqual([0, 3]);
  const [lo, hi] = extent(0, -30, 40, 5);
  const xs = Array.from({ length: 2001 }, (_, i) => pointAt([{ x: 0, y: 0 }, { x: -30, y: 0 }, { x: 40, y: 0 }, { x: 5, y: 0 }], i / 2000).x);
  expect(lo).toBeCloseTo(Math.min(...xs), 3);
  expect(hi).toBeCloseTo(Math.max(...xs), 3);
});
