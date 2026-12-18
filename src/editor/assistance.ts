import { EditorState, Prec, type Extension } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { HighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { searchKeymap } from '@codemirror/search';
import { basicSetup, minimalSetup } from 'codemirror';

// History, text selection and search belong to editing, not to the optional assistance.
// Keeping the same history state field installed avoids losing undo on reconfiguration.
export const editingCore = [
  minimalSetup,
  EditorState.allowMultipleSelections.of(true),
  // Tab indents, as in every code editor and the note's own code blocks, instead of
  // leaving the editor; Esc then Tab still moves focus on.
  keymap.of([indentWithTab]),
  keymap.of(searchKeymap),
  // irori's find bar stands in for CodeMirror's panels. Its go-to-line panel would
  // open untranslated and unstyled under the text, so its key opens nothing here,
  // with or without the assistance's own copy of the search keys.
  Prec.highest(keymap.of([{ key: 'Mod-Alt-g', run: () => true }])),
];
const plainHighlight = HighlightStyle.define([]);

export function assistanceExtensions(enabled: boolean, highlight: HighlightStyle): Extension {
  return [
    enabled ? basicSetup : [],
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
