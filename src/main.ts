import './style.css';
import { App, type Tool } from './app';
import { Input } from './input';
import { segments } from './model';
import { Renderer } from './render';
import { type Box, type Size, type View, fitView, resizeView } from './view';

const $ = <T extends Element>(q: string): T => document.querySelector<T>(q)!;
const svg = $<SVGSVGElement>('#canvas');
const undo = $<HTMLButtonElement>('#undo');
const redo = $<HTMLButtonElement>('#redo');
const slider = $<HTMLInputElement>('#detail');
const track = $<HTMLElement>('#track');
const hint = $<HTMLElement>('#hint');
const tools = [...document.querySelectorAll<HTMLButtonElement>('[data-tool]')];
const bars = [...document.querySelectorAll<HTMLElement>('.bar')];

let view: View = { x: 0, y: 0, scale: 1 };
let size: Size = { w: 0, h: 0 };
/** While the view is a plain fit, rotating the tablet fits again. */
let fitted = true;

let queued = false;
const redraw = (): void => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    renderer.render(view);
    undo.disabled = !app.canUndo;
    redo.disabled = !app.canRedo;
    if (slider.valueAsNumber !== app.detail) slider.value = String(app.detail);
    for (const b of tools) b.setAttribute('aria-pressed', String(b.dataset.tool === app.tool));
    hint.textContent = hintText();
  });
};

function hintText(): string {
  const { drawing, curveId, node, fresh } = app.state;
  if (app.tool === 'draw') {
    if (!drawing.curves.length) return 'Draw a line with the pen. Fingers move and zoom.';
    return fresh ? 'Slide Detail to refit this line, or tap Adjust to move its nodes.' : '';
  }
  if (!curveId) return drawing.curves.length ? 'Tap a line to show its nodes.' : 'Nothing to adjust yet. Tap Draw first.';
  return node === null ? 'Drag a node, or tap it to show its handles.' : 'Drag the round handles to bend the line.';
}

const app = new App(redraw);
const renderer = new Renderer(svg, app);

/** The page plus anything drawn beyond its edges. */
function contentBox(): Box {
  const { width, height, curves } = app.state.drawing;
  const points = curves.flatMap(segments).flat();
  return points.reduce<Box>(
    (b, p) => ({ x0: Math.min(b.x0, p.x), y0: Math.min(b.y0, p.y), x1: Math.max(b.x1, p.x), y1: Math.max(b.y1, p.y) }),
    { x0: 0, y0: 0, x1: width, y1: height },
  );
}
function fit(): void {
  fitted = true;
  view = fitView(contentBox(), size);
  redraw();
}

new Input(svg, app, renderer, {
  get view() {
    return view;
  },
  setView(v) {
    view = v;
    fitted = false;
    redraw();
  },
  setBusy(busy) {
    // A palm on a toolbar must not press anything while the pen is down.
    for (const b of bars) b.inert = busy;
  },
  sawInput(type) {
    const names: Record<string, string> = { pen: 'Pen ✓', touch: 'Finger', mouse: 'Mouse' };
    $('#seen').textContent = names[type] ?? (type || 'Unknown');
  },
});

undo.addEventListener('click', () => app.undo());
redo.addEventListener('click', () => app.redo());
$('#fit').addEventListener('click', fit);
for (const b of tools) b.addEventListener('click', () => app.setTool(b.dataset.tool as Tool));
slider.addEventListener('input', () => app.previewDetail(slider.valueAsNumber));
slider.addEventListener('change', () => app.finish());

// Slide with pen, finger or mouse alike. The built-in slider doesn't respond to every pen.
let sliding: number | null = null;
const slideTo = (e: PointerEvent): void => {
  const r = track.getBoundingClientRect();
  const thumb = 16;
  const k = (e.clientX - r.left - thumb / 2) / (r.width - thumb);
  app.previewDetail(Math.round(100 * Math.max(0, Math.min(1, k))));
};
track.addEventListener('pointerdown', (e) => {
  if (sliding !== null) return;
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

new ResizeObserver(() => {
  const r = svg.getBoundingClientRect();
  const next = { w: r.width, h: r.height };
  if (!next.w || !next.h) return;
  if (fitted) view = fitView(contentBox(), next);
  else view = resizeView(view, size, next);
  size = next;
  redraw();
}).observe(svg);

// The browser must never zoom, select or open its own menus: only the drawing responds.
for (const type of ['contextmenu', 'selectstart', 'dragstart', 'gesturestart']) {
  document.addEventListener(type, (e) => e.preventDefault());
}
document.addEventListener('wheel', (e) => e.ctrlKey && e.preventDefault(), { passive: false });
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || bars[0].inert) return;
  const key = e.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  e.preventDefault();
  if (key === 'y' || e.shiftKey) app.redo();
  else app.undo();
});
