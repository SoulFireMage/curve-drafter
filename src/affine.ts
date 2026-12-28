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
