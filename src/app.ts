// Application state and the actions on it. No DOM in here.
import { DEFAULT_DETAIL, PAGE_HEIGHT, PAGE_WIDTH, STROKE_COLOUR, STROKE_WIDTH } from './constants';
import { distToCubic } from './bezier';
import { addNode, closeCurve, deleteNode, openCurve, setNodeType, settle } from './edit';
import { fitStroke } from './fit';
import { History } from './history';
import { type Curve, type CurveNode, type Drawing, type HandleSide, type NodeType, moveHandle, moveNode, replaceCurve, segments } from './model';
import { trimHooks } from './stroke';
import type { Vec } from './vec';

export type Tool = 'draw' | 'line' | 'adjust';

export interface Style {
  readonly stroke: string;
  readonly strokeWidth: number;
}

const blank = (): State => ({
  drawing: { name: 'My drawing', width: PAGE_WIDTH, height: PAGE_HEIGHT, curves: [] },
  curveId: null,
  node: null,
  fresh: null,
  style: { stroke: STROKE_COLOUR, strokeWidth: STROKE_WIDTH },
});

export interface State {
  readonly drawing: Drawing;
  readonly curveId: string | null;
  readonly node: number | null;
  /**
   * Set while the selected curve is newly drawn: until it is reshaped or deselected, Detail refits it from the
   * original stroke, and Width and Colour apply to it. A straight line has no stroke to refit.
   */
  readonly fresh: { readonly points: readonly Vec[] | null; readonly px: number; readonly detail: number } | null;
  /** For new lines. Kept here so that undoing a style change also puts the toolbar back. */
  readonly style: Style;
}

export class App {
  tool: Tool = 'draw';
  detail = DEFAULT_DETAIL;
  private history = new History<State>(blank());
  /** An edit in progress. It becomes one undo step when finished, or vanishes if cancelled. */
  private preview: State | null = null;

  constructor(private changed: () => void) {}

  get state(): State {
    return this.preview ?? this.history.present;
  }
  /** The drawing without any edit still in progress. */
  get committed(): Drawing {
    return this.history.present.drawing;
  }
  get curve(): Curve | null {
    return this.state.drawing.curves.find((c) => c.id === this.state.curveId) ?? null;
  }
  get canUndo(): boolean {
    return this.history.canUndo || this.preview !== null;
  }
  get canRedo(): boolean {
    return this.history.canRedo && this.preview === null;
  }

  setTool(tool: Tool): void {
    this.finish();
    this.tool = tool;
    this.changed();
  }

  finish(): void {
    if (this.preview) this.history.commit(this.preview);
    this.preview = null;
    this.changed();
  }
  cancel(): void {
    this.preview = null;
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
    if (this.state.fresh) this.detail = this.state.fresh.detail;
    this.changed();
  }

  /** A finished pen stroke becomes a selected curve. `px` is one screen pixel in document units. */
  addStroke(raw: readonly Vec[], px: number): void {
    this.finish();
    const points = trimHooks(raw, px);
    const nodes = fitStroke(points, px, this.detail);
    if (nodes.length < 2) return;
    this.addCurve(nodes, { points, px, detail: this.detail });
  }

  /** A straight line, ready to have nodes added and be pulled into shape. */
  addLine(a: Vec, b: Vec, px: number): void {
    this.finish();
    const end = (p: Vec): CurveNode => ({ p, hIn: p, hOut: p, type: 'vector' });
    this.addCurve([end(a), end(b)], { points: null, px, detail: this.detail });
  }

