// Feel settings. Everything ending in _PX is in CSS pixels on the screen, at any zoom.
// These are the numbers to change after trying the app on the tablet.

/** Movement needed before a press on a node or handle becomes a drag. */
export const DRAG_START_PX = 6;
/** Movement needed before a single finger starts panning. */
export const PAN_START_PX = 6;
/** How close the pen must land to grab a node, handle or line (44 px target). */
export const GRAB_RADIUS_PX = 22;
/** Head start given to the selected node's handles when targets overlap. */
export const HANDLE_PREFERENCE_PX = 8;

/** Longest landing or lifting hook that is trimmed off a stroke. About 1.8 mm on a Tab S8. */
export const HOOK_MAX_PX = 10;
/** A hook must turn at least this sharply away from the stroke. */
export const HOOK_MIN_TURN_DEG = 60;
/** Strokes shorter than this are never trimmed, so small deliberate marks survive. */
export const HOOK_MIN_STROKE_PX = 40;

/** A turn at least this sharp becomes a corner. */
export const CORNER_MIN_TURN_DEG = 50;
/** How far along the stroke to look either side of a possible corner. */
export const CORNER_WINDOW_PX = 10;

/** Fit tolerance at each end of the Detail slider. */
export const TOLERANCE_COARSE_PX = 12;
export const TOLERANCE_FINE_PX = 0.7;
export const DEFAULT_DETAIL = 50;

/** If the pen lands this soon after a touch moved the view, that touch was a palm: undo the move. */
export const PALM_UNDO_MS = 1000;

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 40;
export const FIT_MARGIN_PX = 24;

/** Document units. */
export const PAGE_WIDTH = 1600;
export const PAGE_HEIGHT = 1000;
export const STROKE_WIDTH = 3;
export const STROKE_COLOUR = '#1b1f2a';
