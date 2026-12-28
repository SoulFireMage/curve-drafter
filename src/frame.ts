// The frame round picked lines in the Move tool, in screen pixels.
import { apply, corners, rotate } from './affine';
import type { App } from './app';
import { FRAME_MIN_PX, FRAME_MIDDLE_PX, FRAME_PAD_PX, ROTATE_ARM_PX } from './constants';
import { type Vec, dist, dot, lerp, sub } from './vec';
import { type Size, type View, toDoc, toScreen } from './view';

export interface Frame {
  /** Clockwise from the page's top left. */
  readonly corners: readonly Vec[];
  readonly turner: Vec;
  /** Where the turning arm meets the frame. */
  readonly arm: Vec;
}

/** Whether a point is within the frame, however it is turned. */
export function inFrame({ corners: [a, b, , d] }: Frame, p: Vec): boolean {
  const along = (to: Vec) => dot(sub(p, a), sub(to, a)) / Math.max(1e-9, dot(sub(to, a), sub(to, a)));
  return [along(b), along(d)].every((t) => t >= 0 && t <= 1);
}

/** Clear of the edges of the drawing area, so a finger or pen can reach it. */
const EDGE_PX = 24;

/** The first point on the way from a to b that is on screen and not `covered`, or a if there is none. */
function firstInReach(a: Vec, b: Vec, size: Size, covered: (p: Vec) => boolean): Vec {
  let [from, to] = [0, 1];
  for (const [p, q, end] of [[a.x, b.x, size.w], [a.y, b.y, size.h]]) {
    const [lo, hi] = [EDGE_PX, end - EDGE_PX];
    if (Math.abs(q - p) < 1e-9) {
      if (p < lo || p > hi) return a;
      continue;
    }
    const [t0, t1] = [(lo - p) / (q - p), (hi - p) / (q - p)];
    from = Math.max(from, Math.min(t0, t1));
    to = Math.min(to, Math.max(t0, t1));
  }
  if (from > to) return a;
  // What is left is no longer than the screen, so looking every few pixels is quick.
  const steps = Math.ceil(((to - from) * dist(a, b)) / 8);
  for (let i = 0; i <= steps; i++) {
    const p = lerp(a, b, from + ((to - from) * i) / Math.max(1, steps));
    if (!covered(p)) return p;
  }
  return lerp(a, b, from);
}

/** Follows the drag in progress unless `still`. */
export function frameOf(app: App, view: View, size: Size, still = false): Frame | null {
  const box = app.pickedBox;
  if (app.tool !== 'move' || !box) return null;
  // Laid out as if the page were square to the screen, then turned with it.
  const turn = rotate(view.angle ?? 0, view);
  const flat = { ...view, angle: 0 };
  const a = toScreen(flat, { x: box.x0, y: box.y0 });
  const b = toScreen(flat, { x: box.x1, y: box.y1 });
  const pad = (n: number) => Math.max(FRAME_PAD_PX, (FRAME_MIN_PX - n) / 2);
  const [px, py] = [pad(b.x - a.x), pad(b.y - a.y)];
  const outer = { x0: a.x - px, y0: a.y - py, x1: b.x + px, y1: b.y + py };
  const mid = (outer.x0 + outer.x1) / 2;
  const on = (y: number): Vec => apply(turn, { x: mid, y });
  const near = 12; // the handle is this big
  const covered = (p: Vec) => !!size.covered?.some((c) => p.x > c.x0 - near && p.x < c.x1 + near && p.y > c.y0 - near && p.y < c.y1 + near);
  const reachable = (p: Vec) => p.x >= EDGE_PX && p.y >= EDGE_PX && p.x <= size.w - EDGE_PX && p.y <= size.h - EDGE_PX && !covered(p);
  // The turning handle goes at the far side when there is no room by the top, and inside when there is no room at all.
  const [above, below] = [on(outer.y0 - ROTATE_ARM_PX), on(outer.y1 + ROTATE_ARM_PX)];
  let [turner, arm] = [above, on(outer.y0)];
  if (!reachable(above)) {
    if (reachable(below)) [turner, arm] = [below, on(outer.y1)];
    else {
      const middle = on((outer.y0 + outer.y1) / 2);
      turner = firstInReach(on(outer.y0), on(outer.y1), size, (p) => covered(p) || dist(p, middle) < FRAME_MIDDLE_PX);
    }
  }
  const { motion } = app;
  const follow = (p: Vec): Vec => (motion && !still ? toScreen(view, apply(motion, toDoc(view, p))) : p);
  return { corners: corners(outer).map((p) => follow(apply(turn, p))), turner: follow(turner), arm: follow(arm) };
}
