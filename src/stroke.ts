// Cleaning up raw pen input before a curve is fitted to it.
// `px` is the size of one screen pixel in document units when the stroke was drawn,
// so every limit means the same thing to the hand at any zoom.
import { CORNER_MIN_TURN_DEG, CORNER_WINDOW_PX, HOOK_MAX_PX, HOOK_MIN_STROKE_PX, HOOK_MIN_TURN_DEG } from './constants';
import { type Vec, dist, lerp, sub, turnDeg } from './vec';

/** Points evenly spaced along the stroke, keeping both ends exactly. */
export function resample(points: readonly Vec[], step: number): Vec[] {
  if (points.length === 0) return [];
  let total = 0;
  for (let i = 1; i < points.length; i++) total += dist(points[i - 1], points[i]);
  if (total === 0) return [points[0]];
  const n = Math.max(1, Math.round(total / step));
  const gap = total / n;
  const out: Vec[] = [points[0]];
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const d = dist(a, b);
    while (out.length < n && d > 0 && out.length * gap <= walked + d) {
      out.push(lerp(a, b, (out.length * gap - walked) / d));
    }
    walked += d;
  }
  out.push(points[points.length - 1]);
  return out;
}

/** How many samples to drop from the start of an evenly spaced stroke to remove a landing hook. */
function hookLength(s: readonly Vec[], samplesPerPx: number): number {
  const reach = Math.round(HOOK_MAX_PX * samplesPerPx);
  const near = Math.round(3 * samplesPerPx);
  let cut = 0;
  let sharpest = HOOK_MIN_TURN_DEG;
  for (let i = 1; i <= reach && i + reach < s.length; i++) {
    // The hook as a whole must point away from where the stroke goes next...
    const whole = turnDeg(sub(s[i], s[0]), sub(s[i + reach], s[i]));
    // ...and the turn must be abrupt, so the start of a tight curve is left alone.
    const local = turnDeg(sub(s[i], s[Math.max(0, i - near)]), sub(s[i + near], s[i]));
    const turn = Math.min(whole, local);
    if (turn > sharpest) {
      sharpest = turn;
      cut = i;
    }
  }
  return cut;
}

/** Remove the tiny hooks a pen leaves when it lands and lifts. */
export function trimHooks(points: readonly Vec[], px: number): Vec[] {
  const samplesPerPx = 2;
  const s = resample(points, px / samplesPerPx);
  if (s.length - 1 < HOOK_MIN_STROKE_PX * samplesPerPx) return [...points];
  const start = hookLength(s, samplesPerPx);
  const end = hookLength([...s].reverse(), samplesPerPx);
  if (start === 0 && end === 0) return [...points];
  return s.slice(start, s.length - end);
}

/** Indices of sharp corners in a stroke sampled at one point per screen pixel. */
export function findCorners(s: readonly Vec[]): number[] {
  const w = CORNER_WINDOW_PX;
  const edge = Math.ceil(w / 2);
  const turnOver = (i: number, reach: number): number => {
    const back = Math.min(reach, i);
    const on = Math.min(reach, s.length - 1 - i);
    return turnDeg(sub(s[i], s[i - back]), sub(s[i + on], s[i]));
  };
  const score = s.map((_, i) => {
    if (i < edge || i > s.length - 1 - edge) return 0;
    const wide = turnOver(i, w);
    const tight = turnOver(i, w / 2);
    // On a smooth bend, halving the reach halves the turn. At a corner it hardly changes.
    return wide >= CORNER_MIN_TURN_DEG && tight >= wide * 0.65 ? wide + tight : 0;
  });
  const corners: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (score[i] === 0) continue;
    let peak = true;
    for (let j = Math.max(0, i - w); j <= Math.min(s.length - 1, i + w) && peak; j++) {
      if (score[j] > score[i] || (score[j] === score[i] && j < i)) peak = false;
    }
    if (peak) corners.push(i);
  }
  return corners;
}
