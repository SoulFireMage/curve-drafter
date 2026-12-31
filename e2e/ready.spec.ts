import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { type P, centreOf, curves, everyToolReachable, mid, page, pen, penDrag, pinch, ready, settle, setUp, shape, tool, touch, wave } from './helpers';

test.beforeEach(setUp);

const picked = () => page.locator('#line-list li.picked');
const box = async (i = 0) => (await settle(), (await curves().nth(i).boundingBox())!);
const cornerAt = (n: number) => centreOf(`.corner >> nth=${n}`);
/** Half a hull: an arch whose ends sit on a level line. */
const arch = (w = 150, h = 90): P[] => Array.from({ length: 41 }, (_, i) => [mid[0] - w + (i * w) / 20, mid[1] - h * Math.sin((i / 40) * Math.PI)]);
const redPicture = async () => {
  const data = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 200;
    const g = c.getContext('2d')!;
    g.fillStyle = 'red';
    g.fillRect(0, 0, 400, 200);
    return c.toDataURL('image/png').split(',')[1];
  });
  return { name: 'ship.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
};

test('lines move, resize and turn, one undo step each', async () => {
  await penDrag(wave());
  await tool('Move');
  const original = await shape();
  const a = await box();
  await penDrag([mid, [mid[0] + 6, mid[1]], [mid[0] + 56, mid[1] + 30]]);
  const b = await box();
  expect(b.x - a.x).toBeCloseTo(50, 0);
  expect(b.y - a.y).toBeCloseTo(30, 0);
  const [x, y] = await cornerAt(2);
  await penDrag([[x, y], [x - 8, y - 4], [x - 110, y - 40]]);
  const c = await box();
  expect(c.width).toBeLessThan(b.width - 40);
  expect(c.width / c.height).toBeCloseTo(b.width / b.height, 1); // never squashed
  const [tx, ty] = await centreOf('.turner');
  const [cx, cy] = [c.x + c.width / 2, c.y + c.height / 2];
  const arm = Math.hypot(tx - cx, ty - cy);
  await penDrag([[tx, ty], [tx + 8, ty], [cx + arm * 0.7, cy - arm * 0.7], [cx + arm, cy]]);
  const d = await box();
  expect(d.height).toBeGreaterThan(d.width); // about a quarter turn
  for (let i = 0; i < 3; i++) await tool('Undo');
  expect(await shape()).toBe(original);
});

test('Clone from Adjust, place it, and Clone again repeats the step', async ({}, info) => {
  await penDrag([[mid[0] - 150, mid[1]], [mid[0] - 120, mid[1] - 50], [mid[0] - 90, mid[1]]]);
  await tool('Adjust');
  await everyToolReachable();
  await tool('Clone');
  await expect(curves()).toHaveCount(2);
  await expect(page.locator('#tools [aria-pressed=true]')).toHaveText('Move');
  const [a, b] = [await box(0), await box(1)];
  const from: P = [b.x + b.width / 2, b.y + b.height / 2];
  // Undo the small starting offset downwards, and step across.
  await penDrag([from, [from[0] + 6, from[1]], [from[0] + 56, from[1] - (b.y - a.y)]]);
  const step = (await box(1)).x - a.x;
  expect(step).toBeGreaterThan(50);
  await tool('Clone');
  await tool('Clone');
  await expect(curves()).toHaveCount(4);
  const last = await box(3);
  expect(last.x - a.x).toBeCloseTo(step * 3, 0);
  expect(last.y).toBeCloseTo(a.y, 0);
  await page.screenshot({ path: info.outputPath('clone.png') });
});

// Verdana, or DejaVu Sans on Linux, is much wider than most fonts, so whatever font a tablet uses should fit too.
for (const font of ['', 'Verdana, "DejaVu Sans"']) {
  test(`every tool fits a narrower screen${font && ' and a wide font'}`, async () => {
    await penDrag([[mid[0] - 100, mid[1]], [mid[0], mid[1] - 60], [mid[0] + 100, mid[1]]]);
    if (font) await page.addStyleTag({ content: `* { font-family: ${font} !important; }` });
    const { width, height } = page.viewportSize()!;
    const barHeight = async () => (await page.locator('#bottom').boundingBox())!.height;
    for (const w of [width, width - 32]) {
      await page.setViewportSize({ width: w, height });
      await settle();
      const squeezed = await page.locator('#top button').evaluateAll((all) => all.filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.id));
      expect(squeezed).toEqual([]);
      const steady = await barHeight();
      for (const name of ['Draw', 'Line', 'Adjust', 'Move']) {
        await tool(name);
        await everyToolReachable();
        // Changing tool must not change the bar's height, or the drawing would jump.
        if (w === width) expect(await barHeight()).toBe(steady);
      }
    }
  });
}

