// Pen draws and edits, fingers only navigate. A mouse stands in for the pen on a desktop.
import { type Matrix, apply, boxAround, centre, move, reflection, resize, rotate, turned } from './affine';
import type { App } from './app';
import { CLOSE_MERGE_PX, DOUBLE_TAP_MS, DRAG_START_PX, GRAB_RADIUS_PX, HANDLE_PREFERENCE_PX, LONG_PRESS_MS, PALM_UNDO_MS, PAN_START_PX, ROTATE_CATCH_DEG, ROTATE_STEP_DEG, TWIST_START_DEG } from './constants';
import { frameOf, inFrame } from './frame';
import { type HandleSide, REFERENCE, inReference, liveHandles } from './model';
import type { Renderer } from './render';
import { type Vec, dist, dot, lerp, sub } from './vec';
import { type Size, type View, pinchView, screenMatrix, settleAngle, toDoc, toDocBy, toScreen, twist, wrapAngle, zoomView } from './view';

/** `via` maps the screen's side of a symmetrical line to the side its nodes describe, when the pen is on the reflection. */
type Grab = { node: number; side: HandleSide | null; via: Matrix | null };
type Hold = { kind: 'inside'; swap?: boolean } | { kind: 'corner'; opposite: Vec } | { kind: 'turn'; about: Vec };
type PenAction =
  | { kind: 'draw'; points: Vec[]; travelled: boolean }
  | { kind: 'line'; to: Vec; travelled: boolean }
  /** Move tool: hold is the part of the frame grabbed, or null when dragging out a box. */
  | { kind: 'arrange'; hold: Hold | null; from: Vec | null; to: Vec; moved: boolean }
  | { kind: 'press'; grab: Grab | null; from: Vec | null; moved: boolean; held?: ReturnType<typeof setTimeout> };

export interface Surface {
  view: View;
  readonly size: Size;
  /** The user moved the view, so it should no longer re-fit itself on rotation. */
  setView(v: View): void;
  /** True while the pen is down, when nothing else may respond. */
  setBusy(busy: boolean): void;
  /** Put away open menus. True if there were any. */
  dismiss(): boolean;
  /** The pen has gone far enough to be drawing a line, not tapping one. */
  lineStarted(): void;
  /** Open the menu for the selected node, beside this point. */
  openMenu(at: Vec): void;
}

/** Where a drag passed the starting distance. Measuring from there, nothing jumps and no movement is lost. */
function crossing(start: Vec, p: Vec): Vec {
  return lerp(start, p, Math.min(1, DRAG_START_PX / Math.max(1e-9, dist(start, p))));
}

export class Input {
  private pen: { id: number; start: Vec; action: PenAction } | null = null;
  private touches = new Map<number, Vec>();
  /** Touches to disregard until they lift: they were down when the pen landed, or landed after it. */
  private ignored = new Set<number>();
  private gesture: { before: View; at: number; moving: boolean; start: Vec } | null = null;
  /** How far the two fingers now down have twisted, the last such reading that was beyond doubt, and the page's angle when they began. */
  private twisting: { by: number; sure: number; from: number } | null = null;
  private lastTap: { node: number; at: number } | null = null;
  private pickedAt = -Infinity;
  private middle: { id: number; at: Vec } | null = null;

  constructor(private svg: SVGSVGElement, private app: App, private ink: Renderer, private surface: Surface) {
    svg.addEventListener('pointerdown', this.down);
    svg.addEventListener('pointermove', this.move);
    svg.addEventListener('pointerup', this.up);
    svg.addEventListener('pointercancel', this.cancel);
    svg.addEventListener('wheel', this.wheel, { passive: false });
  }

