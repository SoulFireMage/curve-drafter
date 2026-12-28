// Fitting cubic Beziers to a stroke: Schneider's algorithm (Graphics Gems, 1990),
// run separately between detected corners.
import { TOLERANCE_COARSE_PX, TOLERANCE_FINE_PX } from './constants';
import { type Cubic, pointAt } from './bezier';
import type { CurveNode } from './model';
import { findCorners, resample } from './stroke';
import { type Vec, add, dist, dot, mul, sub, unit } from './vec';

/** Detail slider (0 to 100) to fit tolerance in screen pixels. */
export function toleranceFor(detail: number): number {
  return TOLERANCE_COARSE_PX * (TOLERANCE_FINE_PX / TOLERANCE_COARSE_PX) ** (detail / 100);
}

/** Turn a pen stroke into curve nodes. */
export function fitStroke(points: readonly Vec[], px: number, detail: number): CurveNode[] {
  const s = resample(points, px);
  if (s.length < 2) return [];
  const tol = toleranceFor(detail);
  const reach = Math.max(3, Math.min(10, Math.round(tol * 2)));
  const cuts = [0, ...findCorners(s), s.length - 1];
  const cubics: Cubic[] = [];
  const cornerAfter = new Set<number>();
  for (let i = 1; i < cuts.length; i++) {
    const part = s.slice(cuts[i - 1], cuts[i] + 1);
    cubics.push(...fitCubics(part, startTangent(part, reach), startTangent([...part].reverse(), reach), tol * px, reach));
    cornerAfter.add(cubics.length);
  }
  const nodes: CurveNode[] = [];
  for (let i = 0; i <= cubics.length; i++) {
    const before = cubics[i - 1];
    const after = cubics[i];
    const p = after ? after[0] : before[3];
    const corner = i > 0 && i < cubics.length && cornerAfter.has(i);
    nodes.push({ p, hIn: before ? before[2] : p, hOut: after ? after[1] : p, type: corner ? 'free' : 'aligned' });
  }
  return nodes;
}

/** Direction the stroke leaves its first point, averaged so pen jitter doesn't tilt it. */
function startTangent(s: readonly Vec[], reach: number): Vec {
  let sum: Vec = { x: 0, y: 0 };
  for (let i = 1; i <= Math.min(reach, s.length - 1); i++) sum = add(sum, sub(s[i], s[0]));
  const t = unit(sum);
  return t.x || t.y ? t : unit(sub(s[s.length - 1], s[0]));
}

/** The single cubic that best follows a run of points, leaving along t1 and arriving from t2. */
export function fitOne(points: readonly Vec[], t1: Vec, t2: Vec): Cubic {
  return fitCubics(points, t1, t2, Infinity, 3)[0];
}

function fitCubics(s: readonly Vec[], t1: Vec, t2: Vec, tol: number, reach: number): Cubic[] {
  const last = s.length - 1;
  if (last < 2) {
    const d = dist(s[0], s[last]) / 3;
    return [[s[0], add(s[0], mul(t1, d)), add(s[last], mul(t2, d)), s[last]]];
  }
  let u = s.map((_, i) => i / last); // samples are evenly spaced
  let curve = solve(s, u, t1, t2);
  let worst = worstError(s, u, curve);
  // With no tolerance to meet (fitOne), polish for the full number of passes.
  const single = tol === Infinity;
  for (let pass = 0; pass < 8 && (single || (worst.error > tol && worst.error < tol * 4)); pass++) {
    u = u.map((t, i) => improve(curve, s[i], t));
    curve = solve(s, u, t1, t2);
    worst = worstError(s, u, curve);
  }
  if (worst.error <= tol) return [curve];
  const margin = Math.min(3, Math.floor(last / 2));
  const cut = Math.max(margin, Math.min(last - margin, worst.index));
  const k = Math.min(reach, cut, last - cut);
  let t = unit(sub(s[cut - k], s[cut + k]));
  if (!t.x && !t.y) t = unit(sub(s[cut - 1], s[cut]));
  return [
    ...fitCubics(s.slice(0, cut + 1), t1, t, tol, reach),
    ...fitCubics(s.slice(cut), mul(t, -1), t2, tol, reach),
  ];
}

/** Least-squares handle lengths for fixed ends and fixed tangents. */
function solve(s: readonly Vec[], u: readonly number[], t1: Vec, t2: Vec): Cubic {
  const a = s[0];
  const d = s[s.length - 1];
  let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
  for (let i = 0; i < s.length; i++) {
    const t = u[i];
    const r = 1 - t;
    const b1 = 3 * r * r * t;
    const b2 = 3 * r * t * t;
    const a1 = mul(t1, b1);
    const a2 = mul(t2, b2);
    const rest = sub(s[i], add(mul(a, r * r * r + b1), mul(d, t * t * t + b2)));
    c00 += dot(a1, a1);
    c01 += dot(a1, a2);
    c11 += dot(a2, a2);
    x0 += dot(a1, rest);
    x1 += dot(a2, rest);
  }
  const det = c00 * c11 - c01 * c01;
  const chord = dist(a, d);
  const arc = dist(s[0], s[1]) * (s.length - 1);
  let l1 = Math.abs(det) > 1e-12 ? (x0 * c11 - x1 * c01) / det : 0;
  let l2 = Math.abs(det) > 1e-12 ? (c00 * x1 - c01 * x0) / det : 0;
  // Backwards, vanishing or runaway handles: fall back to a plain guess and let splitting sort it out.
  const tiny = 1e-3 * arc;
  if (!(l1 > tiny && l2 > tiny && l1 < arc * 1.5 && l2 < arc * 1.5)) l1 = l2 = chord / 3;
  return [a, add(a, mul(t1, l1)), add(d, mul(t2, l2)), d];
}

function worstError(s: readonly Vec[], u: readonly number[], c: Cubic): { error: number; index: number } {
  let error = 0;
  let index = s.length >> 1;
  for (let i = 1; i < s.length - 1; i++) {
    const e = dist(pointAt(c, u[i]), s[i]);
    if (e > error) {
      error = e;
      index = i;
    }
  }
  return { error, index };
}

/** One Newton-Raphson step moving t towards the point of the curve nearest p. */
function improve(c: Cubic, p: Vec, t: number): number {
  const [a, b, e, f] = c;
  const r = 1 - t;
  const d = sub(pointAt(c, t), p);
  const v = add(add(mul(sub(b, a), 3 * r * r), mul(sub(e, b), 6 * r * t)), mul(sub(f, e), 3 * t * t));
  const w = add(mul(add(sub(e, mul(b, 2)), a), 6 * r), mul(add(sub(f, mul(e, 2)), b), 6 * t));
  const den = dot(v, v) + dot(d, w);
  return Math.abs(den) < 1e-12 ? t : Math.max(0, Math.min(1, t - dot(d, v) / den));
}
