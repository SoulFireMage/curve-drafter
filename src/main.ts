import './style.css';
import { App, type Side, type Tool } from './app';
import { keepOffline, startOnNewest } from './offline';
import { autosave } from './autosave';
import { CLOSE_MERGE_PX, COPY_OFFSET_PX, WIDTHS } from './constants';
import { Input } from './input';
import { type NodeType, curveBox, isAxisEnd, isOpenEnd, isOpenLayer, isShown } from './model';
import { exportPanel, filePanel } from './panels';
import { loadPicture } from './pictures';
import { Renderer } from './render';
import { sidePanels } from './side';
import { bindSlider } from './slider';
import type { Vec } from './vec';
import { type Box, type Size, type View, fitView, resizeView, zoomView } from './view';

const $ = <T extends Element = HTMLElement>(q: string): T => document.querySelector<T>(q)!;
const button = (q: string) => $<HTMLButtonElement>(q);
const svg = $<SVGSVGElement>('#canvas');
const stage = $('#stage');
const slider = $<HTMLInputElement>('#detail');
const hint = $('#hint');
const menu = $('#node-menu');
const colours = $('#colours');
const mirrorMenu = $('#mirror-menu');
const layerMenu = $('#layer-menu');
const popups = [menu, colours, mirrorMenu, layerMenu];
const tools = [...document.querySelectorAll<HTMLButtonElement>('#tools [data-tool]')];
const sides = [...document.querySelectorAll<HTMLElement>('.side')];
const bars = [...document.querySelectorAll<HTMLElement>('.bar')];
const stripTools = button('#strip-tools');

let view: View = { x: 0, y: 0, scale: 1 };
let size: Size = { w: 0, h: 0 };
/** While the view is a plain fit, rotating the tablet fits again. */
let fitted = true;
let notice = '';
let changedSinceSave = (): void => {};

/** Nothing works until the last drawing is back, so nothing done early can be overwritten by it. */
function setInert(inert: boolean): void {
  for (const b of [...bars, ...popups, ...sides]) b.inert = inert;
  $('#update').inert = $('#strip').inert = $('#straighten').inert = inert;
}
setInert(true);

const app = new App(() => {
  notice = '';
  redraw();
  changedSinceSave();
});
const ALL_LAYERS = 'curve-drafter-all-layers';
try {
  app.allLayers = localStorage.getItem(ALL_LAYERS) === 'yes';
} catch {
  // Blocked: the choice lasts until the page closes.
}
const renderer = new Renderer(svg, app);

let queued = false;
function redraw(): void {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    showControls(); // first, because the Move tool's handles keep clear of the buttons on show
    size = { ...size, covered: coveredBy() };
    renderer.render(view, size);
    refreshSides();
  });
}

/** Where buttons lie over the drawing. Only the Move tool needs to know. */
function coveredBy(): Box[] {
  if (app.tool !== 'move') return [];
  const area = stage.getBoundingClientRect();
  const over = [$('#straighten'), $('#update'), $('#strip'), ...sides, ...($('#app').dataset.full === 'tools' ? bars : [])];
  return over
    .map((e) => e.getBoundingClientRect())
    .filter((b) => b.width)
    .map((b) => ({ x0: b.left - area.left, y0: b.top - area.top, x1: b.right - area.left, y1: b.bottom - area.top }));
}

const isSharp = (t: NodeType): boolean => t === 'vector' || t === 'free';

