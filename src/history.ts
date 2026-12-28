/** Undo and redo over immutable states. */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  constructor(public present: T) {}

  /** Start again from a state, with nothing to undo. */
  reset(present: T): void {
    this.past = [];
    this.future = [];
    this.present = present;
  }
  /** A new undo step. */
  commit(next: T): void {
    this.past.push(this.present);
    this.present = next;
    this.future = [];
  }
  /** Change the present without an undo step (for example, selection). */
  replace(next: T): void {
    this.present = next;
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }
  undo(): void {
    if (!this.canUndo) return;
    this.future.push(this.present);
    this.present = this.past.pop()!;
  }
  redo(): void {
    if (!this.canRedo) return;
    this.past.push(this.present);
    this.present = this.future.pop()!;
  }
}
