// The view transform: screen = document * scale, turned by angle, + (x, y). Only this changes when zooming or turning.
import { type Matrix, apply, turned } from './affine';
import { FIT_MARGIN_PX, MAX_ZOOM, MIN_ZOOM, TWIST_CATCH_DEG } from './constants';
import { type Vec, dist, lerp } from './vec';

export interface View {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  /** Smallest zoom allowed. Lower than usual when a huge page had to be fitted. */
  readonly min?: number;
  /** How far the page is turned clockwise, in degrees from -180 to 180. */
  readonly angle?: number;
}
export interface Size {
  readonly w: number;
  readonly h: number;
  /** Parts of the drawing area that lie under buttons. */
  readonly covered?: readonly Box[];
}
export interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export function screenMatrix(v: View): Matrix {
  const r = ((v.angle ?? 0) * Math.PI) / 180;
  const [c, s] = [Math.cos(r) * v.scale, Math.sin(r) * v.scale];
  return { a: c, b: s, c: -s, d: c, e: v.x, f: v.y };
}
export const toScreen = (v: View, p: Vec): Vec => apply(screenMatrix(v), p);
/** A distance and direction on screen, as one in the document. */
export function toDocBy(v: View, by: Vec): Vec {
  const back = screenMatrix({ x: 0, y: 0, scale: 1 / v.scale, angle: -(v.angle ?? 0) });
  return turned(back, by);
}
export const toDoc = (v: View, p: Vec): Vec => toDocBy(v, { x: p.x - v.x, y: p.y - v.y });

/** The same angle, from -180 to 180. */
export const wrapAngle = (degrees: number): number => degrees - 360 * Math.round(degrees / 360);
/** Square to the screen, if nearly so. */
export function settleAngle(degrees: number): number {
  const square = Math.round(degrees / 90) * 90;
  return wrapAngle(Math.abs(degrees - square) <= TWIST_CATCH_DEG ? square : degrees);
}

/** Zoom by a factor, and turn to an angle, so that whatever was under `from` ends up under `to`. */
export function zoomView(v: View, from: Vec, to: Vec, factor: number, angle = v.angle ?? 0): View {
  const scale = Math.max(v.min ?? MIN_ZOOM, Math.min(MAX_ZOOM, v.scale * factor));
  const next = { ...v, scale, angle, x: 0, y: 0 };
  const at = toScreen(next, toDoc(v, from));
  return { ...next, x: to.x - at.x, y: to.y - at.y };
}

/** Two fingers moving from (a0, b0) to (a1, b1). */
export function pinchView(v: View, a0: Vec, b0: Vec, a1: Vec, b1: Vec, angle?: number): View {
  return zoomView(v, lerp(a0, b0, 0.5), lerp(a1, b1, 0.5), dist(a1, b1) / Math.max(1, dist(a0, b0)), angle);
}
/** How far two fingers twisted, in degrees clockwise. */
export function twist(a0: Vec, b0: Vec, a1: Vec, b1: Vec): number {
  const direction = (a: Vec, b: Vec) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  return wrapAngle(direction(a1, b1) - direction(a0, b0));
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
