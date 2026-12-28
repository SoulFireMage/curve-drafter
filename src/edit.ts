// Changes to the nodes of a curve. Pure functions: each returns a new curve.
import { type Cubic, nearestOn, pointAt, split } from './bezier';
import { fitOne } from './fit';
import { type Curve, type CurveNode, type NodeType, segments } from './model';
import { resample } from './stroke';
import { type Vec, add, dist, len, lerp, mul, sub, unit } from './vec';

const THIRD = 1 / 3;
/** Share of the distance to the neighbour used by automatic handles (as Blender does). */
const AUTO_REACH = 0.39;

function neighbours(c: Curve, i: number): [CurveNode | null, CurveNode | null] {
  const n = c.nodes.length;
  if (c.closed) return [c.nodes[(i - 1 + n) % n], c.nodes[(i + 1) % n]];
  return [c.nodes[i - 1] ?? null, c.nodes[i + 1] ?? null];
}

export const isOpenEnd = (c: Curve, i: number): boolean => !c.closed && (i === 0 || i === c.nodes.length - 1);

/** Where the handles of an auto or vector node belong, given its neighbours. */
function calculated(c: Curve, i: number): CurveNode {
  const n = c.nodes[i];
  if (n.type !== 'auto' && n.type !== 'vector') return n;
  const [prev, next] = neighbours(c, i);
  if (n.type === 'vector' || !prev || !next) {
    return { ...n, hIn: prev ? lerp(n.p, prev.p, THIRD) : n.p, hOut: next ? lerp(n.p, next.p, THIRD) : n.p };
  }
  const a = sub(n.p, prev.p);
  const b = sub(next.p, n.p);
  const sum = add(unit(a), unit(b));
  // The line doubles straight back on itself: go round the end sideways.
  const dir = len(sum) > 1e-6 ? unit(sum) : { x: -unit(a).y, y: unit(a).x };
  return { ...n, hIn: add(n.p, mul(dir, -len(a) * AUTO_REACH)), hOut: add(n.p, mul(dir, len(b) * AUTO_REACH)) };
}

/** Recalculate a node and its two neighbours, wherever their handles are automatic. */
export function settle(c: Curve, i: number): Curve {
  const n = c.nodes.length;
  const near = new Set([i - 1, i, i + 1].map((j) => (c.closed ? (j + n) % n : j)));
  return { ...c, nodes: c.nodes.map((node, j) => (near.has(j) ? calculated(c, j) : node)) };
}

export function setNodeType(c: Curve, i: number, type: NodeType): Curve {
  const n = c.nodes[i];
  if (n.type === type) return c;
  let node: CurveNode = { ...n, type };
  if (type === 'aligned' && n.type !== 'auto' && !isOpenEnd(c, i)) {
    const a = sub(n.p, n.hIn);
    const b = sub(n.hOut, n.p);
    const sum = add(unit(a), unit(b));
    const dir = len(sum) > 1e-6 ? unit(sum) : { x: -unit(b).y, y: unit(b).x };
    node = { ...node, hIn: add(n.p, mul(dir, -len(a))), hOut: add(n.p, mul(dir, len(b))) };
  }
  const out = { ...c, nodes: c.nodes.map((m, j) => (j === i ? node : m)) };
  return type === 'auto' || type === 'vector' ? { ...out, nodes: out.nodes.map((m, j) => (j === i ? calculated(out, i) : m)) } : out;
}

/** After its handles were changed to keep the line's shape, a calculated node may need to become a manual one. */
function keepShape(c: Curve, i: number): Curve {
  const n = c.nodes[i];
  const want = calculated(c, i);
  const slack = 1e-6 * (1 + dist(n.hIn, n.hOut));
  if (dist(n.hIn, want.hIn) <= slack && dist(n.hOut, want.hOut) <= slack) return c;
  const type: NodeType = n.type === 'auto' ? 'aligned' : 'free';
  return { ...c, nodes: c.nodes.map((m, j) => (j === i ? { ...m, type } : m)) };
}

/** Add a node at the point of the curve nearest p, without changing its shape. */
export function addNode(c: Curve, p: Vec): { curve: Curve; node: number } {
  let best = { i: 0, t: 0.5, d: Infinity };
  const segs = segments(c);
  segs.forEach((s, i) => {
    const { t, d } = nearestOn(p, s);
    if (d < best.d) best = { i, t: Math.max(1e-4, Math.min(1 - 1e-4, t)), d };
  });
  const { i, t } = best;
  const [l, r] = split(segs[i], t);
  const j = (i + 1) % c.nodes.length;
  const nodes = c.nodes.map((n, k) => {
    let m = n;
    if (k === i) m = { ...m, hOut: l[1] };
    if (k === j) m = { ...m, hIn: r[2] };
    return m;
  });
  nodes.splice(i + 1, 0, { p: l[3], hIn: l[2], hOut: r[1], type: 'aligned' });
  let curve: Curve = { ...c, nodes };
  curve = keepShape(curve, i);
  curve = keepShape(curve, (i + 2) % nodes.length);
  return { curve, node: i + 1 };
}

