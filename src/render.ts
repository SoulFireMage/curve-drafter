import type { App } from './app';
import { apply, boxAround, reflection } from './affine';
import { frameOf } from './frame';
import { type Curve, centreLine, fullPath, isAxisEnd, isOpenEnd, isShown, liveHandles } from './model';
import { pictureUrl } from './pictures';
import type { Vec } from './vec';
import { type Size, type View, toScreen } from './view';

const NS = 'http://www.w3.org/2000/svg';

function el(name: string, attrs: Record<string, string | number>, parent?: Element): SVGElement {
  const e = document.createElementNS(NS, name);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  parent?.append(e);
  return e;
}

/** Draws the document inside a zoomed group, and nodes in screen space on top so they never change size. */
export class Renderer {
  private world: SVGElement;
  private page: SVGElement;
  private picture: SVGElement;
  private gridLines: SVGElement;
  private gridPage: SVGElement;
  private band: SVGElement;
  private curves: SVGElement;
  private halo: SVGElement;
  private ink: SVGElement;
  private inkMirror: SVGElement;
  private axis: SVGElement;
  private overlay: SVGElement;
  private drawn = new Map<string, { curve: Curve; shown: boolean; path: SVGElement }>();
  private inkData = '';

  constructor(svg: SVGSVGElement, private app: App) {
    this.world = el('g', { id: 'world' }, svg);
    this.page = el('rect', { id: 'page' }, this.world);
    this.picture = el('image', { id: 'picture', preserveAspectRatio: 'none' }, this.world);
    const pattern = el('pattern', { id: 'grid', patternUnits: 'userSpaceOnUse' }, el('defs', {}, svg));
    this.gridLines = el('path', {}, pattern);
    this.gridPage = el('rect', { id: 'grid-page', fill: 'url(#grid)' }, this.world);
    this.halo = el('path', { id: 'halo' }, this.world);
    this.curves = el('g', { id: 'curves' }, this.world);
    this.axis = el('line', { id: 'axis' }, this.world);
    this.ink = el('path', { id: 'ink' }, this.world);
    this.inkMirror = el('path', { id: 'ink-mirror' }, this.world);
    this.overlay = el('g', { id: 'overlay' }, svg);
    this.band = el('rect', { id: 'band', display: 'none' }, svg);
  }

