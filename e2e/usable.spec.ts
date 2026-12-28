import { readFile } from 'node:fs/promises';
import { type Download, expect, test } from '@playwright/test';
import { type P, centreOf, curves, everyToolReachable, mid, page, pen, penDrag, pinch, ready, settle, shape, tool, touch, view, wave, setUp } from './helpers';

test.beforeEach(setUp);

const tap = async (p: P) => (await penDrag([p]), settle());
const menu = () => page.locator('#node-menu');
const nodes = () => page.locator('.node');
const width = () => page.locator('#width-value');
const wait = (ms: number) => page.waitForTimeout(ms);
/** Everything about the drawing that can be seen, without nodes or handles. */
const drawing = async () => (await settle(), page.locator('#curves').innerHTML());
const getFile = async (act: () => Promise<unknown>): Promise<Download> => (await Promise.all([page.waitForEvent('download'), act()]))[0];
const textOf = async (d: Download) => readFile((await d.path())!, 'utf8');

test('a straight line takes nodes and is pulled into shape', async () => {
  await tool('Line');
  await penDrag([[mid[0] - 150, mid[1]], [mid[0] - 50, mid[1] + 30], [mid[0] + 150, mid[1]]]);
  await tool('Adjust');
  await expect(nodes()).toHaveCount(2);
  await wait(400);
  await tap(mid);
  await expect(nodes()).toHaveCount(3);
  const box = (await curves().first().boundingBox())!;
  expect(box.height).toBeLessThan(4); // still straight
  await penDrag([mid, [mid[0], mid[1] - 8], [mid[0], mid[1] - 88]]);
  await settle();
  expect((await curves().first().boundingBox())!.height).toBeGreaterThan(70);
});

test('tapping selects a line first, then adds a node', async () => {
  await penDrag(wave());
  await tool('Adjust');
  await tap([mid[0], mid[1] + 200]); // nothing there: deselect
  await expect(nodes()).toHaveCount(0);
  const on = wave()[14];
  await tap(on);
  const n = await nodes().count();
  expect(n).toBeGreaterThan(2);
  await tap(on); // quick second tap: a double tap, not a request for a node
  await expect(nodes()).toHaveCount(n);
  await wait(400);
  await tap(on);
  await expect(nodes()).toHaveCount(n + 1);
  await tool('Undo');
  await expect(nodes()).toHaveCount(n);
});