function showControls(): void {
  const { state, curve, tool } = app;
  const shownStyle = app.shownStyle(view.scale);
  $('#app').dataset.tool = tool;
  if (stripTools.dataset.tool !== tool) {
    stripTools.dataset.tool = tool;
    const shown = tools.find((b) => b.dataset.tool === tool)!;
    stripTools.innerHTML = shown.innerHTML;
    stripTools.setAttribute('aria-label', `${shown.textContent}: show or hide the toolbars`);
  }
  button('#strip-undo').disabled = !app.canUndo;
  button('#undo').disabled = !app.canUndo;
  button('#redo').disabled = !app.canRedo;
  if (slider.valueAsNumber !== app.detail) slider.value = String(app.detail);
  for (const b of tools) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));

  const node = curve && state.node !== null ? curve.nodes[state.node] : null;
  const bendable = !!curve && state.node !== null && (!isOpenEnd(curve, state.node) || isAxisEnd(curve, state.node));
  button('#round').disabled = button('#sharp').disabled = !bendable;
  button('#round').setAttribute('aria-pressed', String(bendable && !isSharp(node!.type)));
  button('#sharp').setAttribute('aria-pressed', String(bendable && isSharp(node!.type)));
  const seam = !!curve && state.node !== null && isAxisEnd(curve, state.node);
  button('#delete-node').disabled = !node || seam;
  $<HTMLButtonElement>('#menu-delete').disabled = seam;
  button('#delete-line').disabled = !curve;
  // A symmetrical line that meets the centre line is already joined to its other side there.
  button('#loop').disabled = !curve || isAxisEnd(curve, 0) || isAxisEnd(curve, curve.nodes.length - 1);
  button('#loop').textContent = curve?.closed ? 'Open loop' : 'Close loop';
  for (const b of menu.querySelectorAll<HTMLButtonElement>('[data-type]')) {
    b.disabled = !bendable;
    b.setAttribute('aria-checked', String(bendable && b.dataset.type === node!.type));
  }

  const lines = app.pickedCurves.length;
  button('#pick-all').textContent = app.allPicked ? 'Pick none' : 'Pick all';
  button('#pick-all').disabled = !app.anyEditable;
  button('#clone-line').disabled = !curve;
  button('#join-ends').disabled = !app.anyFreeEnd;
  button('#join-ends').setAttribute('aria-pressed', String(!!app.joining));
  button('#matched').hidden = !app.anyLinked;
  button('#matched').disabled = !app.canMatch;
  button('#matched').setAttribute('aria-pressed', String(app.matched));
  button('#clone').disabled = button('#mirror').disabled = !lines;
  button('#join').disabled = !app.canJoin;
  $<HTMLButtonElement>('[data-link]').disabled = app.pickedCurves.every((c) => c.mirror);
  $<HTMLButtonElement>('[data-unlink]').disabled = !app.pickedCurves.some((c) => c.mirror);
  button('#auto-thin').setAttribute('aria-pressed', String(state.thinFrom !== null));
  button('#symmetry').setAttribute('aria-pressed', String(state.drawing.symmetry.on));
  const { layers, layer } = state.drawing;
  // Adjust and Move can work on every layer at once. New lines always go on one.
  const picking = tool === 'adjust' || tool === 'move';
  const all = picking && app.allLayers;
  $('#layer-name').textContent = all ? 'All layers' : layers[layer].name;
  button('#layer').setAttribute('aria-label', all ? 'Picking from All layers' : `${picking ? 'Picking from' : 'Drawing on'} ${layers[layer].name}`);
  button('#all-layers').hidden = !picking;
  button('#all-layers').setAttribute('aria-checked', String(all));
  for (const b of layerMenu.querySelectorAll<HTMLButtonElement>('button:not(#all-layers)')) {
    const i = Number(b.dataset.layer);
    b.textContent = layers[i].name + (!layers[i].visible ? ' (hidden)' : layers[i].locked ? ' (locked)' : '');
    b.disabled = !isOpenLayer(layers[i]);
    b.setAttribute('aria-checked', String(i === layer && !all));
  }
  button('#delete-picked').disabled = !state.picked.length;

  $('#swatch').style.background = shownStyle.stroke;
  $('#width-value').textContent = String(shownStyle.strokeWidth);
  button('#thinner').disabled = shownStyle.strokeWidth <= WIDTHS[0];
  button('#thicker').disabled = shownStyle.strokeWidth >= WIDTHS[WIDTHS.length - 1];
  const angle = Math.round(view.angle ?? 0);
  button('#straighten').hidden = !view.angle;
  button('#straighten').textContent = `Straighten ${angle}°`;
  hint.textContent = notice || hintText();
  hint.classList.toggle('notice', !!notice);
}

