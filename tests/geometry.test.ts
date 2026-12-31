import { describe, expect, it } from 'vitest';
import { distToCubic } from '../src/bezier';
import { fitStroke, toleranceFor } from '../src/fit';
import { type Curve, moveHandle, moveNode, segments } from '../src/model';
import { findCorners, resample, trimHooks } from '../src/stroke';
import { type Vec, dist, sub, turnDeg } from '../src/vec';

/** Repeatable pen jitter. */
function noise(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5);
}
const line = (a: Vec, b: Vec, n: number): Vec[] =>
  Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }));
const wave = (jitter = 0): Vec[] => {
  const r = noise(7);
  return Array.from({ length: 200 }, (_, i) => ({ x: i * 3 + r() * jitter, y: 100 * Math.sin(i / 32) + r() * jitter }));
};
const circle = (r: number): Vec[] =>
  Array.from({ length: 120 }, (_, i) => ({ x: r * Math.cos(i / 20), y: r * Math.sin(i / 20) }));
const asCurve = (nodes: Curve['nodes'], closed = false): Curve => ({
  id: 'c', name: 'c', curveType: 'bezier', nodes, closed, stroke: '#000', strokeWidth: 1, visible: true, locked: false, layer: 0, mirror: null,
});
const worst = (points: Vec[], c: Curve): number =>
  Math.max(...points.map((p) => Math.min(...segments(c).map((s) => distToCubic(p, s, 200)))));
const scaled = (points: Vec[], k: number): Vec[] => points.map((p) => ({ x: p.x * k, y: p.y * k }));

describe('resample', () => {
  it('keeps both ends and spaces points evenly', () => {
    const s = resample([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 7, y: 0 }, { x: 10, y: 0 }], 1);
    expect(s).toHaveLength(11);
    expect(s[0]).toEqual({ x: 0, y: 0 });
    expect(s[10]).toEqual({ x: 10, y: 0 });
    for (let i = 1; i < s.length; i++) expect(dist(s[i - 1], s[i])).toBeCloseTo(1, 9);
  });
});

describe('hook trimming', () => {
  const body = line({ x: 0, y: 0 }, { x: 200, y: 0 }, 60);
  const landing = [...line({ x: 4, y: 5 }, { x: 0, y: 0 }, 5), ...body];

  it('removes a landing hook', () => {
    const t = trimHooks(landing, 1);
    expect(Math.max(...t.map((p) => Math.abs(p.y)))).toBeLessThan(1);
    expect(t[0].x).toBeLessThan(2);
  });
  it('removes a lifting hook, and both at once', () => {
    const both = [...landing, ...line({ x: 200, y: 0 }, { x: 196, y: -5 }, 5)];
    for (const s of [[...landing].reverse(), both]) {
      expect(Math.max(...trimHooks(s, 1).map((p) => Math.abs(p.y)))).toBeLessThan(1);
    }
  });
  it('judges size on screen, not in the document', () => {
    expect(Math.max(...trimHooks(scaled(landing, 0.05), 0.05).map((p) => Math.abs(p.y)))).toBeLessThan(0.05);
    expect(trimHooks(scaled(landing, 20), 1)).toEqual(scaled(landing, 20)); // a deliberate 128 px corner
  });
  it('leaves clean strokes, tight curves and short marks alone', () => {
    const tick = [...line({ x: 0, y: 0 }, { x: 6, y: 8 }, 5), ...line({ x: 6, y: 8 }, { x: 16, y: -12 }, 8)];
    for (const s of [body, wave(), circle(12), circle(100), tick]) expect(trimHooks(s, 1)).toEqual(s);
  });
});

describe('corners', () => {
  it('finds a right angle but not a smooth bend', () => {
    const l = [...line({ x: 0, y: 0 }, { x: 100, y: 0 }, 30), ...line({ x: 100, y: 0 }, { x: 100, y: 100 }, 30)];
    const found = findCorners(resample(l, 1));
    expect(found).toHaveLength(1);
    expect(Math.abs(found[0] - 100)).toBeLessThanOrEqual(1);
    expect(findCorners(resample(circle(20), 1))).toEqual([]);
    expect(findCorners(resample(wave(1), 1))).toEqual([]);
  });
});