  private addCurve(nodes: readonly CurveNode[], fresh: State['fresh']): void {
    const { drawing } = this.state;
    const used = new Set(drawing.curves.map((c) => c.id));
    let n = drawing.curves.length + 1;
    while (used.has(`curve-${n}`)) n++;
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
    this.history.commit({
      ...this.state,
      drawing: { ...drawing, curves: [...drawing.curves, nodes.length === 2 ? settle(curve, 0) : curve] },
      curveId: curve.id,
      node: null,
      fresh,
    });
    this.changed();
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
        curveId: curve.id,
        node: null,
        fresh: { ...fresh, detail },
      };
    }
    this.changed();
  }

  select(curveId: string | null, node: number | null = null): void {
    const s = this.state;
    if (s.curveId === curveId && s.node === node) return;
    this.finish();
    const now = this.history.present;
    this.history.replace({ ...now, curveId, node, fresh: now.curveId === curveId ? now.fresh : null });
    this.changed();
  }

  /** Nearest visible curve within `reach` document units. */
  curveNear(p: Vec, reach: number): string | null {
    // Anywhere on a thick line counts. Where lines overlap, the one whose middle is nearest wins.
    let best = { gap: reach, d: Infinity };
    let id: string | null = null;
    for (const c of this.state.drawing.curves) {
      if (!c.visible || c.locked) continue;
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

  /** Drags always work from the committed curve, so rounding never builds up along the way. */
  previewNodeMove(i: number, by: Vec): void {
    this.previewEdit(i, (c) => settle(moveNode(c, i, by), i));
  }
  previewHandleMove(i: number, side: HandleSide, by: Vec): void {
    this.previewEdit(i, (c) => {
      const h = c.nodes[i][side];
      return moveHandle(c, i, side, { x: h.x + by.x, y: h.y + by.y });
    });
  }
  get style(): Style {
    return this.state.style;
  }
  /** What Width and Colour show: the line being adjusted, or else the style for new lines. */
  get shownStyle(): Style {
    return (this.tool === 'adjust' && this.curve) || this.style;
  }
  setStyle(change: Partial<Style>): void {
    this.finish();
    const { curve, state } = this;
    const adjusting = this.tool === 'adjust' && curve !== null;
    const style = adjusting ? state.style : { ...state.style, ...change };
    const next = curve && (adjusting || state.fresh) ? { ...curve, ...change } : null;
    if (curve && next && (next.stroke !== curve.stroke || next.strokeWidth !== curve.strokeWidth)) {
      this.history.commit({ ...state, style, drawing: replaceCurve(state.drawing, next) });
    } else {
      this.history.replace({ ...state, style });
    }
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
    else this.deleteCurve();
  }
  deleteCurve(): void {
    this.finish();
    const { drawing, curveId } = this.state;
    if (!this.curve) return;
    const curves = drawing.curves.filter((c) => c.id !== curveId);
    this.history.commit({ ...this.state, drawing: { ...drawing, curves }, curveId: null, node: null, fresh: null });
    this.changed();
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
    const { drawing } = this.state;
    this.history.commit({ ...this.state, drawing: replaceCurve(drawing, curve), curveId: curve.id, node, fresh: null });
    this.changed();
  }

  rename(name: string): void {
    this.finish();
    const { state } = this;
    if (name === state.drawing.name) return;
    this.history.commit({ ...state, drawing: { ...state.drawing, name } });
    this.changed();
  }
  /** Replace the whole drawing as one step, so Undo brings the old one back. */
  replaceDrawing(drawing: Drawing | null): void {
    this.finish();
    const empty = blank();
    this.history.commit({ ...empty, drawing: drawing ?? empty.drawing, style: this.style });
    this.changed();
  }
  /** On launch: carry on from the autosave, with nothing to undo. */
  restore(drawing: Drawing): void {
    this.preview = null;
    this.history.reset({ ...blank(), drawing });
    this.changed();
  }

  private previewEdit(node: number, edit: (c: Curve) => Curve): void {
    const base = this.history.present;
    const curve = base.drawing.curves.find((c) => c.id === base.curveId);
    if (!curve) return;
    this.preview = { ...base, drawing: replaceCurve(base.drawing, edit(curve)), curveId: curve.id, node, fresh: null };
    this.changed();
  }
}