test('half a hull is mirrored and joined into one closed outline', async () => {
  await penDrag(arch());
  await tool('Move');
  await expect(page.locator('#join')).toBeDisabled();
  await tool('Mirror');
  await page.getByRole('menuitem', { name: 'Mirrored copy, below' }).click();
  await expect(curves()).toHaveCount(2);
  await tool('Join');
  await expect(curves()).toHaveCount(1);
  expect(await shape()).toMatch(/Z$/);
  const b = await box();
  expect(b.height).toBeGreaterThan(170);
  await tool('Undo');
  await expect(curves()).toHaveCount(2);
});

test('several lines are picked by tapping, by box, and all at once', async () => {
  for (const dy of [-90, 0, 90]) await penDrag(wave(dy));
  await tool('Layers');
  await tool('Move');
  await expect(picked()).toHaveCount(1);
  const left = 24;
  await penDrag([wave(0)[14]]);
  await expect(picked()).toHaveCount(2);
  await tool('Pick all');
  await expect(picked()).toHaveCount(3);
  await tool('Pick none');
  await expect(picked()).toHaveCount(0);
  await tool('Close');
  await penDrag([[mid[0] - 200 - left, mid[1] - 200], [mid[0], mid[1]], [mid[0] + 200 + left, mid[1] - 10]]);
  await expect(page.locator('#frame')).toHaveCount(1);
  await tool('Thicker');
  await expect(curves().nth(0)).toHaveAttribute('stroke-width', '4');
  await expect(curves().nth(1)).toHaveAttribute('stroke-width', '3');
  await tool('Pick all');
  await tool('Delete');
  await expect(curves()).toHaveCount(0);
  await tool('Undo');
  await expect(curves()).toHaveCount(3);
});

test('the list renames, hides, locks and reorders lines', async () => {
  await penDrag(wave(-60));
  await penDrag(wave(60));
  await tool('Layers');
  const rows = page.locator('#line-list li');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Curve 2'); // front line first
  await tool('Rename');
  await page.locator('#line-name').fill('Engine');
  await page.locator('#line-name').press('Enter');
  await expect(rows.first()).toContainText('Engine');
  await tool('Down');
  await expect(rows.nth(1)).toContainText('Engine');
  await tool('Hide Engine');
  await expect(curves().nth(0)).toBeHidden();
  await tool('Show Engine');
  await tool('Lock Engine');
  await tool('Close');
  await tool('Adjust');
  await penDrag([wave(60)[14]]); // locked: the pen can't touch it
  await expect(page.locator('.node')).toHaveCount(0);
  await tool('Layers');
  await tool('Curve 1');
  await tool('Engine'); // locked, so not selected, but its row still opens
  await expect(page.locator('#line-list li.chosen')).toContainText('Engine');
  await expect(page.locator('#line-list li.picked')).toContainText('Curve 1');
  await tool('Unlock Engine');
  await tool('Engine');
  await expect(page.locator('.node')).not.toHaveCount(0);
});

