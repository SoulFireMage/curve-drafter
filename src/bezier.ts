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
