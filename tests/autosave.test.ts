import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../src/app';
import { autosave } from '../src/autosave';
import { openProject } from '../src/project';

// A pretend database whose writes finish at once, and whose pictures finish only when told to.
const db = new Map<string, unknown>();
let unreadable = false;
let pictures: (() => void)[] = [];
const forgotten = vi.fn();
vi.mock('../src/storage', () => ({
  read: async (k: string) => {
    if (unreadable) throw new Error('too slow');
    return db.get(k);
  },
  write: async (k: string, v: unknown) => void db.set(k, v),
  inTime: (p: unknown) => p,
}));
vi.mock('../src/pictures', () => ({
  forgetOthers: (...a: unknown[]) => forgotten(...a),
  keepPicture: () => new Promise((done) => pictures.push(() => done(true))),
}));

beforeEach(() => {
  vi.useFakeTimers();
  db.clear();
  unreadable = false;
  pictures = [];
  forgotten.mockClear();
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
  vi.stubGlobal('document', { addEventListener() {}, hidden: false });
  vi.stubGlobal('window', { addEventListener() {} });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function start() {
  let onChange = () => {};
  const app = new App(() => onChange());
  let said = '';
  onChange = await autosave(app, (s) => (said = s));
  return { app, said: () => said, stored: () => openProject(db.get('current') as string) };
}
const pause = () => vi.advanceTimersByTimeAsync(1000);
const picture = { image: 'p', x: 0, y: 0, width: 9, height: 9, angle: 0, opacity: 1, visible: true, locked: true };

it('a slow save that has been overtaken cannot make undo go unsaved', async () => {
  const { app, said, stored } = await start();
  app.setReference(picture);
  await pause(); // this save is now waiting for its picture
  app.setReference(null);
  await pause();
  expect(stored().reference).toBeNull();
  pictures.forEach((finish) => finish()); // the overtaken save ends last
  await pause();
  app.undo();
  await pause();
  pictures.forEach((finish) => finish());
  await pause();
  expect(stored().reference?.image).toBe('p');
  expect(said()).toBe('Saved ✓');
});

it('never saves a page that only had its settings changed over a drawing it could not read, until a real one is saved', async () => {
  db.set('current', 'the real drawing');
  unreadable = true;
  const { app, said, stored } = await start();
  app.chooseLayer(1);
  await pause();
  expect(db.get('current')).toBe('the real drawing');
  expect(said()).toBe('Not being saved');
  app.addLine({ x: 0, y: 0 }, { x: 50, y: 50 }, 1);
  await pause();
  expect(stored().curves).toHaveLength(1);
  app.undo(); // storage works after all, so this has to be saved too
  await pause();
  expect(stored().curves).toHaveLength(0);
  expect(said()).toBe('Saved ✓');
});

it('sets an unreadable drawing aside, and keeps its pictures', async () => {
  db.set('current', '{"broken"');
  await start();
  expect(db.get('unreadable')).toBe('{"broken"');
  expect(forgotten).not.toHaveBeenCalled();
});
