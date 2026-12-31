# Curve Drafter

Draw a rough line with a stylus, then adjust its nodes until it is right. Made for a Galaxy Tab S8 and S Pen.

**Live:** https://starship-whisperer.com/curve-drafter/

The full specification is in [curve-drafter-brief.md](curve-drafter-brief.md). It is built in stages, each tried on the tablet before the next begins.

## Status

**Stages 1 to 3** were approved on the tablet. The first part of **stage 4** (symmetry, auto-thin, finer lines) is built and waiting for feedback:

- **Pen draws and edits, fingers navigate.** One finger pans; two pinch to zoom and twist to turn the page. It takes a clear twist to start, and settles when nearly square. **Straighten** or **Fit** puts it back. Exports are never turned. A resting palm is ignored.
- **Draw:** a freehand stroke becomes a smooth curve with few nodes. The hooks a pen leaves as it lands and lifts are trimmed. **Detail** refits the newest curve until you reshape it.
- **Line:** drag out a straight line, then add nodes and pull it into shape.
- **Adjust:** tap a line to select it, and tap it again to add a node. Drag nodes and handles. **Round** and **Sharp** switch the selected node; a long press or double tap opens the full menu. Circles are round nodes, squares are sharp ones.
- **Join** (in Adjust) lights up every free end: tap two and they become one line, with a straight side across any gap.
- **Close loop** merges ends that nearly meet, or joins distant ones with a straight side. **Open loop** cuts at the selected node.
- **Width** (0.1 to 48) and **Colour** for each line, and for new ones.
- **Auto-thin:** the pen gets thinner as you zoom in, so it looks the same on screen. Lines already drawn never change.
- **Symmetry:** draw one side and the other appears. The two stay linked: drag a node on either side and both change. Ends near the centre line meet it. **Mirror** can link an existing line, or separate the two sides. In Move, the half under the pen leads and the other matches it; turn off **Keep centred** to move both together. Sides that meet in the middle always move as one.
- **Move:** tap lines to pick them, or drag a box round them. Drag to move, use the corners to resize and the round handle to turn. **Clone** copies them, and tapping it again repeats the same move, turn and resize. **Mirror** (a mirrored copy, or a flip in place), **Join** two open lines, **Delete**.
- **Layers:** three, each of which can be renamed, hidden or locked. New lines go on the current layer, shown beside **Symmetry**. In Adjust and Move the same button chooses where the pen picks lines: one layer, so lines on the others can't get in the way, or **All layers** that are shown and unlocked. Below them is every line, front first, to rename, hide, lock and reorder within its layer. Names become ids in the SVG, with a group for each layer.
- **Page:** a picture to trace over (never exported), a grid with optional snapping, and the page size.
- **File:** autosaves in the browser, and saves and opens project files.
- **Export:** PNG or JPEG at a chosen size, with a warning when thin lines would look faint and an option to keep them visible, or SVG with named paths.

- **Full screen:** hides the browser and the toolbars. Two small buttons stay: one brings the toolbars back over the drawing, the other undoes.
- **Offline:** opens without a connection after the first visit, and installs as an app. A new version waits until it is asked for, or until the next launch.

Still to come (stage 4): smooth cage curves, if wanted.

## Tuning the feel

Every threshold (drag distance, grab radius, hook length, corner sharpness, fit tolerance) is a named constant in [`src/constants.ts`](src/constants.ts).

## Layout

- `vec`, `bezier`, `stroke`, `fit`, `model`, `edit`, `affine`, `view`: pure geometry, no DOM.
- `app`, `history`: state and undo. `project`: the file format. `export`: export sizes and SVG.
- `input`: pen, touch and mouse. `render`: the drawing on screen. `raster`: PNG and JPEG.
- `storage`, `autosave`: IndexedDB. `pictures`: reference pictures.
- `offline`, `worker.js`: the offline copy and updates. The build writes `sw.mjs` with a fingerprint of every file, so a half-published version is never used.
- `frame`: the Move tool's frame. `panels`: File and Export. `side`: Layers and Page. `slider`: pen-friendly sliders. `main`: wiring.

No runtime dependencies. Paper.js, bezier-js and fit-curve were considered; the fitting needed here is one short file, and it needed its own corner detection and hook trimming, so a library would have added more than it saved.

## Develop

```bash
npm install
npm run dev
npm test                              # geometry and undo
npx playwright install chromium       # once
npm run build && npm run test:e2e     # pen, touch and layout in a real browser
```

## Deploy

`.github/workflows/deploy.yml` tests and deploys `main` to GitHub Pages, which serves it under the main site's domain.