function hintText(): string {
  const { drawing, picked, node, fresh } = app.state;
  const { tool, curve, curveId } = app;
  /** Said when the layer in use is why a line can't be picked. */
  const elsewhere = !app.allLayers && drawing.curves.some((c) => c.layer !== drawing.layer);
  const { name } = drawing.layers[drawing.layer];
  const layerName = name.length > 24 ? 'this layer' : name;
  const nothingHere = `Nothing to pick on ${layerName}. Tap its button below to change layer.`;
  if (tool === 'draw') {
    if (drawing.symmetry.on && !fresh) return 'Symmetry is on. Draw one side and the other appears.';
    if (!drawing.curves.length) return 'Draw a line with the pen. Fingers move, zoom and turn the page.';
    return fresh?.points ? 'Slide Detail to refit this line, or tap Adjust to move its nodes.' : '';
  }
  if (tool === 'line') return fresh ? 'Tap Adjust to add nodes and pull it into shape.' : 'Drag out a straight line with the pen.';
  if (tool === 'move') {
    if (app.referencePicked) return 'Drag the picture into place. When it is right, lock it under Page.';
    if (!picked.length && elsewhere) return app.anyEditable ? `Tap lines on ${layerName} to pick them, or drag a box round them.` : nothingHere;
    if (!picked.length) return drawing.curves.length ? 'Tap lines to pick them, or drag a box round them.' : 'Nothing to move yet. Tap Draw first.';
    if (app.repeats) return 'Put the clone where you want it. Clone again repeats the same step.';
    if (app.matched) return 'Both sides move to match. Turn off Keep centred to move them together.';
    return app.canJoin ? 'Drag to move, or tap Join to make these one line.' : 'Drag to move. Corners resize, and the round handle turns.';
  }
  if (app.joining) return app.joining.first ? 'Now tap the end to join it to. A straight side fills any gap.' : 'Tap an end of a line, then the end to join it to.';
  if (!curveId && elsewhere) return app.anyEditable ? `Tap a line on ${layerName} to show its nodes.` : nothingHere;
  if (!curveId) return drawing.curves.length ? 'Tap a line to show its nodes.' : 'Nothing to adjust yet. Tap Draw first.';
  if (curve?.mirror && node === null) return 'Drag a node on either side, and the other side follows.';
  if (node === null) return 'Drag a node to move it, or tap the line to add one.';
  if (curve && isAxisEnd(curve, node)) return 'The two sides meet here. Round flows across, and Sharp makes a point.';
  if (curve && isOpenEnd(curve, node)) return 'This is the end of the line. Drag its handle to bend it.';
  return 'Drag the orange handles to bend the line.';
}

/** The page plus anything drawn beyond its edges. */
function contentBox(): Box {
  const { width, height, curves } = app.state.drawing;
  let [x0, y0, x1, y1] = [0, 0, width, height];
  for (const c of curves) {
    if (!isShown(app.state.drawing, c)) continue;
    const b = curveBox(c);
    x0 = Math.min(x0, b.x0);
    y0 = Math.min(y0, b.y0);
    x1 = Math.max(x1, b.x1);
    y1 = Math.max(y1, b.y1);
  }
  return { x0, y0, x1, y1 };
}
function plainFit({ w, h }: Size): View {
  const strip = $('#app').dataset.full ? $('#strip').offsetLeft + $('#strip').offsetWidth : 0;
  const v = fitView(contentBox(), { w: w - strip, h });
  return { ...v, x: v.x + strip };
}
function fit(): void {
  dismiss();
  // Toolbars lying over the drawing would hide its edges.
  if ($('#app').dataset.full) setFull('clear');
  fitted = true;
  view = plainFit(size);
  redraw();
}

/** Put away the node menu, colours and mirror menu. True if either was open. */
function dismiss(): boolean {
  const open = popups.some((p) => !p.hidden);
  for (const p of popups) p.hidden = true;
  return open;
}

