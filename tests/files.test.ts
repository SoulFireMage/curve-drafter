import { describe, expect, it } from 'vitest';
import { App } from '../src/app';
import { MAX_EXPORT_PIXELS, MAX_EXPORT_SIDE } from '../src/constants';
import { artworkBox, exportBox, fileName, pixelSize, spillsOver, toSvg } from '../src/export';
import { openProject, saveProject } from '../src/project';

const stroke = (y: number) => Array.from({ length: 100 }, (_, i) => ({ x: 100 + i * 4.123, y: y + 60 * Math.sin(i / 14) }));
function sample(): App {
  const app = new App(() => {});
  app.addStroke(stroke(200), 0.37);
  app.setTool('adjust');
  app.select(app.curveId, 1);
  app.setNodeType('auto');
  app.toggleClosed(10);
  app.addLine({ x: 10, y: 20 }, { x: 300, y: 20 }, 1);
  return app;
}

describe('project file', () => {
  it('reopens with identical geometry', () => {
    const { drawing } = sample().state;
    expect(openProject(saveProject(drawing))).toEqual(drawing);
  });
  it('refuses anything else with a message fit to show', () => {
    const good = JSON.parse(saveProject(sample().state.drawing));
    const bend = (f: (d: any) => void) => {
      const copy = structuredClone(good);
      f(copy);
      return JSON.stringify(copy);
    };
    for (const text of ['', 'null', '[]', '{"format":"other"}']) expect(() => openProject(text)).toThrow("isn't a Curve Drafter file");
    expect(() => openProject(bend((d) => (d.version = 99)))).toThrow('newer version');
    for (const f of [
      (d: any) => (d.drawing.curves[0].nodes[0].p.x = null),
      (d: any) => (d.drawing.curves[0].stroke = '"/><script>'),
      (d: any) => (d.drawing.curves[1].id = d.drawing.curves[0].id),
      (d: any) => (d.drawing.curves[0].id = '#reference'),
      (d: any) => (d.drawing.curves[0].nodes = []),
      (d: any) => delete d.drawing.width,
    ]) expect(() => openProject(bend(f))).toThrow('damaged');
  });
});

describe('app', () => {
  it('gives new lines ids that are not in use after reopening', () => {
    const app = new App(() => {});
    const { drawing } = sample().state;
    app.restore({ ...drawing, curves: [drawing.curves[0], { ...drawing.curves[1], id: 'curve-9007199254740992' }] });
    app.addLine({ x: 0, y: 0 }, { x: 50, y: 50 }, 1);
    const ids = app.state.drawing.curves.map((c) => c.id);
    expect(new Set(ids).size).toBe(3);
  });
  it('picks a thick line anywhere on it, but a thin line drawn over it first', () => {
    const app = new App(() => {});
    app.setStyle({ strokeWidth: 48 });
    app.addLine({ x: 0, y: 100 }, { x: 400, y: 100 }, 1);
    app.select(null);
    app.setStyle({ strokeWidth: 1 });
    app.addLine({ x: 0, y: 110 }, { x: 400, y: 110 }, 1);
    expect(app.curveNear({ x: 200, y: 80 }, 5)).toBe('curve-1');
    expect(app.curveNear({ x: 200, y: 110 }, 5)).toBe('curve-2');
    expect(app.curveNear({ x: 200, y: 75 }, 5)).toBe(null);
  });
  it('puts the toolbar back when a style change is undone', () => {
    const app = new App(() => {});
    app.addStroke(stroke(300), 1);
    app.setStyle({ strokeWidth: 8 });
    expect([app.style.strokeWidth, app.curve!.strokeWidth]).toEqual([8, 8]);
    app.undo();
    expect([app.style.strokeWidth, app.curve!.strokeWidth]).toEqual([3, 3]);
    app.redo();
    expect([app.style.strokeWidth, app.curve!.strokeWidth]).toEqual([8, 8]);
  });
  it('returns to the start after 20 varied edits', () => {
    const app = new App(() => {});
    app.addStroke(stroke(300), 1);
    app.setTool('adjust');
    const start = app.state.drawing;
    const edits: (() => void)[] = [
      () => app.addNodeAt({ x: 200, y: 330 }),
      () => app.setNodeType('vector'),
      () => app.setNodeType('auto'),
      () => app.setNodeType('free'),
      () => (app.previewNodeMove(1, { x: 5, y: 5 }), app.finish()),
      () => app.setStyle({ strokeWidth: 8 }),
      () => app.setStyle({ stroke: '#ff0000' }),
      () => app.toggleClosed(1),
      () => app.toggleClosed(1),
      () => (app.select(app.curveId, 2), app.deleteNode()),
      () => app.addLine({ x: 0, y: 0 }, { x: 90, y: 0 }, 1),
      () => app.addNodeAt({ x: 45, y: 0 }),
      () => (app.previewHandleMove(1, 'hOut', { x: 3, y: 30 }), app.finish()),
      () => app.deleteNode(),
      () => app.rename('Ship'),
      () => app.deletePicked(),
      () => app.addStroke(stroke(500), 1),
      () => (app.previewDetail(100), app.finish()),
      () => app.replaceDrawing(null),
      () => app.addStroke(stroke(100), 1),
    ];
    expect(edits).toHaveLength(20);
    for (const [i, edit] of edits.entries()) {
      const before = app.state.drawing;
      edit();
      expect(app.state.drawing, `edit ${i}`).not.toBe(before);
    }
    for (let i = 0; i < 20; i++) app.undo();
    expect(app.state.drawing).toEqual(start);
  });
});

