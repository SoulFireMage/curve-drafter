# Curve Drafter

Draw a rough line with a stylus, then adjust its nodes until it is right. Made for a Galaxy Tab S8 and S Pen.

**Live:** https://starship-whisperer.com/curve-drafter/

The full specification is in [curve-drafter-brief.md](curve-drafter-brief.md). It is built in stages, each tried on the tablet before the next begins.

## Status

**Stage 1 (feel test)** was approved on the tablet. **Stage 2 (usable)** is built and waiting for feedback:

- **Pen draws and edits, fingers navigate.** One finger pans, two pinch-zoom. A resting palm is ignored.
- **Draw:** a freehand stroke becomes a smooth curve with few nodes. The hooks a pen leaves as it lands and lifts are trimmed. **Detail** refits the newest curve until you reshape it.
- **Line:** drag out a straight line, then add nodes and pull it into shape.
- **Adjust:** tap a line to select it, and tap it again to add a node. Drag nodes and handles. **Round** and **Sharp** switch the selected node; a long press or double tap opens the full menu. Circles are round nodes, squares are sharp ones.
- **Close loop** merges ends that nearly meet, or joins distant ones with a straight side. **Open loop** cuts at the selected node.
- **Width** and **Colour** for each line, and for new ones.
- **File:** autosaves in the browser, and saves and opens project files.
- **Export:** PNG or JPEG at a chosen size, with a warning when thin lines would look faint, or SVG with named paths.

Still to come: reference picture, list of lines, move/scale/rotate, mirror, joining lines, grid (stage 3); smooth cage curves, offline install (stage 4).

## Tuning the feel

Every threshold (drag distance, grab radius, hook length, corner sharpness, fit tolerance) is a named constant in [`src/constants.ts`](src/constants.ts).

## Layout

- `vec`, `bezier`, `stroke`, `fit`, `model`, `edit`, `view`: pure geometry, no DOM.
- `app`, `history`: state and undo. `project`: the file format. `export`: export sizes and SVG.
- `input`: pen, touch and mouse. `render`: the drawing on screen. `raster`: PNG and JPEG.
- `storage`, `autosave`: IndexedDB. `panels`: File and Export. `main`: wiring.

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
