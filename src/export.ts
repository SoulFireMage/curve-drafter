// Working out what to export, and the SVG itself. Pictures are painted in raster.ts.
import { CROP_MARGIN, MAX_EXPORT_PIXELS, MAX_EXPORT_SIDE, MIN_EXPORT_SIDE } from './constants';
import { extent } from './bezier';
import { type Curve, type Drawing, pathData, segments } from './model';
import type { Box } from './view';

export type Area = 'drawing' | 'page';

const shown = (d: Drawing): Curve[] => d.curves.filter((c) => c.visible);

/** Exact edges of everything drawn, including line thickness. Null if there is nothing. */
export function artworkBox(d: Drawing): Box | null {
  const curves = shown(d);
  if (!curves.length) return null;
  let box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const c of curves) {
    const r = c.strokeWidth / 2;
    for (const [a, b, e, f] of segments(c)) {
      const [x0, x1] = extent(a.x, b.x, e.x, f.x);
      const [y0, y1] = extent(a.y, b.y, e.y, f.y);
      box = {
        x0: Math.min(box.x0, x0 - r),
        y0: Math.min(box.y0, y0 - r),
        x1: Math.max(box.x1, x1 + r),
        y1: Math.max(box.y1, y1 + r),
      };
    }
  }
  return box;
}

export function exportBox(d: Drawing, area: Area): Box {
  const page = { x0: 0, y0: 0, x1: d.width, y1: d.height };
  const art = area === 'drawing' ? artworkBox(d) : null;
  if (!art) return page;
  const m = Math.max(art.x1 - art.x0, art.y1 - art.y0) * CROP_MARGIN;
  return { x0: art.x0 - m, y0: art.y0 - m, x1: art.x1 + m, y1: art.y1 + m };
}

/** True if "Whole page" would cut something off. */
export function spillsOver(d: Drawing): boolean {
  const b = artworkBox(d);
  return !!b && (b.x0 < 0 || b.y0 < 0 || b.x1 > d.width || b.y1 > d.height);
}

export interface Pixels {
  readonly w: number;
  readonly h: number;
  /** Pixels per document unit. */
  readonly scale: number;
}

/** Picture size for a wanted longer side, kept within what the tablet can handle. */
export function pixelSize(box: Box, longSide: number): Pixels {
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const long = Math.max(w, h);
  const most = Math.min(MAX_EXPORT_SIDE, Math.sqrt((MAX_EXPORT_PIXELS * long) / Math.min(w, h)));
  const side = Math.max(MIN_EXPORT_SIDE, Math.min(Math.floor(most), Math.round(longSide) || 0));
  const scale = side / long;
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)), scale };
}

export function thinnestLine(d: Drawing): number | null {
  const widths = shown(d).map((c) => c.strokeWidth);
  return widths.length ? Math.min(...widths) : null;
}

const escapeXml = (s: string): string =>
  s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

export function toSvg(d: Drawing, area: Area): string {
  const b = exportBox(d, area);
  const f = (n: number) => +n.toFixed(3);
  const w = f(b.x1 - b.x0);
  const h = f(b.y1 - b.y0);
  const used = new Set<string>();
  const paths = shown(d).map((c) => {
    const base = c.name.trim().replace(/\s+/g, '-') || 'curve';
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return `  <path id="${escapeXml(id)}" d="${pathData(c)}" stroke="${c.stroke}" stroke-width="${c.strokeWidth}"/>`;
  });
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${f(b.x0)} ${f(b.y0)} ${w} ${h}">`,
    `<title>${escapeXml(d.name)}</title>`,
    '<g fill="none" stroke-linecap="round" stroke-linejoin="round">',
    ...paths,
    '</g>',
    '</svg>',
    '',
  ].join('\n');
}

/** A drawing's name as a safe file name. */
export const fileName = (name: string): string =>
  name.trim().replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^\.+/, '').slice(0, 80) || 'drawing';
