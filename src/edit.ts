// Changes to the nodes of a curve. Pure functions: each returns a new curve.
import { type Axis, apply, footOn, reflection } from './affine';
import { type Cubic, nearestOn, pointAt, split } from './bezier';
import { fitOne } from './fit';
import { type Curve, type CurveNode, type NodeType, isAxisEnd, isOpenEnd, onAxis, otherSide, segments, squareTo } from './model';
import { resample } from './stroke';
import { type Vec, add, dist, dot, len, lerp, mul, sub, unit } from './vec';

const THIRD = 1 / 3;
/** Share of the distance to the neighbour used by automatic handles (as Blender does). */
const AUTO_REACH = 0.39;

function neighbours(c: Curve, i: number): [Vec | null, Vec | null] {
  const n = c.nodes.length;
  if (c.closed) return [c.nodes[(i - 1 + n) % n].p, c.nodes[(i + 1) % n].p];
  const [prev, next] = [c.nodes[i - 1]?.p ?? null, c.nodes[i + 1]?.p ?? null];
  if (!isAxisEnd(c, i)) return [prev, next];
  // On the centre line, the neighbour on the far side is the reflection of the one on this side.
  const far = apply(reflection(c.mirror!), (prev ?? next)!);
  return [prev ?? far, next ?? far];
}