/** Show a small panel beside a point in the drawing area, kept wholly on screen. */
function popUp(el: HTMLElement, at: Vec): void {
  dismiss();
  el.hidden = false;
  const gap = 24;
  const pad = 8;
  const { offsetWidth: w, offsetHeight: h } = el;
  // In full screen the toolbars lie over the drawing.
  const [top, bottom] = $('#app').dataset.full === 'tools' ? bars.map((b) => b.offsetHeight) : [0, 0];
  const right = at.x + gap + w + pad <= size.w;
  const x = right ? at.x + gap : at.x - gap - w;
  el.style.left = `${Math.max(pad, Math.min(size.w - w - pad, x))}px`;
  el.style.top = `${Math.max(top + pad, Math.min(size.h - bottom - h - pad, at.y - h / 2))}px`;
}

new ResizeObserver(() => {
  const r = svg.getBoundingClientRect();
  const next = { w: r.width, h: r.height };
  if (!next.w || !next.h) return;
  if (fitted) view = plainFit(next);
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
onTap('#straighten', () => {
  const middle = { x: size.w / 2, y: size.h / 2 };
  view = zoomView(view, middle, middle, 1, 0);
  redraw();
});

/** Off, or full screen with the toolbars away ('clear') or lying over the drawing ('tools'). */
function setFull(full: 'clear' | 'tools' | null): void {
  dismiss();
  if (full) $('#app').dataset.full = full;
  else delete $('#app').dataset.full;
  button('#full').setAttribute('aria-pressed', String(!!full));
  stripTools.setAttribute('aria-expanded', String(full === 'tools'));
  redraw();
  // Whatever was just put away can't keep the keyboard's place.
  const at = document.activeElement;
  if (full === 'clear' && at?.closest('.bar, .side')) stripTools.focus({ preventScroll: true });
  if (!full && at?.closest('#strip')) button('#full').focus({ preventScroll: true });
}
onTap('#full', () => {
  if ($('#app').dataset.full) {
    setFull(null);
    if (document.fullscreenElement) void document.exitFullscreen();
  } else {
    setFull('clear');
    // Where the browser won't give up its own bars, putting ours away still helps.
    void document.documentElement
      .requestFullscreen?.({ navigationUI: 'hide' })
      .then(() => {
        if (!$('#app').dataset.full) return document.exitFullscreen(); // turned off again before it was granted
      })
      .catch(() => {});
  }
});
// The Back gesture leaves full screen too, and so can Android when it opens a file list.
document.addEventListener('fullscreenchange', () => document.fullscreenElement || setFull(null));
stripTools.addEventListener('click', () => setFull($('#app').dataset.full === 'tools' ? 'clear' : 'tools'));
onTap('#strip-undo', () => app.undo());
const measure = new ResizeObserver(() => {
  // While they are hidden, keep the last heights, ready for when they come back.
  if (bars[0].offsetHeight) $('#app').style.setProperty('--over-top', `${bars[0].offsetHeight}px`);
  if (bars[1].offsetHeight) $('#app').style.setProperty('--over-bottom', `${bars[1].offsetHeight}px`);
});
for (const b of bars) measure.observe(b);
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
onTap('#delete-line', () => app.deletePicked());
onTap('#auto-thin', () => app.setThin(app.state.thinFrom === null, view.scale));
onTap('#symmetry', () => app.setSymmetry({ on: !app.state.drawing.symmetry.on }));
onTap('#pick-all', () => app.pickAll());
for (const id of ['#clone', '#clone-line']) onTap(id, () => app.clone(COPY_OFFSET_PX / view.scale));
onTap('#join-ends', () => app.toggleJoining());
onTap('#matched', () => app.setMatched(!app.matched));
onTap('#join', () => app.join(CLOSE_MERGE_PX / view.scale));
onTap('#delete-picked', () => app.deletePicked());
onTap('#loop', () => app.toggleClosed(CLOSE_MERGE_PX / view.scale));

const stepWidth = (by: 1 | -1): void => {
  const now = app.shownStyle(view.scale).strokeWidth;
  const next = by > 0 ? WIDTHS.find((w) => w > now) : [...WIDTHS].reverse().find((w) => w < now);
  if (next) app.setStyle({ strokeWidth: next }, view.scale);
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
    app.setStyle({ stroke: hex }, view.scale);
  });
  colours.append(b);
}
/** A toolbar button that opens a small panel above itself, and closes it again. */
const opens = (q: string, el: HTMLElement) =>
  $(q).addEventListener('click', () => {
    if (!el.hidden) {
      dismiss();
      return;
    }
    const b = $(q).getBoundingClientRect();
    popUp(el, { x: b.left + b.width / 2 - stage.getBoundingClientRect().left, y: size.h });
  });