  private at(e: MouseEvent): Vec {
    const r = this.svg.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private down = (e: PointerEvent): void => {
    e.preventDefault();
    const p = this.at(e);
    if (e.pointerType === 'touch') {
      if (this.pen) {
        this.ignored.add(e.pointerId);
        return;
      }
      this.svg.setPointerCapture(e.pointerId);
      this.twisting = null;
      this.touches.set(e.pointerId, p);
      this.gesture ??= { before: this.surface.view, at: performance.now(), moving: false, start: p };
      return;
    }
    if (this.pen || this.middle) return;
    // A tap outside an open menu only closes it.
    if (this.surface.dismiss()) return;
    this.svg.setPointerCapture(e.pointerId);
    if (e.pointerType === 'mouse' && e.button !== 0) {
      if (e.button === 1) this.middle = { id: e.pointerId, at: p };
      return;
    }
    this.dropTouches();
    this.app.finish();
    this.surface.setBusy(true);
    if (this.app.tool === 'draw') {
      const points = [toDoc(this.surface.view, p)];
      this.pen = { id: e.pointerId, start: p, action: { kind: 'draw', points, travelled: false } };
      this.ink.startInk(this.surface.view.scale);
      this.ink.addInk(points);
    } else if (this.app.tool === 'line') {
      this.pen = { id: e.pointerId, start: p, action: { kind: 'line', to: p, travelled: false } };
      this.ink.startInk(this.surface.view.scale);
    } else if (this.app.tool === 'move') {
      this.pen = { id: e.pointerId, start: p, action: { kind: 'arrange', hold: this.takeHold(p), from: null, to: p, moved: false } };
    } else {
      const grab = this.grabAt(p);
      const action: PenAction = { kind: 'press', grab, from: null, moved: false };
      this.pen = { id: e.pointerId, start: p, action };
      if (grab && !grab.side) action.held = setTimeout(() => this.openMenu(grab), LONG_PRESS_MS);
    }
  };

  /** Ends the press, so nothing the pen does before it lifts can move the node. */
  private openMenu({ node, via }: Grab): void {
    const { app, surface } = this;
    if (this.pen) this.pen.action = { kind: 'press', grab: null, from: null, moved: true };
    this.lastTap = null;
    app.select(app.curveId, node);
    const { p } = app.curve!.nodes[node];
    surface.openMenu(toScreen(surface.view, via ? apply(via, p) : p));
  }

  /** The pen has landed: any hand already on the glass is resting, not navigating. */
  private dropTouches(): void {
    this.twisting = null;
    if (this.gesture?.moving && performance.now() - this.gesture.at < PALM_UNDO_MS) {
      this.surface.setView(this.gesture.before);
    }
    for (const id of this.touches.keys()) this.ignored.add(id);
    this.touches.clear();
    this.gesture = null;
  }

  private move = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      this.moveTouch(e);
      return;
    }
    const p = this.at(e);
    if (this.middle?.id === e.pointerId) {
      const v = this.surface.view;
      this.surface.setView({ ...v, x: v.x + p.x - this.middle.at.x, y: v.y + p.y - this.middle.at.y });
      this.middle.at = p;
      return;
    }
    if (this.pen?.id !== e.pointerId) return;
    const { action, start } = this.pen;
    if (action.kind === 'draw') {
      const batch = e.getCoalescedEvents?.() ?? [];
      const points = (batch.length ? batch : [e]).map((c) => this.at(c));
      if (!action.travelled && points.some((q) => dist(q, start) >= DRAG_START_PX)) {
        action.travelled = true;
        this.surface.lineStarted();
      }
      const inDoc = points.map((q) => toDoc(this.surface.view, q));
      action.points.push(...inDoc);
      this.ink.addInk(inDoc);
      return;
    }
    if (action.kind === 'line') {
      if (!action.travelled && dist(p, start) >= DRAG_START_PX) {
        action.travelled = true;
        this.surface.lineStarted();
      }
      action.to = p;
      const { view } = this.surface;
      if (action.travelled) this.ink.setLine(...this.app.snapLine(toDoc(view, start), toDoc(view, p), 1 / view.scale));
      return;
    }
    if (action.kind === 'arrange') {
      if (dist(p, start) >= DRAG_START_PX) action.moved = true;
      if (!action.moved) return;
      if (!action.from && action.hold?.kind === 'inside' && action.hold.swap) this.app.swapHalves();
      action.from ??= crossing(start, p);
      action.to = p;
      if (action.hold) this.arrange(action.hold, toDoc(this.surface.view, action.from), toDoc(this.surface.view, p));
      else this.ink.setBand(start, p);
      return;
    }
    if (dist(p, start) >= DRAG_START_PX) {
      action.moved = true;
      clearTimeout(action.held);
    }
    if (!action.moved || !action.grab) return;
    action.from ??= crossing(start, p);
    const { node, side, via } = action.grab;
    const { view } = this.surface;
    const by = toDocBy(view, sub(p, action.from));
    if (side) this.app.previewHandleMove(node, side, via ? turned(via, by) : by);
    else this.app.previewNodeMove(node, by, 1 / view.scale, via);
  };

  private up = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      this.endTouch(e.pointerId);
      return;
    }
    if (this.middle?.id === e.pointerId) this.middle = null;
    if (this.pen?.id !== e.pointerId) return;
    const { action, start } = this.pen;
    this.move(e); // the pen may have travelled since the last move event
    this.release();
    const { view } = this.surface;
    if (action.kind === 'draw') {
      if (action.travelled) this.app.addStroke(action.points, 1 / view.scale);
      else this.pick(start);
      return;
    }
    if (action.kind === 'line') {
      if (action.travelled) this.app.addLine(toDoc(view, start), toDoc(view, action.to), 1 / view.scale);
      else this.pick(start);
      return;
    }
    if (action.kind === 'arrange') {
      if (!action.moved) this.pickAt(start);
      else if (action.hold) this.app.finish();
      else this.app.pickInside(boxAround([start, action.to]), screenMatrix(view));
      return;
    }
    if (this.app.joining) {
      if (!action.moved) this.app.tapJoin(toDoc(view, start), GRAB_RADIUS_PX / view.scale, CLOSE_MERGE_PX / view.scale);
      return;
    }
    if (action.moved) {
      this.app.finish();
      return;
    }
    if (!action.grab) {
      this.pick(start);
      return;
    }
    const { node, side } = action.grab;
    const now = performance.now();
    if (!side && this.lastTap?.node === node && now - this.lastTap.at < DOUBLE_TAP_MS) {
      this.openMenu(action.grab);
      return;
    }
    this.lastTap = side ? null : { node, at: now };
    this.app.select(this.app.curveId, node);
  };

  private pick(p: Vec): void {
    const { view } = this.surface;
    const at = toDoc(view, p);
    const id = this.app.curveNear(at, GRAB_RADIUS_PX / view.scale);
    this.lastTap = null;
    const now = performance.now();
    // Tapping the selected line adds a node, but not on the second tap of a double tap that selected it.
    if (this.app.tool === 'adjust' && id && id === this.app.curveId) {
      if (now - this.pickedAt >= DOUBLE_TAP_MS) this.app.addNodeAt(at);
      return;
    }
    this.pickedAt = now;
    this.app.select(id);
  }

  /** Move tool tap: add or remove a line, or pick the picture behind them. */
  private pickAt(p: Vec): void {
    const { app } = this;
    const { view } = this.surface;
    const at = toDoc(view, p);
    const id = app.curveNear(at, GRAB_RADIUS_PX / view.scale);
    const picture = app.state.drawing.reference;
    if (id) app.togglePick(id, at);
    else if (picture?.visible && !picture.locked && inReference(picture, at)) app.pick([REFERENCE]);
    else app.pick([]);
  }

  /** Which part of the frame is under the pen. */
  private holdAt(p: Vec): Hold | null {
    const frame = frameOf(this.app, this.surface.view, this.surface.size);
    const box = this.app.pickedBox;
    if (!frame || !box) return null;
    const c = frame.corners;
    const targets: [Vec, Hold][] = [
      [frame.turner, { kind: 'turn', about: centre(box) }],
      [c[0], { kind: 'corner', opposite: { x: box.x1, y: box.y1 } }],
      [c[1], { kind: 'corner', opposite: { x: box.x0, y: box.y1 } }],
      [c[2], { kind: 'corner', opposite: { x: box.x0, y: box.y0 } }],
      [c[3], { kind: 'corner', opposite: { x: box.x1, y: box.y0 } }],
    ];
    const [at, hold] = targets.reduce((best, t) => (dist(p, t[0]) < dist(p, best[0]) ? t : best));
    if (dist(p, at) <= GRAB_RADIUS_PX) return hold;
    return inFrame(frame, p) ? { kind: 'inside' } : null;
  }

  /** What the pen takes hold of. On the other half of a symmetrical line, that half now leads. */
  private takeHold(p: Vec): Hold | null {
    const hold = this.holdAt(p);
    if (hold && hold.kind !== 'inside') return hold;
    const { view } = this.surface;
    if (!this.app.onOtherHalf(toDoc(view, p), GRAB_RADIUS_PX / view.scale, !!hold)) return hold;
    return { kind: 'inside', swap: true }; // only once it is dragged: a tap still means the line
  }

  private arrange(hold: Hold, from: Vec, to: Vec): void {
    const { app } = this;
    if (hold.kind === 'inside') {
      app.previewTransform(move(app.snapMove(sub(to, from))));
    } else if (hold.kind === 'corner') {
      const reach = sub(from, hold.opposite);
      const k = dot(sub(to, hold.opposite), reach) / Math.max(1e-9, dot(reach, reach));
      app.previewTransform(resize(Math.max(0.02, k), hold.opposite));
    } else {
      const angle = (v: Vec) => (Math.atan2(v.y - hold.about.y, v.x - hold.about.x) * 180) / Math.PI;
      const turned = angle(to) - angle(from);
      const step = Math.round(turned / ROTATE_STEP_DEG) * ROTATE_STEP_DEG;
      app.previewTransform(rotate(Math.abs(turned - step) <= ROTATE_CATCH_DEG ? step : turned, hold.about));
    }
  }

  private cancel = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      // Android cancels a touch when it decides it was a palm: put the view back.
      if (this.touches.has(e.pointerId) && this.gesture?.moving) this.surface.setView(this.gesture.before);
      this.endTouch(e.pointerId);
      return;
    }
    if (this.middle?.id === e.pointerId) this.middle = null;
    if (this.pen?.id !== e.pointerId) return;
    this.release();
    this.app.cancel();
  };

  private release(): void {
    if (this.pen?.action.kind === 'press') clearTimeout(this.pen.action.held);
    this.pen = null;
    this.ink.startInk(this.surface.view.scale);
    this.ink.setBand(null);
    this.surface.setBusy(false);
  }

  private endTouch(id: number): void {
    this.ignored.delete(id);
    if (!this.touches.delete(id)) return;
    this.twisting = null;
    if (this.touches.size === 0) this.gesture = null;
  }

  /** The palm-undo time counts from when the view first moves, however long the hand rested before that. */
  private startMoving(): void {
    if (!this.gesture || this.gesture.moving) return;
    this.gesture.moving = true;
    this.gesture.at = performance.now();
  }

  private moveTouch(e: PointerEvent): void {
    const from = this.touches.get(e.pointerId);
    if (!from || !this.gesture || this.ignored.has(e.pointerId)) return;
    const to = this.at(e);
    const [first, second] = [...this.touches.entries()];
    if (!second && !this.gesture.moving) {
      if (dist(to, this.gesture.start) < PAN_START_PX) return;
      this.startMoving();
      this.touches.set(e.pointerId, to);
      return;
    }
    this.startMoving();
    this.touches.set(e.pointerId, to);
    const v = this.surface.view;
    if (!second) {
      this.surface.setView({ ...v, x: v.x + to.x - from.x, y: v.y + to.y - from.y });
    } else if (e.pointerId === first[0]) {
      this.pinch(from, second[1], to, second[1]);
    } else if (e.pointerId === second[0]) {
      this.pinch(first[1], from, first[1], to);
    }
  }

  /** Two fingers zoom, move and, once they have clearly twisted, turn the page. */
  private pinch(a0: Vec, b0: Vec, a1: Vec, b1: Vec): void {
    const { view } = this.surface;
    const t = (this.twisting ??= { by: 0, sure: 0, from: view.angle ?? 0 });
    const by = twist(a0, b0, a1, b1);
    // In a very fast slide one finger can seem to pass the other, and which way round is anyone's guess. No hand turns
    // that far at once, so take whichever reading is closest to the last sure one.
    if (Math.abs(by) > 90) t.by = t.sure + wrapAngle(t.by + by - t.sure);
    else t.sure = t.by += by;
    // Only the total counts. The browser reports one finger at a time, so a fast slide looks like a twist until the
    // other finger catches up, and must then leave no trace.
    const past = Math.max(0, Math.abs(t.by) - TWIST_START_DEG);
    this.surface.setView(pinchView(view, a0, b0, a1, b1, past ? settleAngle(t.from + Math.sign(t.by) * past) : t.from));
  }

  private wheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (this.pen) return;
    const p = this.at(e);
    this.surface.setView(zoomView(this.surface.view, p, p, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))));
  };

  /** Nearest node or handle under the pen, leaning towards the selected node's handles. */
  private grabAt(p: Vec): Grab | null {
    const curve = this.app.curve;
    if (!curve || this.app.joining) return null;
    const { view } = this.surface;
    let best = Infinity;
    let grab: Grab | null = null;
    const consider = (at: Vec, bonus: number, g: Grab) => {
      const d = dist(p, toScreen(view, at));
      if (d <= GRAB_RADIUS_PX && d - bonus < best) {
        best = d - bonus;
        grab = g;
      }
    };
    const i = this.app.state.node;
    for (const via of curve.mirror ? [null, reflection(curve.mirror)] : [null]) {
      const seen = (v: Vec) => (via ? apply(via, v) : v);
      curve.nodes.forEach((n, node) => consider(seen(n.p), 0, { node, side: null, via }));
      if (i === null) continue;
      for (const side of liveHandles(curve, i)) consider(seen(curve.nodes[i][side]), HANDLE_PREFERENCE_PX, { node: i, side, via });
    }
    return grab;
  }
}
