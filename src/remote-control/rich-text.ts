export interface ReplyPart {
  /** A fenced code block, or else a paragraph. */
  code: boolean;
  text: string;
}

/**
 * An agent's reply as paragraphs and fenced code blocks, in order. The blank lines
 * that set a fence apart in Markdown are left to the paragraphs' margins, and a
 * paragraph with nothing in it is dropped.
 */
export function replyParts(text: string): ReplyPart[] {
  return text.split(/^```[^\n]*\n?/m).flatMap((part, index): ReplyPart[] => {
    if (index % 2) return [{ code: true, text: part.replace(/\n$/, '') }];
    const words = part.replace(/^\n+|\n+$/g, '');
    return words.trim() ? [{ code: false, text: words }] : [];
  });
}
