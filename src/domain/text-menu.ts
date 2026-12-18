import { t } from './i18n';

/**
 * What Chromium reports about a right click on text, as far as the text menu reads it:
 * Electron's context-menu parameters carry these fields.
 */
export interface TextMenuPlace {
  isEditable: boolean;
  selectionText: string;
  misspelledWord: string;
  dictionarySuggestions: string[];
  editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean };
}

export type TextMenuAction =
  | { do: 'replace'; word: string }
  | { do: 'learn'; word: string }
  | { do: 'cut' | 'copy' | 'paste' | 'selectAll' | 'lookUp' };

export type TextMenuEntry =
  { label: string; enabled: boolean; action?: TextMenuAction } | 'separator';

/** The most spelling suggestions the menu offers, as browsers do. */
const suggestionLimit = 5;
/** How much of the selection the Look Up item names. */
const lookUpLength = 24;

/**
 * The platform's usual text menu for a right click that irori's own menus left alone:
 * spelling suggestions for a misspelled word, then Cut, Copy, Paste and Select all in
 * text that is written in, or Copy for text selected elsewhere. Nothing for a click on
 * neither, so the interface around the text shows no menu. On a Mac, selected text
 * can be looked up.
 */
export function textMenu(place: TextMenuPlace, mac: boolean): TextMenuEntry[] {
  // Elsewhere, `&` marks a menu label's access key; `&&` shows one.
  const plain = (text: string) => (mac ? text : text.replaceAll('&', '&&'));
  const selected = place.selectionText.trim();
  const entries: TextMenuEntry[] = [];
  if (place.isEditable && place.misspelledWord) {
    const suggestions = place.dictionarySuggestions.slice(0, suggestionLimit);
    for (const word of suggestions)
      entries.push({ label: plain(word), enabled: true, action: { do: 'replace', word } });
    if (!suggestions.length)
      entries.push({ label: t('候補なし', 'No suggestions'), enabled: false });
    entries.push(
      {
        label: t('辞書に追加', 'Add to dictionary'),
        enabled: true,
        action: { do: 'learn', word: place.misspelledWord },
      },
      'separator',
    );
  }
  if (mac && selected) {
    const named =
      selected.length > lookUpLength ? `${selected.slice(0, lookUpLength).trimEnd()}…` : selected;
    entries.push(
      {
        label: t(`「${named}」を調べる`, `Look up “${named}”`),
        enabled: true,
        action: { do: 'lookUp' },
      },
      'separator',
    );
  }
  const edit = (action: 'cut' | 'copy' | 'paste' | 'selectAll', label: string, enabled: boolean) =>
    entries.push({ label, enabled, action: { do: action } });
  if (place.isEditable) {
    edit('cut', t('切り取り', 'Cut'), place.editFlags.canCut);
    edit('copy', t('コピー', 'Copy'), place.editFlags.canCopy);
    edit('paste', t('貼り付け', 'Paste'), place.editFlags.canPaste);
    entries.push('separator');
    edit('selectAll', t('すべて選択', 'Select all'), place.editFlags.canSelectAll);
  } else if (selected) edit('copy', t('コピー', 'Copy'), place.editFlags.canCopy);
  while (entries.at(-1) === 'separator') entries.pop();
  return entries;
}
