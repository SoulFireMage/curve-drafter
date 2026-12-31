import { type Axis, type Matrix, apply, boxAround, corners, footOn, reflection, rotate } from './affine';
import { type Cubic, extent } from './bezier';
import { type Vec, add, dist, dot, mul, sub, unit } from './vec';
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
  /** Which of the drawing's layers it is on, counting from 0 at the back. */
  readonly layer: number;
  /**
   * Set for a symmetrical line. The nodes describe one side, and the other is always their reflection in this centre
   * line, so a change to either side is a change to both.
   */
  readonly mirror: Axis | null;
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

/** Drawing with symmetry: while on, new lines get a linked reflection. */
export interface Symmetry {
  readonly on: boolean;
  /** x: left and right sides match. y: top and bottom match. */
  readonly axis: 'x' | 'y';
  /** Where the centre line is. Null means the middle of the page. */
  readonly at: number | null;
}
export const NO_SYMMETRY: Symmetry = { on: false, axis: 'x', at: null };

export interface Layer {
  readonly name: string;
  readonly visible: boolean;
  readonly locked: boolean;
}
/** Every drawing has these three, back first. */
export const LAYERS: readonly Layer[] = [1, 2, 3].map((n) => ({ name: `Layer ${n}`, visible: true, locked: false }));

export interface Drawing {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** Back to front. Lines on a lower layer always come before those on a higher one. */
  readonly curves: readonly Curve[];
  readonly layers: readonly Layer[];
  /** The layer new lines go on. It is never hidden or locked, so a new line can't vanish. */
  readonly layer: number;
  readonly reference: Reference | null;
  readonly grid: Grid;
  readonly symmetry: Symmetry;
}

export const isOpenLayer = (l: Layer): boolean => l.visible && !l.locked;
/** Lines that can be seen: neither they nor their layer are hidden. */
export const isShown = (d: Drawing, c: Curve): boolean => c.visible && d.layers[c.layer].visible;
/** Lines the pen can pick and change. */
export const isEditable = (d: Drawing, c: Curve): boolean => c.visible && !c.locked && isOpenLayer(d.layers[c.layer]);
/** Lines sorted by layer, otherwise in the order given. */
export const inLayers = (curves: readonly Curve[]): readonly Curve[] =>
  curves.some((c, i) => i > 0 && c.layer < curves[i - 1].layer) ? [...curves].sort((a, b) => a.layer - b.layer) : curves;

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

export function centreLine({ symmetry: { axis, at }, width, height }: Drawing): Axis {
  if (axis === 'x') return [{ x: at ?? width / 2, y: 0 }, { x: at ?? width / 2, y: 1000 }];
  return [{ x: 0, y: at ?? height / 2 }, { x: 1000, y: at ?? height / 2 }];
}

const mapNodes = (c: Curve, m: Matrix): CurveNode[] =>
  c.nodes.map((n) => ({ ...n, p: apply(m, n.p), hIn: apply(m, n.hIn), hOut: apply(m, n.hOut) }));

/** The other side of a symmetrical line, as a line of its own. */
export const otherSide = (c: Curve): Curve | null => c.mirror && { ...c, mirror: null, nodes: mapNodes(c, reflection(c.mirror)) };

/** Path data for everything the line shows: both sides, if it is symmetrical. */
export function fullPath(c: Curve): string {
  const other = otherSide(c);
  return pathData(c) + (other ? pathData(other) : '');
}

export const isOpenEnd = (c: Curve, i: number): boolean => !c.closed && (i === 0 || i === c.nodes.length - 1);
export const onAxis = (axis: Axis, p: Vec): boolean => dist(p, footOn(axis, p)) < 1e-3;
/** An end where a symmetrical line meets its own reflection. It behaves like a node in the middle of a line. */
export const isAxisEnd = (c: Curve, i: number): boolean => !!c.mirror && isOpenEnd(c, i) && onAxis(c.mirror, c.nodes[i].p);

/** Take away the part of a handle that runs along the centre line, so the line flows straight across it. */
export function squareTo(axis: Axis, p: Vec, h: Vec): Vec {
  const along = unit(sub(axis[1], axis[0]));
  return sub(h, mul(along, dot(sub(h, p), along)));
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
  if (type === 'aligned' && isAxisEnd(c, i)) to = squareTo(c.mirror!, n.p, to);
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
/** Exact edges of the line's middle, both sides, ignoring its thickness. */
export function curveBox(c: Curve): Box {
  let box = boxes.get(c);
  if (!box) {
    const other = otherSide(c);
    const ends = [...segments(c), ...(other ? segments(other) : [])].flatMap(([p, q, r, s]) => {
      const [x0, x1] = extent(p.x, q.x, r.x, s.x);
      const [y0, y1] = extent(p.y, q.y, r.y, s.y);
      return [{ x: x0, y: y0 }, { x: x1, y: y1 }];
    });
    box = boxAround(ends);
    boxes.set(c, box);
  }
  return box;
}

/** Its two points stay the same distance apart, so shrinking again and again can't bring them together. */
function transformAxis([p, q]: Axis, m: Matrix): Axis {
  const at = apply(m, p);
  return [at, add(at, mul(unit(sub(apply(m, q), at)), 1000))];
}

export function transformCurve(c: Curve, m: Matrix): Curve {
  return { ...c, nodes: mapNodes(c, m), mirror: c.mirror && transformAxis(c.mirror, m) };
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