test('a long press opens the menu without moving the node', async () => {
  await penDrag(wave());
  await tool('Adjust');
  const original = await shape();
  const at = await centreOf('.node >> nth=1');
  await pen('mousePressed', at);
  await pen('mouseMoved', [at[0] + 2, at[1] + 2]);
  await expect(menu()).toBeVisible();
  await pen('mouseMoved', [at[0] + 60, at[1] + 60]); // wandering off before lifting changes nothing
  await pen('mouseReleased', [at[0] + 60, at[1] + 60]);
  await expect(menu()).toBeVisible();
  expect(await shape()).toBe(original);
  const box = (await menu().boundingBox())!;
  const stage = (await page.locator('#stage').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(stage.y);
  expect(box.y + box.height).toBeLessThanOrEqual(stage.y + stage.height);
  expect(box.x + box.width).toBeLessThanOrEqual(stage.x + stage.width);
  await tap([mid[0], mid[1] + 200]); // a tap elsewhere only closes it
  await expect(menu()).toBeHidden();
  await expect(nodes()).not.toHaveCount(0);
  await tap(at);
  await tap(at);
  await expect(menu()).toBeVisible(); // double tap opens it too
  await page.getByRole('menuitemradio', { name: 'Sharp, curved sides' }).click();
  await expect(page.locator('rect.node')).toHaveCount(1);
  expect(await shape()).toBe(original);
});

test('Round and Sharp switch a node back and forth', async () => {
  await penDrag(wave());
  await tool('Adjust');
  const original = await shape();
  await expect(page.locator('#sharp')).toBeDisabled();
  await tap(await centreOf('.node >> nth=1'));
  await expect(page.locator('#round')).toHaveAttribute('aria-pressed', 'true');
  await tool('Sharp');
  await expect(page.locator('rect.node')).toHaveCount(1);
  expect(await shape()).not.toBe(original);
  await tool('Round');
  await expect(page.locator('rect.node')).toHaveCount(0);
  await expect(page.locator('#round')).toHaveAttribute('aria-pressed', 'true');
  await tool('Undo');
  await tool('Undo');
  expect(await shape()).toBe(original);
  await tap(await centreOf('.node >> nth=0'));
  await expect(page.locator('#sharp')).toBeDisabled(); // an end has nothing to be sharp against
});

test('nodes and lines delete, and undo puts a line back in its place', async () => {
  await penDrag(wave(-60));
  await penDrag(wave(60));
  await tool('Adjust');
  const both = await drawing();
  await tap([mid[0], mid[1] + 200]);
  await tap(wave(-60)[14]);
  const n = await nodes().count();
  await tap(await centreOf('.node >> nth=1'));
  await tool('Delete node');
  await expect(nodes()).toHaveCount(n - 1);
  await tool('Delete line');
  await expect(curves()).toHaveCount(1);
  await tool('Undo');
  await tool('Undo');
  expect(await drawing()).toBe(both);
});

test('a loop closes and opens', async () => {
  const loop: P[] = Array.from({ length: 60 }, (_, i) => [mid[0] + 100 * Math.cos(i / 9.6), mid[1] + 100 * Math.sin(i / 9.6)]);
  await penDrag(loop);
  await tool('Adjust');
  const n = await nodes().count();
  await tool('Close loop');
  await expect.poll(shape).toMatch(/Z$/);
  await expect(nodes()).toHaveCount(n - 1); // the two ends became one
  await tool('Open loop');
  await expect.poll(shape).not.toMatch(/Z$/);
  await expect(nodes()).toHaveCount(n);
});

test('width and colour apply to the newest line and later ones, or to the line being adjusted', async () => {
  await penDrag(wave(-80));
  await tool('Thicker');
  await tool('Colour');
  await tool('Red');
  await penDrag(wave(80));
  await settle();
  for (const i of [0, 1]) {
    await expect(curves().nth(i)).toHaveAttribute('stroke-width', '4');
    await expect(curves().nth(i)).toHaveAttribute('stroke', '#d32f2f');
  }
  await tool('Adjust');
  await tool('Thinner');
  await tool('Thinner');
  await expect(curves().nth(1)).toHaveAttribute('stroke-width', '2');
  await expect(curves().nth(0)).toHaveAttribute('stroke-width', '4');
  await tool('Draw');
  await expect(width()).toHaveText('4'); // new lines keep their own setting
});

test('the drawing survives a reload exactly, and a tab that is closed at once', async () => {
  await penDrag(wave());
  await expect(page.locator('#saved')).toHaveText('Saved ✓');
  const before = await drawing();
  await page.reload();
  await ready();
  expect(await drawing()).toBe(before);
  await expect(page.locator('#undo')).toBeDisabled();
  await penDrag(wave(50));
  await page.reload(); // inside the autosave delay
  await ready();
  await expect(curves()).toHaveCount(2);
});

test('a project file reopens identically, and a wrong file is refused', async () => {
  await penDrag(wave());
  await tool('File');
  await page.locator('#name').fill('Katiya: side view');
  const d = await getFile(() => tool('Save a file'));
  expect(d.suggestedFilename()).toBe('Katiya- side view.curves.json');
  const before = await drawing();
  await tool('New drawing');
  await expect(curves()).toHaveCount(0);
  await tool('File');
  await page.locator('#picker').setInputFiles({ name: 'cat.json', mimeType: 'application/json', buffer: Buffer.from('{"cat":1}') });
  await expect(page.locator('#file-note')).toHaveText("That isn't a Curve Drafter file.");
  await page.locator('#picker').setInputFiles((await d.path())!);
  await expect(page.locator('#file-panel')).toBeHidden();
  expect(await drawing()).toBe(before);
  await tool('File');
  await expect(page.locator('#name')).toHaveValue('Katiya: side view');
  await tool('Done');
  await tool('Undo');
  await expect(curves()).toHaveCount(0);
});

test('SVG, PNG and JPEG exports match the drawing', async () => {
  await penDrag(wave());
  await tool('Thicker');
  await tool('Adjust'); // nodes on show, which must not be exported
  const d = await shape();
  await tool('Export');
  await everyPanelButtonReachable();
  await tool('2048');
  await expect(page.locator('#export-info')).toContainText('2048 × ');
  const png = await getFile(() => tool('Download'));
  await tool('JPEG');
  const jpg = await getFile(() => tool('Download'));
  await tool('PNG');
  await tool('See-through');
  const clear = await getFile(() => tool('Download'));
  await tool('SVG');
  const svg = await textOf(await getFile(() => tool('Download')));
  expect(jpg.suggestedFilename()).toBe('My drawing.jpg');
  expect(svg).toContain(`<path id="Curve-1" d="${d}"`);
  expect(svg).not.toMatch(/circle|rect|halo/);

  const data = async (f: Download, type: string) => `data:${type};base64,${(await readFile((await f.path())!)).toString('base64')}`;
  const seen = await page.evaluate(
    async ([svgText, ...urls]) => {
      const load = async (src: string) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        return img;
      };
      const pictures = await Promise.all(urls.map(load));
      const [w, h] = [pictures[0].naturalWidth, pictures[0].naturalHeight];
      const pixels = (img: HTMLImageElement, back?: string) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const g = c.getContext('2d')!;
        if (back) {
          g.fillStyle = back;
          g.fillRect(0, 0, w, h);
        }
        g.drawImage(img, 0, 0, w, h);
        return g.getImageData(0, 0, w, h).data;
      };
      const vector = await load(`data:image/svg+xml,${encodeURIComponent(svgText)}`);
      const want = pixels(vector, '#fff');
      const differing = (got: Uint8ClampedArray) => {
        let off = 0;
        let inked = 0;
        for (let i = 0; i < want.length; i += 4) {
          if (want[i] < 128) inked++;
          if (Math.abs(want[i] - got[i]) > 100) off++;
        }
        return { share: off / inked, inked };
      };
      const clear = pixels(pictures[2]);
      return { w, h, png: differing(pixels(pictures[0])), jpg: differing(pixels(pictures[1])), corner: clear[3], solid: pixels(pictures[0])[3] };
    },
    [svg, await data(png, 'image/png'), await data(jpg, 'image/jpeg'), await data(clear, 'image/png')],
  );
  expect(seen.w).toBe(2048);
  expect(seen.png.inked).toBeGreaterThan(5000);
  expect(seen.png.share).toBeLessThan(0.02);
  expect(seen.jpg.share).toBeLessThan(0.02);
  expect(seen.corner).toBe(0);
  expect(seen.solid).toBe(255);
});

