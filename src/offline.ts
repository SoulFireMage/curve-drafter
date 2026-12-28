// Works without a connection, installs like an app, and moves to a new version only when it is safe to.
import { inTime } from './storage';

const $ = <T extends HTMLElement>(q: string): T => document.querySelector<T>(q)!;

const workers = (): ServiceWorkerContainer | null => (import.meta.env.PROD && 'serviceWorker' in navigator ? navigator.serviceWorker : null);

// The main site and other apps share this domain, and may have workers of their own.
const here = (path: string): string => new URL(path, location.href).href;
const ours = (r: ServiceWorkerRegistration | undefined) => (r?.scope === here('./') ? r : undefined);
const WORKER = './sw.mjs';
/** This page is running from the offline copy, so there can be an older version to replace. The worker was first at sw.js. */
const fromCopy = (): boolean => [WORKER, './sw.js'].some((w) => navigator.serviceWorker.controller?.scriptURL === here(w));

/** Switch to a version that is ready and waiting. The caller then reloads the page. */
async function take(waiting: ServiceWorker): Promise<void> {
  const changed = new Promise<void>((done) => navigator.serviceWorker.addEventListener('controllerchange', () => done(), { once: true }));
  waiting.postMessage('use-new-version');
  await inTime(changed);
}

/** At launch, before anything can be drawn, use a new version if one is waiting. True if the page is about to reload. */
export async function startOnNewest(): Promise<boolean> {
  try {
    const waiting = ours(await inTime(workers()?.getRegistration() ?? Promise.resolve(undefined)))?.waiting;
    if (!waiting || !fromCopy()) return false;
    await take(waiting);
    location.reload();
    return true;
  } catch {
    return false; // carry on with this version
  }
}

// Chrome may offer to install before the last drawing is back, and doesn't repeat itself, so listen from the start.
let offer: (Event & { prompt(): Promise<unknown> }) | null = null;
const install = $<HTMLButtonElement>('#install');
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // offer it in the File panel instead of over the drawing
  offer = e as typeof offer;
  install.hidden = false;
});
window.addEventListener('appinstalled', () => (install.hidden = true));
install.addEventListener('click', () => {
  install.hidden = true; // Chrome allows each offer to be used once
  void offer?.prompt();
});

export interface Saving {
  /** Everything drawn is stored. */
  readonly safe: boolean;
  /** Saving isn't working at all. */
  readonly failed: boolean;
}

/** Keep the offline copy up to date. `saving` says whether it is safe to reload. */
export function keepOffline(saving: () => Saving, finish: () => void, tell: (text: string) => void): void {
  const note = $('#offline-note');
  const container = workers();
  if (!container) return;

  const update = $<HTMLButtonElement>('#update');
  let registration: ServiceWorkerRegistration | null = null;
  const check = (): void => {
    update.hidden = !(registration?.waiting && fromCopy());
    if (registration?.active) note.textContent = 'Curve Drafter is ready to use without a connection.';
  };
  update.addEventListener('click', async () => {
    finish();
    // Nothing may be drawn from here on, because the reload would lose it.
    const page = $('#app');
    page.inert = true;
    for (let i = 0; i < 50 && !saving().safe && !saving().failed; i++) await new Promise((r) => setTimeout(r, 100));
    if (!saving().safe) {
      page.inert = false;
      tell(
        saving().failed
          ? "Your drawing isn't being saved here. Save a file, then close and reopen Curve Drafter to update."
          : 'Your drawing is still being saved. Try again in a moment.',
      );
      return;
    }
    const waiting = registration?.waiting;
    try {
      if (waiting) await take(waiting);
    } catch {
      // Reloading will try again.
    }
    location.reload();
  });

  const use = (r: ServiceWorkerRegistration | undefined): void => {
    if (r && r !== registration) {
      registration = r;
      const watch = (): void => r.installing?.addEventListener('statechange', check);
      r.addEventListener('updatefound', watch);
      watch(); // Chrome may have started on one before this page was ready
      r.waiting?.addEventListener('statechange', check);
    }
    check();
  };
  const connect = async (): Promise<void> => {
    try {
      use(await container.register(WORKER));
    } catch {
      use(ours(await container.getRegistration())); // no connection, but there may be a copy from before
    }
  };
  const quietly = (): void => {}; // without an offline copy, everything else still works
  void connect().catch(quietly);
  // An installed app can stay open for days, so look again whenever it comes back into view.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void connect().then(() => registration?.update()).catch(quietly);
  });
}
