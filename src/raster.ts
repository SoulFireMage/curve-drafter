import { type Area, exportBox, pixelSize } from './export';
import { type Drawing, fullPath, isShown } from './model';

export interface PictureOptions {
  readonly type: 'image/png' | 'image/jpeg';
  readonly area: Area;
  readonly longSide: number;
  /** PNG only: JPEG has no transparency. */
  readonly transparent: boolean;
  /** Draw no line thinner than this many pixels. */
  readonly thinnest?: number;
}

/** Paint the drawing at its own export size, straight from the curves, so nothing is enlarged from the screen. */
export async function toPicture(d: Drawing, o: PictureOptions): Promise<Blob> {
  const box = exportBox(d, o.area);
  const { w, h, scale } = pixelSize(box, o.longSide);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('no canvas');
  if (!o.transparent || o.type === 'image/jpeg') {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
  }
  g.setTransform(scale, 0, 0, scale, -box.x0 * scale, -box.y0 * scale);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const c of d.curves) {
    if (!isShown(d, c)) continue;
    g.strokeStyle = c.stroke;
    g.lineWidth = Math.max(c.strokeWidth, (o.thinnest ?? 0) / scale);
    g.stroke(new Path2D(fullPath(c)));
  }
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, o.type, 0.95));
  canvas.width = canvas.height = 0; // give the memory back at once
  if (!blob) throw new Error('too big');
  return blob;
}