test('export warns about faint lines and offers a size that fixes it', async () => {
  await pinch(mid, 60, 60);
  await penDrag(wave());
  for (let i = 0; i < 4; i++) await tool('Thinner');
  await expect(width()).toHaveText('0.5');
  await tool('Export');
  await page.locator('#size').fill('600');
  await expect(page.locator('#export-warning')).toContainText('faint');
  await page.locator('#use-bigger').click();
  await expect(page.locator('#export-warning')).toBeHidden();
  await expect(page.locator('#export-info')).toContainText(/2\.\d pixels wide/);
});

test('panels fit the screen and cannot be pinched', async () => {
  await penDrag(wave());
  const before = await view();
  for (const name of ['File', 'Export']) {
    await tool(name);
    await everyPanelButtonReachable();
    await pinch(await centreOf('dialog[open]'), 40, 200);
    expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);
    await tool('Done');
  }
  expect(await view()).toBe(before);
  await everyToolReachable();
});

test('fingers never edit: a finger on a node pans and opens no menu', async () => {
  await penDrag(wave());
  await tool('Adjust');
  const original = await shape();
  const at = await centreOf('.node >> nth=1');
  await touch('touchStart', [at]);
  await wait(600);
  await touch('touchMove', [[at[0] + 20, at[1]]]);
  await touch('touchMove', [[at[0] + 60, at[1]]]);
  await touch('touchEnd', []);
  await expect(menu()).toBeHidden();
  expect(await shape()).toBe(original);
});

