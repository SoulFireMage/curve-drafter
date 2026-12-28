// Serves its own copy of the build, so that a "new version" can be published and the connection cut.
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { type Server, createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { type Page, expect, test } from '@playwright/test';

const TYPES: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};
let root: string;
let server: Server;
let url: string;

test.beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'curve-drafter-'));
  await cp('dist', root, { recursive: true });
  server = createServer(async (req, res) => {
    const path = new URL(req.url!, 'http://x').pathname.replace(/^\/(app\/)?/, '').replace(/^$/, 'index.html');
    try {
      const body = await readFile(join(root, path));
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'text/plain', 'cache-control': 'max-age=600' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}/app/`;
});
const unplug = () => new Promise<void>((done) => {
  server.close(() => done());
  server.closeAllConnections();
});
test.afterEach(async () => {
  if (server.listening) await unplug();
  await rm(root, { recursive: true, force: true });
});

const ready = (page: Page) => expect(page.locator('html[data-ready] #world')).toHaveAttribute('transform', /scale/);
const kept = (page: Page) => page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
const versions = (page: Page) => page.evaluate(async () => (await caches.keys()).sort());
async function draw(page: Page) {
  const b = (await page.locator('#canvas').boundingBox())!;
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  await page.mouse.move(x - 80, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 60, { steps: 8 });
  await page.mouse.move(x + 80, y, { steps: 8 });
  await page.mouse.up();
}
/** Publish a page that differs. With `broken`, the page doesn't match the list yet, as part-way through a release. */
async function publish(name: string, broken = false) {
  const page = (await readFile('dist/index.html', 'utf8')).replace('<title>Curve Drafter', `<title>${name}`);
  await writeFile(join(root, 'index.html'), broken ? `${page}<!-- half done -->` : page);
  const fingerprint = (s: string | Buffer) => `sha256-${createHash('sha256').update(s).digest('base64')}`;
  const worker = await readFile('dist/sw.mjs', 'utf8');
  const old = fingerprint(await readFile('dist/index.html'));
  expect(worker).toContain(old);
  // sw.js is left as it was, as Cloudflare would for four hours.
  await writeFile(join(root, 'sw.mjs'), worker.replace(old, fingerprint(page)).replace(/VERSION = '\w+'/, `VERSION = '${name}'`));
}
const lookAgain = (page: Page) => page.evaluate(async () => void (await (await navigator.serviceWorker.ready).update().catch(() => {})));

test('opens, draws and saves with no connection', async ({ page }) => {
  await page.goto(url);
  await ready(page);
  await kept(page);
  await unplug();
  await page.reload();
  await ready(page);
  await draw(page);
  await expect(page.locator('#saved')).toHaveText('Saved ✓');
  await page.goto(`${url}?again`);
  await ready(page);
  await expect(page.locator('#curves path')).toHaveCount(1);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await expect(page.locator('#offline-note')).toContainText('without a connection');
});

test('a new version is offered, and taken without losing the drawing', async ({ page }, info) => {
  await page.goto(url);
  await ready(page);
  await kept(page);
  // The domain is shared, perhaps even with another copy of this app.
  await page.evaluate(() => Promise.all([caches.open('another-app'), caches.open('curve-drafter:/preview/:old')]));
  await page.reload();
  await ready(page);
  await publish('newer');
  await lookAgain(page);
  const update = page.locator('#update');
  await expect(update).toBeVisible();
  await page.screenshot({ path: info.outputPath('update.png') });
  await draw(page);
  await expect(page).toHaveTitle('Curve Drafter'); // nothing changes until asked
  await update.click(); // still saving
  expect(await page.evaluate(() => document.querySelector<HTMLElement>('#app')?.inert ?? true)).toBe(true);
  await expect(page).toHaveTitle('newer');
  await ready(page);
  await expect(page.locator('#curves path')).toHaveCount(1);
  await expect(update).toBeHidden();
  await expect.poll(() => versions(page)).toEqual(['another-app', 'curve-drafter:/app/:newer', 'curve-drafter:/preview/:old']);
});

test('an update is held back while the drawing cannot be saved', async ({ page }) => {
  await page.goto(url);
  await ready(page);
  await kept(page);
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new Error('blocked');
    };
  });
  await page.reload();
  await ready(page);
  await publish('newer');
  await lookAgain(page);
  await draw(page);
  await expect(page.locator('#saved')).toHaveText('Not being saved');
  await page.locator('#update').click();
  await expect(page.locator('#hint')).toContainText('close and reopen');
  await expect(page).toHaveTitle('Curve Drafter');
  await draw(page); // and drawing carries on
  await expect(page.locator('#curves path')).toHaveCount(2);
});

test('a worker belonging to the main site is left alone', async ({ page }) => {
  // The main site's worker covers every path, with an update of its own waiting.
  let release = 1;
  const site = () => `/* ${release} */ self.addEventListener('message', (e) => fetch('/app/told-' + e.data));`;
  await writeFile(join(root, 'site.js'), site());
  const told: string[] = [];
  page.context().on('request', (r) => r.url().includes('told-') && told.push(r.url()));
  await page.goto(`${url}icon-192.png`);
  const register = () => page.evaluate(async () => {
    const r = await navigator.serviceWorker.register('/site.js', { scope: '/' });
    await r.update();
    await new Promise((done) => setTimeout(done, 300));
    return [!!r.active, !!r.waiting];
  });
  await register();
  await page.reload();
  release = 2;
  await writeFile(join(root, 'site.js'), site());
  expect(await register()).toEqual([true, true]);
  await page.goto(url);
  await ready(page);
  await expect(page.locator('#update')).toBeHidden();
  const still = await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistrations()).find((r) => r.scope.endsWith(':' + location.port + '/'))?.waiting);
  expect(still).toBe(true);
  expect(told).toEqual([]);
});

test('a new version found last time is used from the next launch', async ({ page, context }) => {
  await page.goto(url);
  await ready(page);
  await kept(page);
  await page.reload();
  await ready(page);
  await publish('newer');
  await lookAgain(page);
  await expect(page.locator('#update')).toBeVisible();
  const second = await context.newPage();
  await second.goto(url);
  await expect(second).toHaveTitle('newer');
  await ready(second);
  await draw(page); // the page left open is not disturbed
  await expect(page).toHaveTitle('Curve Drafter');
});

test('a half-published version is never used', async ({ page }) => {
  await page.goto(url);
  await ready(page);
  await kept(page);
  await page.reload();
  await ready(page);
  await publish('broken', true);
  await lookAgain(page);
  await page.waitForTimeout(500);
  await expect(page.locator('#update')).toBeHidden();
  await unplug();
  await page.reload();
  await ready(page);
  await expect(page).toHaveTitle('Curve Drafter');
});

/** Install a copy the way the first release did, from sw.js. */
async function installFirst(page: Page) {
  await page.goto(`${url}icon-192.png`);
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' });
    while (!(await navigator.serviceWorker.getRegistration('/app/'))?.active) await new Promise((done) => setTimeout(done, 50));
  });
}
const running = (page: Page) => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL.split('/').pop()).catch(() => '');

test('a copy installed from the first address moves to the new one', async ({ page }) => {
  await installFirst(page);
  await page.goto(url);
  await ready(page);
  expect(await running(page)).toBe('sw.js');
  await draw(page);
  await expect(page.locator('#update')).toBeVisible();
  await page.locator('#update').click();
  await expect.poll(() => running(page)).toBe('sw.mjs');
  await ready(page);
  await expect(page.locator('#curves path')).toHaveCount(1);
  await expect(page.locator('#update')).toBeHidden();
  await publish('newer');
  await lookAgain(page);
  await expect(page.locator('#update')).toBeVisible();
});

test('a copy from the first address opened without a connection moves once there is one', async ({ page }) => {
  await installFirst(page);
  const port = Number(new URL(url).port);
  await unplug();
  await page.goto(url);
  await ready(page);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await expect(page.locator('#offline-note')).toContainText('without a connection');
  await page.keyboard.press('Escape');
  await expect(page.locator('#update')).toBeHidden();
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('#update')).toBeVisible();
});

test('an install offer made while the drawing is still loading is kept', async ({ page }) => {
  await page.addInitScript(() => {
    // Chrome's offer, sent the moment the page's own code has started.
    const early = new MutationObserver(() => {
      if (document.querySelector('html[data-ready]')) return;
      if (!document.querySelector('#overlay')) return;
      early.disconnect();
      window.dispatchEvent(new Event('beforeinstallprompt', { cancelable: true }));
      (window as any).offeredEarly = !document.documentElement.hasAttribute('data-ready');
    });
    early.observe(document, { childList: true, subtree: true });
  });
  await page.goto(url);
  await ready(page);
  expect(await page.evaluate(() => (window as any).offeredEarly)).toBe(true);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await expect(page.locator('#install')).toBeVisible();
});

test('undo from the keyboard waits while an update is taken', async ({ page }) => {
  await page.goto(url);
  await ready(page);
  await draw(page);
  const count = page.locator('#curves path');
  await expect(count).toHaveCount(1);
  await page.evaluate(() => void (document.querySelector<HTMLElement>('#app')!.inert = true));
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  await expect(count).toHaveCount(1);
  await page.evaluate(() => void (document.querySelector<HTMLElement>('#app')!.inert = false));
  await page.keyboard.press('Control+z');
  await expect(count).toHaveCount(0);
});

test('can be installed as an app', async ({ page }) => {
  await page.goto(url);
  const cdp = await page.context().newCDPSession(page);
  const { errors, data } = await cdp.send('Page.getAppManifest');
  expect(errors).toEqual([]);
  const manifest = JSON.parse(data!);
  expect(manifest.display).toBe('standalone');
  // Its identity must include the path, because other apps share the domain.
  // An id is read against the domain alone, and without one the start address is used.
  const start = new URL(manifest.start_url, `${url}manifest.webmanifest`);
  expect(manifest.id ? new URL(manifest.id, start.origin).href : start.href).toBe(url);
  for (const { src, sizes } of manifest.icons) {
    const size = await page.evaluate(async (s) => {
      const i = new Image();
      i.src = s;
      await i.decode();
      return `${i.width}x${i.height}`;
    }, src);
    expect(size).toBe(sizes);
  }
});

test('the published page itself works with no connection', async ({ page, context }) => {
  await page.goto('./');
  await ready(page);
  await kept(page);
  await context.setOffline(true);
  await page.reload();
  await ready(page);
});