describe('fitting', () => {
  it('stays within tolerance at every detail, with more nodes as detail rises', () => {
    const counts = [0, 50, 100].map((detail) => {
      const c = asCurve(fitStroke(wave(0.6), 1, detail));
      expect(worst(wave(0.6), c)).toBeLessThan(toleranceFor(detail) + 1);
      return c.nodes.length;
    });
    expect(counts[0]).toBeLessThanOrEqual(counts[1]);
    expect(counts[1]).toBeLessThan(counts[2]);
    expect(counts[1]).toBeLessThanOrEqual(7);
  });
  it('makes a straight stroke into two nodes', () => {
    expect(fitStroke(line({ x: 0, y: 0 }, { x: 300, y: 40 }, 50), 1, 50)).toHaveLength(2);
  });
  it('makes a corner a free node and joins everything else smoothly', () => {
    const v = [...line({ x: 0, y: 0 }, { x: 100, y: 0 }, 30), ...line({ x: 100, y: 0 }, { x: 100, y: 100 }, 30)];
    const n = fitStroke(v, 1, 50);
    expect(n.map((x) => x.type)).toEqual(['aligned', 'free', 'aligned']);
    expect(dist(n[1].p, { x: 100, y: 0 })).toBeLessThan(1.5);
    for (const node of fitStroke(circle(100), 1, 90).slice(1, -1)) {
      expect(turnDeg(sub(node.p, node.hIn), sub(node.hOut, node.p))).toBeLessThan(1e-6);
    }
  });
  it('gives the same shape at any zoom', () => {
    const a = fitStroke(wave(), 1, 50);
    const b = fitStroke(scaled(wave(), 0.01), 0.01, 50);
    expect(b).toHaveLength(a.length);
    b.forEach((n, i) => expect(n.p.x * 100).toBeCloseTo(a[i].p.x, 3));
  });
  it('survives awkward input', () => {
    const dot = { x: 5, y: 5 };
    expect(fitStroke([], 1, 50)).toEqual([]);
    expect(fitStroke([dot, dot], 1, 50)).toEqual([]);
    const there = line({ x: 0, y: 0 }, { x: 80, y: 0 }, 20);
    for (const s of [[...there, ...[...there].reverse()], line({ x: 0, y: 0 }, { x: 1, y: 1 }, 1), circle(4), circle(0.5)]) {
      for (const n of fitStroke(s, 1, 100)) {
        for (const p of [n.p, n.hIn, n.hOut]) expect(Number.isFinite(p.x + p.y)).toBe(true);
      }
    }
  });
});

describe('editing', () => {
  const c = asCurve(fitStroke(wave(), 1, 80));
  it('moves a node with its handles and touches nothing else', () => {
    const m = moveNode(c, 1, { x: 5, y: -3 });
    expect(m.nodes[1].hIn.x - c.nodes[1].hIn.x).toBeCloseTo(5);
    expect(m.nodes[1].hOut.y - c.nodes[1].hOut.y).toBeCloseTo(-3);
    m.nodes.forEach((n, i) => i !== 1 && expect(n).toBe(c.nodes[i]));
  });
  it('keeps a round node in line and the opposite handle its length', () => {
    const n = c.nodes[1];
    const m = moveHandle(c, 1, 'hOut', { x: n.p.x + 10, y: n.p.y + 40 }).nodes[1];
    expect(turnDeg(sub(m.p, m.hIn), sub(m.hOut, m.p))).toBeLessThan(1e-6);
    expect(dist(m.p, m.hIn)).toBeCloseTo(dist(n.p, n.hIn));
  });
  it('moves one side only on a free node, and turns auto into manual', () => {
    const typed = (type: 'free' | 'auto') => asCurve(c.nodes.map((n) => ({ ...n, type })));
    const free = moveHandle(typed('free'), 1, 'hOut', { x: 0, y: 0 }).nodes[1];
    expect(free.hIn).toEqual(c.nodes[1].hIn);
    expect(moveHandle(typed('auto'), 1, 'hOut', { x: 0, y: 0 }).nodes[1].type).toBe('aligned');
  });
  it('never moves the unused handle on the end of an open curve', () => {
    expect(moveHandle(c, 0, 'hOut', { x: 9, y: 9 }).nodes[0].hIn).toEqual(c.nodes[0].hIn);
  });
});
