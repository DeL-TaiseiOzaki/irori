import type { Folds } from './folding';

/** Session-only positions: no document text or device paths are written to storage. */
export interface ReadingPosition {
  anchor: number;
  head: number;
  top: number;
  left: number;
  innerTop: number;
  innerLeft: number;
  folds?: Folds;
}

/** Bound by notes, with separate coordinates for Markdown and its source. */
export class ReadingPositions {
  private notes = new Map<string, Partial<Record<'rich' | 'source', ReadingPosition>>>();
  constructor(private limit = 100) {}

  get(key: string | undefined, mode: 'rich' | 'source') {
    if (!key) return undefined;
    const note = this.notes.get(key);
    if (!note) return undefined;
    this.notes.delete(key);
    this.notes.set(key, note);
    return note[mode] ? { ...note[mode] } : undefined;
  }

  set(key: string | undefined, mode: 'rich' | 'source', position: ReadingPosition) {
    if (!key) return;
    const note = this.notes.get(key) ?? {};
    this.notes.delete(key);
    note[mode] = { ...position };
    this.notes.set(key, note);
    while (this.notes.size > this.limit) this.notes.delete(this.notes.keys().next().value!);
  }
}

export const readingPositions = new ReadingPositions();

/** External edits may have shortened a note since its last visit. */
export function positionOffset(value: number, length: number) {
  return Math.max(0, Math.min(length, Math.trunc(Number.isFinite(value) ? value : 0)));
}
