import { describe, expect, it } from 'vitest';
import { App } from '../src/app';
import { artworkBox, toSvg } from '../src/export';
import { openProject, saveProject } from '../src/project';

const at = (app: App, y: number) => (app.addLine({ x: 100, y }, { x: 300, y }, 1), app.curveId!);
const make = () => new App(() => {});
const layersOf = (app: App) => app.state.drawing.curves.map((c) => [c.id, c.layer]);
/** One line on each layer, drawn front layer first. */
function three() {
  const app = make();
  app.allLayers = true;
  const ids: string[] = [];
  for (const l of [2, 1, 0]) {
    app.chooseLayer(l);
    ids[l] = at(app, 100 + l * 100);
  }
  return { app, ids };
}

describe('layers', () => {
  it('puts new lines on the chosen layer, always behind those on higher layers', () => {
    const { app, ids } = three();
    expect(layersOf(app)).toEqual([[ids[0], 0], [ids[1], 1], [ids[2], 2]]);
    app.pick([ids[0]]);
    app.clone(10);
    expect(app.state.drawing.curves.map((c) => c.layer)).toEqual([0, 0, 1, 2]);
  });

  it('stays on the chosen layer through undo, without choosing being a step', () => {
    const app = make();
    at(app, 100);
    app.chooseLayer(1);
    app.undo();
    expect(app.state.drawing.curves).toHaveLength(0);
    expect(app.state.drawing.layer).toBe(1);
    app.redo();
    expect(app.state.drawing.curves[0].layer).toBe(0);
    expect(app.state.drawing.layer).toBe(1);
  });

  it('keeps lines on a hidden or locked layer from being picked, joined or changed', () => {
    for (const change of [{ visible: false }, { locked: true }]) {
      const { app, ids } = three();
      app.setTool('move');
      app.pick([ids[1], ids[2]]);
      app.changeLayer(1, change);
      expect(app.state.picked).toEqual([ids[2]]);
      expect(app.curveNear({ x: 200, y: 200 }, 10)).toBeNull();
      app.pickAll();
      expect([...app.state.picked].sort()).toEqual([ids[0], ids[2]].sort());
      expect(app.allPicked).toBe(true);
      app.pickInside({ x0: 0, y0: 0, x1: 1000, y1: 1000 });
      expect(app.state.picked).not.toContain(ids[1]);
      app.setTool('adjust');
      app.toggleJoining();
      expect(app.joinTargets.some((e) => e.id === ids[1])).toBe(false);
      app.undo();
      expect(app.curveNear({ x: 200, y: 200 }, 10)).toBe(ids[1]);
    }
  });

  it('moves drawing to an open layer when the current one closes, and never closes the last', () => {
    const app = make();
    app.changeLayer(0, { locked: true });
    expect(app.state.drawing.layer).toBe(1);
    app.chooseLayer(0);
    expect(app.state.drawing.layer).toBe(1);
    app.undo();
    expect(app.state.drawing.layer).toBe(0);
    app.redo();
    app.changeLayer(1, { visible: false });
    expect(app.state.drawing.layer).toBe(2);
    expect(app.canClose(2)).toBe(false);
    const { drawing } = app.state;
    app.changeLayer(2, { locked: true });
    expect(app.state.drawing).toBe(drawing);
  });

  it('moves picked lines to the current layer as one step, still picked', () => {
    const { app, ids } = three();
    app.setTool('move');
    app.pick([ids[0], ids[1]]);
    app.chooseLayer(2);
    app.bringTo(2);
    expect(layersOf(app)).toEqual([[ids[0], 2], [ids[1], 2], [ids[2], 2]]); // still in the same order, front to back
    expect(app.state.picked).toEqual([ids[0], ids[1]]);
    expect(app.canBringTo(2)).toBe(false);
    app.undo();
    expect(layersOf(app)).toEqual([[ids[0], 0], [ids[1], 1], [ids[2], 2]]);
    app.pickLayer(1);
    expect(app.state.picked).toEqual([ids[1]]);
  });

  it('picks only from the current layer unless told to use them all', () => {
    const { app, ids } = three();
    app.setStyle({ strokeWidth: 40 }, 1); // on ids[0], the last drawn
    app.chooseLayer(1);
    const fine = at(app, 105); // lying on the thick line
    app.chooseLayer(0);
    const near = { x: 200, y: 101 };
    const everything = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
    app.setAllLayers(false);
    app.chooseLayer(1);
    app.setTool('adjust');
    expect(app.curveNear(near, 10)).toBe(fine);
    app.toggleJoining();
    expect(new Set(app.joinTargets.map((e) => e.id))).toEqual(new Set([ids[1], fine]));
    app.setTool('move');
    app.pickInside(everything);
    expect(app.state.picked).toEqual([ids[1], fine]);
    app.pick([]);
    app.pickAll();
    expect(app.state.picked).toEqual([ids[1], fine]);
    expect(app.allPicked).toBe(true);
    app.setAllLayers(true);
    app.pick([]);
    app.pickAll();
    expect(app.state.picked).toHaveLength(4);
    app.setAllLayers(false);
    expect(app.state.picked).toEqual([ids[1], fine]);
    app.chooseLayer(2);
    expect(app.state.picked).toEqual([]);
  });

  it('never leaves a line picked, or half joined, that the pen could not pick', () => {
    const app = make();
    const hull = at(app, 100);
    app.setTool('adjust');
    app.select(hull);
    app.deletePicked();
    app.chooseLayer(1);
    app.undo(); // the line comes back, and was selected at the time
    expect(app.state.drawing.curves).toHaveLength(1);
    expect(app.state.drawing.layer).toBe(1);
    expect(app.curveId).toBeNull();

    at(app, 200);
    app.chooseLayer(0);
    app.select(hull, 0);
    app.toggleJoining();
    expect(app.joining!.first).not.toBeNull();
    app.chooseLayer(1);
    expect(app.joining!.first).toBeNull();
    app.chooseLayer(2); // with no ends to join, Join couldn't be turned off again
    expect(app.joining).toBeNull();

    app.selectNamed(hull); // from the list of lines
    expect([app.curveId, app.state.drawing.layer]).toEqual([hull, 0]);
  });

  it('sends picked lines straight to another layer, out of the way', () => {
    const app = make();
    const [a, b] = [at(app, 100), at(app, 200)];
    app.setTool('move');
    app.pick([b]);
    app.bringTo(1);
    expect(layersOf(app)).toEqual([[a, 0], [b, 1]]);
    expect([app.state.drawing.layer, app.state.picked]).toEqual([0, []]);
    app.undo();
    expect(layersOf(app)).toEqual([[a, 0], [b, 0]]);
    app.changeLayer(2, { locked: true });
    app.pick([a]);
    expect(app.canBringTo(2)).toBe(false);
  });

  it('reorders only within a layer', () => {
    const { app, ids } = three();
    const { drawing } = app.state;
    app.reorder(ids[0], 1);
    expect(app.state.drawing).toBe(drawing);
    const second = at(app, 500);
    app.reorder(second, -1);
    expect(app.state.drawing.curves.map((c) => c.id)).toEqual([second, ids[0], ids[1], ids[2]]);
  });

  it('leaves hidden layers out of exports, and groups the SVG by layer', () => {
    const { app } = three();
    app.changeLayer(1, { name: 'Fine detail' });
    const svg = toSvg(app.state.drawing, 'page');
    expect(svg.match(/<g id="[^"]+"/g)).toEqual(['<g id="Layer-1"', '<g id="Fine-detail"', '<g id="Layer-3"']);
    app.changeLayer(2, { visible: false });
    expect(toSvg(app.state.drawing, 'page')).not.toContain('Layer-3');
    expect(artworkBox(app.state.drawing)!.y1).toBeLessThan(250);
    app.changeLayer(1, { visible: false });
    expect(toSvg(app.state.drawing, 'page')).not.toContain('<g id');
  });

  it('saves layers, and opens files made before there were any', () => {
    const { app } = three();
    app.changeLayer(0, { name: 'Hull', locked: true });
    const { drawing } = app.state;
    expect(JSON.parse(saveProject(drawing)).version).toBe(3);
    expect(openProject(saveProject(drawing))).toEqual(drawing);

    const plain = make();
    at(plain, 100);
    const old = JSON.parse(saveProject(plain.state.drawing));
    expect(old.version).toBe(1);
    delete old.drawing.layers;
    delete old.drawing.layer;
    delete old.drawing.curves[0].layer;
    expect(openProject(JSON.stringify(old))).toEqual(plain.state.drawing);
  });

  it('goes back to the layer a drawing was on when undoing a new drawing', () => {
    const { app } = three();
    app.chooseLayer(2);
    app.replaceDrawing(null);
    expect(app.state.drawing.layer).toBe(0);
    app.undo();
    expect(app.state.drawing.layer).toBe(2);
    app.redo();
    expect(app.state.drawing.layer).toBe(0);
  });

  it('keeps the chosen half of a symmetrical line when another layer closes', () => {
    const app = make();
    app.allLayers = true;
    const other = at(app, 300);
    app.chooseLayer(1);
    app.setSymmetry({ on: true });
    const window = at(app, 100);
    app.setTool('move');
    app.pick([other]);
    app.togglePick(window, { x: 1400, y: 100 });
    app.changeLayer(0, { locked: true });
    expect(app.state.picked).toEqual([window]);
    expect(app.pickedBox!.x0).toBeGreaterThan(800);
  });

  it('refuses damaged layers', () => {
    const { app } = three();
    for (const bend of [
      (d: any) => d.layers.pop(),
      (d: any) => delete d.layers,
      (d: any) => delete d.layer,
      (d: any) => delete d.curves[1].layer,
      (d: any) => (d.layer = 3),
      (d: any) => (d.curves[0].layer = 1.5),
      (d: any) => (d.layers[0].locked = true),
    ]) {
      const file = JSON.parse(saveProject(app.state.drawing));
      bend(file.drawing);
      expect(() => openProject(JSON.stringify(file))).toThrow('damaged');
    }
  });
});
