// Application state and the actions on it. No DOM in here.
import { type Matrix, boxAround, centre, corners, flipAcross, move } from './affine';
import { distToCubic } from './bezier';
import { DEFAULT_DETAIL, PAGE_HEIGHT, PAGE_WIDTH, STROKE_COLOUR, STROKE_WIDTH } from './constants';
import { addNode, closeCurve, deleteNode, joinCurves, openCurve, setNodeType, settle } from './edit';
import { fitStroke } from './fit';
import { History } from './history';
import {
  type Curve,
  type CurveNode,
  type Drawing,
  type Grid,
  type HandleSide,
  NO_GRID,
  type NodeType,
  REFERENCE,
  type Reference,
  curveBox,
  moveHandle,
  moveNode,
  referenceCorners,
  replaceCurve,
  segments,
  snapTo,
  transformCurve,
  transformReference,
} from './model';
import { trimHooks } from './stroke';
import { type Vec, add, sub } from './vec';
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
   */
  readonly fresh: { readonly points: readonly Vec[] | null; readonly px: number; readonly detail: number } | null;
  /** For new lines. Kept here so that undoing a style change also puts the toolbar back. */
  readonly style: Style;
}

let docs = 0;
const blank = (): State => ({
  doc: ++docs,
  drawing: { name: 'My drawing', width: PAGE_WIDTH, height: PAGE_HEIGHT, curves: [], reference: null, grid: NO_GRID },
  picked: [],
  node: null,
  fresh: null,
  style: { stroke: STROKE_COLOUR, strokeWidth: STROKE_WIDTH },
});

