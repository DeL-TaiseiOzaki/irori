import { z } from 'zod';

/**
 * Words of a note its file does not hold, kept on this device with the hash of the
 * version they were written on. `earlier` is the draft set aside before this one.
 */
export interface NoteDraft {
  text: string;
  baseHash: string;
  earlier?: NoteDraft;
}
/** A draft as sent and as stored. */
export const noteDraft: z.ZodType<NoteDraft> = z.lazy(() =>
  z.object({ text: z.string(), baseHash: z.string(), earlier: noteDraft.optional() }),
);

/** The drafts whose words a file with this `text` does not hold; a copy of its own text is none. */
export function unsavedDraft(draft: NoteDraft | undefined, text: string): NoteDraft | undefined {
  if (!draft) return undefined;
  const earlier = unsavedDraft(draft.earlier, text);
  if (draft.text === text) return earlier;
  return { text: draft.text, baseHash: draft.baseHash, ...(earlier && { earlier }) };
}

/**
 * What this device keeps of the note being edited: the editor's words, over the drafts
 * that wait to be restored or discarded (`note.draft`). Words that are the file's again
 * leave only those. `base` is the version the words were written on, which is the
 * note's unless they are a draft restored over another one.
 */
export function keptDraft(
  note: { text: string; hash: string; draft?: NoteDraft },
  words: string,
  base = note.hash,
): NoteDraft | undefined {
  if (words === note.text) return note.draft;
  return { text: words, baseHash: base, ...(note.draft && { earlier: note.draft }) };
}

export function sameDraft(a: NoteDraft | undefined, b: NoteDraft | undefined): boolean {
  if (a === b) return true;
  return (
    !!a && !!b && a.baseHash === b.baseHash && a.text === b.text && sameDraft(a.earlier, b.earlier)
  );
}

export const draftCount = (draft: NoteDraft | undefined): number =>
  draft ? 1 + draftCount(draft.earlier) : 0;
