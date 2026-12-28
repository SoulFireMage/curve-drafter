import './style.css';
import { App, type Tool } from './app';
import { autosave } from './autosave';
import { CLOSE_MERGE_PX, WIDTHS } from './constants';
import { isOpenEnd } from './edit';
import { Input } from './input';
import { type NodeType, segments } from './model';
import { exportPanel, filePanel } from './panels';
import { Renderer } from './render';
import type { Vec } from './vec';
import { type Box, type Size, type View, fitView, resizeView } from './view';

const $ = <T extends Element = HTMLElement>(q: string): T => document.querySelector<T>(q)!;
const button = (q: string) => $<HTMLButtonElement>(q);
const svg = $<SVGSVGElement>('#canvas');
const stage = $('#stage');
const slider = $<HTMLInputElement>('#detail');
const track = $('#track');
const hint = $('#hint');
const menu = $('#node-menu');
const colours = $('#colours');
const tools = [...document.querySelectorAll<HTMLButtonElement>('#tools button')];
const bars = [...document.querySelectorAll<HTMLElement>('.bar')];

let view: View = { x: 0, y: 0, scale: 1 };
let size: Size = { w: 0, h: 0 };
/** While the view is a plain fit, rotating the tablet fits again. */
let fitted = true;
let notice = '';
let changedSinceSave = (): void => {};

const app = new App(() => {
  notice = '';
  redraw();
  changedSinceSave();
});
const renderer = new Renderer(svg, app);

let queued = false;
function redraw(): void {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    renderer.render(view);
    showControls();
  });
}

const isSharp = (t: NodeType): boolean => t === 'vector' || t === 'free';

function showControls(): void {
  const { state, curve, tool, shownStyle } = app;
  $('#app').dataset.tool = tool;
  button('#undo').disabled = !app.canUndo;
  button('#redo').disabled = !app.canRedo;
  if (slider.valueAsNumber !== app.detail) slider.value = String(app.detail);
  for (const b of tools) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));

  const node = curve && state.node !== null ? curve.nodes[state.node] : null;
  const bendable = !!curve && state.node !== null && !isOpenEnd(curve, state.node);
  button('#round').disabled = button('#sharp').disabled = !bendable;
  button('#round').setAttribute('aria-pressed', String(bendable && !isSharp(node!.type)));
  button('#sharp').setAttribute('aria-pressed', String(bendable && isSharp(node!.type)));
  button('#delete-node').disabled = !node;
  button('#delete-line').disabled = button('#loop').disabled = !curve;
  button('#loop').textContent = curve?.closed ? 'Open loop' : 'Close loop';
  for (const b of menu.querySelectorAll<HTMLButtonElement>('[data-type]')) {
    b.disabled = !bendable;
    b.setAttribute('aria-checked', String(bendable && b.dataset.type === node!.type));
  }

  $('#swatch').style.background = shownStyle.stroke;
  $('#width-value').textContent = String(shownStyle.strokeWidth);
  button('#thinner').disabled = shownStyle.strokeWidth <= WIDTHS[0];
  button('#thicker').disabled = shownStyle.strokeWidth >= WIDTHS[WIDTHS.length - 1];
  hint.textContent = notice || hintText();
}

function hintText(): string {
  const { drawing, curveId, node, fresh } = app.state;
  const { tool, curve } = app;
  if (tool === 'draw') {
    if (!drawing.curves.length) return 'Draw a line with the pen. Fingers move and zoom.';
    return fresh?.points ? 'Slide Detail to refit this line, or tap Adjust to move its nodes.' : '';
  }
  if (tool === 'line') return fresh ? 'Tap Adjust to add nodes and pull it into shape.' : 'Drag out a straight line with the pen.';
  if (!curveId) return drawing.curves.length ? 'Tap a line to show its nodes.' : 'Nothing to adjust yet. Tap Draw first.';
  if (node === null) return 'Drag a node to move it, or tap the line to add one.';
  if (curve && isOpenEnd(curve, node)) return 'This is the end of the line. Drag its handle to bend it.';
  return 'Drag the orange handles to bend the line.';
}

/** The page plus anything drawn beyond its edges. */
function contentBox(): Box {
  const { width, height, curves } = app.state.drawing;
  let [x0, y0, x1, y1] = [0, 0, width, height];
  for (const p of curves.filter((c) => c.visible).flatMap(segments).flat()) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x0, y0, x1, y1 };
}
function fit(): void {
  dismiss();
  fitted = true;
  view = fitView(contentBox(), size);
  redraw();
}

/** Put away the node menu and colours. True if either was open. */
function dismiss(): boolean {
  const open = !menu.hidden || !colours.hidden;
  menu.hidden = colours.hidden = true;
  return open;
}

/** Show a small panel beside a point in the drawing area, kept wholly on screen. */
function popUp(el: HTMLElement, at: Vec): void {
  dismiss();
  el.hidden = false;
  const gap = 24;
  const pad = 8;
  const { offsetWidth: w, offsetHeight: h } = el;
  const right = at.x + gap + w + pad <= size.w;
  const x = right ? at.x + gap : at.x - gap - w;
  el.style.left = `${Math.max(pad, Math.min(size.w - w - pad, x))}px`;
  el.style.top = `${Math.max(pad, Math.min(size.h - h - pad, at.y - h / 2))}px`;
}

new ResizeObserver(() => {
  const r = svg.getBoundingClientRect();
  const next = { w: r.width, h: r.height };
  if (!next.w || !next.h) return;
  if (fitted) view = fitView(contentBox(), next);
  else view = resizeView(view, size, next);
  size = next;
  dismiss();
  redraw();
}).observe(svg);