test('a picture can be placed, locked, traced over, reloaded and saved in a file, but not exported', async () => {
  await tool('Page');
  await page.locator('#picture-picker').setInputFiles(await redPicture());
  const picture = page.locator('#picture');
  await expect(picture).toBeVisible();
  await expect(page.locator('#frame')).toHaveCount(1);
  const before = (await picture.boundingBox())!;
  await tool('Close');
  await penDrag([mid, [mid[0] + 6, mid[1]], [mid[0] + 46, mid[1]]]);
  await settle();
  expect((await picture.boundingBox())!.x - before.x).toBeCloseTo(40, 0);
  await tool('Page');
  await tool('Lock in place');
  await expect(page.locator('#frame')).toHaveCount(0);
  const track = (await page.locator('#opacity-track').boundingBox())!;
  const at = (k: number): P => [track.x + track.width * k, track.y + track.height / 2];
  await penDrag([at(0.4), at(0.6), at(0.99)]);
  await expect(picture).toHaveAttribute('opacity', '1');
  await tool('Close');
  await penDrag([mid]); // locked, so a tap can't pick it
  await expect(page.locator('#frame')).toHaveCount(0);
  await tool('Draw');
  await penDrag(wave());
  await expect(page.locator('#saved')).toHaveText('Saved ✓');
  await page.reload();
  await ready();
  await expect(picture).toBeVisible();

  await tool('File');
  const [file] = await Promise.all([page.waitForEvent('download'), tool('Save a file')]);
  await tool('New drawing');
  await expect(picture).toBeHidden();
  await tool('File');
  await page.locator('#picker').setInputFiles((await file.path())!);
  await expect(picture).toBeVisible();

  await tool('Export');
  const [png] = await Promise.all([page.waitForEvent('download'), tool('Download')]);
  const url = `data:image/png;base64,${(await readFile((await png.path())!)).toString('base64')}`;
  const red = await page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 200;
    c.height = 200;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0, 200, 200);
    const d = g.getImageData(0, 0, 200, 200).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 100) n++;
    return n;
  }, url);
  expect(red).toBe(0);
});

test('a picture still open in one tab survives another tab tidying up', async () => {
  await tool('Page');
  await page.locator('#picture-picker').setInputFiles(await redPicture());
  await expect(page.locator('#picture')).toBeVisible();
  await tool('Remove');
  await expect(page.locator('#saved')).toHaveText('Saved ✓');
  const other = await page.context().newPage();
  await other.goto('./');
  await other.locator('html[data-ready]').waitFor();
  await other.waitForTimeout(200);
  await other.close();
  await tool('Undo');
  await expect(page.locator('#saved')).toHaveText('Saving…');
  await expect(page.locator('#saved')).toHaveText('Saved ✓');
  await page.reload();
  await ready();
  await expect(page.locator('#picture')).toBeVisible();
});

test('a missing picture never locks the pen out or slips out of a saved file unnoticed', async () => {
  await tool('Page');
  await page.locator('#picture-picker').setInputFiles(await redPicture());
  await expect(page.locator('#picture')).toBeVisible();
  await page.addInitScript(() => { IDBFactory.prototype.open = () => ({}) as IDBOpenDBRequest; }); // never answers
  await page.reload(); // the rescue copy has the drawing, but the picture can't be fetched
  await ready();
  await expect(page.locator('#picture')).toBeHidden();
  await penDrag(wave());
  await expect(curves()).toHaveCount(1);
  await tool('File');
  await tool('Save a file');
  await expect(page.locator('#file-note')).toContainText('missing');
  const [file] = await Promise.all([page.waitForEvent('download'), tool('Save a file')]);
  expect(file.suggestedFilename()).toBe('My drawing.curves.json');
});

test('starting a new drawing calls off a file that is still opening', async () => {
  await tool('Page');
  await page.locator('#picture-picker').setInputFiles(await redPicture());
  await expect(page.locator('#picture')).toBeVisible();
  await tool('File');
  const [file] = await Promise.all([page.waitForEvent('download'), tool('Save a file')]);
  await page.evaluate(() => {
    const real = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = async function () {
      await new Promise((r) => setTimeout(r, 500));
      return real.call(this);
    };
  });
  await page.locator('#picker').setInputFiles((await file.path())!);
  await expect(page.locator('#file-note')).toHaveText('Opening…');
  await tool('New drawing');
  await page.waitForTimeout(900);
  await expect(page.locator('#picture')).toBeHidden();
});

test('a slow picture is not added to a different drawing', async () => {
  await page.evaluate(() => {
    const real = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = async function () {
      await new Promise((r) => setTimeout(r, 600));
      return real.call(this);
    };
  });
  await tool('Page');
  await page.locator('#picture-picker').setInputFiles(await redPicture());
  await tool('File');
  await tool('New drawing');
  await expect(page.locator('#picture-note')).toContainText('not added');
  await expect(page.locator('#picture')).toBeHidden();
});

