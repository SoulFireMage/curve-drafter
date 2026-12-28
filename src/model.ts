import { type Matrix, apply, boxAround, corners, rotate } from './affine';
import { type Cubic, extent } from './bezier';
import { type Vec, add, dist, mul, sub, unit } from './vec';
import type { Box } from './view';

/** auto = Round (auto), aligned = Round (manual), vector = Sharp, straight sides, free = Sharp, curved sides. */
export type NodeType = 'auto' | 'aligned' | 'vector' | 'free';
/** 'cage' (uniform cubic B-spline) joins this in stage 4. */
export type CurveType = 'bezier';

export interface CurveNode {
  readonly p: Vec;
  /** Handle positions in document coordinates. The unused outer handles of an open curve sit on the node. */
  readonly hIn: Vec;
  readonly hOut: Vec;
  readonly type: NodeType;
}

export interface Curve {
  readonly id: string;
  readonly name: string;
  readonly curveType: CurveType;
  readonly nodes: readonly CurveNode[];
  readonly closed: boolean;
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly visible: boolean;
  readonly locked: boolean;
}

/** Stands for the reference picture among picked ids. Curves never have this id. */
export const REFERENCE = '#reference';

/** A picture to trace over. Never exported. */
export interface Reference {
  /** Which stored picture. The picture itself is kept apart, because it is large and never changes. */
  readonly image: string;
  /** Its centre. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly angle: number;
  readonly opacity: number;
  readonly visible: boolean;
  readonly locked: boolean;
}

export interface Grid {
  readonly size: number;
  readonly show: boolean;
  readonly snap: boolean;
}
export const NO_GRID: Grid = { size: 50, show: false, snap: false };

export interface Drawing {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly curves: readonly Curve[];
  readonly reference: Reference | null;
  readonly grid: Grid;
}

export type HandleSide = 'hIn' | 'hOut';

export function segments(c: Curve): Cubic[] {
  const out: Cubic[] = [];
  const n = c.nodes.length;
  for (let i = 0; i < (c.closed ? n : n - 1); i++) {
    const a = c.nodes[i];
    const b = c.nodes[(i + 1) % n];
    out.push([a.p, a.hOut, b.hIn, b.p]);
  }
  return out;
}

export function pathData(c: Curve): string {
  const f = (v: Vec) => `${+v.x.toFixed(3)} ${+v.y.toFixed(3)}`;
  const segs = segments(c);
  if (!segs.length) return '';
  return `M${f(segs[0][0])}` + segs.map((s) => `C${f(s[1])} ${f(s[2])} ${f(s[3])}`).join('') + (c.closed ? 'Z' : '');
}

/** Which handles of a node do anything: an open curve's ends have only one. */
export function liveHandles(c: Curve, i: number): HandleSide[] {
  const sides: HandleSide[] = [];
  if (c.closed || i > 0) sides.push('hIn');
  if (c.closed || i < c.nodes.length - 1) sides.push('hOut');
  return sides;
}

const withNode = (c: Curve, i: number, node: CurveNode): Curve => ({
  ...c,
  nodes: c.nodes.map((n, j) => (j === i ? node : n)),
});

export function moveNode(c: Curve, i: number, by: Vec): Curve {
  const n = c.nodes[i];
  return withNode(c, i, { ...n, p: add(n.p, by), hIn: add(n.hIn, by), hOut: add(n.hOut, by) });
}

/** Move one handle. On a round node the opposite handle swings to stay in line, keeping its length. */
export function moveHandle(c: Curve, i: number, side: HandleSide, to: Vec): Curve {
  const n = c.nodes[i];
  const other: HandleSide = side === 'hIn' ? 'hOut' : 'hIn';
  const type: NodeType = n.type === 'auto' ? 'aligned' : n.type === 'vector' ? 'free' : n.type;
  const dir = unit(sub(n.p, to));
  const swing = type === 'aligned' && (dir.x !== 0 || dir.y !== 0) && liveHandles(c, i).includes(other);
  const opposite = swing ? add(n.p, mul(dir, dist(n.p, n[other]))) : n[other];
  return withNode(c, i, side === 'hIn' ? { p: n.p, hIn: to, hOut: opposite, type } : { p: n.p, hIn: opposite, hOut: to, type });
}

export const replaceCurve = (d: Drawing, c: Curve): Drawing => ({
  ...d,
  curves: d.curves.map((x) => (x.id === c.id ? c : x)),
});

const boxes = new WeakMap<Curve, Box>();
/** Exact edges of the line's middle, ignoring its thickness. */
export function curveBox(c: Curve): Box {
  let box = boxes.get(c);
  if (!box) {
    const ends = segments(c).flatMap(([p, q, r, s]) => {
      const [x0, x1] = extent(p.x, q.x, r.x, s.x);
      const [y0, y1] = extent(p.y, q.y, r.y, s.y);
      return [{ x: x0, y: y0 }, { x: x1, y: y1 }];
    });
    box = boxAround(ends);
    boxes.set(c, box);
  }
  return box;
}

export function transformCurve(c: Curve, m: Matrix): Curve {
  return { ...c, nodes: c.nodes.map((n) => ({ ...n, p: apply(m, n.p), hIn: apply(m, n.hIn), hOut: apply(m, n.hOut) })) };
}

/** Corners of the reference picture, in order round it. */
export function referenceCorners(r: Reference): Vec[] {
  const flat = { x0: r.x - r.width / 2, y0: r.y - r.height / 2, x1: r.x + r.width / 2, y1: r.y + r.height / 2 };
  return corners(flat).map((p) => apply(rotate(r.angle, r), p));
}

export function inReference(r: Reference, p: Vec): boolean {
  const q = apply(rotate(-r.angle, r), p);
  return Math.abs(q.x - r.x) <= r.width / 2 && Math.abs(q.y - r.y) <= r.height / 2;
}

/** Move, turn or resize the picture. It is never flipped. */
export function transformReference(r: Reference, m: Matrix): Reference {
  const k = Math.hypot(m.a, m.b);
  const at = apply(m, r);
  return { ...r, ...at, width: r.width * k, height: r.height * k, angle: (r.angle + (Math.atan2(m.b, m.a) * 180) / Math.PI) % 360 };
}

export const snapTo = (grid: Grid, p: Vec): Vec =>
  grid.snap ? { x: Math.round(p.x / grid.size) * grid.size, y: Math.round(p.y / grid.size) * grid.size } : p;
