# Curve Drafter

Draw a rough line with a stylus, then adjust its nodes until it is right. Made for a Galaxy Tab S8 and S Pen.

**Live:** https://starship-whisperer.com/curve-drafter/

The full specification is in [curve-drafter-brief.md](curve-drafter-brief.md). It is built in stages, each tried on the tablet before the next begins.

## Status

**Stage 1 (feel test)** is built and waiting for feedback from the tablet:

- **Pen draws, fingers navigate.** One finger pans, two pinch-zoom. A resting palm is ignored.
- **Draw:** a freehand stroke becomes a smooth curve with few nodes. The hooks a pen leaves as it lands and lifts are trimmed. **Detail** refits the newest curve until you edit it.
- **Adjust:** tap a line to show its nodes, drag a node, or tap it to show its handles. Round nodes are smooth; square ones are corners.
- **Undo, Redo, Fit to screen.** "Last input" shows whether the browser reports the stylus as a pen.

Nothing is saved yet: reloading clears the drawing. Saving, export and node menus are stage 2.

## Tuning the feel

Every threshold (drag distance, grab radius, hook length, corner sharpness, fit tolerance) is a named constant in [`src/constants.ts`](src/constants.ts).

## Layout

- `vec`, `bezier`, `stroke`, `fit`, `model`, `view`: pure geometry, no DOM.
- `app`, `history`: state and undo. `input`: pen, touch and mouse. `render`: SVG. `main`: wiring.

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
