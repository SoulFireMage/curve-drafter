// Reference pictures. They are kept in memory while the page is open, so Undo can bring one back, and in the
// browser's database so they are there next time.
import { MAX_PICTURE_SIDE } from './constants';
import { inTime, prune, read, write } from './storage';

const PREFIX = 'picture:';
const held = new Map<string, { blob: Blob; url: string }>();

export interface Picture {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

export const pictureUrl = (id: string): string | null => held.get(id)?.url ?? null;

function hold(id: string, blob: Blob): string {
  const url = URL.createObjectURL(blob);
  held.set(id, { blob, url });
  return url;
}

async function decode(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

/** Take in an image file. Throws if it isn't a picture. `kept` says whether it will still be there after a reload. */
export async function addPicture(file: Blob): Promise<Picture & { kept: boolean }> {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const first = URL.createObjectURL(file);
  let blob = file;
  let width: number;
  let height: number;
  try {
    const img = await decode(first);
    // Some SVGs have no size of their own.
    width = img.naturalWidth || 1000;
    height = img.naturalHeight || 1000;
    const plain = ['image/png', 'image/jpeg', 'image/webp'].includes(file.type);
    const k = Math.min(1, MAX_PICTURE_SIDE / Math.max(width, height));
    if (!plain || k < 1) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * k));
      canvas.height = Math.max(1, Math.round(height * k));
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
      const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
      const smaller = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.92));
      if (!smaller) throw new Error('too big');
      blob = smaller;
    }
  } finally {
    URL.revokeObjectURL(first);
  }
  hold(id, blob);
  const kept = await inTime(write(PREFIX + id, blob)).then(() => true, () => false);
  return { id, width, height, kept };
}

/** Fetch a stored picture ready for drawing. False if it is no longer there. */
export async function loadPicture(id: string): Promise<boolean> {
  if (held.has(id)) return true;
  const blob = await inTime(read(PREFIX + id)).catch(() => null);
  if (!(blob instanceof Blob)) return false;
  hold(id, blob);
  return true;
}

/** Make sure a picture in use is in the database. False if it can't be. */
export async function keepPicture(id: string): Promise<boolean> {
  try {
    if ((await inTime(read(PREFIX + id))) instanceof Blob) return true;
    const blob = held.get(id)?.blob;
    if (!blob) return false;
    await inTime(write(PREFIX + id, blob));
    return true;
  } catch {
    return false;
  }
}

export async function pictureData(id: string): Promise<string | undefined> {
  const blob = held.get(id)?.blob;
  if (!blob) return undefined;
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export const blobFrom = async (dataUrl: string): Promise<Blob> => {
  const [head, body] = dataUrl.split(',');
  const bytes = Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0));
  return new Blob([bytes], { type: /^data:([^;]+)/.exec(head)![1] });
};

/** At launch nothing can be undone, so pictures no longer in use can go. */
export const forgetOthers = (id: string | null): Promise<void> => prune(PREFIX, id && PREFIX + id).catch(() => {});
