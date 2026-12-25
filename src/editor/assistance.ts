import { EditorState, Prec, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import {
  HighlightStyle,
  LanguageDescription,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { searchKeymap } from '@codemirror/search';
import { basicSetup, minimalSetup } from 'codemirror';

/**
 * The indentation a text already uses, guessed as VS Code does from its first
 * lines: a tab where most indented lines start with one, otherwise the step in
 * spaces seen most often from one line to the next (a one-space step aligns a
 * comment, so it does not count). Undefined when the lines show none.
 */
export function detectIndentUnit(lines: Iterable<string>, limit = 1000): string | undefined {
  let tabs = 0;
  let spaces = 0;
  let previous: number | undefined = 0;
  let read = 0;
  const steps = new Map<number, number>();
  for (const line of lines) {
    if (++read > limit) break;
    if (!line.trim()) continue;
    const indent = /^[ \t]*/.exec(line)![0];
    if (indent.includes('\t')) {
      if (indent.startsWith('\t')) tabs++;
      previous = undefined;
      continue;
    }
    if (indent) spaces++;
    const step = previous === undefined ? 0 : Math.abs(indent.length - previous);
    if (step >= 2 && step <= 8) steps.set(step, (steps.get(step) ?? 0) + 1);
    previous = indent.length;
  }
  if (tabs > spaces) return '\t';
  let unit = 0;
  for (const [step, count] of steps)
    if (count > (steps.get(unit) ?? 0) || (count === steps.get(unit) && step < unit)) unit = step;
  return unit ? ' '.repeat(unit) : undefined;
}

/**
 * New and indented lines take the unit the text already uses, so Enter in a file
 * indented by four spaces does not step two; text that shows none keeps
 * CodeMirror's two spaces.
 */
export const textIndentUnit = indentUnit.compute(
  ['doc'],
  (state) => detectIndentUnit(state.doc.iterLines(1, Math.min(state.doc.lines, 1000) + 1)) ?? '  ',
);

// History, text selection and search belong to editing, not to the optional assistance.
// Keeping the same history state field installed avoids losing undo on reconfiguration.
export const editingCore = [
  minimalSetup,
  EditorState.allowMultipleSelections.of(true),
  // Tab indents, as in every code editor and the note's own code blocks, instead of
  // leaving the editor; Esc then Tab still moves focus on.
  keymap.of([indentWithTab]),
  textIndentUnit,
  keymap.of(searchKeymap),
  // irori's find bar stands in for CodeMirror's panels. Its go-to-line panel would
  // open untranslated and unstyled under the text, so its key opens nothing here,
  // with or without the assistance's own copy of the search keys.
  Prec.highest(keymap.of([{ key: 'Mod-Alt-g', run: () => true }])),
];
const plainHighlight = HighlightStyle.define([]);
/**
 * The current line's band lies over the selection, so it steps aside while text is
 * selected, as in VS Code, and a selection within that line shows.
 */
const bandAsideWhileSelecting = [
  EditorView.editorAttributes.compute(['selection'], (state): Record<string, string> =>
    state.selection.ranges.some((range) => !range.empty) ? { class: 'cm-selecting' } : {},
  ),
  EditorView.baseTheme({ '&.cm-selecting .cm-activeLine': { backgroundColor: 'transparent' } }),
];

export function assistanceExtensions(enabled: boolean, highlight: HighlightStyle): Extension {
  return [
    enabled ? [basicSetup, bandAsideWhileSelecting] : [],
    // An explicit empty highlighter also suppresses minimalSetup's fallback colours.
    Prec.high(syntaxHighlighting(enabled ? highlight : plainHighlight)),
  ];
}

export async function languageForFilename(filename?: string): Promise<Extension> {
  if (!filename || /\.(md|markdown|mdown|mkd)$/i.test(filename))
    return markdown({ codeLanguages: languages });
  const language = LanguageDescription.matchFilename(languages, filename);
  return language ? language.load() : [];
}