/** Remove a node and join its neighbours, staying as close to the old line as one segment can. Null if no line is left. */
export function deleteNode(c: Curve, i: number): Curve | null {
  if (c.nodes.length <= 2) return null;
  const nodes = c.nodes.filter((_, j) => j !== i);
  if (isOpenEnd(c, i)) {
    const end = i === 0 ? 0 : nodes.length - 1;
    const side = i === 0 ? 'hIn' : 'hOut';
    nodes[end] = { ...nodes[end], [side]: nodes[end].p };
    return settle({ ...c, nodes }, end);
  }
  const n = c.nodes.length;
  const segs = segments(c);
  const before = segs[(i - 1 + n) % n];
  const after = segs[i];
  const joined = joinSegments(before, after);
  const a = (i - 1 + n) % n;
  const b = (i + 1) % n;
  const place = (j: number) => (j > i ? j - 1 : j);
  nodes[place(a)] = { ...nodes[place(a)], hOut: joined[1] };
  nodes[place(b)] = { ...nodes[place(b)], hIn: joined[2] };
  return settle(settle({ ...c, nodes }, place(a)), place(b));
}

function joinSegments(before: Cubic, after: Cubic): Cubic {
  const steps = 40;
  const points: Vec[] = [];
  for (let k = 0; k <= steps; k++) points.push(pointAt(before, k / steps));
  for (let k = 1; k <= steps; k++) points.push(pointAt(after, k / steps));
  const even = resample(points, points.slice(1).reduce((sum, p, k) => sum + dist(p, points[k]), 0) / 80);
  const heading = (from: Vec, ...to: Vec[]): Vec => unit(sub(to.find((q) => dist(q, from) > 1e-9) ?? from, from));
  const t1 = heading(before[0], before[1], before[2], before[3]);
  const t2 = heading(after[3], after[2], after[1], after[0]);
  if (even.length < 3) return [before[0], add(before[0], sub(before[1], before[0])), after[2], after[3]];
  return fitOne(even, t1, t2);
}

/** Close an open line. Ends within `reach` merge into one node; otherwise a straight side joins them. */
export function closeCurve(c: Curve, reach: number): Curve {
  if (c.closed || c.nodes.length < 2) return c;
  const first = c.nodes[0];
  const last = c.nodes[c.nodes.length - 1];
  if (c.nodes.length > 2 && dist(first.p, last.p) <= reach) {
    const merged = { ...c, closed: true, nodes: [meet(last, first), ...c.nodes.slice(1, -1)] };
    return smoothIfNearly(settle(merged, 0), 0);
  }
  const nodes = [...c.nodes];
  [nodes[nodes.length - 1], nodes[0]] = bridge(last, first);
  return { ...c, closed: true, nodes };
}

/** One node in place of two ends that nearly touch. */
function meet(last: CurveNode, first: CurveNode): CurveNode {
  const p = lerp(first.p, last.p, 0.5);
  return { p, hIn: add(last.hIn, sub(p, last.p)), hOut: add(first.hOut, sub(p, first.p)), type: 'free' };
}

/** Within about 35 degrees of straight on, make the line flow through. Otherwise it was meant as a corner. */
function smoothIfNearly(c: Curve, i: number): Curve {
  const n = c.nodes[i];
  const a = unit(sub(n.p, n.hIn));
  const b = unit(sub(n.hOut, n.p));
  return a.x * b.x + a.y * b.y > 0.82 ? setNodeType(c, i, 'aligned') : c;
}

/** Two ends joined by a straight side. */
function bridge(last: CurveNode, first: CurveNode): [CurveNode, CurveNode] {
  const side = (n: CurveNode): NodeType => (n.type === 'vector' ? 'vector' : 'free');
  return [
    { ...last, hOut: lerp(last.p, first.p, THIRD), type: side(last) },
    { ...first, hIn: lerp(first.p, last.p, THIRD), type: side(first) },
  ];
}

const reversed = (c: Curve): Curve => ({ ...c, nodes: [...c.nodes].reverse().map((n) => ({ ...n, hIn: n.hOut, hOut: n.hIn })) });

/** Join two open lines at their nearest ends, keeping the first one's name and style. If the other ends meet too, close the loop. */
export function joinCurves(a: Curve, b: Curve, reach: number): Curve {
  const options = [a, reversed(a)].flatMap((x) => [b, reversed(b)].map((y) => ({ x, y, gap: dist(x.nodes[x.nodes.length - 1].p, y.nodes[0].p) })));
  const { x, y, gap } = options.reduce((best, o) => (o.gap < best.gap ? o : best));
  const last = x.nodes[x.nodes.length - 1];
  const first = y.nodes[0];
  let out: Curve;
  if (gap <= reach) {
    const at = x.nodes.length - 1;
    out = settle({ ...a, nodes: [...x.nodes.slice(0, -1), meet(last, first), ...y.nodes.slice(1)] }, at);
    out = smoothIfNearly(out, at);
  } else {
    out = { ...a, nodes: [...x.nodes.slice(0, -1), ...bridge(last, first), ...y.nodes.slice(1)] };
  }
  return dist(out.nodes[0].p, out.nodes[out.nodes.length - 1].p) <= reach ? closeCurve(out, reach) : out;
}

/** Cut a loop at a node, which becomes both ends. */
export function openCurve(c: Curve, at: number): Curve {
  if (!c.closed) return c;
  const n = c.nodes[at];
  const type: NodeType = n.type === 'auto' ? 'aligned' : n.type;
  const rest = [...c.nodes.slice(at + 1), ...c.nodes.slice(0, at)];
  return { ...c, closed: false, nodes: [{ ...n, hIn: n.p, type }, ...rest, { ...n, hOut: n.p, type }] };
}
