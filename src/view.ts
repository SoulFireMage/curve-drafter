// The view transform: screen = document * scale + (x, y). Only this changes when zooming.
import { FIT_MARGIN_PX, MAX_ZOOM, MIN_ZOOM } from './constants';
import { type Vec, dist, lerp } from './vec';

export interface View {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  /** Smallest zoom allowed. Lower than usual when a huge page had to be fitted. */
  readonly min?: number;
}
export interface Size {
  readonly w: number;
  readonly h: number;
}
export interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export const toDoc = (v: View, p: Vec): Vec => ({ x: (p.x - v.x) / v.scale, y: (p.y - v.y) / v.scale });
export const toScreen = (v: View, p: Vec): Vec => ({ x: p.x * v.scale + v.x, y: p.y * v.scale + v.y });

/** Zoom by a factor so that whatever was under `from` ends up under `to`. */
export function zoomView(v: View, from: Vec, to: Vec, factor: number): View {
  const scale = Math.max(v.min ?? MIN_ZOOM, Math.min(MAX_ZOOM, v.scale * factor));
  const d = toDoc(v, from);
  return { ...v, scale, x: to.x - d.x * scale, y: to.y - d.y * scale };
}

/** Two fingers moving from (a0, b0) to (a1, b1). */
export function pinchView(v: View, a0: Vec, b0: Vec, a1: Vec, b1: Vec): View {
  return zoomView(v, lerp(a0, b0, 0.5), lerp(a1, b1, 0.5), dist(a1, b1) / Math.max(1, dist(a0, b0)));
}

export function fitView(box: Box, size: Size): View {
  const w = Math.max(1, box.x1 - box.x0);
  const h = Math.max(1, box.y1 - box.y0);
  const room = (n: number) => Math.max(20, n - 2 * FIT_MARGIN_PX);
  const scale = Math.min(MAX_ZOOM, room(size.w) / w, room(size.h) / h);
  return { scale, min: Math.min(MIN_ZOOM, scale), x: size.w / 2 - ((box.x0 + box.x1) / 2) * scale, y: size.h / 2 - ((box.y0 + box.y1) / 2) * scale };
}

/** Keep the same document point in the middle when the drawing area changes size (rotation). */
export function resizeView(v: View, before: Size, after: Size): View {
  return { ...v, x: v.x + (after.w - before.w) / 2, y: v.y + (after.h - before.h) / 2 };
}