  /** Live pen line. */
  startInk(zoom: number): void {
    this.inkData = '';
    this.showInk('');
    const { stroke, strokeWidth } = this.app.penStyle(zoom);
    for (const e of [this.ink, this.inkMirror]) {
      e.setAttribute('stroke', stroke);
      e.setAttribute('stroke-width', String(strokeWidth));
    }
    const { drawing } = this.app.state;
    this.mirroring = drawing.symmetry.on;
    const m = reflection(centreLine(drawing));
    this.inkMirror.setAttribute('transform', `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`);
  }
  private mirroring = false;
  private showInk(d: string): void {
    this.ink.setAttribute('d', d);
    this.inkMirror.setAttribute('d', this.mirroring ? d : '');
  }
  /** Live straight line. */
  setLine(a: Vec, b: Vec): void {
    this.showInk(`M${a.x} ${a.y}L${b.x} ${b.y}`);
  }
  addInk(points: readonly Vec[]): void {
    for (const p of points) this.inkData += `${this.inkData ? 'L' : 'M'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
    this.showInk(this.inkData);
  }

  /** The box being dragged out to pick lines. */
  setBand(a: Vec | null, b: Vec = { x: 0, y: 0 }): void {
    this.band.setAttribute('display', a ? 'inline' : 'none');
    if (!a) return;
    const { x0, y0, x1, y1 } = boxAround([a, b]);
    for (const [k, v] of Object.entries({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 })) this.band.setAttribute(k, String(v));
  }

  private renderPage(view: View): void {
    const { width, height, reference: r, grid } = this.app.state.drawing;
    const set = (e: SVGElement, attrs: Record<string, string | number>) => {
      for (const k in attrs) e.setAttribute(k, String(attrs[k]));
    };
    set(this.page, { width, height });
    const url = r?.visible ? pictureUrl(r.image) : null;
    this.picture.setAttribute('display', url ? 'inline' : 'none');
    if (r && url) {
      if (this.picture.getAttribute('href') !== url) this.picture.setAttribute('href', url);
      set(this.picture, { x: -r.width / 2, y: -r.height / 2, width: r.width, height: r.height, opacity: r.opacity });
      this.picture.setAttribute('transform', `translate(${r.x} ${r.y}) rotate(${r.angle})`);
    }
    const { symmetry } = this.app.state.drawing;
    this.axis.setAttribute('display', symmetry.on ? 'inline' : 'none');
    if (symmetry.on) {
      const [{ x, y }] = centreLine(this.app.state.drawing);
      const far = 1e5;
      set(this.axis, symmetry.axis === 'x' ? { x1: x, x2: x, y1: -far, y2: far } : { x1: -far, x2: far, y1: y, y2: y });
      set(this.axis, { 'stroke-width': 1.5 / view.scale, 'stroke-dasharray': `${12 / view.scale} ${6 / view.scale}` });
    }
    this.gridPage.setAttribute('display', grid.show ? 'inline' : 'none');
    if (!grid.show) return;
    // When zoomed far out, show only every second, fourth... line rather than a grey blur.
    let step = grid.size;
    while (step * view.scale < 8) step *= 2;
    set(this.gridPage, { width, height });
    set(this.gridLines.parentElement as unknown as SVGElement, { width: step, height: step });
    set(this.gridLines, { d: `M0 0H${step}M0 0V${step}`, 'stroke-width': 1.5 / view.scale });
  }

  render(view: View, size: Size): void {
    this.world.setAttribute('transform', `translate(${view.x} ${view.y}) rotate(${view.angle ?? 0}) scale(${view.scale})`);
    const { drawing, node } = this.app.state;
    this.renderPage(view);
    const seen = new Set<string>();
    for (const c of drawing.curves) {
      seen.add(c.id);
      const old = this.drawn.get(c.id);
      const shown = isShown(drawing, c);
      if (old?.curve === c && old.shown === shown) continue;
      const path = old?.path ?? el('path', {}, this.curves);
      path.setAttribute('d', fullPath(c));
      path.setAttribute('display', shown ? 'inline' : 'none');
      path.setAttribute('stroke', c.stroke);
      path.setAttribute('stroke-width', String(c.strokeWidth));
      this.drawn.set(c.id, { curve: c, shown, path });
    }
    for (const [id, { path }] of this.drawn) {
      if (seen.has(id)) continue;
      path.remove();
      this.drawn.delete(id);
    }
    // Undoing a delete puts a line back in its old place, not on top.
    drawing.curves.forEach((c, i) => {
      const { path } = this.drawn.get(c.id)!;
      if (this.curves.children[i] !== path) this.curves.insertBefore(path, this.curves.children[i] ?? null);
    });

    this.overlay.replaceChildren();
    const picked = this.app.pickedCurves;
    this.halo.setAttribute('d', picked.map(fullPath).join(''));
    if (picked.length) this.halo.setAttribute('stroke-width', String(Math.max(...picked.map((p) => p.strokeWidth)) + 8 / view.scale));
    if (this.app.tool === 'move') {
      this.renderFrame(view, size);
      return;
    }
    if (this.app.joining) {
      this.overlay.setAttribute('class', '');
      const { first } = this.app.joining;
      for (const e of this.app.joinTargets) {
        const p = toScreen(view, e.p);
        const chosen = first && first.id === e.id && first.end === e.end && first.far === e.far;
        el('circle', { class: `end${chosen ? ' chosen' : ''}`, cx: p.x, cy: p.y, r: 11 }, this.overlay);
      }
      return;
    }
    const { curve: c } = this.app;
    if (!c) return;
    const adjusting = this.app.tool === 'adjust';
    this.overlay.setAttribute('class', adjusting ? '' : 'faint');
    const far = c.mirror && reflection(c.mirror);
    for (const via of far ? [far, null] : [null]) {
      const seen = (v: Vec) => toScreen(view, via ? apply(via, v) : v);
      if (adjusting && node !== null) {
        const p = seen(c.nodes[node].p);
        for (const side of liveHandles(c, node)) {
          const h = seen(c.nodes[node][side]);
          el('line', { x1: p.x, y1: p.y, x2: h.x, y2: h.y }, this.overlay);
          el('circle', { class: 'handle', 'data-side': side, cx: h.x, cy: h.y, r: 7 }, this.overlay);
        }
      }
      c.nodes.forEach((n, i) => {
        const meets = isAxisEnd(c, i);
        if (via && meets) return; // one node, shared by both sides
        const p = seen(n.p);
        const chosen = adjusting && i === node ? ' chosen' : '';
        if ((n.type === 'free' || n.type === 'vector') && (meets || !isOpenEnd(c, i))) {
          el('rect', { class: `node${chosen}`, x: p.x - 6.5, y: p.y - 6.5, width: 13, height: 13 }, this.overlay);
        } else {
          el('circle', { class: `node${chosen}`, cx: p.x, cy: p.y, r: 7 }, this.overlay);
        }
      });
    }
  }

  private renderFrame(view: View, size: Size): void {
    this.overlay.setAttribute('class', '');
    const f = frameOf(this.app, view, size);
    if (!f) return;
    el('polygon', { id: 'frame', points: f.corners.map((p) => `${p.x},${p.y}`).join(' ') }, this.overlay);
    el('line', { x1: f.arm.x, y1: f.arm.y, x2: f.turner.x, y2: f.turner.y }, this.overlay);
    el('circle', { class: 'turner', cx: f.turner.x, cy: f.turner.y, r: 10 }, this.overlay);
    for (const p of f.corners) el('rect', { class: 'corner', x: p.x - 8, y: p.y - 8, width: 16, height: 16, rx: 3 }, this.overlay);
  }
}
