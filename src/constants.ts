// Feel settings. Everything ending in _PX is in CSS pixels on the screen, at any zoom.
// These are the numbers to change after trying the app on the tablet.

/** Movement needed before a press on a node or handle becomes a drag. */
export const DRAG_START_PX = 6;
/** Movement needed before a single finger starts panning. */
export const PAN_START_PX = 6;
/** Two fingers must twist this far before the page turns, so an ordinary pinch never tilts it. */
export const TWIST_START_DEG = 10;
/** The page settles square (or on its side, or upside down) when this close. */
export const TWIST_CATCH_DEG = 5;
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

/** Hold the pen still on a node this long to open its menu. */
export const LONG_PRESS_MS = 450;
/** Two taps on a node within this time also open it. */
export const DOUBLE_TAP_MS = 350;
/** Ends of a line this close on screen are merged when the loop is closed. Further apart, a straight side joins them. */
export const CLOSE_MERGE_PX = 22;

/** Line widths offered by the - and + buttons, in document units. */
export const WIDTHS = [0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48];

export const MIN_EXPORT_SIDE = 64;
/** Chrome's limit for one side of a picture. */
export const MAX_EXPORT_SIDE = 16384;
/** "Keep thin lines visible" draws every line at least this wide. */
export const VISIBLE_LINE_PX = 2;
/** An end this close to the centre line lands on it, when drawing with symmetry. */
export const AXIS_SNAP_PX = 12;
/** Keeps a big export within the tablet's memory (4 bytes a pixel). */
export const MAX_EXPORT_PIXELS = 100_000_000;
/** Lines thinner than this in the exported picture look faint. */
export const FAINT_LINE_PX = 1.5;
/** Border around "Just the drawing", as a share of its longer side. */
export const CROP_MARGIN = 0.04;
export const AUTOSAVE_MS = 400;
/** Give up waiting for the browser's database at launch after this long, so the pen always works. */
export const STORAGE_WAIT_MS = 3000;

/** Reference pictures larger than this are scaled down when they are brought in. */
export const MAX_PICTURE_SIDE = 4096;
export const GRID_SIZES = [10, 20, 25, 50, 100, 200];
/** Gap between picked lines and the frame round them. */
export const FRAME_PAD_PX = 14;
/** The frame is never smaller than this, so there is always room to grab the middle. */
export const FRAME_MIN_PX = 120;
export const ROTATE_ARM_PX = 44;
/** Room to take hold of the middle of the frame, or a corner, which the turning handle must leave clear. */
export const FRAME_MIDDLE_PX = 44;
/** Turning clicks into place near every multiple of this. */
export const ROTATE_STEP_DEG = 15;
export const ROTATE_CATCH_DEG = 3;
export const COPY_OFFSET_PX = 28;
