// The project file: everything needed to reopen a drawing with every node editable.
import type { Axis } from './affine';
import { type Curve, type CurveNode, type Drawing, type Grid, LAYERS, type Layer, NO_GRID, NO_SYMMETRY, REFERENCE, type Reference, type Symmetry, inLayers, isOpenLayer } from './model';
import type { Vec } from './vec';

const FORMAT = 'curve-drafter';
/** 2 has linked symmetrical lines, which version 1 would silently cut in half. 3 has layers in use, which older versions would
 * flatten, showing what was hidden. Each file gets the lowest version that is safe. */
const VERSIONS = [1, 2, 3];
const versionFor = ({ curves, layers }: Drawing): number => {
  const plain = layers.every((l, i) => l.name === LAYERS[i].name && isOpenLayer(l)) && curves.every((c) => c.layer === 0);
  return !plain ? 3 : curves.some((c) => c.mirror) ? 2 : 1;
};

/** `picture` is the reference picture as a data URL, included when saving a file but not in the autosave. */
export const saveProject = (drawing: Drawing, picture?: string): string =>
  JSON.stringify({ format: FORMAT, version: versionFor(drawing), drawing, picture });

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
    return readDrawing(file.drawing, file.version === 3);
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

function readCurve(v: unknown, layered: boolean): Curve {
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
    layer: c.layer == null && !layered ? 0 : layerNumber(c.layer),
    mirror: c.mirror == null ? null : readAxis(c.mirror),
  };
}

const layerNumber = (v: unknown) => must<number>(Number.isInteger(v) && !!LAYERS[v as number], v);

function readLayers(v: unknown): readonly Layer[] {
  const layers = list(v).map((x) => {
    const l = object(x);
    return { name: text(l.name), visible: flag(l.visible), locked: flag(l.locked) };
  });
  return must(layers.length === LAYERS.length, layers);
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

/** Only files from before layers may leave them out. */
function readDrawing(v: unknown, layered: boolean): Drawing {
  const d = object(v);
  const curves = list(d.curves).map((c) => readCurve(c, layered));
  const layers = d.layers == null && !layered ? LAYERS : readLayers(d.layers);
  const layer = d.layer == null && !layered ? 0 : layerNumber(d.layer);
  must(isOpenLayer(layers[layer]), layer);
  must(new Set(curves.map((c) => c.id)).size === curves.length, curves);
  return {
    name: text(d.name),
    width: positive(d.width),
    height: positive(d.height),
    curves: inLayers(curves),
    layers,
    layer,
    // Files from earlier stages lack some of these.
    reference: d.reference == null ? null : readReference(d.reference),
    grid: d.grid == null ? NO_GRID : readGrid(d.grid),
    symmetry: d.symmetry == null ? NO_SYMMETRY : readSymmetry(d.symmetry),
  };
}