/** Where the handles of an auto or vector node belong, given its neighbours. */
function calculated(c: Curve, i: number): CurveNode {
  const n = c.nodes[i];
  if (n.type !== 'auto' && n.type !== 'vector') return n;
  const [prev, next] = neighbours(c, i);
  // An open line's end has only one handle in use.
  const live = (hIn: Vec, hOut: Vec): CurveNode => ({
    ...n,
    hIn: c.closed || i > 0 ? hIn : n.p,
    hOut: c.closed || i < c.nodes.length - 1 ? hOut : n.p,
  });
  if (n.type === 'vector' || !prev || !next) return live(prev ? lerp(n.p, prev, THIRD) : n.p, next ? lerp(n.p, next, THIRD) : n.p);
  const a = sub(n.p, prev);
  const b = sub(next, n.p);
  const sum = add(unit(a), unit(b));
  let dir = unit(sum);
  if (len(sum) <= 1e-6) {
    // The line doubles straight back on itself: go round the end sideways, on whichever side it already does.
    dir = { x: -unit(a).y, y: unit(a).x };
    if (dot(dir, sub(n.hOut, n.p)) < -1e-9 || dot(dir, sub(n.p, n.hIn)) < -1e-9) dir = mul(dir, -1);
  }
  return live(add(n.p, mul(dir, -len(a) * AUTO_REACH)), add(n.p, mul(dir, len(b) * AUTO_REACH)));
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
  if (type === 'aligned' && n.type !== 'auto' && isAxisEnd(c, i)) node = squared(c.mirror!, node, i === 0 ? 'hOut' : 'hIn');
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

/** Turn an end's handle square to the centre line, keeping its length. */
function squared(axis: Axis, n: CurveNode, side: 'hIn' | 'hOut'): CurveNode {
  const flat = sub(squareTo(axis, n.p, n[side]), n.p);
  if (len(flat) < 1e-9) return { ...n, type: 'free' }; // it runs along the centre line, so there is no smooth way across
  return { ...n, [side]: add(n.p, mul(unit(flat), dist(n.p, n[side]))) };
}

/** Whether a tiny tick beside the centre line would be squashed to almost nothing if its end `i` went from `p` to `foot`. */
export function collapses(c: Curve, i: number, p: Vec, foot: Vec, reach: number): boolean {
  const other = c.nodes[i === 0 ? c.nodes.length - 1 : 0].p;
  const tiny = onAxis(c.mirror!, other) && c.nodes.every((m, j) => j === i || dist(m.p, foot) <= 2 * reach);
  return tiny && dist(other, foot) < dist(other, p) / 2;
}

/** If an end of a symmetrical line is within `reach` of the centre line, put it exactly there, to meet its reflection. */
export function landOnAxis(c: Curve, i: number, reach: number, wasThere = false): Curve {
  if (!c.mirror || !isOpenEnd(c, i)) return c;
  const n = c.nodes[i];
  const foot = footOn(c.mirror, n.p);
  if (dist(foot, n.p) > reach) return c;
  if (!wasThere && collapses(c, i, n.p, foot, reach)) return c;
  const by = sub(foot, n.p);
  const landed: CurveNode = { ...n, p: foot, hIn: add(n.hIn, by), hOut: add(n.hOut, by) };
  const put = (node: CurveNode): Curve => settle({ ...c, nodes: c.nodes.map((m, j) => (j === i ? node : m)) }, i);
  if (wasThere || n.type === 'vector' || n.type === 'auto') return put(landed);
  // The same rule as closing a loop: nearly straight across means flow through, anything else is a corner.
  const side = i === 0 ? 'hOut' : 'hIn';
  const smooth = squared(c.mirror, { ...landed, type: 'aligned' }, side);
  const across = dot(unit(sub(landed[side], foot)), unit(sub(smooth[side], foot))) > 0.95;
  return put(across ? smooth : { ...landed, type: 'free' });
}

/** Lies wholly along the centre line. */
export const liesOn = (axis: Axis, c: Curve): boolean => segments(c).flat().every((p) => onAxis(axis, p));

/** Make a line symmetrical. Ends within `reach` of the centre line meet it. A line that ends up lying along it stays ordinary. */
export function linked(c: Curve, axis: Axis, reach: number): Curve {
  const last = c.nodes.length - 1;
  const off = (i: number) => dist(c.nodes[i].p, footOn(axis, c.nodes[i].p));
  const order = off(0) <= off(last) ? [0, last] : [last, 0]; // nearest first
  const out = order.reduce<Curve>((o, i) => landOnAxis(o, i, reach), { ...c, mirror: axis });
  return liesOn(axis, out) ? { ...out, mirror: null } : out;
}

/** Has an end that is not already joined to its reflection. */
export const hasFreeEnd = (c: Curve): boolean => !c.closed && !(isAxisEnd(c, 0) && isAxisEnd(c, c.nodes.length - 1));

/** A symmetrical line as ordinary lines: one, where its sides meet on the centre line, or else two. */
export function outlines(c: Curve): Curve[] {
  const other = otherSide(c);
  if (!other) return [c];
  const near = { ...c, mirror: null };
  if (liesOn(c.mirror!, c)) return [near]; // both sides are the same line
  const last = c.nodes.length - 1;
  const [startMeets, endMeets] = [isAxisEnd(c, 0), isAxisEnd(c, last)];
  if (!startMeets && !endMeets) return [near, other];
  const back = reversed(other).nodes;
  if (!endMeets) return [{ ...near, nodes: [...back.slice(0, -1), { ...c.nodes[0], hIn: back[last].hIn }, ...c.nodes.slice(1)] }];
  const end = { ...c.nodes[last], hOut: back[0].hOut };
  if (!startMeets) return [{ ...near, nodes: [...c.nodes.slice(0, -1), end, ...back.slice(1)] }];
  const start = { ...c.nodes[0], hIn: back[last].hIn };
  return [{ ...near, closed: true, nodes: [start, ...c.nodes.slice(1, -1), end, ...back.slice(1, -1)] }];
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

/** An end of an open line. `far` when it is on the reflected side of a symmetrical one. */
export interface End {
  readonly id: string;
  readonly end: 'first' | 'last';
  readonly far: boolean;
  readonly p: Vec;
}

/** The ends of a line that are not already joined to something. */
export function freeEnds(c: Curve): End[] {
  if (c.closed) return [];
  const other = otherSide(c);
  return (['first', 'last'] as const).flatMap((end) => {
    const i = end === 'first' ? 0 : c.nodes.length - 1;
    if (isAxisEnd(c, i)) return [];
    const near: End = { id: c.id, end, far: false, p: c.nodes[i].p };
    return other ? [near, { ...near, far: true, p: other.nodes[i].p }] : [near];
  });
}

/** Both ordinary, or both symmetrical about the same centre line. Otherwise one line can't stand for the two. */
export const canPair = (a: Curve, b: Curve): boolean => (a.mirror && b.mirror ? b.mirror.every((p) => onAxis(a.mirror!, p)) : !a.mirror && !b.mirror);

/** One straight side, which has nothing to enclose. */
function isStraight(c: Curve): boolean {
  const [a, b] = c.nodes;
  // If it ends where it began, a handle gives the direction instead.
  const along = unit(sub([b.p, a.hOut, b.hIn].find((p) => dist(p, a.p) > 1e-6) ?? a.p, a.p));
  const off = (p: Vec) => Math.abs(along.x * (p.y - a.p.y) - along.y * (p.x - a.p.x));
  return c.nodes.length === 2 && off(a.hOut) < 1e-3 && off(b.hIn) < 1e-3;
}

/** Whether these two ends can be joined into one line. */
export function endsPair(a: Curve, x: End, b: Curve, y: End): boolean {
  if (a.id !== b.id) return canPair(a, b);
  // The two ends of one side make a loop. An end and its own reflection meet in the middle.
  return x.far === y.far ? x.end !== y.end && !isStraight(a) : x.end === y.end;
}

/** Join two chosen ends. `node` is where they meet. The first line's name and style are kept. */
export function joinEnds(a: Curve, x: End, b: Curve, y: End, reach: number): { curve: Curve; node: number } {
  if (a.id === b.id) {
    if (x.far === y.far) return { curve: closeCurve(a, reach), node: 0 };
    const curve = meetReflection(a, x.end, reach);
    return { curve, node: x.end === 'first' ? 0 : curve.nodes.length - 1 };
  }
  const second = x.far === y.far ? b : { ...otherSide(b)!, mirror: b.mirror };
  const from = x.end === 'last' ? a : reversed(a);
  return { curve: joinInOrder(from, y.end === 'first' ? second : reversed(second), reach), node: a.nodes.length - 1 };
}

/** Carry an end of a symmetrical line to the centre line: it moves there if close, or a straight side fills the gap. */
function meetReflection(c: Curve, end: End['end'], reach: number): Curve {
  if (end === 'first') return reversed(meetReflection(reversed(c), 'last', reach));
  const last = c.nodes[c.nodes.length - 1];
  const foot = footOn(c.mirror!, last.p);
  const landed = landOnAxis(c, c.nodes.length - 1, reach / 2); // each side goes half way
  if (isAxisEnd(landed, c.nodes.length - 1)) return landed;
  const [from, to] = bridge(last, { p: foot, hIn: foot, hOut: foot, type: 'vector' });
  return { ...c, nodes: [...c.nodes.slice(0, -1), from, to] };
}

/** Join two open lines at their nearest ends, keeping the first one's name and style. If the other ends meet too, close the loop. */
export function joinCurves(a: Curve, b: Curve, reach: number): Curve {
  const other = otherSide(b);
  const seconds = [b, other && { ...other, mirror: b.mirror }].flatMap((y) => (y ? [y, reversed(y)] : []));
  // An end on the centre line is already joined to the other side.
  const firsts = [a, reversed(a)].filter((x) => !isAxisEnd(x, x.nodes.length - 1));
  const options = firsts.flatMap((x) =>
    seconds.filter((y) => !isAxisEnd(y, 0)).map((y) => ({ x, y, gap: dist(x.nodes[x.nodes.length - 1].p, y.nodes[0].p) })),
  );
  const { x, y } = options.reduce((best, o) => (o.gap < best.gap ? o : best));
  return joinInOrder(x, y, reach);
}

/** Join the end of x to the start of y. */
function joinInOrder(x: Curve, y: Curve, reach: number): Curve {
  const last = x.nodes[x.nodes.length - 1];
  const first = y.nodes[0];
  const gap = dist(last.p, first.p);
  let out: Curve;
  if (gap <= reach) {
    const at = x.nodes.length - 1;
    out = settle({ ...x, nodes: [...x.nodes.slice(0, -1), meet(last, first), ...y.nodes.slice(1)] }, at);
    out = smoothIfNearly(out, at);
  } else {
    out = { ...x, nodes: [...x.nodes.slice(0, -1), ...bridge(last, first), ...y.nodes.slice(1)] };
  }
  if (isAxisEnd(out, 0) || isAxisEnd(out, out.nodes.length - 1)) return out;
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
