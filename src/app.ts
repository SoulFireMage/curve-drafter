// Application state and the actions on it. No DOM in here.
import { type Axis, type Matrix, apply, turned, boxAround, centre, compose, corners, flipAcross, footOn, move, reflection, sameSide } from './affine';
import { distToCubic } from './bezier';
import { AXIS_SNAP_PX, DEFAULT_DETAIL, PAGE_HEIGHT, PAGE_WIDTH, STROKE_COLOUR, STROKE_WIDTH, WIDTHS } from './constants';
import { type End, addNode, canPair, closeCurve, collapses, deleteNode, endsPair, freeEnds, hasFreeEnd, joinCurves, joinEnds, landOnAxis, liesOn, linked, openCurve, outlines, setNodeType, settle } from './edit';
import { fitStroke } from './fit';
import { History } from './history';
import {
  type Curve,
  type CurveNode,
  type Drawing,
  type Grid,
  type HandleSide,
  LAYERS,
  type Layer,
  NO_GRID,
  NO_SYMMETRY,
  type NodeType,
  REFERENCE,
  type Reference,
  type Symmetry,
  centreLine,
  curveBox,
  inLayers,
  isAxisEnd,
  isEditable,
  isOpenLayer,
  otherSide,
  isOpenEnd,
  moveHandle,
  moveNode,
  onAxis,
  referenceCorners,
  replaceCurve,
  segments,
  snapTo,
  transformCurve,
  transformReference,
} from './model';
import { trimHooks } from './stroke';
import { type Vec, add, dist, sub } from './vec';
import type { Box } from './view';

export type Tool = 'draw' | 'line' | 'adjust' | 'move';
export type Side = 'left' | 'right' | 'above' | 'below';

export interface Style {
  readonly stroke: string;
  readonly strokeWidth: number;
}

export interface State {
  /** Changes when a different drawing is opened, so slow work can tell whether it is still wanted. */
  readonly doc: number;
  readonly drawing: Drawing;
  /** Selected lines, or the reference picture alone. Never a hidden or locked line. */
  readonly picked: readonly string[];
  /** Selected node, when exactly one line is picked. */
  readonly node: number | null;
  /**
   * Set while the selected curve is newly drawn: until it is reshaped or deselected, Detail refits it from the
   * original stroke, and Width and Colour apply to it. A straight line has no stroke to refit.
   * `axis` is the centre line it was drawn with, if symmetry was on.
   * `pen` is the pen's width when the line was drawn, or last followed Width. `loose` once the pen has been set
   * differently for finer work: Width then no longer applies to the line.
   */
  readonly fresh: { readonly points: readonly Vec[] | null; readonly px: number; readonly detail: number; readonly axis?: Axis; readonly pen?: number; readonly loose?: boolean } | null;
  /**
   * For picked symmetrical lines, whether the reflected half leads in the Move tool. Lines missing from here follow the rest.
   * Forgotten when something else is picked.
   */
  readonly halves: Readonly<Record<string, boolean>>;
  /** The last clones made, and how each differs from what it was cloned from. Cloning them again repeats that step. */
  readonly cloned: { readonly ids: readonly string[]; readonly step: Matrix; readonly how: string } | null;
  /** For new lines. Kept here so that undoing a style change also puts the toolbar back. */
  readonly style: Style;
  /** Auto-thin: the zoom at which `style` is the true width. Zoomed in further, the pen thins to match. Null when off. */
  readonly thinFrom: number | null;
}

let docs = 0;
const blank = (): State => ({
  doc: ++docs,
  drawing: { name: 'My drawing', width: PAGE_WIDTH, height: PAGE_HEIGHT, curves: [], layers: LAYERS, layer: 0, reference: null, grid: NO_GRID, symmetry: NO_SYMMETRY },
  picked: [],
  node: null,
  fresh: null,
  cloned: null,
  halves: {},
  style: { stroke: STROKE_COLOUR, strokeWidth: STROKE_WIDTH },
  thinFrom: null,
});

/** When meeting the centre line would flatten a line onto it, leave the line where it was instead. */
const keepLinked = (c: Curve): Partial<Curve> => (c.mirror ? c : {});

const sameEnd = (a: End, b: End): boolean => a.id === b.id && a.end === b.end && a.far === b.far;

const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id) => b.includes(id));

/** "Wing", "Wing copy", "Wing copy 2"... Adds the name to those taken. */
function copyName(name: string, taken: Set<string>): string {
  const base = `${name.replace(/ copy( \d+)?$/, '')} copy`;
  let out = base;
  for (let n = 2; taken.has(out); n++) out = `${base} ${n}`;
  taken.add(out);
  return out;
}

/** The offered width closest to the one wanted, judged by proportion. */
const nearestWidth = (w: number): number =>
  WIDTHS.reduce((best, x) => (Math.abs(Math.log(x / w)) < Math.abs(Math.log(best / w)) ? x : best));

export class App {
  tool: Tool = 'draw';
  detail = DEFAULT_DETAIL;
  private history = new History<State>(blank());
  /** An edit in progress. It becomes one undo step when finished, or vanishes if cancelled. */
  private preview: State | null = null;
  /** How far the picked lines have been moved so far in this drag, so the frame can follow. */
  motion: Matrix | null = null;

  constructor(private changed: () => void) {}

