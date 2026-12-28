// The File and Export panels.
import type { App } from './app';
import { FAINT_LINE_PX, VISIBLE_LINE_PX } from './constants';
import { type Area, exportBox, fileName, pixelSize, spillsOver, thinnestLine, toSvg } from './export';
import type { Drawing } from './model';
import { addPicture, blobFrom, pictureData } from './pictures';
import { openProject, pictureIn, saveProject } from './project';
import { toPicture } from './raster';

const $ = <T extends HTMLElement>(q: string): T => document.querySelector<T>(q)!;

function download(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Tapping outside a panel, or Done, closes it. Android's Back button does too. */
export function panel(id: string): HTMLDialogElement {
  const d = $<HTMLDialogElement>(id);
  d.addEventListener('click', (e) => {
    if (e.target === d || (e.target as Element).closest('[data-close]')) d.close();
  });
  return d;
}

/** A row of buttons of which one is chosen. */
function choice<T extends string>(id: string, value: T, changed: () => void): { value: T; show(v: string): void } {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>(`${id} button`)];
  const c = {
    value,
    show(v: string) {
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.value === v));
    },
  };
  for (const b of buttons) {
    b.addEventListener('click', () => {
      c.value = b.dataset.value as T;
      c.show(c.value);
      changed();
    });
  }
  c.show(value);
  return c;
}

export function filePanel(app: App, opened: (message: string) => void): void {
  const d = panel('#file-panel');
  const name = $<HTMLInputElement>('#name');
  const picker = $<HTMLInputElement>('#picker');
  const note = $('#file-note');
  $('#file').addEventListener('click', () => {
    app.finish();
    name.value = app.state.drawing.name;
    note.textContent = '';
    warned = false;
    d.showModal();
    d.focus(); // not the name box, which would bring up the keyboard
  });
  const rename = () => app.rename(name.value.trim() || 'My drawing');
  name.addEventListener('change', rename);
  name.addEventListener('keydown', (e) => e.key === 'Enter' && name.blur());
  let warned = false;
  let request = 0;
  $('#save-file').addEventListener('click', async () => {
    rename();
    const { drawing } = app.state;
    const picture = drawing.reference ? await pictureData(drawing.reference.image).catch(() => undefined) : undefined;
    if (drawing.reference && !picture && !warned) {
      warned = true;
      note.textContent = 'The picture you were tracing is missing, so the file would not include it. Add it again under Page, or tap Save a file again to save without it.';
      return;
    }
    const file = new File([saveProject(drawing, picture)], `${fileName(drawing.name)}.curves.json`, { type: 'application/json' });
    download(file);
    note.textContent = `Saved as ${file.name} in your downloads.`;
  });
  $('#open-file').addEventListener('click', () => picker.click());
  picker.addEventListener('change', async () => {
    const file = picker.files?.[0];
    picker.value = '';
    if (!file) return;
    const mine = ++request;
    note.textContent = 'Opening…';
    try {
      const text = await file.text();
      let drawing = openProject(text);
      let lost = false;
      if (drawing.reference) {
        const picture = pictureIn(text);
        const added = picture ? await blobFrom(picture).then(addPicture).catch(() => null) : null;
        lost = !added;
        drawing = { ...drawing, reference: added && { ...drawing.reference, image: added.id } };
      }
      if (mine !== request) return; // no longer wanted
      app.replaceDrawing(drawing);
      d.close();
      opened(`Opened ${drawing.name}${lost ? ', but its tracing picture was missing' : ''}. Undo brings back the last drawing.`);
    } catch (e) {
      if (mine === request) note.textContent = e instanceof Error ? e.message : 'That file could not be opened.';
    }
  });
  // Closing the panel, or starting afresh, calls off a file that is still opening.
  d.addEventListener('close', () => request++);
  $('#new-drawing').addEventListener('click', () => {
    request++;
    app.replaceDrawing(null);
    d.close();
    opened('New drawing. Undo brings back the last one.');
  });
}

const TYPES = { png: 'image/png', jpeg: 'image/jpeg', svg: 'image/svg+xml' } as const;