const editable = (c: Curve): boolean => c.visible && !c.locked;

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
    this.limitPicks();
    this.changed();
  }

  /** Only Move works on several lines, or on the picture. */
  private limitPicks(): void {
    if (this.tool !== 'move' && (this.state.picked.length > 1 || this.referencePicked)) this.pick([]);
  }

  // Undo ---------------------------------------------------------------------------------------------

  finish(): void {
    if (this.preview) this.history.commit(this.preview);
    this.cancel();
  }
  cancel(): void {
    this.preview = null;
    this.motion = null;
    this.changed();
  }
  undo(): void {
    this.finish();
    this.history.undo();
    this.syncDetail();
  }
  redo(): void {
    this.finish();
    this.history.redo();
    this.syncDetail();
  }
  private syncDetail(): void {
    this.limitPicks();
    if (this.state.fresh) this.detail = this.state.fresh.detail;
    this.changed();
  }
  /** One undo step. */
  private commit(change: Partial<State>): void {
    this.finish();
    this.history.commit({ ...this.state, ...change });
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
    this.addCurve(nodes, { points, px, detail: this.detail });
  }

  /** Onto the grid, if snapping is on. */
  snap(p: Vec): Vec {
    return snapTo(this.committed.grid, p);
  }

  /** A straight line, ready to have nodes added and be pulled into shape. */
  addLine(a: Vec, b: Vec, px: number): void {
    this.finish();
    const [from, to] = [this.snap(a), this.snap(b)];
    if (from.x === to.x && from.y === to.y) return;
    const end = (p: Vec): CurveNode => ({ p, hIn: p, hOut: p, type: 'vector' });
    this.addCurve([end(from), end(to)], { points: null, px, detail: this.detail });
  }

  private addCurve(nodes: readonly CurveNode[], fresh: State['fresh']): void {
    const { drawing } = this.state;
    const [n] = this.freeNumbers(1);
    const curve: Curve = {
      id: `curve-${n}`,
      name: `Curve ${n}`,
      curveType: 'bezier',
      nodes,
      closed: false,
      ...this.style,
      visible: true,
      locked: false,
    };
    const curves = [...drawing.curves, nodes.length === 2 ? settle(curve, 0) : curve];
    this.commitDrawing({ curves }, { picked: [curve.id], node: null, fresh });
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
        drawing: replaceCurve(drawing, { ...curve, nodes }),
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
    this.history.replace({ ...now, picked: curveId ? [curveId] : [], node, fresh: keep ? now.fresh : null });
    this.changed();
  }
  pick(ids: readonly string[]): void {
    this.finish();
    this.history.replace({ ...this.history.present, picked: ids, node: null, fresh: null });
    this.changed();
  }
  togglePick(id: string): void {
    const picked = this.referencePicked ? [] : this.state.picked;
    this.pick(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  }
  get allPicked(): boolean {
    const can = this.state.drawing.curves.filter(editable);
    return can.length > 0 && !this.referencePicked && this.state.picked.length === can.length;
  }
  pickAll(): void {
    this.pick(this.allPicked ? [] : this.state.drawing.curves.filter(editable).map((c) => c.id));
  }
  /** Add every line that lies wholly inside the box. */
  pickInside(box: Box): void {
    const inside = this.state.drawing.curves.filter((c) => {
      const b = curveBox(c);
      return editable(c) && b.x0 >= box.x0 && b.y0 >= box.y0 && b.x1 <= box.x1 && b.y1 <= box.y1;
    });
    const before = this.referencePicked ? [] : this.state.picked;
    this.pick([...new Set([...before, ...inside.map((c) => c.id)])]);
  }

  /** Nearest visible, unlocked curve within `reach` document units. */
  curveNear(p: Vec, reach: number): string | null {
    // Anywhere on a thick line counts. Where lines overlap, the one whose middle is nearest wins.
    let best = { gap: reach, d: Infinity };
    let id: string | null = null;
    for (const c of this.state.drawing.curves) {
      if (!editable(c)) continue;
      const far = Math.max(reach, c.strokeWidth / 2);
      const b = curveBox(c);
      if (p.x < b.x0 - far || p.x > b.x1 + far || p.y < b.y0 - far || p.y > b.y1 + far) continue;
      for (const s of segments(c)) {
        const d = distToCubic(p, s);
        const gap = d <= c.strokeWidth / 2 ? 0 : d;
        if (gap < best.gap || (gap === best.gap && d < best.d)) {
          best = { gap, d };
          id = c.id;
        }
      }
    }
    return id;
  }

  // Reshaping one line -------------------------------------------------------------------------------

  /** Drags always work from the committed curve, so rounding never builds up along the way. */
  previewNodeMove(i: number, by: Vec): void {
    const { grid } = this.committed;
    const p = this.history.present.drawing.curves.find((c) => c.id === this.curveId)?.nodes[i].p;
    if (!p) return;
    const step = grid.snap ? sub(snapTo(grid, add(p, by)), p) : by;
    if (step.x === 0 && step.y === 0) this.cancel();
    else this.previewEdit(i, (c) => settle(moveNode(c, i, step), i));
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
    if (!this.curve) return;
    const { curve, node } = addNode(this.curve, p);
    this.commitCurve(curve, node);
  }
  setNodeType(type: NodeType): void {
    const { curve, state } = this;
    if (curve && state.node !== null) this.commitCurve(setNodeType(curve, state.node, type), state.node);
  }
  deleteNode(): void {
    const { curve, state } = this;
    if (!curve || state.node === null) return;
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
  get shownStyle(): Style {
    return this.styling[0] ?? this.style;
  }
  setStyle(change: Partial<Style>): void {
    this.finish();
    const { state } = this;
    const chosen = this.styling;
    const style = chosen.length ? state.style : { ...state.style, ...change };
    const targets = new Set(chosen.length ? chosen : state.fresh && this.curve ? [this.curve] : []);
    let any = false;
    const curves = state.drawing.curves.map((c) => {
      const next = { ...c, ...change };
      if (!targets.has(c) || (next.stroke === c.stroke && next.strokeWidth === c.strokeWidth)) return c;
      any = true;
      return next;
    });
    if (any) this.commit({ style, drawing: { ...state.drawing, curves } });
    else this.history.replace({ ...state, style });
    this.changed();
  }

  // Whole lines --------------------------------------------------------------------------------------

  /** Edges of what is picked, before any drag in progress. Null if nothing is. */
  get pickedBox(): Box | null {
    const { drawing, picked } = this.history.present;
    if (picked[0] === REFERENCE) return drawing.reference && boxAround(referenceCorners(drawing.reference));
    const ids = new Set(picked);
    const points = drawing.curves.filter((c) => ids.has(c.id)).flatMap((c) => corners(curveBox(c)));
    return points.length ? boxAround(points) : null;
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
    this.preview = { ...base, drawing: this.transformed(base, m), fresh: null };
    this.changed();
  }
  private transformed({ drawing, picked }: State, m: Matrix): Drawing {
    if (picked[0] === REFERENCE) {
      return { ...drawing, reference: drawing.reference && transformReference(drawing.reference, m) };
    }
    const ids = new Set(picked);
    return { ...drawing, curves: drawing.curves.map((c) => (ids.has(c.id) ? transformCurve(c, m) : c)) };
  }

  flip(axis: 'x' | 'y'): void {
    this.finish();
    const box = this.pickedBox;
    if (!box || this.referencePicked) return;
    this.commit({ drawing: this.transformed(this.state, flipAcross(axis, centre(box)[axis])), fresh: null });
  }
  /** A mirrored copy against one edge of what is picked, so half a hull becomes a whole one. */
  mirrorCopy(side: Side): void {
    this.finish();
    const box = this.pickedBox;
    if (!box || this.referencePicked) return;
    const edge = { left: box.x0, right: box.x1, above: box.y0, below: box.y1 }[side];
    this.copyPicked(flipAcross(side === 'left' || side === 'right' ? 'x' : 'y', edge), true);
  }
  duplicate(offset: number): void {
    this.copyPicked(move({ x: offset, y: offset }), false);
  }
  /** Copies go on top. `both` keeps the originals picked too, ready to be moved or joined together. */
  private copyPicked(m: Matrix, both: boolean): void {
    this.finish();
    const { drawing, picked } = this.state;
    const originals = this.pickedCurves;
    if (!originals.length) return;
    const numbers = this.freeNumbers(originals.length);
    const copies = originals.map((c, i) => ({ ...transformCurve(c, m), id: `curve-${numbers[i]}`, name: `${c.name} copy` }));
    const ids = copies.map((c) => c.id);
    this.commitDrawing({ curves: [...drawing.curves, ...copies] }, { picked: both ? [...picked, ...ids] : ids, node: null, fresh: null });
  }

  get canJoin(): boolean {
    const two = this.pickedCurves;
    return two.length === 2 && two.every((c) => !c.closed);
  }
  join(reach: number): void {
    this.finish();
    if (!this.canJoin) return;
    const [a, b] = this.pickedCurves;
    const joined = joinCurves(a, b, reach);
    const curves = this.state.drawing.curves.filter((c) => c !== b).map((c) => (c === a ? joined : c));
    this.commitDrawing({ curves }, { picked: [a.id], node: null, fresh: null });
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
    const { state } = this;
    const curves = state.drawing.curves.map((c) => (c.id === id ? { ...c, ...change } : c));
    const can = new Set(curves.filter(editable).map((c) => c.id));
    const picked = state.picked.filter((x) => x === REFERENCE || can.has(x));
    const same = picked.length === state.picked.length;
    this.commitDrawing({ curves }, same ? {} : { picked, node: null, fresh: null });
  }
  /** Bring a line forward (1) or send it back (-1) by one place. */
  reorder(id: string, by: 1 | -1): void {
    this.finish();
    const curves = [...this.state.drawing.curves];
    const i = curves.findIndex((c) => c.id === id);
    if (i < 0 || !curves[i + by]) return;
    [curves[i], curves[i + by]] = [curves[i + by], curves[i]];
    this.commitDrawing({ curves });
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