  private waiting: (() => void)[] = [];
  private penDown = false;
  /** Told by the input code when the pen lands and lifts. */
  setBusy(busy: boolean): void {
    this.penDown = busy;
    if (!busy) for (const go of this.waiting.splice(0)) go();
  }
  /** Resolves once the pen is up and what it was doing is finished, so slow work never changes things under it. */
  async idle(): Promise<void> {
    while (this.penDown) await new Promise<void>((go) => this.waiting.push(go));
  }

  get state(): State {
    return this.preview ?? this.history.present;
  }
  /** The drawing without any edit still in progress. */
  get committed(): Drawing {
    return this.history.present.drawing;
  }
  /** The selected line, if exactly one is. */
  get curve(): Curve | null {
    const { picked, drawing } = this.state;
    return picked.length === 1 ? (drawing.curves.find((c) => c.id === picked[0]) ?? null) : null;
  }
  get curveId(): string | null {
    return this.curve?.id ?? null;
  }
  get pickedCurves(): Curve[] {
    const ids = new Set(this.state.picked);
    return this.state.drawing.curves.filter((c) => ids.has(c.id));
  }
  /** Whether the pen picks lines on every open layer, or only on the current one, so that others can't get in its way. */
  allLayers = false;
  private inReach(d: Drawing, c: Curve): boolean {
    return isEditable(d, c) && (this.allLayers || c.layer === d.layer);
  }
  readonly canEdit = (c: Curve): boolean => this.inReach(this.state.drawing, c);
  get anyEditable(): boolean {
    return this.state.drawing.curves.some(this.canEdit);
  }
  get referencePicked(): boolean {
    return this.state.picked[0] === REFERENCE;
  }
  get canUndo(): boolean {
    return this.history.canUndo || this.preview !== null;
  }
  get canRedo(): boolean {
    return this.history.canRedo && this.preview === null;
  }
  get style(): Style {
    return this.state.style;
  }

  setTool(tool: Tool): void {
    this.finish();
    this.tool = tool;
    this.joining = null;
    this.limitPicks();
    this.changed();
  }

  /** Only Move works on several lines, or on the picture. Nothing works on lines the pen can't pick. */
  private limitPicks(): void {
    const { picked, drawing } = this.state;
    const can = new Set(drawing.curves.filter(this.canEdit).map((c) => c.id));
    if (this.joining && !this.anyFreeEnd) this.joining = null;
    if (this.joining?.first && !can.has(this.joining.first.id)) this.joining = { first: null };
    if (this.tool !== 'move' && (picked.length > 1 || this.referencePicked)) {
      this.pick([]);
      return;
    }
    const keep = picked.filter((id) => id === REFERENCE || can.has(id));
    if (keep.length < picked.length) this.pick(keep, this.settledHalves());
  }

  // Undo ---------------------------------------------------------------------------------------------

  finish(): void {
    if (this.preview) this.history.commit(this.preview);
    this.cancel();
  }
  cancel(): void {
    this.preview = null;
    this.motion = null;
    this.syncDetail();
  }
  undo(): void {
    this.finish();
    this.joining = null;
    this.travel(() => this.history.undo());
    this.limitPicks();
    this.syncDetail();
  }
  redo(): void {
    this.finish();
    this.joining = null;
    this.travel(() => this.history.redo());
    this.limitPicks();
    this.syncDetail();
  }
  /** Undo and redo stay on the layer being drawn on, unless what they change is the layers themselves. */
  private travel(go: () => void): void {
    const { doc } = this.history.present;
    const { layers, layer } = this.committed;
    go();
    const { present } = this.history;
    if (present.doc === doc && present.drawing.layers === layers && present.drawing.layer !== layer) this.history.replace({ ...present, drawing: { ...present.drawing, layer } });
  }
  /** The slider shows the detail of the line it would refit. */
  private syncDetail(): void {
    if (this.state.fresh?.points) this.detail = this.state.fresh.detail;
    this.changed();
  }
  /** One undo step. */
  private commit(change: Partial<State>): void {
    this.finish();
    this.joining = null;
    const next = { ...this.state, ...(change.picked && { halves: {} }), ...change };
    const curves = inLayers(next.drawing.curves);
    if (curves !== next.drawing.curves) next.drawing = { ...next.drawing, curves };
    // Numbers are used again after a line is deleted, so a new line must not inherit an old clone's step.
    const gone = next.cloned?.ids.some((id) => !next.drawing.curves.some((c) => c.id === id));
    this.history.commit(gone ? { ...next, cloned: null } : next);
    this.changed();
  }
  private commitDrawing(change: Partial<Drawing>, more: Partial<State> = {}): void {
    this.finish();
    this.commit({ drawing: { ...this.state.drawing, ...change }, ...more });
  }

  // Making lines -------------------------------------------------------------------------------------

  /** A finished pen stroke becomes a selected curve. `px` is one screen pixel in document units. */
  addStroke(raw: readonly Vec[], px: number): void {
    this.finish();
    const points = trimHooks(raw, px);
    const nodes = fitStroke(points, px, this.detail);
    if (nodes.length < 2) return;
    this.addCurve(nodes, { points, px, detail: this.detail }, px);
  }

  /** Onto the grid, if snapping is on, and onto the centre line when near it with symmetry on. */
  snap(p: Vec, px: number): Vec {
    const { grid, symmetry } = this.committed;
    return (symmetry.on && this.ontoAxis(centreLine(this.committed), p, px)) || snapTo(grid, p);
  }
  /** Where a point close to the centre line meets it, stepping along it by the grid. The line itself may be off the grid. */
  private ontoAxis(axis: Axis, p: Vec, px: number): Vec | null {
    const foot = footOn(axis, p);
    if (Math.hypot(foot.x - p.x, foot.y - p.y) > AXIS_SNAP_PX * px) return null;
    return footOn(axis, snapTo(this.committed.grid, foot));
  }