// Toolbars -----------------------------------------------------------------------------------------

/** Every toolbar tap also puts away any open menu. */
const onTap = (q: string, act: () => void) =>
  $(q).addEventListener('click', () => {
    dismiss();
    act();
  });
onTap('#undo', () => app.undo());
onTap('#redo', () => app.redo());
onTap('#fit', fit);
for (const b of tools) {
  b.addEventListener('click', () => {
    dismiss();
    app.setTool(b.dataset.tool as Tool);
  });
}
onTap('#round', () => {
  const { curve, state } = app;
  if (curve && state.node !== null && isSharp(curve.nodes[state.node].type)) app.setNodeType('auto');
});
onTap('#sharp', () => {
  const { curve, state } = app;
  if (curve && state.node !== null && !isSharp(curve.nodes[state.node].type)) app.setNodeType('vector');
});
onTap('#delete-node', () => app.deleteNode());
onTap('#delete-line', () => app.deleteCurve());
onTap('#loop', () => app.toggleClosed(CLOSE_MERGE_PX / view.scale));

const stepWidth = (by: 1 | -1): void => {
  const now = app.shownStyle.strokeWidth;
  const next = by > 0 ? WIDTHS.find((w) => w > now) : [...WIDTHS].reverse().find((w) => w < now);
  if (next) app.setStyle({ strokeWidth: next });
};
onTap('#thinner', () => stepWidth(-1));
onTap('#thicker', () => stepWidth(1));

const SWATCHES: [string, string][] = [
  ['Ink', '#1b1f2a'], ['Grey', '#6b7280'], ['Silver', '#b4bac6'], ['Red', '#d32f2f'], ['Orange', '#e67700'], ['Yellow', '#e0b000'],
  ['Green', '#2b8a3e'], ['Teal', '#0c8599'], ['Blue', '#1f5fd6'], ['Violet', '#7048e8'], ['Pink', '#d6336c'], ['Brown', '#8d5524'],
];
for (const [name, hex] of SWATCHES) {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('aria-label', name);
  b.style.background = hex;
  b.addEventListener('click', () => {
    dismiss();
    app.setStyle({ stroke: hex });
  });
  colours.append(b);
}
$('#colour').addEventListener('click', () => {
  if (!colours.hidden) {
    dismiss();
    return;
  }
  const b = $('#colour').getBoundingClientRect();
  popUp(colours, { x: b.left + b.width / 2 - stage.getBoundingClientRect().left, y: size.h });
});

menu.addEventListener('click', (e) => {
  const b = (e.target as Element).closest('button');
  if (!b) return;
  dismiss();
  if (b.dataset.type) app.setNodeType(b.dataset.type as NodeType);
  else app.deleteNode();
});

// Detail slider: pen, finger or mouse alike. The built-in slider doesn't respond to every pen.
slider.addEventListener('input', () => app.previewDetail(slider.valueAsNumber));
slider.addEventListener('change', () => app.finish());
let sliding: number | null = null;
const slideTo = (e: PointerEvent): void => {
  const r = track.getBoundingClientRect();
  const thumb = 16;
  const k = (e.clientX - r.left - thumb / 2) / (r.width - thumb);
  app.previewDetail(Math.round(100 * Math.max(0, Math.min(1, k))));
};
track.addEventListener('pointerdown', (e) => {
  if (sliding !== null) return;
  dismiss();
  sliding = e.pointerId;
  track.setPointerCapture(e.pointerId);
  slideTo(e);
});
track.addEventListener('pointermove', (e) => {
  if (e.pointerId === sliding) slideTo(e);
});
track.addEventListener('pointerup', (e) => {
  if (e.pointerId !== sliding) return;
  sliding = null;
  app.finish();
});
track.addEventListener('pointercancel', (e) => {
  if (e.pointerId !== sliding) return;
  sliding = null;
  app.cancel();
});

filePanel(app, (message) => {
  fit();
  notice = message;
});
exportPanel(app);

// The browser must never zoom, select or open its own menus: only the drawing responds.
const typing = (e: Event): boolean => e.target instanceof HTMLInputElement && e.target.type !== 'range';
for (const type of ['contextmenu', 'selectstart', 'dragstart', 'gesturestart']) {
  document.addEventListener(type, (e) => typing(e) || e.preventDefault());
}
document.addEventListener('wheel', (e) => e.ctrlKey && e.preventDefault(), { passive: false });
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || bars[0].inert || typing(e) || document.querySelector('dialog[open]')) return;
  const key = e.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  e.preventDefault();
  if (key === 'y' || e.shiftKey) app.redo();
  else app.undo();
});

// Bring back the last drawing before the pen can touch the page, so nothing drawn early is replaced.
const saved = $('#saved');
changedSinceSave = await autosave(app, (text, bad = false) => {
  saved.textContent = text;
  saved.classList.toggle('bad', bad);
});
if (size.w) fit();
new Input(svg, app, renderer, {
  get view() {
    return view;
  },
  setView(v) {
    dismiss();
    view = v;
    fitted = false;
    redraw();
  },
  setBusy(busy) {
    // A palm on a toolbar or the node menu must not press anything while the pen is down.
    for (const b of [...bars, menu]) b.inert = busy;
  },
  dismiss,
  openMenu: (at) => {
    showControls();
    popUp(menu, at);
  },
});
document.documentElement.dataset.ready = '';
// Ask Chrome not to clear the drawing when storage runs low.
void navigator.storage?.persist?.();
