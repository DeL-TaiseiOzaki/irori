import { useEffect, useRef, useState } from 'react';
import { propertyAt } from '../domain/properties';
import {
  occurrences,
  shownAs,
  sourceMatch,
  type SearchShown,
  type SearchTarget,
} from '../editor/search-navigation';

interface Result {
  query: string;
  from: number;
  to: number;
  /** The property it is in, and which of the words in the value it is; none for a comment. */
  property?: { key: string; words: number; index: number };
}

function resultIn(yaml: string, target: SearchTarget): Result | undefined {
  const source = yaml.replace(/\r\n/g, '\n');
  const match = sourceMatch(source, target);
  if (!match) return undefined;
  const { query } = target;
  const at = propertyAt(source, match.from);
  return {
    ...match,
    query,
    property: at && {
      key: at.key,
      words: occurrences(source.slice(at.from, at.to), query).length,
      index:
        match.from < at.from ? -1 : occurrences(source.slice(at.from, match.from), query).length,
    },
  };
}

type Field = HTMLInputElement | HTMLTextAreaElement;
const isField = (node: Node): node is Field =>
  node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement;

/** The words as a property's value shows them, in its text and its fields, in reading order. */
function wordsIn(node: Node, query: string): { node: Field | Text; from: number }[] {
  if (node instanceof HTMLElement && node.matches('dt, button, select, datalist, [type^="date"]'))
    return [];
  if (node instanceof Text || isField(node))
    return occurrences(node instanceof Text ? node.data : node.value, query).map((from) => ({
      node,
      from,
    }));
  return [...node.childNodes].flatMap((child) => wordsIn(child, query));
}

/** Selects a result's words, or its property's name when the value does not show them as written. */
function select(section: HTMLElement, { query, property, from, to }: Result) {
  let shown: Node | null = section.querySelector(
    property ? `[data-property="${CSS.escape(property.key)}"]` : '.properties-raw',
  );
  if (!shown) return undefined;
  if (property) {
    const found = wordsIn(shown, query);
    const word = found.length === property.words ? found[property.index] : undefined;
    shown = word?.node ?? (shown as Element).querySelector('.properties-key') ?? shown;
    from = word?.from ?? 0;
    to = word ? from + query.length : 0;
  }
  const field = isField(shown) ? shown : undefined;
  const selection = getSelection()!;
  // Text takes no focus: its section does, or the closed search gives it to a field nearby.
  (field ?? section).focus();
  if (field) field.setSelectionRange(from, to);
  else if (to) selection.setBaseAndExtent(shown, from, shown, to);
  else selection.selectAllChildren(shown);
  (shown instanceof Text ? shown.parentElement! : (shown as Element)).scrollIntoView({
    block: 'nearest',
  });
  const { anchorNode, anchorOffset, focusOffset } = selection;
  return {
    shown: shownAs({ from, to }),
    /** Whether it is still what the person sees selected. */
    stays: () =>
      field
        ? document.activeElement === field &&
          field.selectionStart === from &&
          field.selectionEnd === to
        : selection.anchorNode === anchorNode &&
          selection.anchorOffset === anchorOffset &&
          selection.focusOffset === focusOffset,
  };
}

/**
 * Shows a search result that stands in the frontmatter, once it is `ready`: the declaration
 * is read, and with it which field each property has.
 */
export function usePropertyResult(
  yaml: string | undefined,
  target: SearchTarget | undefined,
  ready: boolean,
  onSearchResult?: (shown: SearchShown | undefined) => void,
  onJumpLeft?: () => void,
) {
  const section = useRef<HTMLElement>(null);
  const [result] = useState(() => target && resultIn(yaml ?? '', target));
  const report = useRef({ onSearchResult, onJumpLeft });
  report.current = { onSearchResult, onJumpLeft };
  useEffect(() => {
    if (!target || !ready) return;
    const selection = result && section.current && select(section.current, result);
    report.current.onSearchResult?.(selection?.shown);
    if (!selection) return;
    const events = ['selectionchange', 'focusin', 'focusout'];
    const check = () => {
      if (selection.stays()) return;
      stop();
      report.current.onJumpLeft?.();
    };
    const stop = () => events.forEach((name) => document.removeEventListener(name, check));
    events.forEach((name) => document.addEventListener(name, check));
    return stop;
  }, [ready]);
  return { section, result };
}