  /** Both ends of a straight line. A short tick beside the centre line meets it with one end only, so it isn't lost. */
  snapLine(a: Vec, b: Vec, px: number): [Vec, Vec] {
    const [from, to] = [this.snap(a, px), this.snap(b, px)];
    const { grid, symmetry } = this.committed;
    const axis = centreLine(this.committed);
    if (!symmetry.on || !onAxis(axis, from) || !onAxis(axis, to)) return [from, to];
    if (Math.hypot(to.x - from.x, to.y - from.y) > Math.hypot(b.x - a.x, b.y - a.y) / 2) return [from, to];
    const off = (p: Vec) => Math.hypot(footOn(axis, p).x - p.x, footOn(axis, p).y - p.y);
    return off(a) <= off(b) ? [from, snapTo(grid, b)] : [snapTo(grid, a), to];
  }

  /** A straight line, ready to have nodes added and be pulled into shape. */
  addLine(a: Vec, b: Vec, px: number): void {
    this.finish();
    const [from, to] = this.snapLine(a, b, px);
    if (from.x === to.x && from.y === to.y) return;
    const end = (p: Vec): CurveNode => ({ p, hIn: p, hOut: p, type: 'vector' });
    this.addCurve([end(from), end(to)], { points: null, px, detail: this.detail }, px);
  }

  private addCurve(nodes: readonly CurveNode[], fresh: State['fresh'], px: number): void {
    const { drawing } = this.state;
    const axis = centreLine(drawing);
    const [n] = this.freeNumbers(1);
    const curve: Curve = {
      id: `curve-${n}`,
      name: `Curve ${n}`,
      curveType: 'bezier',
      nodes,
      closed: false,
      ...this.penStyle(1 / px),
      visible: true,
      locked: false,
      layer: drawing.layer,
      mirror: null,
    };
    const whole = nodes.length === 2 ? settle(curve, 0) : curve;
    const curves = [...drawing.curves, drawing.symmetry.on ? linked(whole, axis, AXIS_SNAP_PX * px) : whole];
    this.commitDrawing({ curves }, { picked: [curve.id], node: null, fresh: fresh && { ...fresh, pen: curve.strokeWidth, ...(drawing.symmetry.on ? { axis } : {}) } });
  }

  private freeNumbers(count: number): number[] {
    const { curves } = this.state.drawing;
    const used = new Set(curves.map((c) => c.id));
    const out: number[] = [];
    for (let n = curves.length + 1; out.length < count; n++) if (!used.has(`curve-${n}`)) out.push(n);
    return out;
  }

  /** Detail slider moved: refit the new curve live, or just set the default for the next one. */
  previewDetail(detail: number): void {
    this.detail = detail;
    const { fresh, drawing } = this.state;
    const curve = this.curve;
    if (fresh?.points && curve) {
      const nodes = fitStroke(fresh.points, fresh.px, detail);
      this.preview = {
        ...this.state,
        drawing: replaceCurve(drawing, fresh.axis ? linked({ ...curve, nodes }, fresh.axis, AXIS_SNAP_PX * fresh.px) : { ...curve, nodes }),
        node: null,
        fresh: { ...fresh, detail },
      };
    }
    this.changed();
  }

  // Selecting ----------------------------------------------------------------------------------------