export function exportPanel(app: App): void {
  const d = panel('#export-panel');
  const size = $<HTMLInputElement>('#size');
  const info = $('#export-info');
  const warning = $('#export-warning');
  const bigger = $<HTMLButtonElement>('#use-bigger');
  const note = $('#export-note');
  const share = $<HTMLButtonElement>('#share');
  const save = $<HTMLButtonElement>('#download');
  let longSide = 4096;
  /** The last file made, so a second tap on Share is instant. */
  let made: { key: string; drawing: Drawing; file: File } | null = null;
  let busy = false;
  let keepThin = false;
  /** In force only while the button for it is showing. */
  let thinnest = 0;
  const keep = $<HTMLButtonElement>('#keep-thin');
  keep.addEventListener('click', () => {
    keepThin = !keepThin;
    update();
  });

  const format = choice<keyof typeof TYPES>('#format', 'png', () => update());
  const area = choice<Area>('#area', 'drawing', () => update());
  const background = choice<'white' | 'none'>('#background', 'white', () => update());
  const presets = choice<string>('#presets', '4096', () => setSize(Number(presets.value)));
  const setSize = (n: number) => {
    longSide = n;
    size.value = String(n);
    update();
  };

  function update(): void {
    const { drawing } = app.state;
    const picture = format.value !== 'svg';
    const box = exportBox(drawing, area.value);
    const px = pixelSize(box, longSide);
    const thin = thinnestLine(drawing);
    $('#size-field').hidden = !picture;
    $('#background-field').hidden = format.value !== 'png';
    presets.show(String(longSide));
    if (!busy) note.textContent = '';

    const empty = thin === null;
    const faint = picture && !empty && thin * px.scale < FAINT_LINE_PX;
    thinnest = faint && keepThin ? VISIBLE_LINE_PX : 0;
    save.disabled = share.disabled = empty || busy;
    const lines: string[] = [];
    if (empty) lines.push('Nothing to export yet.');
    else if (!picture) lines.push('Stays sharp at any size, and each line keeps its name.');
    else {
      lines.push(`${px.w} × ${px.h} pixels.`);
      if (Math.max(px.w, px.h) < longSide) lines.push('That is the largest this shape can go.');
      if (!thinnest) lines.push(`The thinnest line will be ${(thin * px.scale).toFixed(1)} pixels wide.`);
    }
    const warnings: string[] = [];
    if (area.value === 'page' && spillsOver(drawing)) warnings.push('Some lines go past the edge of the page and will be cut off.');
    bigger.hidden = true;
    keep.hidden = !faint;
    keep.setAttribute('aria-pressed', String(keepThin));
    if (faint && keepThin) lines.push(`No line will be thinner than ${VISIBLE_LINE_PX} pixels.`);
    info.textContent = lines.join(' ');
    if (faint && !keepThin) {
      const need = Math.ceil((2 * Math.max(box.x1 - box.x0, box.y1 - box.y0)) / thin / 64) * 64;
      const best = pixelSize(box, need);
      const target = Math.max(best.w, best.h);
      if (target > Math.max(px.w, px.h)) {
        warnings.push('The thinnest lines may look faint at this size.');
        bigger.hidden = false;
        bigger.textContent = `Use ${target} pixels instead`;
        bigger.onclick = () => setSize(target);
      } else {
        warnings.push('The thinnest lines may look faint, even at the largest size.');
      }
    }
    warning.textContent = warnings.join(' ');
    warning.hidden = !warnings.length;
  }

  /** Everything is read once, at the tap, so changing a setting while a big picture is made can't mix two formats. */
  async function make(): Promise<File> {
    const { drawing } = app.state;
    const [kind, include, transparent, side] = [format.value, area.value, background.value === 'none', longSide];
    const least = thinnest;
    const key = [kind, include, transparent, side, least].join();
    if (made?.key === key && made.drawing === drawing) return made.file;
    const type = TYPES[kind];
    const body = type === 'image/svg+xml' ? toSvg(drawing, include) : await toPicture(drawing, { type, area: include, longSide: side, transparent, thinnest: least });
    const file = new File([body], `${fileName(drawing.name)}.${kind === 'jpeg' ? 'jpg' : kind}`, { type });
    made = { key, drawing, file };
    return file;
  }

  async function run(use: (file: File) => Promise<string> | string): Promise<void> {
    busy = true;
    update();
    note.textContent = 'Making the file…';
    // Let that message appear before a big picture ties up the page.
    await new Promise((r) => setTimeout(r, 30));
    let result: string;
    try {
      result = await use(await make());
    } catch {
      result = "The tablet couldn't make a picture that big. Try a smaller size.";
    }
    busy = false;
    update();
    note.textContent = result;
  }

  save.addEventListener('click', () =>
    run((file) => {
      download(file);
      return `Saved as ${file.name} in your downloads.`;
    }),
  );
  share.hidden = !navigator.canShare?.({ files: [new File([''], 'a.png', { type: 'image/png' })] });
  share.addEventListener('click', () =>
    run(async (file) => {
      if (!navigator.canShare({ files: [file] })) return "This format can't be shared from here. Use Download.";
      try {
        await navigator.share({ files: [file], title: app.state.drawing.name });
        return 'Shared.';
      } catch (e) {
        // Making a big picture can outlast Chrome's permission from the first tap.
        if (e instanceof DOMException && e.name === 'NotAllowedError') return 'Ready. Tap Share again.';
        return e instanceof DOMException && e.name === 'AbortError' ? '' : 'Sharing failed. Use Download.';
      }
    }),
  );
  size.addEventListener('input', () => {
    longSide = size.valueAsNumber || 0;
    update();
  });
  size.addEventListener('change', () => {
    const px = pixelSize(exportBox(app.state.drawing, area.value), longSide);
    setSize(Math.max(px.w, px.h));
  });
  size.addEventListener('keydown', (e) => e.key === 'Enter' && size.blur());
  $('#export').addEventListener('click', () => {
    app.finish();
    size.value = String(longSide);
    update();
    d.showModal();
    d.focus();
  });
}
