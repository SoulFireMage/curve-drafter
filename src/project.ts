// The project file: everything needed to reopen a drawing with every node editable.
import type { Axis } from './affine';
import { type Curve, type CurveNode, type Drawing, type Grid, NO_GRID, NO_SYMMETRY, REFERENCE, type Reference, type Symmetry } from './model';
import type { Vec } from './vec';

const FORMAT = 'curve-drafter';
/** 2 has linked symmetrical lines, which version 1 would silently cut in half. Files without any stay at 1. */
const VERSIONS = [1, 2];

/** `picture` is the reference picture as a data URL, included when saving a file but not in the autosave. */
export const saveProject = (drawing: Drawing, picture?: string): string =>
  JSON.stringify({ format: FORMAT, version: drawing.curves.some((c) => c.mirror) ? 2 : 1, drawing, picture });

/** The reference picture inside a project file, if there is a usable one. */
export function pictureIn(text: string): string | null {
  const { picture } = JSON.parse(text) as { picture?: unknown };
  return typeof picture === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(picture) ? picture : null;
}

/** Read a project file, or throw an Error whose message can be shown to the user. */
export function openProject(text: string): Drawing {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error("That isn't a Curve Drafter file.");
  }
  if (!isObject(file) || file.format !== FORMAT) throw new Error("That isn't a Curve Drafter file.");
  if (!VERSIONS.includes(file.version as number)) throw new Error('That file was made by a newer version. Reload this page and try again.');
  try {
    return readDrawing(file.drawing);
  } catch {
    throw new Error('That file is damaged and could not be opened.');
  }
}

type Bag = Record<string, unknown>;
const isObject = (v: unknown): v is Bag => typeof v === 'object' && v !== null && !Array.isArray(v);

function must<T>(ok: boolean, v: unknown): T {
  if (!ok) throw new Error('damaged');
  return v as T;
}
const object = (v: unknown) => must<Bag>(isObject(v), v);
const list = (v: unknown) => must<unknown[]>(Array.isArray(v), v);
const text = (v: unknown) => must<string>(typeof v === 'string', v);
const flag = (v: unknown) => must<boolean>(typeof v === 'boolean', v);
const number = (v: unknown) => must<number>(typeof v === 'number' && Number.isFinite(v), v);
const positive = (v: unknown) => must<number>(number(v) > 0, v);
const colour = (v: unknown) => must<string>(/^#[0-9a-f]{6}$/i.test(text(v)), v);
const oneOf = <T extends string>(v: unknown, ...options: T[]) => must<T>(options.includes(v as T), v);

const readVec = (v: unknown): Vec => ({ x: number(object(v).x), y: number(object(v).y) });

function readNode(v: unknown): CurveNode {
  const n = object(v);
  return { p: readVec(n.p), hIn: readVec(n.hIn), hOut: readVec(n.hOut), type: oneOf(n.type, 'auto', 'aligned', 'vector', 'free') };
}

function readCurve(v: unknown): Curve {
  const c = object(v);
  const nodes = list(c.nodes).map(readNode);
  must(nodes.length >= 2, nodes);
  return {
    id: must<string>(text(c.id) !== REFERENCE, c.id),
    name: text(c.name),
    curveType: oneOf(c.curveType, 'bezier'),
    nodes,
    closed: flag(c.closed),
    stroke: colour(c.stroke),
    strokeWidth: positive(c.strokeWidth),
    visible: flag(c.visible),
    locked: flag(c.locked),
    mirror: c.mirror == null ? null : readAxis(c.mirror),
  };
}

function readAxis(v: unknown): Axis {
  const [p, q] = list(v).map(readVec);
  must(Math.hypot(q.x - p.x, q.y - p.y) > 1e-6, v);
  return [p, q];
}

function readSymmetry(v: unknown): Symmetry {
  const s = object(v);
  return { on: flag(s.on), axis: oneOf(s.axis, 'x', 'y'), at: s.at === null ? null : number(s.at) };
}

function readReference(v: unknown): Reference {
  const r = object(v);
  return {
    image: text(r.image),
    x: number(r.x),
    y: number(r.y),
    width: positive(r.width),
    height: positive(r.height),
    angle: number(r.angle),
    opacity: must<number>(number(r.opacity) >= 0 && number(r.opacity) <= 1, r.opacity),
    visible: flag(r.visible),
    locked: flag(r.locked),
  };
}

function readGrid(v: unknown): Grid {
  const g = object(v);
  return { size: positive(g.size), show: flag(g.show), snap: flag(g.snap) };
}

function readDrawing(v: unknown): Drawing {
  const d = object(v);
  const curves = list(d.curves).map(readCurve);
  must(new Set(curves.map((c) => c.id)).size === curves.length, curves);
  return {
    name: text(d.name),
    width: positive(d.width),
    height: positive(d.height),
    curves,
    // Files from earlier stages lack some of these.
    reference: d.reference == null ? null : readReference(d.reference),
    grid: d.grid == null ? NO_GRID : readGrid(d.grid),
    symmetry: d.symmetry == null ? NO_SYMMETRY : readSymmetry(d.symmetry),
  };
}
