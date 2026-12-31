# Curve Drafter: build brief

Working name; change freely.

## Goal

A browser-based curve drafting tool for an Android tablet with a stylus. It gives Blender-style control over 2D curves: draw roughly, then adjust nodes until the line is right. Precision comes from editing, not penmanship.

**First real job:** draft a clean side view of a starship and export it so another Claude session can use it.

**Done means:** that side view can be drawn, corrected, saved, reopened and exported entirely on the tablet, without a keyboard or mouse.

**Principle:** do this one job well. If a feature doesn't help draft or adjust curves, leave it out.

Items marked **[assumed]** were not in the original request. Treat them as defaults the user may overrule.

## Core model

- Every line is a persistent object, never flattened to pixels.
- An object has: id, name, curve type, nodes, closed/open, stroke colour, stroke width, visible, locked.
- A node has: position, two handles, and a node type.
- Geometry lives in document coordinates, independent of zoom and screen pixels.

## Drawing

Two ways to make a curve:

1. **Freehand.** Draw a stroke; on lift it becomes a smooth curve with few nodes.
   - Fit cubic Beziers to the stroke (Schneider's algorithm, or equivalent), with corner detection.
   - Trim the tiny hooks the pen leaves when it lands and lifts. (Added by the user after the first draft.)
   - A "Detail" slider controls fit tolerance, and so the number of nodes. While the new curve is still selected and unedited, moving the slider refits it live from the original stroke.
2. **Line, then shape.** Drag out a single straight line, then add nodes and pull it into shape.

Also **[assumed]**: drawing from a selected open curve's end node continues that curve; ending near its other end closes it.

## Editing nodes

- Tap a curve to select it and show its nodes.
- Tap an **already selected** curve to add a node there. Split with de Casteljau so the shape does not change.
- Drag a node to move it; drag a handle to change the curvature.
- **Long press or double tap** a node to open a small menu beside it:

| Menu label | Behaviour | Blender equivalent |
|---|---|---|
| Round (auto) | Handles calculated for a smooth curve | Automatic |
| Round (manual) | Handles stay in line; lengths adjustable | Aligned |
| Sharp, straight sides | Handles point at the neighbouring nodes | Vector |
| Sharp, curved sides | Handles move independently | Free |
| Delete node | Neighbours join up | Dissolve |

The user asked for "acute", "sharp" and "rounded". Mapping the first two to the two Sharp rows is **[assumed]**; confirm it.

- Dragging a handle on a Round (auto) node changes it to Round (manual).

## Editing whole objects

- Move, scale, rotate, duplicate, delete.
- Mirror horizontally or vertically; join two open curves at their ends; open or close a curve. **[assumed]**
- Object list: rename, reorder, hide, lock. Names carry into the SVG. This replaces a full layer system. **[assumed]** Three simple layers were added later, at the user's request.
- Undo and redo for every action, with large buttons. One drag is one undo step. Essential.

## Style

- Stroke width and colour per object, plus defaults for new curves.
- Uniform strokes only: no brushes, pressure effects or textures.
- Width is in document units, so it scales with zoom and matches the export.
- Fills are out of scope for v1.

## Stylus and touch

This is where other apps failed, so it matters more than any extra feature.

- **Pen draws and edits. Fingers only navigate.** One finger pans, two fingers pinch-zoom and pan. This also stops a resting palm from drawing. Distinguish them with Pointer Events `pointerType`.
- Target device: Samsung Galaxy Tab S8 with S Pen (an active pen, so it should report as `pen`). Verify this in stage 1.
- Pen hover may be used as a bonus, such as highlighting the node about to be grabbed. Never require it.
- Ignore new touches while the pen is down. Handle `pointercancel` cleanly, with no stray strokes.
- Prevent the browser's own page zoom, scroll, pull-to-refresh, text selection and long-press menu on the canvas (`touch-action: none`, plus handling `contextmenu`).
- Use pointer capture, and coalesced events for smooth freehand input.
- Nodes and handles stay a constant **screen** size at any zoom. Touch targets are about 44 CSS px, larger than the visible dot. When targets overlap, pick the nearest, preferring the selected node's handles.
- Require a small movement before a drag begins, so taps and long presses don't nudge nodes. Start with about 6 px and 450 ms; keep both as named constants for tuning on the device.
- Everything must work without hover or a keyboard.
- **Only the drawing zooms, never the interface.** Toolbars and menus stay fixed, full size and on screen at every zoom level. A pinch that starts on a toolbar must not zoom the page either.
- "Fit to screen" is always visible and always returns to the whole drawing in one tap.
- The drawing area has a fixed place in the layout and clips its contents. Zooming changes only the view transform inside it, never the size of any page element.
- Size the app to the **visible** viewport (`100dvh`, not `100vh`) and respect safe-area insets, so browser and Android navigation bars never cover the tools.
- Pinch works in every tool and mode, including while a node is selected.

## Canvas and view

- Canvas size in document units, editable later without distorting the artwork.
- Zoom towards the pinch centre; "Fit to screen" button.
- Optional grid with snapping, off by default. **[assumed]**
- **Reference image underlay**: import a picture, set opacity and position, lock it, trace over it. Excluded from export by default. **[assumed]**

## Saving and exporting

- **Project file (JSON)**, versioned. Reopens with every node editable. JPEG cannot do this.
- Autosave to IndexedDB; restore on launch. Also offer explicit file save, because browser storage can be cleared.
- **SVG**: real `<path>` elements with object names as ids, correct `viewBox`, no editor controls.
- **PNG and JPEG**: choose pixel dimensions or a multiplier, independent of canvas size. JPEG gets a solid background (default white); PNG may be transparent.
- Export the whole canvas or crop to the artwork with a margin.
- Offer the Android share sheet where the Web Share API supports files; otherwise download.
- Importing arbitrary SVG files is out of scope for v1.

## Curve types: Bezier first, NURBS second

SVG has no NURBS primitive, so NURBS curves must be converted on export.

- **v1:** cubic Bezier only.
- **v2:** a "Smooth cage" curve: a uniform cubic B-spline whose control points sit off the line and pull it, like Blender's NURBS curve with all weights equal. It converts **exactly** to cubic Beziers.
- **Only if requested later:** per-point weights (true rational NURBS). These generally need approximating as cubics on export.

Include a curve-type field in the data model from the start so v2 needs no rewrite.

## Technical direction

- Static, client-side web app: no accounts, server or subscription.
- TypeScript, few dependencies. Rendering with SVG elements is a reasonable default at this scale (tens to low hundreds of curves); use canvas if device testing shows lag.
- Keep geometry (fitting, splitting, node types, conversion) as pure functions, separate from UI.
- Installable PWA that works offline. Service workers need HTTPS, so host somewhere like GitHub Pages.
- Target current Chrome on Android, portrait and landscape equally; rotating must keep the drawing, view and tools. Desktop mouse support is useful for testing.

Before starting, check whether an existing permissively licensed library (for example Paper.js) covers curve fitting and path maths well enough to save work. Report the choice briefly.

## Build order

Stop after each stage so the user can try it on the actual tablet. Emulated touch cannot judge pen feel.

1. **Feel test:** pen draws, fingers navigate, freehand becomes an editable curve, nodes and handles drag, undo works. Do not proceed until this feels good.
2. **Usable:** straight line tool, add/delete nodes, node type menu, width, colour, project save, autosave, SVG/PNG/JPEG export.
3. **Starship-ready:** reference underlay, object list, transform, mirror, join/close, grid.
4. **Smooth cage** curves; offline install.

## Lessons from apps already tried

- **Printables World SVG editor:** closest so far. Its node tool on a pen line is near what the user wants, so use it as an interaction reference (behaviour, not code). It failed on a Galaxy Tab S8 in portrait, in the browser: after zooming in, the bottom tool strip vanished while the top bar stayed at normal size. Pinching did not bring back the zoom or the tools. The user checked browser settings, and page zoom is not the cause. The likely fault is layout (the canvas area growing over or pushing out the tool strip), but this is unconfirmed.
- **Vector Ink:** the user found it very hard to use. Keep visible tools few, label them with words as well as icons, and avoid hidden modes.

## Acceptance checks

- In portrait and landscape, at minimum and maximum zoom, every tool is visible and usable, pinch still works, and one tap returns to the whole drawing. Automate this by checking that each tool's bounding box is inside the visible viewport and not covered.

- Adding a node does not visibly change the curve (automated: maximum deviation within floating-point tolerance).
- Changing one node's type leaves segments not touching that node, or an adjacent auto node, unchanged.
- A resting palm while drawing makes no marks and does not move the view.
- A long press opens the menu without moving the node.
- Save, reload and reopen gives identical geometry.
- Exported SVG and PNG match the screen, without nodes or handles.
- After 20 varied edits, 20 undos return to the start.

## Out of scope

Brushes, pressure effects, text, gradients, fills, boolean operations, animation, collaboration, cloud accounts, 3D.

## Questions to ask the user first

1. Do "acute" and "sharp" match the two Sharp node types above?
2. What will the receiving session do with the drawing: look at it (PNG), or build geometry from it (SVG)?
3. What made Vector Ink hard? The answer should become an acceptance check.

## Answers from the user (28 December 2026, after stage 1)

- **Feel:** approved on the Tab S8, including palm rejection, deep zoom, landscape and hundreds of curves. Keep the tuning.
- **Node types:** the user thinks in two kinds, sharp and round, and wants an obvious switch between them. The four-way menu stays as the detailed version.
- **Export:** the receiving session usually looks at a PNG or JPEG, as large as stays fast, with a size that suits the drawing so thin lines aren't lost. SVG as well, if it comes easily.
- **Vector Ink:** the user couldn't work out how it worked. Acceptance check: what to do next must be clear at a glance.
- **Closing a loop** was moved forward from stage 3 to stage 2.

## Stage 4 ideas from the user (28 December 2026, after stage 2)

Stage 2 was approved on the tablet. These wait until stage 3 is done:

- **Auto-thin pen.** An optional mode where new lines get thinner in proportion to the zoom, for adding ever finer repeated curves. The line keeps the same thickness on screen, stepping through the existing widths: from width 6 at 100%, that is 4 at 150%, 3 at 200%, 2 at 300%, 1.5 at 400%, 1 at 600% and 0.5 at 1200%. Existing lines never change. (After stage 3 the user asked for widths down to 0.1, so that is now the limit.)
- **Drawing with symmetry.** Both sides of a ship appear as one side is drawn, about a centre line. (Stage 3's Mirror works after drawing.) The two sides stay linked, so moving a node on either side changes both.
