/**
 * Move a range slider with pen, finger or mouse alike. The built-in one doesn't respond to every pen, so it is made
 * deaf to pointers in style.css and its track is handled here.
 */
export function bindSlider(track: HTMLElement, on: { slide(value: number): void; done(): void; cancel(): void }): void {
  const input = track.querySelector('input')!;
  const [min, max] = [Number(input.min), Number(input.max)];
  let sliding: number | null = null;
  const slide = (e: PointerEvent): void => {
    const r = track.getBoundingClientRect();
    const thumb = 16;
    const k = Math.max(0, Math.min(1, (e.clientX - r.left - thumb / 2) / (r.width - thumb)));
    on.slide(Math.round(min + k * (max - min)));
  };
  track.addEventListener('pointerdown', (e) => {
    if (sliding !== null) return;
    sliding = e.pointerId;
    track.setPointerCapture(e.pointerId);
    slide(e);
  });
  track.addEventListener('pointermove', (e) => e.pointerId === sliding && slide(e));
  const end = (act: () => void) => (e: PointerEvent) => {
    if (e.pointerId !== sliding) return;
    sliding = null;
    act();
  };
  track.addEventListener('pointerup', (e) => {
    if (e.pointerId === sliding) slide(e); // it may have moved since the last move event
    end(on.done)(e);
  });
  track.addEventListener('pointercancel', end(on.cancel));
  // Keyboard
  input.addEventListener('input', () => on.slide(input.valueAsNumber));
  input.addEventListener('change', on.done);
}