describe('export', () => {
  const { drawing } = sample().state;
  it('crops to the lines with a margin, and notices what falls off the page', () => {
    const art = artworkBox(drawing)!;
    expect(art.x0).toBeCloseTo(8.5);
    const box = exportBox(drawing, 'drawing');
    expect(box.x0).toBeLessThan(art.x0);
    expect(exportBox(drawing, 'page')).toEqual({ x0: 0, y0: 0, x1: 1600, y1: 1000 });
    expect(spillsOver(drawing)).toBe(false);
    expect(spillsOver({ ...drawing, width: 200 })).toBe(true);
    expect(exportBox({ ...drawing, curves: [] }, 'drawing').x1).toBe(1600);
  });
  it('keeps the shape of the picture and stays within the limits', () => {
    const page = { x0: 0, y0: 0, x1: 1600, y1: 1000 };
    expect(pixelSize(page, 4096)).toMatchObject({ w: 4096, h: 2560 });
    for (const box of [page, { x0: 0, y0: 0, x1: 500, y1: 500 }, { x0: 0, y0: 0, x1: 900, y1: 0.01 }, { x0: 0, y0: 0, x1: 3, y1: 4000 }]) {
      for (const side of [NaN, -5, 0, 1e9]) {
        const p = pixelSize(box, side);
        expect(Math.min(p.w, p.h)).toBeGreaterThanOrEqual(1);
        expect(Math.max(p.w, p.h)).toBeLessThanOrEqual(MAX_EXPORT_SIDE);
        expect(p.w * p.h).toBeLessThan(MAX_EXPORT_PIXELS * 1.001);
      }
    }
  });
  it('writes named paths, escaped and unique, and skips hidden lines', () => {
    const [a, b] = drawing.curves;
    const d = { ...drawing, name: 'A & <B>', curves: [{ ...a, name: 'Hull "top"' }, { ...b, name: 'Hull "top"' }, { ...b, id: 'z', name: 'Secret', visible: false }] };
    const svg = toSvg(d, 'page');
    expect(svg).toContain('viewBox="0 0 1600 1000"');
    expect(svg).toContain('id="Hull-&#34;top&#34;"');
    expect(svg).toContain('id="Hull-&#34;top&#34;-2"');
    expect(svg).toContain('<title>A &#38; &#60;B&#62;</title>');
    expect(svg).not.toContain('Secret');
  });
  it('makes safe file names', () => {
    expect(fileName(' a/b:c ')).toBe('a-b-c');
    expect(fileName('...')).toBe('drawing');
  });
});
