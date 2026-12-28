import type { App } from './app';
import { isOpenEnd } from './edit';
import { type Curve, liveHandles, pathData } from './model';
import type { Vec } from './vec';
import { type View, toScreen } from './view';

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
  private curves: SVGElement;
  private halo: SVGElement;
  private ink: SVGElement;
  private overlay: SVGElement;
  private drawn = new Map<string, { curve: Curve; path: SVGElement }>();
  private inkData = '';

  constructor(svg: SVGSVGElement, private app: App) {
    this.world = el('g', { id: 'world' }, svg);
    this.page = el('rect', { id: 'page' }, this.world);
    this.halo = el('path', { id: 'halo' }, this.world);
    this.curves = el('g', { id: 'curves' }, this.world);
    this.ink = el('path', { id: 'ink' }, this.world);
    this.overlay = el('g', { id: 'overlay' }, svg);
  }

  /** Live pen line. */
  startInk(): void {
    this.inkData = '';
    this.ink.setAttribute('d', '');
    this.ink.setAttribute('stroke', this.app.style.stroke);
    this.ink.setAttribute('stroke-width', String(this.app.style.strokeWidth));
  }
  /** Live straight line. */
  setLine(a: Vec, b: Vec): void {
    this.ink.setAttribute('d', `M${a.x} ${a.y}L${b.x} ${b.y}`);
  }
  addInk(points: readonly Vec[]): void {
    for (const p of points) this.inkData += `${this.inkData ? 'L' : 'M'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
    this.ink.setAttribute('d', this.inkData);
  }

  render(view: View): void {
    this.world.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.scale})`);
    const { drawing, node } = this.app.state;
    this.page.setAttribute('width', String(drawing.width));
    this.page.setAttribute('height', String(drawing.height));
    const seen = new Set<string>();
    for (const c of drawing.curves) {
      seen.add(c.id);
      const old = this.drawn.get(c.id);
      if (old?.curve === c) continue;
      const path = old?.path ?? el('path', {}, this.curves);
      path.setAttribute('d', pathData(c));
      path.setAttribute('display', c.visible ? 'inline' : 'none');
      path.setAttribute('stroke', c.stroke);
      path.setAttribute('stroke-width', String(c.strokeWidth));
      this.drawn.set(c.id, { curve: c, path });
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
    const c = this.app.curve;
    this.halo.setAttribute('d', c ? pathData(c) : '');
    if (!c) return;
    this.halo.setAttribute('stroke-width', String(c.strokeWidth + 8 / view.scale));
    const adjusting = this.app.tool === 'adjust';
    this.overlay.setAttribute('class', adjusting ? '' : 'faint');
    if (adjusting && node !== null) {
      const n = c.nodes[node];
      const p = toScreen(view, n.p);
      for (const side of liveHandles(c, node)) {
        const h = toScreen(view, n[side]);
        el('line', { x1: p.x, y1: p.y, x2: h.x, y2: h.y }, this.overlay);
        el('circle', { class: 'handle', 'data-side': side, cx: h.x, cy: h.y, r: 7 }, this.overlay);
      }
    }
    c.nodes.forEach((n, i) => {
      const p = toScreen(view, n.p);
      const chosen = adjusting && i === node ? ' chosen' : '';
      if ((n.type === 'free' || n.type === 'vector') && !isOpenEnd(c, i)) {
        el('rect', { class: `node${chosen}`, x: p.x - 6.5, y: p.y - 6.5, width: 13, height: 13 }, this.overlay);
      } else {
        el('circle', { class: `node${chosen}`, cx: p.x, cy: p.y, r: 7 }, this.overlay);
      }
    });
  }
}
