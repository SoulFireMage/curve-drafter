// Application state and the actions on it. No DOM in here.
import { DEFAULT_DETAIL, PAGE_HEIGHT, PAGE_WIDTH, STROKE_COLOUR, STROKE_WIDTH } from './constants';
import { distToCubic } from './bezier';
import { fitStroke } from './fit';
import { History } from './history';
import { type Curve, type Drawing, type HandleSide, moveHandle, moveNode, replaceCurve, segments } from './model';
import { trimHooks } from './stroke';
import type { Vec } from './vec';

export type Tool = 'draw' | 'adjust';

export interface State {
  readonly drawing: Drawing;
  readonly curveId: string | null;
  readonly node: number | null;
  /** The stroke behind the selected curve, kept until that curve is edited or deselected, so Detail can refit it. */
  readonly fresh: { readonly points: readonly Vec[]; readonly px: number; readonly detail: number } | null;
}

export class App {
  tool: Tool = 'draw';
  detail = DEFAULT_DETAIL;
  private history = new History<State>({
    drawing: { width: PAGE_WIDTH, height: PAGE_HEIGHT, curves: [] },
    curveId: null,
    node: null,
    fresh: null,
  });
  /** An edit in progress. It becomes one undo step when finished, or vanishes if cancelled. */
  private preview: State | null = null;
  private made = 0;

  constructor(private changed: () => void) {}

  get state(): State {
    return this.preview ?? this.history.present;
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
    const n = ++this.made;
    const curve: Curve = {
      id: `curve-${n}`,
      name: `Curve ${n}`,
      curveType: 'bezier',
      nodes,
      closed: false,
      stroke: STROKE_COLOUR,
      strokeWidth: STROKE_WIDTH,
      visible: true,
      locked: false,
    };
    const { drawing } = this.state;
    this.history.commit({
      drawing: { ...drawing, curves: [...drawing.curves, curve] },
      curveId: curve.id,
      node: null,
      fresh: { points, px, detail: this.detail },
    });
    this.changed();
  }

  /** Detail slider moved: refit the new curve live, or just set the default for the next one. */
  previewDetail(detail: number): void {
    this.detail = detail;
    const { fresh, drawing } = this.state;
    const curve = this.curve;
    if (fresh && curve) {
      const nodes = fitStroke(fresh.points, fresh.px, detail);
      this.preview = {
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
    let best = reach;
    let id: string | null = null;
    for (const c of this.state.drawing.curves) {
      if (!c.visible || c.locked) continue;
      for (const s of segments(c)) {
        const d = distToCubic(p, s);
        if (d <= best) {
          best = d;
          id = c.id;
        }
      }
    }
    return id;
  }

  /** Drags always work from the committed curve, so rounding never builds up along the way. */
  previewNodeMove(i: number, by: Vec): void {
    this.previewEdit(i, (c) => moveNode(c, i, by));
  }
  previewHandleMove(i: number, side: HandleSide, by: Vec): void {
    this.previewEdit(i, (c) => {
      const h = c.nodes[i][side];
      return moveHandle(c, i, side, { x: h.x + by.x, y: h.y + by.y });
    });
  }
  private previewEdit(node: number, edit: (c: Curve) => Curve): void {
    const base = this.history.present;
    const curve = base.drawing.curves.find((c) => c.id === base.curveId);
    if (!curve) return;
    this.preview = { drawing: replaceCurve(base.drawing, edit(curve)), curveId: curve.id, node, fresh: null };
    this.changed();
  }
}
