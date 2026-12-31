import type { App } from './app';
import { AUTOSAVE_MS } from './constants';
import type { Drawing } from './model';
import { openProject, saveProject } from './project';
import { forgetOthers, keepPicture } from './pictures';
import { inTime, read, write } from './storage';

const KEY = 'current';
/**
 * A copy in localStorage, made as the page is hidden. Chrome may abandon a database write while a tab closes, but this
 * one finishes on the spot. It is removed once the database has that drawing or a later one, so if it is there at launch,
 * it is newest.
 */
const RESCUE = 'curve-drafter-rescue';

function rescue(text: string | null): void {
  try {
    if (text === null) localStorage.removeItem(RESCUE);
    else localStorage.setItem(RESCUE, text);
  } catch {
    // Full or blocked: the database write still goes ahead.
  }
}
function rescued(): string | null {
  try {
    return localStorage.getItem(RESCUE);
  } catch {
    return null;
  }
}

/** Bring back the last drawing, then keep saving it as it changes. Returns the function to call on every change. */
export async function autosave(app: App, status: (text: string, bad?: boolean) => void): Promise<() => void> {
  /** What the database is known to hold. Null when that is unknown or it failed. */
  let stored: Drawing | null = null;
  const left = rescued();
  const back = left === null ? null : parse(left);
  if (back) {
    // The rescue copy comes back whether or not the database works, and is saved there once the pen is ready.
    app.restore(back);
  } else {
    try {
      const kept = await inTime(read(KEY));
      const drawing = typeof kept === 'string' ? parse(kept) : null;
      if (drawing) app.restore(drawing);
      else if (kept !== undefined) {
        await inTime(write('unreadable', kept)); // set it aside rather than write over it
        status('Last drawing unreadable', true);
      }
      stored = app.committed;
      // Nothing can be undone yet, so pictures the drawing no longer uses can go. An unreadable drawing may still need its own.
      if (drawing || kept === undefined) void forgetOthers(stored.reference?.image ?? null);
    } catch {
      status('Not being saved', true);
    }
  }
  /** A blank page shown only because the last drawing couldn't be read. It must never replace that drawing. */
  let placeholder = back || stored ? null : app.committed;

  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The write under way, if any. Until it finishes, nothing is certain to be stored. */
  let writing: { drawing: Drawing; order: number } | null = null;
  let order = 0;
  let rescueOrder = 0;

  let pictureKept = true;
  const saidSaved = (): void => (pictureKept ? status('Saved ✓') : status('Saved, but without the picture', true));

  const schedule = (): void => {
    status('Saving…');
    timer ??= setTimeout(() => void save(), AUTOSAVE_MS);
  };

  const save = async (closing = false): Promise<void> => {
    clearTimeout(timer);
    timer = undefined;
    const drawing = app.committed;
    // Settings alone, such as the layer chosen, don't make it worth saving over the drawing that couldn't be read.
    if (placeholder && drawing.curves === placeholder.curves && drawing.reference === placeholder.reference) {
      status('Not being saved', true);
      return;
    }
    if (!writing && drawing === stored) return;
    const text = saveProject(drawing);
    const mine = writing?.drawing === drawing ? writing : { drawing, order: ++order };
    if (closing) {
      rescue(text);
      rescueOrder = mine.order;
    }
    if (writing === mine) return;
    writing = mine;
    try {
      await write(KEY, text);
      placeholder = null; // saving works, and a real drawing is now what's stored
      if (mine.order >= rescueOrder) rescue(null);
      // Another tab may have cleared the picture away while only this one's undo history still needed it.
      const { reference } = drawing;
      const kept = !reference || (await keepPicture(reference.image));
      if (writing !== mine) return; // a later save has taken over, and what it says is what counts
      pictureKept = kept;
      stored = drawing;
      writing = null;
    } catch {
      if (writing !== mine) return;
      stored = null; // so the next change tries again
      writing = null;
      status('Not being saved', true);
      return;
    }
    if (app.committed === stored) saidSaved();
    else schedule();
  };
  // Android may close the page without warning once it is out of sight.
  document.addEventListener('visibilitychange', () => document.hidden && void save(true));
  window.addEventListener('pagehide', () => void save(true));

  if (back) schedule();
  return () => {
    if (!writing && app.committed === stored) {
      // Undone back to what is already saved.
      if (timer !== undefined) saidSaved();
      clearTimeout(timer);
      timer = undefined;
    } else if (app.committed !== writing?.drawing) schedule();
  };
}

function parse(text: string): Drawing | null {
  try {
    return openProject(text);
  } catch {
    return null;
  }
}
