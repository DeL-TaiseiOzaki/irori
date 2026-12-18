/** A document as ProseMirror keeps it: immutable, so one object always writes the same text. */
interface Doc {
  eq(other: Doc): boolean;
}

/** A note longer than this is taken to be slow to write until one writing shows otherwise. */
const longNote = 16 * 1024;
/** A writing that takes longer than this is felt on a keystroke. */
const felt = 12;

/**
 * The rich editor's note text, written from its document when it is asked for and
 * once for each document. A document that writes the same Markdown as the one
 * opened, as an undo back to it does, is the text as opened, byte for byte, so the
 * file goes back to what it was rather than to its normalized form.
 */
export function markdownWriter<D extends Doc>(
  initial: string,
  restore: (markdown: string) => string,
  now: () => number = () => performance.now(),
) {
  let opened: { doc: D; markdown?: string } | undefined;
  let last: { doc: D; text: string } | undefined;
  let slow = initial.length > longNote;
  return {
    /** The document as opened, before any edit. */
    open(doc: D) {
      opened = { doc };
    },
    /** Whether writing the text takes long enough to be felt on a keystroke. */
    get slow() {
      return slow;
    },
    text(doc: D, serialize: (doc: D) => string) {
      if (last?.doc === doc) return last.text;
      let text = initial;
      if (!opened?.doc.eq(doc)) {
        const started = now();
        const markdown = serialize(doc);
        slow = now() - started > felt;
        if (opened) opened.markdown ??= serialize(opened.doc);
        if (markdown !== opened?.markdown) text = restore(markdown);
      }
      last = { doc, text };
      return text;
    },
  };
}