opens('#colour', colours);
opens('#mirror', mirrorMenu);
opens('#layer', layerMenu);
layerMenu.addEventListener('click', (e) => {
  const b = (e.target as Element).closest('button');
  if (!b) return;
  dismiss();
  const all = b.id === 'all-layers';
  if (!all) app.chooseLayer(Number(b.dataset.layer));
  if (app.tool !== 'adjust' && app.tool !== 'move') return;
  app.setAllLayers(all);
  try {
    localStorage.setItem(ALL_LAYERS, all ? 'yes' : 'no');
  } catch {
    // As above.
  }
});
mirrorMenu.addEventListener('click', (e) => {
  const b = (e.target as Element).closest('button');
  if (!b) return;
  dismiss();
  if (b.dataset.link !== undefined) app.link(1 / view.scale);
  else if (b.dataset.unlink !== undefined) app.unlink();
  else if (b.dataset.copy) app.mirrorCopy(b.dataset.copy as Side);
  else app.flip(b.dataset.flip as 'x' | 'y');
});

menu.addEventListener('click', (e) => {
  const b = (e.target as Element).closest('button');
  if (!b) return;
  dismiss();
  if (b.dataset.type) app.setNodeType(b.dataset.type as NodeType);
  else app.deleteNode();
});

bindSlider($('#track'), {
  slide: (v) => {
    dismiss();
    app.previewDetail(v);
  },
  done: () => app.finish(),
  cancel: () => app.cancel(),
});

const refreshSides = sidePanels(app, dismiss);
// Showing or hiding one of these changes where the Move tool's handles can go.
const shown = new ResizeObserver(redraw);
for (const e of [...sides, $('#update')]) shown.observe(e);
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
  if (!(e.ctrlKey || e.metaKey) || $('#app').inert || bars[0].inert || typing(e) || document.querySelector('dialog[open]')) return;
  const key = e.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  e.preventDefault();
  if (key === 'y' || e.shiftKey) app.redo();
  else app.undo();
});

if (await startOnNewest()) await new Promise(() => {}); // reloading

const saved = $('#saved');
let saving = { safe: true, failed: false };
changedSinceSave = await autosave(app, (text, bad = false) => {
  saving = { safe: !bad && text !== 'Saving…', failed: bad };
  saved.textContent = text;
  saved.classList.toggle('bad', bad);
});
const picture = app.state.drawing.reference?.image ?? null;
if (picture) await loadPicture(picture);
if (size.w) fit();
new Input(svg, app, renderer, {
  get view() {
    return view;
  },
  get size() {
    return size;
  },
  setView(v) {
    dismiss();
    view = v;
    fitted = false;
    redraw();
  },
  setBusy(busy) {
    app.setBusy(busy);
    // A palm on a toolbar or the node menu must not press anything while the pen is down.
    setInert(busy);
  },
  dismiss,
  // Adjust and Move keep needing their toolbars, so only a new line puts them away.
  lineStarted: () => $('#app').dataset.full === 'tools' && setFull('clear'),
  openMenu: (at) => {
    showControls();
    popUp(menu, at);
  },
});
setInert(false);
document.documentElement.dataset.ready = '';
keepOffline(() => saving, () => app.finish(), (text) => {
  notice = text;
  showControls();
});
// Ask Chrome not to clear the drawing when storage runs low.
void navigator.storage?.persist?.();
