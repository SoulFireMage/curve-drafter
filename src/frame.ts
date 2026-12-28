// The frame round picked lines in the Move tool, in screen pixels.
import { apply, corners } from './affine';
import type { App } from './app';
import { FRAME_MIN_PX, FRAME_PAD_PX, ROTATE_ARM_PX } from './constants';
import type { Vec } from './vec';
import { type Size, type View, toDoc, toScreen } from './view';

export interface Frame {
  /** Clockwise from top left, as it was before any drag in progress. */
  readonly corners: readonly Vec[];
  readonly turner: Vec;
  /** Where the turning arm meets the frame. */
  readonly arm: Vec;
}

/** Follows the drag in progress unless `still`. */
export function frameOf(app: App, view: View, size: Size, still = false): Frame | null {
  const box = app.pickedBox;
  if (app.tool !== 'move' || !box) return null;
  const a = toScreen(view, { x: box.x0, y: box.y0 });
  const b = toScreen(view, { x: box.x1, y: box.y1 });
  const pad = (n: number) => Math.max(FRAME_PAD_PX, (FRAME_MIN_PX - n) / 2);
  const [px, py] = [pad(b.x - a.x), pad(b.y - a.y)];
  const outer = { x0: a.x - px, y0: a.y - py, x1: b.x + px, y1: b.y + py };
  const mid = (outer.x0 + outer.x1) / 2;
  // The turning handle goes below when there is no room above, and inside when there is no room at all.
  const above = outer.y0 - ROTATE_ARM_PX >= 24;
  const below = outer.y1 + ROTATE_ARM_PX <= size.h - 24;
  const armY = above || !below ? outer.y0 : outer.y1;
  const turnY = above ? outer.y0 - ROTATE_ARM_PX : below ? outer.y1 + ROTATE_ARM_PX : Math.max(24, outer.y0 + ROTATE_ARM_PX);
  const { motion } = app;
  const follow = (p: Vec): Vec => (motion && !still ? toScreen(view, apply(motion, toDoc(view, p))) : p);
  return { corners: corners(outer).map(follow), turner: follow({ x: mid, y: turnY }), arm: follow({ x: mid, y: armY }) };
}
