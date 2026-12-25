/**
 * Callouts, `> [!note]`, as GitHub and Obsidian write them. A callout has one of
 * GitHub's five kinds, which give it its icon and colour; Obsidian's other names
 * are shown as the nearest of them, and any other as a note.
 */
export const calloutKinds = ['note', 'tip', 'important', 'warning', 'caution'] as const;
export type CalloutKind = (typeof calloutKinds)[number];

const others: Record<CalloutKind, string> = {
  note: 'info abstract summary tldr todo example quote cite',
  tip: 'hint success check done',
  important: 'question help faq',
  warning: 'attention',
  caution: 'danger error bug failure fail missing',
};
const kinds = new Map<string, CalloutKind>(
  calloutKinds.flatMap((kind) => [kind, ...others[kind].split(' ')].map((name) => [name, kind])),
);

export const calloutKind = (name: string): CalloutKind => kinds.get(name.toLowerCase()) ?? 'note';

/** What opens a callout at a quote's start, `[!tip]-`: its name, and how it folds. */
export const calloutMarker = /^\[!([\w-]+)\]([+-]?)/;

/** A marker of another kind, written as the one it replaces was: its case and its fold. */
export function markerOfKind(marker: string, kind: CalloutKind) {
  const [, name, fold] = calloutMarker.exec(marker)!;
  const upper = name === name.toUpperCase();
  return `[!${upper ? kind.toUpperCase() : kind}]${fold}`;
}
