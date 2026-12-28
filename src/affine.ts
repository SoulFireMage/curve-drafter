// Moving, turning, resizing and flipping. All of these keep shapes similar, so round nodes stay round.
import type { Vec } from './vec';
import type { Box } from './view';

/** x' = a x + c y + e, y' = b x + d y + f */
export interface Matrix {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

export const apply = (m: Matrix, p: Vec): Vec => ({ x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f });
export const move = (by: Vec): Matrix => ({ a: 1, b: 0, c: 0, d: 1, e: by.x, f: by.y });
export const resize = (k: number, about: Vec): Matrix => ({ a: k, b: 0, c: 0, d: k, e: about.x * (1 - k), f: about.y * (1 - k) });
export function rotate(degrees: number, about: Vec): Matrix {
  const r = (degrees * Math.PI) / 180;
  const [c, s] = [Math.cos(r), Math.sin(r)];
  return { a: c, b: s, c: -s, d: c, e: about.x - c * about.x + s * about.y, f: about.y - s * about.x - c * about.y };
}
/** Do `first`, then `next`. */
export const compose = (first: Matrix, next: Matrix): Matrix => ({
  a: next.a * first.a + next.c * first.b,
  b: next.b * first.a + next.d * first.b,
  c: next.a * first.c + next.c * first.d,
  d: next.b * first.c + next.d * first.d,
  e: next.a * first.e + next.c * first.f + next.e,
  f: next.b * first.e + next.d * first.f + next.f,
});
export const flipAcross = (axis: 'x' | 'y', at: number): Matrix =>
  axis === 'x' ? { a: -1, b: 0, c: 0, d: 1, e: 2 * at, f: 0 } : { a: 1, b: 0, c: 0, d: -1, e: 0, f: 2 * at };

export const corners = (b: Box): Vec[] => [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }];
export const centre = (b: Box): Vec => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
export function boxAround(points: readonly Vec[]): Box {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x0, y0, x1, y1 };
}

/** The same as `apply`, for a distance and direction rather than a place. */
export const turned = (m: Matrix, v: Vec): Vec => ({ x: m.a * v.x + m.c * v.y, y: m.b * v.x + m.d * v.y });

/** A centre line, given by any two points on it. */
export type Axis = readonly [Vec, Vec];

export function reflection([p, q]: Axis): Matrix {
  const l = Math.hypot(q.x - p.x, q.y - p.y);
  const [x, y] = [(q.x - p.x) / l, (q.y - p.y) / l];
  const [a, b, d] = [2 * x * x - 1, 2 * x * y, 2 * y * y - 1];
  return { a, b, c: b, d, e: p.x - a * p.x - b * p.y, f: p.y - b * p.x - d * p.y };
}
/** The nearest point on the centre line. */
export function footOn(axis: Axis, v: Vec): Vec {
  const r = apply(reflection(axis), v);
  return { x: (v.x + r.x) / 2, y: (v.y + r.y) / 2 };
}
/** Whether two points are on the same side of the centre line. */
export function sameSide([p, q]: Axis, a: Vec, b: Vec): boolean {
  const side = (v: Vec) => (q.x - p.x) * (v.y - p.y) - (q.y - p.y) * (v.x - p.x);
  return side(a) * side(b) >= 0;
}
