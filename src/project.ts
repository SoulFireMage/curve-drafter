// The project file: everything needed to reopen a drawing with every node editable.
import type { Curve, CurveNode, Drawing } from './model';
import type { Vec } from './vec';

const FORMAT = 'curve-drafter';
const VERSION = 1;

export const saveProject = (drawing: Drawing): string => JSON.stringify({ format: FORMAT, version: VERSION, drawing });

/** Read a project file, or throw an Error whose message can be shown to the user. */
export function openProject(text: string): Drawing {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error("That isn't a Curve Drafter file.");
  }
  if (!isObject(file) || file.format !== FORMAT) throw new Error("That isn't a Curve Drafter file.");
  if (file.version !== VERSION) throw new Error('That file was made by a newer version. Reload this page and try again.');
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
    id: text(c.id),
    name: text(c.name),
    curveType: oneOf(c.curveType, 'bezier'),
    nodes,
    closed: flag(c.closed),
    stroke: colour(c.stroke),
    strokeWidth: positive(c.strokeWidth),
    visible: flag(c.visible),
    locked: flag(c.locked),
  };
}

function readDrawing(v: unknown): Drawing {
  const d = object(v);
  const curves = list(d.curves).map(readCurve);
  must(new Set(curves.map((c) => c.id)).size === curves.length, curves);
  return { name: text(d.name), width: positive(d.width), height: positive(d.height), curves };
}