for (const [fault, breakIt] of [
  ['is unavailable', () => { IDBFactory.prototype.open = () => { throw new Error('blocked'); }; }],
  ['never finishes writing', () => {
    const real = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (this: IDBDatabase, names, mode) {
      if (mode !== 'readwrite') return real.call(this, names, mode);
      return { objectStore: () => ({ put() {} }), commit() {} } as unknown as IDBTransaction;
    };
  }],
] as const) {
  test(`the last edit survives a reload when the database ${fault}`, async () => {
    await page.addInitScript(breakIt);
    await page.reload();
    await ready();
    await penDrag(wave());
    await wait(600); // past the autosave delay, so a write has been tried
    const before = await drawing();
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await page.goto('about:blank');
    await page.goto('./');
    await ready();
    await expect(curves()).toHaveCount(1);
    expect(await drawing()).toBe(before);
    await penDrag(wave(50)); // and the pen still works
    await expect(curves()).toHaveCount(2);
  });
}

test('a database that fails once at launch does not cost the saved drawing', async () => {
  await penDrag(wave());
  await expect(page.locator('#saved')).toHaveText('Saved ✓');
  await page.evaluate(() => sessionStorage.setItem('fail', '1'));
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('fail')) return;
    sessionStorage.removeItem('fail');
    IDBFactory.prototype.open = () => { throw new Error('blocked'); };
  });
  await page.reload();
  await ready();
  await expect(page.locator('#saved')).toHaveText('Not being saved');
  await expect(curves()).toHaveCount(0);
  await page.reload(); // hides the blank page, which must not be kept
  await ready();
  await expect(curves()).toHaveCount(1);
});

test('a straight line ends where the pen lifts, even with no moves in between', async () => {
  await tool('Line');
  await pen('mousePressed', mid);
  await pen('mouseReleased', [mid[0] + 120, mid[1]]);
  await expect(curves()).toHaveCount(1);
  await settle();
  expect((await curves().first().boundingBox())!.width).toBeGreaterThan(118);
});

test('a palm cannot press the node menu while the pen is still down', async () => {
  await penDrag(wave());
  await tool('Adjust');
  const n = await nodes().count();
  await pen('mousePressed', await centreOf('.node >> nth=1'));
  await expect(menu()).toBeVisible();
  const target = await centreOf('#node-menu [data-delete]');
  await touch('touchStart', [target]);
  await touch('touchEnd', []);
  await settle();
  await expect(menu()).toBeVisible();
  await expect(nodes()).toHaveCount(n);
  await pen('mouseReleased', mid);
  await page.getByRole('menuitem', { name: 'Delete node' }).click();
  await expect(nodes()).toHaveCount(n - 1);
});

test('undoing before the autosave does not leave it saying Saving', async () => {
  await penDrag(wave());
  await expect(page.locator('#saved')).toHaveText('Saved ✓');
  await penDrag(wave(50));
  await tool('Undo');
  await expect(page.locator('#saved')).toHaveText('Saved ✓');
});

test('changing format while a picture is being made does not mislabel it', async () => {
  await page.evaluate(() => {
    const real = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (done, ...rest) {
      real.call(this, (b) => setTimeout(() => done(b), 500), ...rest);
    };
  });
  await penDrag(wave());
  await tool('Export');
  const d = await getFile(async () => {
    await tool('Download');
    await wait(150);
    await tool('SVG');
    await expect(page.locator('#download')).toBeDisabled();
  });
  expect(d.suggestedFilename()).toBe('My drawing.png');
  expect((await readFile((await d.path())!)).subarray(1, 4).toString()).toBe('PNG');
});

test('a project with hidden lines and another page size shows as it will export', async () => {
  await penDrag(wave());
  await tool('File');
  const file = JSON.parse(await textOf(await getFile(() => tool('Save a file'))));
  file.drawing.width = 700;
  file.drawing.curves.push({ ...file.drawing.curves[0], id: 'curve-2', visible: false });
  await page.locator('#picker').setInputFiles({ name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await expect(page.locator('#page')).toHaveAttribute('width', '700');
  await expect(curves().nth(0)).toBeVisible();
  await expect(curves().nth(1)).toBeHidden();
  await tool('Undo');
  await expect(page.locator('#page')).toHaveAttribute('width', '1600');
});

async function everyPanelButtonReachable() {
  const bad = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('dialog[open] button')]
      .filter((b) => b.offsetParent)
      .filter((b) => {
        const r = b.getBoundingClientRect();
        return r.top < 0 || r.left < 0 || r.right > innerWidth || r.bottom > innerHeight || r.height < 44;
      })
      .map((b) => b.textContent),
  );
  expect(bad).toEqual([]);
}