  select(curveId: string | null, node: number | null = null): void {
    if (this.curveId === curveId && this.state.node === node && (curveId || !this.state.picked.length)) return;
    const keep = this.curveId === curveId;
    this.finish();
    const now = this.history.present;
    this.history.replace({ ...now, picked: curveId ? [curveId] : [], halves: keep ? now.halves : {}, node, fresh: keep ? now.fresh : null });
    this.changed();
  }
  pick(ids: readonly string[], halves: State['halves'] = {}): void {
    this.finish();
    this.history.replace({ ...this.history.present, picked: ids, halves, node: null, fresh: null });
    this.changed();
  }
  /** `at` is where it was tapped: on a symmetrical line, that half then follows the pen. */
  togglePick(id: string, at?: Vec): void {
    let { halves } = this.state;
    const c = this.state.drawing.curves.find((x) => x.id === id);
    if (at && c?.mirror) {
      const off = (p: Vec) => Math.min(...segments(c).map((s) => distToCubic(p, s)));
      halves = { ...halves, [id]: off(apply(reflection(c.mirror), at)) < off(at) };
    }
    const picked = this.referencePicked ? [] : this.state.picked;
    this.pick(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id], halves);
  }
  get allPicked(): boolean {
    const can = this.state.drawing.curves.filter(this.canEdit);
    return can.length > 0 && !this.referencePicked && this.state.picked.length === can.length;
  }
  pickAll(): void {
    this.pick(this.allPicked ? [] : this.state.drawing.curves.filter(this.canEdit).map((c) => c.id));
  }
  /** Add every line that lies wholly inside the box, once `seen` has mapped it to where the box was drawn. */
  pickInside(box: Box, seen: Matrix = move({ x: 0, y: 0 })): void {
    const within = (c: Curve | null) => {
      const b = c && curveBox(transformCurve(c, seen));
      return !!b && b.x0 >= box.x0 && b.y0 >= box.y0 && b.x1 <= box.x1 && b.y1 <= box.y1;
    };
    const halves = { ...this.state.halves };
    const inside = this.state.drawing.curves.filter((c) => {
      if (!this.canEdit(c)) return false;
      if (!c.mirror) return within(c);
      // One half of a symmetrical line is enough, and is then the half that follows the pen.
      const [near, far] = [within({ ...c, mirror: null }), within(otherSide(c))];
      if (near !== far) halves[c.id] = far;
      return near || far;
    });
    const before = this.referencePicked ? [] : this.state.picked;
    this.pick([...new Set([...before, ...inside.map((c) => c.id)])], halves);
  }

  /** Nearest visible, unlocked curve within `reach` document units. */
  curveNear(p: Vec, reach: number): string | null {
    // Anywhere on a thick line counts. Where lines overlap, the one whose middle is nearest wins, then the one on top.
    let best = { gap: reach, d: Infinity };
    let id: string | null = null;
    for (const c of this.state.drawing.curves) {
      if (!this.canEdit(c)) continue;
      const far = Math.max(reach, c.strokeWidth / 2);
      const b = curveBox(c);
      if (p.x < b.x0 - far || p.x > b.x1 + far || p.y < b.y0 - far || p.y > b.y1 + far) continue;
      for (const q of c.mirror ? [p, apply(reflection(c.mirror), p)] : [p]) {
        for (const s of segments(c)) {
          const d = distToCubic(q, s);
          const gap = d <= c.strokeWidth / 2 ? 0 : d;
          if (gap < best.gap || (gap === best.gap && d <= best.d)) {
            best = { gap, d };
            id = c.id;
          }
        }
      }
    }
    return id;
  }

  // Reshaping one line -------------------------------------------------------------------------------

  /** Drags always work from the committed curve, so rounding never builds up along the way. */
  /** `via` is set when the pen is on the reflection: `by` is then how far that moved, and it is what snaps to the grid. */
  previewNodeMove(i: number, by: Vec, px = 0, via: Matrix | null = null): void {
    const { grid } = this.committed;
    const curve = this.history.present.drawing.curves.find((c) => c.id === this.curveId);
    if (!curve) return;
    const p = via ? apply(via, curve.nodes[i].p) : curve.nodes[i].p;
    const wasThere = isAxisEnd(curve, i);
    const to = add(p, by);
    let meets = curve.mirror && isOpenEnd(curve, i) ? this.ontoAxis(curve.mirror, to, px) : null;
    if (meets && !wasThere && collapses(curve, i, to, meets, AXIS_SNAP_PX * px)) meets = null;
    let target = meets || snapTo(grid, to);
    // The grid must not drop one end of a simple line onto the other, leaving a dot.
    const end = curve.nodes[1 - i]?.p;
    if (curve.nodes.length === 2 && dist(target, via ? apply(via, end) : end) < 1e-6) target = to;
    const seen = sub(target, p);
    const step = via ? turned(via, seen) : seen;
    if (step.x === 0 && step.y === 0) this.cancel();
    else this.previewEdit(i, (c) => landOnAxis(settle(moveNode(c, i, step), i), i, AXIS_SNAP_PX * px, wasThere));
  }
  previewHandleMove(i: number, side: HandleSide, by: Vec): void {
    this.previewEdit(i, (c) => moveHandle(c, i, side, add(c.nodes[i][side], by)));
  }
  private previewEdit(node: number, edit: (c: Curve) => Curve): void {
    this.preview = null;
    const base = this.history.present;
    const { curve } = this;
    if (!curve) return;
    this.preview = { ...base, drawing: replaceCurve(base.drawing, edit(curve)), node, fresh: null };
    this.changed();
  }

  addNodeAt(p: Vec): void {
    const c = this.curve;
    if (!c) return;
    // On a symmetrical line, the pen may be on either side.
    const q = c.mirror ? apply(reflection(c.mirror), p) : p;
    const near = (v: Vec) => Math.min(...segments(c).map((s) => distToCubic(v, s)));
    const { curve, node } = addNode(c, near(q) < near(p) ? q : p);
    this.commitCurve(curve, node);
  }
  setNodeType(type: NodeType): void {
    const { curve, state } = this;
    if (curve && state.node !== null) this.commitCurve(setNodeType(curve, state.node, type), state.node);
  }
  deleteNode(): void {
    const { curve, state } = this;
    if (!curve || state.node === null || isAxisEnd(curve, state.node)) return;
    const left = deleteNode(curve, state.node);
    if (left) this.commitCurve(left, null);
    else this.deletePicked();
  }
  /** Close an open line, or open a loop at the selected node. */
  toggleClosed(reach: number): void {
    const { curve, state } = this;
    if (!curve) return;
    this.commitCurve(curve.closed ? openCurve(curve, state.node ?? 0) : closeCurve(curve, reach), null);
  }
  private commitCurve(curve: Curve, node: number | null): void {
    this.finish();
    if (curve === this.curve) return;
    this.commit({ drawing: replaceCurve(this.state.drawing, curve), node, fresh: null });
  }

  // Style --------------------------------------------------------------------------------------------

  /** Width and Colour act on picked lines in Adjust and Move, and otherwise on new ones. */
  private get styling(): Curve[] {
    return this.tool === 'adjust' || this.tool === 'move' ? this.pickedCurves : [];
  }
  shownStyle(zoom: number): Style {
    return this.styling[0] ?? this.penStyle(zoom);
  }
  /** What the pen draws with at this zoom. */
  penStyle(zoom: number): Style {
    const { style, thinFrom } = this.state;
    return thinFrom === null ? style : { ...style, strokeWidth: nearestWidth((style.strokeWidth * thinFrom) / zoom) };
  }
  /** Whether Auto-thin has changed the pen since the newest line was drawn. */
  private thinned(zoom: number): boolean {
    const { fresh } = this.state;
    return !!fresh && this.penStyle(zoom).strokeWidth !== fresh.pen;
  }
  /** Auto-thin keeps the pen the same thickness on screen as you zoom. Lines already drawn never change. */
  setThin(on: boolean, zoom: number): void {
    this.finish();
    this.history.replace({ ...this.state, style: this.penStyle(zoom), thinFrom: on ? zoom : null });
    this.changed();
  }
  setStyle(change: Partial<Style>, zoom = 1): void {
    this.finish();
    const { state } = this;
    const chosen = this.styling;
    // Choosing a width says what it should be at this zoom.
    const rescale = !chosen.length && change.strokeWidth !== undefined && state.thinFrom !== null;
    const style = chosen.length ? state.style : { ...state.style, ...change };
    const thinFrom = rescale ? zoom : state.thinFrom;
    // The newest line follows, unless zooming has since changed the pen: then the new width isn't meant for it.
    const newest = chosen.length || !state.fresh ? null : this.curve;
    const follows = newest && (change.strokeWidth === undefined || !(state.fresh!.loose || this.thinned(zoom)));
    let { fresh } = state;
    if (fresh && newest) fresh = follows ? { ...fresh, pen: change.strokeWidth ?? fresh.pen } : { ...fresh, loose: true };
    const targets = new Set(chosen.length ? chosen : follows ? [newest] : []);
    let any = false;
    const curves = state.drawing.curves.map((c) => {
      const next = { ...c, ...change };
      if (!targets.has(c) || (next.stroke === c.stroke && next.strokeWidth === c.strokeWidth)) return c;
      any = true;
      return next;
    });
    if (any) this.commit({ style, thinFrom, fresh, drawing: { ...state.drawing, curves } });
    else this.history.replace({ ...state, style, thinFrom, fresh });
    this.changed();
  }

  // Whole lines --------------------------------------------------------------------------------------

  /** Edges of what is picked, before any drag in progress. Null if nothing is. */
  get pickedBox(): Box | null {
    const { drawing, picked } = this.history.present;
    if (picked[0] === REFERENCE) return drawing.reference && boxAround(referenceCorners(drawing.reference));
    const { matched } = this;
    return this.boxOf(this.basePicked.map((c) => (matched ? this.activeHalf(c) : c)));
  }
  private boxOf(curves: readonly Curve[]): Box | null {
    const points = curves.flatMap((c) => corners(curveBox(c)));
    return points.length ? boxAround(points) : null;
  }

  // Symmetrical lines in the Move tool -------------------------------------------------------------------
  private wantMatched = true;
  /** What is picked, as it was before any drag in progress. */
  private get basePicked(): Curve[] {
    const { drawing, picked } = this.history.present;
    const ids = new Set(picked);
    return drawing.curves.filter((c) => ids.has(c.id));
  }
  get anyLinked(): boolean {
    return this.basePicked.some((c) => c.mirror);
  }
  /** Sides that meet in the middle would be torn apart by moving them opposite ways, so those move as one. */
  get canMatch(): boolean {
    const linkedOnes = this.basePicked.filter((c) => c.mirror);
    return linkedOnes.length > 0 && !linkedOnes.some((c) => isAxisEnd(c, 0) || isAxisEnd(c, c.nodes.length - 1));
  }
  /** Moving one half of a symmetrical line moves the other to match, about a centre line that stays put. */
  get matched(): boolean {
    return this.wantMatched && this.canMatch;
  }
  setMatched(on: boolean): void {
    this.finish();
    this.wantMatched = on;
    this.changed();
  }
  private isFar(c: Curve): boolean {
    const { halves } = this.history.present;
    if (!c.mirror || c.id in halves) return halves[c.id] ?? false;
    // Nobody said which half, so take the one on the same side as the rest.
    const middle = (x: Curve) => centre(curveBox({ ...x, mirror: null }));
    const linkedOnes = this.basePicked.filter((x) => x.mirror);
    const lead = linkedOnes.find((x) => x.id in halves) ?? linkedOnes[0];
    if (!lead) return false;
    const at = halves[lead.id] ? apply(reflection(lead.mirror!), middle(lead)) : middle(lead);
    return !sameSide(c.mirror, at, middle(c));
  }
  /** Which half of each picked line leads, written down so that it holds even when they are moved across the centre line. */
  private settledHalves(turned = false): State['halves'] {
    return Object.fromEntries(this.basePicked.filter((c) => c.mirror).map((c) => [c.id, this.isFar(c) !== turned]));
  }
  private activeHalf(c: Curve): Curve {
    return (this.isFar(c) && otherSide(c)) || { ...c, mirror: null };
  }
  /** The pen is on the other halves of what is picked, so those now follow it. */
  swapHalves(): void {
    this.finish();
    this.history.replace({ ...this.history.present, halves: this.settledHalves(true) });
    this.changed();
  }
  /** Whether the pen is on the other half of what is picked, not the half that moves now. `inFrame` if that is under it too. */
  onOtherHalf(p: Vec, reach: number, inFrame: boolean): boolean {
    if (!this.matched) return false;
    const off = (c: Curve) => Math.min(...segments(c).map((s) => distToCubic(p, s)));
    const others = this.basePicked.flatMap((c) => (c.mirror ? [this.isFar(c) ? { ...c, mirror: null } : otherSide(c)!] : []));
    const near = Math.min(...others.map(off));
    if (near <= reach && near < Math.min(...this.basePicked.map((c) => off(this.activeHalf(c))))) return true;
    const within = (b: Box) => p.x >= b.x0 - reach && p.x <= b.x1 + reach && p.y >= b.y0 - reach && p.y <= b.y1 + reach;
    return !inFrame && others.some((c) => within(curveBox(c)));
  }
  private arranged(c: Curve, m: Matrix, matched: boolean): Curve {
    if (!matched || !c.mirror) return transformCurve(c, m);
    const r = reflection(c.mirror);
    const own = this.isFar(c) ? compose(compose(r, m), r) : m;
    return { ...transformCurve({ ...c, mirror: null }, own), mirror: c.mirror };
  }
  /** Which halves move, and how. A step can only be repeated in the way it was made. */
  private how(curves: readonly Curve[]): string {
    return this.matched ? curves.map((c) => (this.isFar(c) ? 'far' : 'near')).join() : 'together';
  }
  /** Keep a move on the grid, if snapping is on. */
  snapMove(by: Vec): Vec {
    const box = this.pickedBox;
    if (!box || this.referencePicked) return by;
    const from = { x: box.x0, y: box.y0 };
    return sub(snapTo(this.committed.grid, add(from, by)), from);
  }
  previewTransform(m: Matrix): void {
    if (m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0 && m.f === 0) {
      this.cancel(); // back where it started: nothing to undo
      return;
    }
    const base = this.history.present;
    this.motion = m;
    this.preview = { ...base, drawing: this.transformed(base, m), fresh: null, halves: this.settledHalves(), cloned: this.stepAfter(base, m) };
    this.changed();
  }
  private transformed({ drawing, picked }: State, m: Matrix): Drawing {
    if (picked[0] === REFERENCE) {
      return { ...drawing, reference: drawing.reference && transformReference(drawing.reference, m) };
    }
    const ids = new Set(picked);
    const { matched } = this;
    return { ...drawing, curves: drawing.curves.map((c) => (ids.has(c.id) ? this.arranged(c, m, matched) : c)) };
  }

  flip(axis: 'x' | 'y'): void {
    this.finish();
    const box = this.pickedBox;
    if (!box || this.referencePicked) return;
    const m = flipAcross(axis, centre(box)[axis]);
    this.commit({ drawing: this.transformed(this.state, m), fresh: null, halves: this.settledHalves(), cloned: this.stepAfter(this.state, m) });
  }
  /** A mirrored copy against one edge of what is picked, so half a hull becomes a whole one. */
  mirrorCopy(side: Side): void {
    this.finish();
    const box = this.pickedBox;
    if (!box || this.referencePicked) return;
    const edge = { left: box.x0, right: box.x1, above: box.y0, below: box.y1 }[side];
    this.copyPicked(flipAcross(side === 'left' || side === 'right' ? 'x' : 'y', edge), true);
  }
  /** Whether Clone would repeat the last step, rather than start with a small offset. */
  get repeats(): boolean {
    const { cloned, picked } = this.state;
    return !!cloned && sameIds(cloned.ids, picked) && cloned.how === this.how(this.basePicked);
  }
  /**
   * Copy the picked lines and pick the copies, ready to move. Cloning a clone repeats whatever was done to it since,
   * so one placed by hand becomes an evenly stepped row, fan or spiral.
   */
  clone(offset: number): void {
    this.finish();
    if (!this.pickedCurves.length) return;
    if (this.tool !== 'move') this.setTool('move');
    const step = this.repeats ? this.state.cloned!.step : move({ x: offset, y: offset });
    this.copyPicked(step, false);
  }
  /** Moving fresh clones changes the step that the next one repeats. */
  private stepAfter({ cloned, picked }: State, m: Matrix): State['cloned'] {
    if (!cloned) return null;
    if (sameIds(cloned.ids, picked)) return cloned.how === this.how(this.basePicked) ? { ...cloned, step: compose(cloned.step, m) } : null;
    return cloned.ids.some((id) => picked.includes(id)) ? null : cloned; // moved with other lines, or only in part
  }
  /** Copies go on top. `both` keeps the originals picked too, ready to be moved or joined together. */
  private copyPicked(m: Matrix, both: boolean): void {
    this.finish();
    const { drawing, picked } = this.state;
    const originals = this.pickedCurves;
    if (!originals.length) return;
    const numbers = this.freeNumbers(originals.length);
    const names = new Set(drawing.curves.map((c) => c.name));
    const { matched } = this;
    const copies = originals.map((c, i) => ({ ...this.arranged(c, m, matched), id: `curve-${numbers[i]}`, name: copyName(c.name, names) }));
    const ids = copies.map((c) => c.id);
    const how = this.how(originals);
    const halves = Object.fromEntries(copies.map((c, i) => [c.id, this.isFar(originals[i])]));
    this.commitDrawing({ curves: [...drawing.curves, ...copies] }, {
      picked: both ? [...picked, ...ids] : ids,
      node: null,
      fresh: null,
      halves: both ? { ...this.settledHalves(), ...halves } : halves,
      cloned: both ? null : { ids, step: m, how },
    });
  }

  /** Two open lines, both ordinary or both symmetrical about the same centre line. */
  get canJoin(): boolean {
    const two = this.pickedCurves;
    if (two.length !== 2 || two.some((c) => c.closed)) return false;
    if (!two.every(hasFreeEnd)) return false; // both ends already meet the other side
    return canPair(two[0], two[1]);
  }
  join(reach: number): void {
    this.finish();
    if (!this.canJoin) return;
    const [a, b] = this.pickedCurves;
    const joined = joinCurves(a, b, reach);
    const curves = this.state.drawing.curves.filter((c) => c !== b).map((c) => (c === a ? joined : c));
    this.commitDrawing({ curves }, { picked: [a.id], node: null, fresh: null, cloned: null });
  }
  // Joining chosen ends, in the Adjust tool ---------------------------------------------------------------
  /** Set while choosing ends to join. `first` is the one already chosen. */
  joining: { readonly first: End | null } | null = null;

  /** Start choosing, from the selected node if it is a free end and it's clear which side is meant. Calling again gives up. */
  toggleJoining(): void {
    this.finish();
    const { curve, state } = this;
    const end = curve && state.node === 0 ? 'first' : curve && state.node === curve.nodes.length - 1 ? 'last' : null;
    this.joining = this.joining ? null : { first: (end && !curve!.mirror && freeEnds(curve!).find((e) => e.end === end)) || null };
    this.changed();
  }
  get anyFreeEnd(): boolean {
    return this.state.drawing.curves.some((c) => this.canEdit(c) && hasFreeEnd(c));
  }
  /** The ends that can be tapped now. */
  get joinTargets(): End[] {
    const { drawing } = this.state;
    const first = this.joining?.first;
    const a = first && drawing.curves.find((c) => c.id === first.id);
    return drawing.curves.filter(this.canEdit).flatMap((c) => freeEnds(c).filter((e) => !a || sameEnd(e, first!) || endsPair(a, first!, c, e)));
  }
  /** Choose an end by tapping it, or by tapping its line nearer to that end than the other. */
  tapJoin(p: Vec, reach: number, merge: number): void {
    if (!this.joining) return;
    const { first } = this.joining;
    const off = (e: End) => dist(e.p, p);
    const closest = (ends: End[]) => ends.reduce<End | null>((best, e) => (!best || off(e) < off(best) ? e : best), null);
    // Work out which end was meant before asking whether it will do, so a wrong tap can't join something else.
    const all = this.state.drawing.curves.filter(this.canEdit).flatMap(freeEnds);
    const id = this.curveNear(p, reach);
    const meant = closest(all.filter((e) => off(e) <= reach)) ?? closest(all.filter((e) => e.id === id));
    if (!meant) return;
    let chosen: End | null = meant;
    if (first) {
      // Where ends lie on each other, a second tap means the other one.
      const targets = this.joinTargets.filter((e) => dist(e.p, meant.p) <= reach / 6);
      chosen = closest(targets.filter((e) => !sameEnd(e, first))) ?? closest(targets);
      if (!chosen) return;
    }
    if (!first || sameEnd(first, chosen)) {
      this.joining = { first: first ? null : chosen };
      this.changed();
      return;
    }
    const { drawing } = this.state;
    const find = (e: End) => drawing.curves.find((c) => c.id === e.id)!;
    const [a, b] = [find(first), find(chosen)];
    const { curve, node } = joinEnds(a, first, b, chosen, merge);
    const curves = drawing.curves.filter((c) => c === a || c !== b).map((c) => (c === a ? curve : c));
    this.commitDrawing({ curves }, { picked: [a.id], node: Math.min(node, curve.nodes.length - 1), fresh: null, cloned: null });
  }

  /** Give picked lines a linked reflection in the centre line. */
  link(px: number): void {
    this.finish();
    const { drawing } = this.state;
    const mirror = centreLine(drawing);
    const ids = new Set(this.pickedCurves.filter((c) => !c.mirror).map((c) => c.id));
    if (ids.size) this.commitDrawing({ curves: drawing.curves.map((c) => (ids.has(c.id) && !liesOn(mirror, c) ? { ...c, mirror, ...keepLinked(linked(c, mirror, AXIS_SNAP_PX * px)) } : c)) }, { node: null, fresh: null });
  }
  /** Turn symmetrical lines into ordinary ones, so each side can be changed by itself. */
  unlink(): void {
    this.finish();
    const { drawing, picked } = this.state;
    const ids = new Set(this.pickedCurves.filter((c) => c.mirror).map((c) => c.id));
    if (!ids.size) return;
    const numbers = this.freeNumbers(ids.size);
    const added: string[] = [];
    const curves = drawing.curves.flatMap((c) => {
      if (!ids.has(c.id)) return [c];
      return outlines(c).map((o, i) => {
        if (i === 0) return o;
        const id = `curve-${numbers.shift()}`;
        added.push(id);
        return { ...o, id, name: `${c.name} mirrored` };
      });
    });
    this.commitDrawing({ curves }, { picked: [...picked, ...added], node: null, fresh: null });
  }
  deletePicked(): void {
    this.finish();
    if (this.referencePicked) {
      this.setReference(null);
      return;
    }
    const ids = new Set(this.state.picked);
    if (!ids.size) return;
    const curves = this.state.drawing.curves.filter((c) => !ids.has(c.id));
    this.commitDrawing({ curves }, { picked: [], node: null, fresh: null });
  }

  // The list of lines --------------------------------------------------------------------------------

  /** Rename, hide or lock a line. Hidden and locked lines can't stay picked. */
  changeCurve(id: string, change: Partial<Pick<Curve, 'name' | 'visible' | 'locked'>>): void {
    this.finish();
    this.commitPickable({ curves: this.state.drawing.curves.map((c) => (c.id === id ? { ...c, ...change } : c)) });
  }
  /** Commit a change that may hide or lock lines, dropping any that can't stay picked. */
  private commitPickable(change: Partial<Drawing>): void {
    const { state } = this;
    const after = { ...state.drawing, ...change };
    const can = new Set(after.curves.filter((c) => this.inReach(after, c)).map((c) => c.id));
    const picked = state.picked.filter((x) => x === REFERENCE || can.has(x));
    const same = picked.length === state.picked.length;
    this.commitDrawing(change, same ? {} : { picked, halves: this.settledHalves(), node: null, fresh: null });
  }
  /** Bring a line forward (1) or send it back (-1) by one place within its layer. */
  reorder(id: string, by: 1 | -1): void {
    this.finish();
    const curves = [...this.state.drawing.curves];
    const i = curves.findIndex((c) => c.id === id);
    if (i < 0 || curves[i + by]?.layer !== curves[i].layer) return;
    [curves[i], curves[i + by]] = [curves[i + by], curves[i]];
    this.commitDrawing({ curves });
  }

  // Layers -------------------------------------------------------------------------------------------

  /** Draw on this layer from now on. Like picking a line, this isn't an undo step. */
  chooseLayer(layer: number): void {
    this.finish();
    const now = this.history.present;
    if (now.drawing.layer === layer || !isOpenLayer(now.drawing.layers[layer])) return;
    this.history.replace({ ...now, drawing: { ...now.drawing, layer } });
    this.limitPicks();
    this.changed();
  }
  setAllLayers(on: boolean): void {
    this.finish();
    this.allLayers = on;
    this.limitPicks();
    this.changed();
  }
  /** Select a line chosen by name, going to its layer if the pen couldn't pick it from this one. */
  selectNamed(id: string): void {
    const c = this.state.drawing.curves.find((x) => x.id === id);
    if (!c || !isEditable(this.state.drawing, c)) return;
    if (!this.canEdit(c)) this.chooseLayer(c.layer);
    this.select(id);
  }
  /** The last layer that can be drawn on has to stay that way. */
  canClose(layer: number): boolean {
    return this.state.drawing.layers.some((l, i) => i !== layer && isOpenLayer(l));
  }
  /** Rename, hide or lock a layer. Closing the one being drawn on moves drawing to the next one that is open. */
  changeLayer(i: number, change: Partial<Layer>): void {
    this.finish();
    const { drawing } = this.state;
    const layers = drawing.layers.map((l, j) => (j === i ? { ...l, ...change } : l));
    const layer = layers.map((_, j) => (drawing.layer + j) % layers.length).find((j) => isOpenLayer(layers[j]));
    if (layer !== undefined) this.commitPickable({ layers, layer });
  }
  /** Pick every line on a layer, ready to move together. */
  pickLayer(layer: number): void {
    this.setTool('move');
    this.pick(this.state.drawing.curves.filter((c) => c.layer === layer && this.canEdit(c)).map((c) => c.id));
  }
  /** Whether any picked line could move to this layer. */
  canBringTo(layer: number): boolean {
    return isOpenLayer(this.state.drawing.layers[layer]) && this.pickedCurves.some((c) => c.layer !== layer);
  }
  /** Move the picked lines to a layer. They stay picked if the pen can still pick them there. */
  bringTo(layer: number): void {
    this.finish();
    if (!this.canBringTo(layer)) return;
    const { drawing, picked } = this.state;
    this.commitPickable({ curves: drawing.curves.map((c) => (picked.includes(c.id) ? { ...c, layer } : c)) });
  }

  // The page -----------------------------------------------------------------------------------------

  setReference(reference: Reference | null): void {
    this.finish();
    const drop = this.referencePicked && (!reference || reference.locked || !reference.visible);
    this.commitDrawing({ reference }, drop ? { picked: [] } : {});
  }
  previewReference(change: Partial<Reference>): void {
    const base = this.history.present;
    const { reference } = base.drawing;
    if (!reference) return;
    this.preview = { ...base, drawing: { ...base.drawing, reference: { ...reference, ...change } } };
    this.changed();
  }
  setGrid(change: Partial<Grid>): void {
    this.finish();
    this.commitDrawing({ grid: { ...this.state.drawing.grid, ...change } });
  }
  setSymmetry(change: Partial<Symmetry>): void {
    this.finish();
    this.commitDrawing({ symmetry: { ...this.state.drawing.symmetry, ...change } });
  }
  /** Put the centre line through the middle of the picked lines. */
  centreOnPicked(): void {
    const box = this.boxOf(this.basePicked);
    if (box) this.setSymmetry({ on: true, at: centre(box)[this.state.drawing.symmetry.axis] });
  }
  setPage(width: number, height: number): void {
    this.finish();
    const { drawing } = this.state;
    if (width !== drawing.width || height !== drawing.height) this.commitDrawing({ width, height });
  }
  rename(name: string): void {
    this.finish();
    if (name !== this.state.drawing.name) this.commitDrawing({ name });
  }
  /** Replace the whole drawing as one step, so Undo brings the old one back. */
  replaceDrawing(drawing: Drawing | null): void {
    this.finish();
    const empty = blank();
    this.commit({ ...empty, drawing: drawing ?? empty.drawing, style: this.style });
  }
  /** On launch: carry on from the autosave, with nothing to undo. */
  restore(drawing: Drawing): void {
    this.cancel();
    this.history.reset({ ...blank(), drawing });
    this.changed();
  }
}
