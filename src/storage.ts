// A tiny key-value store in IndexedDB.
import { STORAGE_WAIT_MS } from './constants';

/** Fail rather than wait for ever: a stalled database must never stop the pen working. */
export function inTime<T>(work: Promise<T>): Promise<T> {
  return Promise.race([work, new Promise<never>((_, fail) => setTimeout(() => fail(new Error('too slow')), STORAGE_WAIT_MS))]);
}

let opening: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('curve-drafter', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kept');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return opening;
}

export async function read(key: string): Promise<unknown> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const r = db.transaction('kept').objectStore('kept').get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** Delete everything whose key starts with `prefix`, except `keep`. */
export async function prune(prefix: string, keep: string | null): Promise<void> {
  const db = await database();
  const store = db.transaction('kept', 'readwrite').objectStore('kept');
  const r = store.getAllKeys();
  r.onsuccess = () => {
    for (const key of r.result) if (String(key).startsWith(prefix) && key !== keep) store.delete(key);
  };
}

export async function write(key: string, value: unknown): Promise<void> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const t = db.transaction('kept', 'readwrite');
    t.objectStore('kept').put(value, key);
    t.commit();
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
