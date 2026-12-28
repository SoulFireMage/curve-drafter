import { type Vec, dist, lerp } from './vec';

export type Cubic = readonly [Vec, Vec, Vec, Vec];

export function pointAt([a, b, c, d]: Cubic, t: number): Vec {
  const s = 1 - t;
  const k0 = s * s * s;
  const k1 = 3 * s * s * t;
  const k2 = 3 * s * t * t;
  const k3 = t * t * t;
  return { x: k0 * a.x + k1 * b.x + k2 * c.x + k3 * d.x, y: k0 * a.y + k1 * b.y + k2 * c.y + k3 * d.y };
}

/** Distance from p to a line segment. */
export function distToSegment(p: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return dist(p, lerp(a, b, t));
}

/** Approximate distance from p to a cubic: plenty for picking a line with a pen. */
export function distToCubic(p: Vec, c: Cubic, steps = 48): number {
  let best = Infinity;
  let prev = c[0];
  for (let i = 1; i <= steps; i++) {
    const q = pointAt(c, i / steps);
    best = Math.min(best, distToSegment(p, prev, q));
    prev = q;
  }
  return best;
}

/** Closest point on a cubic: its parameter and distance. */
export function nearestOn(p: Vec, c: Cubic): { t: number; d: number } {
  const steps = 64;
  let t = 0;
  let d = Infinity;
  for (let i = 0; i <= steps; i++) {
    const e = dist(p, pointAt(c, i / steps));
    if (e < d) {
      d = e;
      t = i / steps;
    }
  }
  for (let step = 0.5 / steps; step > 1e-7; step /= 2) {
    for (const u of [t - step, t + step]) {
      if (u < 0 || u > 1) continue;
      const e = dist(p, pointAt(c, u));
      if (e < d) {
        d = e;
        t = u;
      }
    }
  }
  return { t, d };
}

/** de Casteljau: two cubics that together trace exactly the same line. */
export function split([a, b, c, d]: Cubic, t: number): [Cubic, Cubic] {
  const ab = lerp(a, b, t);
  const bc = lerp(b, c, t);
  const cd = lerp(c, d, t);
  const abc = lerp(ab, bc, t);
  const bcd = lerp(bc, cd, t);
  const m = lerp(abc, bcd, t);
  return [[a, ab, abc, m], [m, bcd, cd, d]];
}

/** The smallest and largest value a cubic reaches in one coordinate. */
export function extent(a: number, b: number, c: number, d: number): [number, number] {
  const at = (t: number) => pointAt([{ x: a, y: 0 }, { x: b, y: 0 }, { x: c, y: 0 }, { x: d, y: 0 }], t).x;
  // Turning points: qa t^2 + qb t + qc = 0
  const qa = d - 3 * c + 3 * b - a;
  const qb = 2 * (c - 2 * b + a);
  const qc = b - a;
  const roots: number[] = [];
  if (Math.abs(qa) < 1e-12) {
    if (Math.abs(qb) > 1e-12) roots.push(-qc / qb);
  } else {
    const disc = qb * qb - 4 * qa * qc;
    if (disc >= 0) roots.push((-qb + Math.sqrt(disc)) / (2 * qa), (-qb - Math.sqrt(disc)) / (2 * qa));
  }
  const values = [a, d, ...roots.filter((t) => t > 0 && t < 1).map(at)];
  return [Math.min(...values), Math.max(...values)];
}
