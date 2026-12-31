// The two panels that sit beside the drawing: the list of lines, and the page with its picture and grid.
import type { App } from './app';
import { GRID_SIZES } from './constants';
import { type Curve, REFERENCE, isOpenLayer, isShown } from './model';
import { panel } from './panels';
import { addPicture, pictureUrl } from './pictures';
import { bindSlider } from './slider';

const $ = <T extends HTMLElement>(q: string): T => document.querySelector<T>(q)!;
const make = (label: string, act: () => void, attrs: Record<string, string> = {}): HTMLButtonElement => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  for (const k in attrs) b.setAttribute(k, attrs[k]);
  b.addEventListener('click', act);
  return b;
};

/** Returns a function that brings the open panel up to date. */
export function sidePanels(app: App, tapped: () => void): () => void {
  const pairs = [
    { button: $('#lines'), side: $('#lines-panel') },
    { button: $('#page-button'), side: $('#page-panel') },
  ];
  const open = (which: HTMLElement | null) => {
    for (const { button, side } of pairs) {
      side.hidden = side !== which;
      button.setAttribute('aria-expanded', String(side === which));
    }
    refresh();
  };
  for (const { button, side } of pairs) {
    button.addEventListener('click', () => {
      tapped();
      app.finish();
      open(side.hidden ? side : null);
      if (!side.hidden) (side.querySelector('.chosen') ?? side.querySelector('h2'))?.scrollIntoView?.({ block: 'nearest' });
    });
    side.querySelector('[data-shut]')!.addEventListener('click', () => open(null));
    side.addEventListener('pointerdown', tapped);
  }

  // Layers and their lines
  const layerRows = $('#layers');
  const list = $('#line-list');
  const renaming = panel('#rename-panel');
  const nameBox = $<HTMLInputElement>('#line-name');
  /** The row showing its extra buttons. It may be a hidden or locked line, which can't be picked. */
  let row: string | null = null;
  let lastSelected: string | null = null;
  let shown = '';
  /** The layer being renamed, or null when it is a line. */
  let layerNamed: number | null = null;

  nameBox.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // or the same key press would tap Rename again as focus returns to it
    renaming.close();
  });
  renaming.addEventListener('close', () => {
    const name = nameBox.value.trim();
    if (layerNamed !== null) {
      if (name && name !== app.committed.layers[layerNamed].name) app.changeLayer(layerNamed, { name });
    } else if (row && name && name !== app.committed.curves.find((c) => c.id === row)?.name) app.changeCurve(row, { name });
  });

  function rename(name: string, layer: number | null): void {
    layerNamed = layer;
    $('#rename-title').textContent = layer === null ? 'Rename line' : 'Rename layer';
    nameBox.value = name;
    renaming.showModal();
    nameBox.focus();
    nameBox.select();
  }

  function layerRow(i: number): HTMLLIElement {
    const { drawing } = app.state;
    const layer = drawing.layers[i];
    const current = i === drawing.layer;
    const li = document.createElement('li');
    li.dataset.id = `layer-${i}`;
    li.className = `${current ? 'current' : ''} ${layer.visible ? '' : 'hidden-line'}`;
    const main = document.createElement('div');
    const name = make(layer.name, () => app.chooseLayer(i), { class: 'name', 'aria-label': `Draw on ${layer.name}`, 'aria-pressed': String(current) });
    name.disabled = !isOpenLayer(layer);
    const hide = make(layer.visible ? 'Hide' : 'Show', () => app.changeLayer(i, { visible: !layer.visible }), { 'aria-label': `${layer.visible ? 'Hide' : 'Show'} ${layer.name}` });
    const lock = make(layer.locked ? 'Unlock' : 'Lock', () => app.changeLayer(i, { locked: !layer.locked }), { 'aria-label': `${layer.locked ? 'Unlock' : 'Lock'} ${layer.name}` });
    hide.disabled = layer.visible && !app.canClose(i);
    lock.disabled = !layer.locked && !app.canClose(i);
    main.append(name, hide, lock);
    li.append(main);
    const bring = make('Move here', () => app.bringTo(i), { 'aria-label': `Move here, to ${layer.name}` });
    if (current) {
      const more = document.createElement('div');
      const pick = make('Pick lines', () => app.pickLayer(i));
      pick.disabled = !drawing.curves.some((c) => c.layer === i && app.canEdit(c));
      bring.disabled = !app.canBringTo(i);
      more.append(make('Rename', () => rename(layer.name, i), { 'aria-label': `Rename ${layer.name}` }), pick, bring);
      li.append(more);
    } else if (app.canBringTo(i)) {
      const more = document.createElement('div');
      more.append(bring);
      li.append(more);
    }
    return li;
  }

  function lineRow(c: Curve, first: boolean, last: boolean, picked: boolean): HTMLLIElement {
    const li = document.createElement('li');
    li.dataset.id = c.id;
    li.className = `${picked ? 'picked' : ''} ${c.id === row ? 'chosen' : ''} ${isShown(app.state.drawing, c) ? '' : 'hidden-line'}`;
    const main = document.createElement('div');
    const name = make(c.name, () => {
      row = c.id;
      app.selectNamed(c.id);
      refresh();
    }, { class: 'name' });
    const dot = document.createElement('i');
    dot.style.background = c.stroke;
    name.prepend(dot);
    main.append(
      name,
      make(c.visible ? 'Hide' : 'Show', () => app.changeCurve(c.id, { visible: !c.visible }), { 'aria-label': `${c.visible ? 'Hide' : 'Show'} ${c.name}` }),
      make(c.locked ? 'Unlock' : 'Lock', () => app.changeCurve(c.id, { locked: !c.locked }), { 'aria-label': `${c.locked ? 'Unlock' : 'Lock'} ${c.name}` }),
    );
    li.append(main);
    if (c.id === row) {
      const more = document.createElement('div');
      const up = make('Up', () => app.reorder(c.id, 1));
      const down = make('Down', () => app.reorder(c.id, -1));
      up.disabled = first;
      down.disabled = last;
      more.append(
        make('Rename', () => rename(c.name, null)),
        up,
        down,
      );
      li.append(more);
    }
    return li;
  }

  function refreshLines(): void {
    const { drawing, picked } = app.state;
    if (app.curveId && app.curveId !== lastSelected) row = app.curveId;
    lastSelected = app.curveId;
    // Rebuild only when something the list shows has changed, not on every step of a drag.
    const now = JSON.stringify([row, picked, drawing.layers, drawing.layer, drawing.curves.map((c) => [c.id, c.name, c.stroke, c.visible, c.locked, c.layer])]);
    if (now === shown) return;
    shown = now;
    const ids = new Set(picked);
    const front = [...drawing.curves].reverse();
    const { scrollTop } = $('#lines-panel');
    // Rebuilding would drop the keyboard's place, so note it and put it back.
    const focused = document.activeElement?.closest<HTMLElement>('#lines-panel li button');
    const place = focused && {
      list: focused.closest('ul')!, // a line's id may look like a layer's
      id: focused.closest('li')!.dataset.id,
      at: [...focused.closest('li')!.querySelectorAll('button')].indexOf(focused as HTMLButtonElement),
    };
    layerRows.replaceChildren(...drawing.layers.map((_, i) => layerRow(i)).reverse());
    const several = front.some((c) => c.layer !== front[0].layer);
    list.replaceChildren(
      ...front.flatMap((c, i) => {
        const first = front[i - 1]?.layer !== c.layer;
        const li = lineRow(c, first, front[i + 1]?.layer !== c.layer, ids.has(c.id));
        if (!first || !several) return [li];
        const heading = document.createElement('h3');
        heading.textContent = drawing.layers[c.layer].name;
        return [heading, li];
      }),
    );
    if (place) {
      const li = [...place.list.querySelectorAll('li')].find((x) => x.dataset.id === place.id);
      const buttons = [...(li?.querySelectorAll('button') ?? [])];
      // The same button, unless it has gone or no longer applies: a line now at the top can't go further up.
      const same = buttons[place.at];
      const again = same && !same.disabled ? same : buttons.find((b) => !b.disabled);
      again?.focus({ preventScroll: true });
    }
    $('#lines-panel').scrollTop = scrollTop;
    $('#no-lines').hidden = front.length > 0;
  }

  // Page
  const picker = $<HTMLInputElement>('#picture-picker');
  const note = $('#picture-note');
  const opacity = $<HTMLInputElement>('#opacity');
  const width = $<HTMLInputElement>('#page-width');
  const height = $<HTMLInputElement>('#page-height');

  const reference = () => app.state.drawing.reference;
  let request = 0;
  $('#add-picture').addEventListener('click', () => picker.click());
  picker.addEventListener('change', async () => {
    const file = picker.files?.[0];
    picker.value = '';
    if (!file) return;
    note.textContent = 'Opening the picture…';
    const mine = ++request;
    const { doc } = app.state;
    const before = reference()?.image;
    try {
      const p = await addPicture(file);
      await app.idle();
      if (mine !== request) return; // another picture was chosen meanwhile
      if (doc !== app.state.doc || before !== reference()?.image) {
        note.textContent = 'Things changed while the picture was opening, so it was not added.';
        return;
      }
      const page = app.state.drawing;
      const k = Math.min(page.width / p.width, page.height / p.height);
      app.setReference({
        image: p.id, x: page.width / 2, y: page.height / 2, width: p.width * k, height: p.height * k,
        angle: 0, opacity: 0.4, visible: true, locked: false,
      });
      app.setTool('move');
      app.pick([REFERENCE]);
      note.textContent = p.kept
        ? 'Drag it into place, then lock it.'
        : "This picture can't be kept in the browser. Save a file to keep it.";
    } catch {
      note.textContent = "That file isn't a picture this tablet can open.";
    }
  });
  const change = (c: { visible?: boolean; locked?: boolean }) => {
    app.finish();
    const r = reference();
    if (r) app.setReference({ ...r, ...c });
    note.textContent = '';
  };
  $('#picture-show').addEventListener('click', () => change({ visible: !reference()?.visible }));
  $('#picture-lock').addEventListener('click', () => change({ locked: !reference()?.locked }));
  $('#picture-remove').addEventListener('click', () => {
    app.setReference(null);
    note.textContent = 'Removed. Undo brings it back.';
  });
  bindSlider($('#opacity-track'), {
    slide: (v) => app.previewReference({ opacity: v / 100 }),
    done: () => app.finish(),
    cancel: () => app.cancel(),
  });

  for (const b of document.querySelectorAll<HTMLButtonElement>('#axis-choice button')) {
    // The other direction starts from the middle of the page.
    b.addEventListener('click', () => app.setSymmetry({ on: true, axis: b.dataset.axis as 'x' | 'y', at: null }));
  }
  $('#axis-page').addEventListener('click', () => app.setSymmetry({ on: true, at: null }));
  $('#axis-picked').addEventListener('click', () => app.centreOnPicked());

  $('#grid-show').addEventListener('click', () => app.setGrid({ show: !app.state.drawing.grid.show }));
  $('#grid-snap').addEventListener('click', () => app.setGrid({ snap: !app.state.drawing.grid.snap }));
  const finer = () => GRID_SIZES.filter((s) => s < app.state.drawing.grid.size).at(-1);
  const coarser = () => GRID_SIZES.find((s) => s > app.state.drawing.grid.size);
  $('#grid-finer').addEventListener('click', () => app.setGrid({ size: finer() }));
  $('#grid-coarser').addEventListener('click', () => app.setGrid({ size: coarser() }));

  for (const box of [width, height]) {
    box.addEventListener('keydown', (e) => e.key === 'Enter' && box.blur());
    box.addEventListener('change', () => {
      const read = (b: HTMLInputElement, old: number) => (b.value ? Math.max(50, Math.min(20000, Math.round(b.valueAsNumber))) : old);
      const { drawing } = app.state;
      app.setPage(read(width, drawing.width), read(height, drawing.height));
      width.value = String(app.state.drawing.width);
      height.value = String(app.state.drawing.height);
    });
  }

  function refreshPage(): void {
    const { reference: r, grid, symmetry, width: w, height: h } = app.state.drawing;
    const press = (q: string, on: boolean) => $(q).setAttribute('aria-pressed', String(on));
    $('#picture-settings').hidden = !r;
    $('#add-picture').textContent = r ? 'Change the picture' : 'Add a picture';
    if (r) {
      opacity.value = String(Math.round(r.opacity * 100));
      press('#picture-show', r.visible);
      press('#picture-lock', r.locked);
      if (!pictureUrl(r.image)) note.textContent = 'This picture is no longer in the browser. Add it again.';
    }
    for (const axis of ['x', 'y']) press(`[data-axis=${axis}]`, symmetry.on && symmetry.axis === axis);
    $<HTMLButtonElement>('#axis-picked').disabled = !app.pickedCurves.length;
    press('#grid-show', grid.show);
    press('#grid-snap', grid.snap);
    $('#grid-size').textContent = String(grid.size);
    $<HTMLButtonElement>('#grid-finer').disabled = !finer();
    $<HTMLButtonElement>('#grid-coarser').disabled = !coarser();
    if (document.activeElement !== width) width.value = String(w);
    if (document.activeElement !== height) height.value = String(h);
  }

  function refresh(): void {
    if (!$('#lines-panel').hidden) refreshLines();
    if (!$('#page-panel').hidden) refreshPage();
  }
  return refresh;
}