test('a picture can come from any folder, even without a file type', async () => {
  await tool('Page');
  // Limiting this to images would bring back Android's photo picker.
  await expect(page.locator('#picture-picker')).not.toHaveAttribute('accept');
  const red = await redPicture();
  // Playwright always fills in a type, so hand over the file from inside the page.
  const type = await page.locator('#picture-picker').evaluate((el: HTMLInputElement, data) => {
    const file = new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'side-shot');
    const list = new DataTransfer();
    list.items.add(file);
    el.files = list.files;
    const given = el.files[0].type;
    el.dispatchEvent(new Event('change'));
    return given;
  }, red.buffer.toString('base64'));
  expect(type).toBe('');
  await expect(page.locator('#picture-note')).toContainText('Drag it into place');
  await expect(page.locator('#picture')).toBeVisible();
});

test('a file that is not a picture is refused', async () => {
  await tool('Page');
  await page.locator('#picture-picker').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('nope') });
  await expect(page.locator('#picture-note')).toContainText("isn't a picture");
  await page.locator('#picture-picker').setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await expect(page.locator('#picture-note')).toContainText("isn't a picture");
  await expect(page.locator('#picture')).toBeHidden();
});

test('the grid shows and snaps, and the page changes size without stretching lines', async () => {
  await penDrag(wave());
  const original = await shape();
  await tool('Page');
  await tool('Show grid');
  await expect(page.locator('#grid-page')).toBeVisible();
  await tool('Snap to grid');
  await page.locator('#page-width').fill('2000');
  await page.locator('#page-width').press('Enter');
  await expect(page.locator('#page')).toHaveAttribute('width', '2000');
  expect(await shape()).toBe(original);
  await tool('Close');
  await tool('Line');
  await pen('mousePressed', [mid[0] - 103, mid[1] - 107]);
  await pen('mouseMoved', [mid[0] + 111, mid[1] - 93]);
  const preview = /^M(\S+) (\S+)L(\S+) (\S+)$/.exec((await page.locator('#ink').getAttribute('d'))!)!.slice(1).map(Number);
  expect(preview.map((n) => n % 50)).toEqual([0, 0, 0, 0]); // what you see is what you will get
  await pen('mouseReleased', [mid[0] + 111, mid[1] - 93]);
  await settle();
  const d = (await curves().nth(1).getAttribute('d'))!;
  const [x, y] = /^M(\S+) ([^C]+)C/.exec(d)!.slice(1).map(Number);
  expect([x % 50, y % 50]).toEqual([0, 0]);
});

test('panels leave every tool reachable, and scroll without zooming', async () => {
  await penDrag(wave());
  for (const name of ['Layers', 'Page']) {
    await tool(name);
    for (const t of ['Draw', 'Line', 'Adjust', 'Move']) {
      await tool(t);
      await everyToolReachable();
    }
    await pinch(await centreOf('.side:not([hidden])'), 30, 120);
    expect(await page.evaluate(() => window.visualViewport!.scale)).toBe(1);
    const narrow = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.side:not([hidden]) button')].filter((b) => b.offsetParent && b.offsetHeight < 44).length);
    expect(narrow).toBe(0);
  }
});

test('menus open in front of an open panel', async () => {
  await penDrag(wave());
  await tool('Layers');
  await tool('Colour');
  const covered = await page.evaluate(() =>
    [...document.querySelectorAll('#colours button')].filter((b) => {
      const r = b.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) !== b;
    }).length);
  expect(covered).toBe(0);
});

test('dragging does not rebuild the list of lines', async () => {
  await penDrag(wave());
  await tool('Layers');
  await tool('Move');
  await settle();
  await page.evaluate(() => document.querySelector('#line-list li')!.setAttribute('data-same', ''));
  await penDrag([[mid[0] - 50, mid[1]], [mid[0] - 60, mid[1]], [mid[0] - 90, mid[1]]]);
  await settle();
  await expect(page.locator('#line-list li[data-same]')).toHaveCount(1);
});

test('fingers never move lines', async () => {
  await penDrag(wave());
  await tool('Move');
  const original = await shape();
  await touch('touchStart', [mid]);
  await touch('touchMove', [[mid[0] + 20, mid[1]]]);
  await touch('touchMove', [[mid[0] + 90, mid[1]]]);
  await touch('touchEnd', []);
  expect(await shape()).toBe(original);
});
