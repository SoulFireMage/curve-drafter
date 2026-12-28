// Pen draws and edits, fingers only navigate. A mouse stands in for the pen on a desktop.
import type { App } from './app';
import { DRAG_START_PX, GRAB_RADIUS_PX, HANDLE_PREFERENCE_PX, PALM_UNDO_MS, PAN_START_PX } from './constants';
import { type HandleSide, liveHandles } from './model';
import type { Renderer } from './render';
import { type Vec, dist, sub } from './vec';
import { type View, pinchView, toDoc, toScreen, zoomView } from './view';

type Grab = { node: number; side: HandleSide | null };
type PenAction =
  | { kind: 'draw'; points: Vec[]; travelled: boolean }
  | { kind: 'press'; grab: Grab | null; from: Vec | null; moved: boolean };

export interface Surface {
  view: View;
  /** The user moved the view, so it should no longer re-fit itself on rotation. */
  setView(v: View): void;
  /** True while the pen is down, when nothing else may respond. */
  setBusy(busy: boolean): void;
  sawInput(pointerType: string): void;
}

export class Input {
  private pen: { id: number; start: Vec; action: PenAction } | null = null;
  private touches = new Map<number, Vec>();
  /** Touches to disregard until they lift: they were down when the pen landed, or landed after it. */
  private ignored = new Set<number>();
  private gesture: { before: View; at: number; moving: boolean; start: Vec } | null = null;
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
    this.surface.sawInput(e.pointerType);
    const p = this.at(e);
    if (e.pointerType === 'touch') {
      if (this.pen) {
        this.ignored.add(e.pointerId);
        return;
      }
      this.svg.setPointerCapture(e.pointerId);
      this.touches.set(e.pointerId, p);
      this.gesture ??= { before: this.surface.view, at: performance.now(), moving: false, start: p };
      return;
    }
    if (this.pen || this.middle) return;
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
      this.ink.startInk();
      this.ink.addInk(points);
    } else {
      this.pen = { id: e.pointerId, start: p, action: { kind: 'press', grab: this.grabAt(p), from: null, moved: false } };
    }
  };

  /** The pen has landed: any hand already on the glass is resting, not navigating. */
  private dropTouches(): void {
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
      action.travelled ||= points.some((q) => dist(q, start) >= DRAG_START_PX);
      const inDoc = points.map((q) => toDoc(this.surface.view, q));
      action.points.push(...inDoc);
      this.ink.addInk(inDoc);
      return;
    }
    if (dist(p, start) >= DRAG_START_PX) action.moved = true;
    if (!action.moved || !action.grab) return;
    // Measure from where the drag began, so the node doesn't jump as the threshold is crossed.
    action.from ??= p;
    const { node, side } = action.grab;
    const px = sub(p, action.from);
    const by = { x: px.x / this.surface.view.scale, y: px.y / this.surface.view.scale };
    if (side) this.app.previewHandleMove(node, side, by);
    else this.app.previewNodeMove(node, by);
  };

  private up = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      this.endTouch(e.pointerId);
      return;
    }
    if (this.middle?.id === e.pointerId) this.middle = null;
    if (this.pen?.id !== e.pointerId) return;
    const { action, start } = this.pen;
    this.release();
    const { view } = this.surface;
    if (action.kind === 'draw') {
      if (action.travelled) this.app.addStroke(action.points, 1 / view.scale);
      else this.pick(start);
      return;
    }
    if (action.moved) this.app.finish();
    else if (action.grab) this.app.select(this.app.state.curveId, action.grab.node);
    else this.pick(start);
  };

  private pick(p: Vec): void {
    const { view } = this.surface;
    this.app.select(this.app.curveNear(toDoc(view, p), GRAB_RADIUS_PX / view.scale));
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
    this.pen = null;
    this.ink.startInk();
    this.surface.setBusy(false);
  }

  private endTouch(id: number): void {
    this.ignored.delete(id);
    if (!this.touches.delete(id)) return;
    if (this.touches.size === 0) this.gesture = null;
  }

  private moveTouch(e: PointerEvent): void {
    const from = this.touches.get(e.pointerId);
    if (!from || !this.gesture || this.ignored.has(e.pointerId)) return;
    const to = this.at(e);
    const [first, second] = [...this.touches.entries()];
    if (!second && !this.gesture.moving) {
      if (dist(to, this.gesture.start) < PAN_START_PX) return;
      this.gesture.moving = true;
      this.touches.set(e.pointerId, to);
      return;
    }
    this.gesture.moving = true;
    this.touches.set(e.pointerId, to);
    const v = this.surface.view;
    if (!second) {
      this.surface.setView({ ...v, x: v.x + to.x - from.x, y: v.y + to.y - from.y });
    } else if (e.pointerId === first[0]) {
      this.surface.setView(pinchView(v, from, second[1], to, second[1]));
    } else if (e.pointerId === second[0]) {
      this.surface.setView(pinchView(v, first[1], from, first[1], to));
    }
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
    if (!curve) return null;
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
    curve.nodes.forEach((n, i) => consider(n.p, 0, { node: i, side: null }));
    const i = this.app.state.node;
    if (i !== null) {
      for (const side of liveHandles(curve, i)) consider(curve.nodes[i][side], HANDLE_PREFERENCE_PX, { node: i, side });
    }
    return grab;
  }
}
