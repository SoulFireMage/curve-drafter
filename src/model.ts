import type { Cubic } from './bezier';
import { type Vec, add, dist, mul, sub, unit } from './vec';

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

export interface Drawing {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly curves: readonly Curve[];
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
