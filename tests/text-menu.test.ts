import test from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../src/domain/i18n';
import { textMenu, type TextMenuPlace } from '../src/domain/text-menu';

const flags = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true };
const place = (over: Partial<TextMenuPlace>): TextMenuPlace => ({
  isEditable: false,
  selectionText: '',
  misspelledWord: '',
  dictionarySuggestions: [],
  editFlags: flags,
  ...over,
});
const labels = (entries: ReturnType<typeof textMenu>) =>
  entries.map((entry) => (entry === 'separator' ? '—' : entry.label));

test('outside a field, a right click offers Copy for selected words, on a Mac to look them up, and no menu for none', () => {
  const offered = (selectionText: string, mac: boolean) =>
    textMenu(place({ selectionText }), mac).map((entry) =>
      entry === 'separator' ? '—' : [entry.label, entry.action?.do],
    );
  assert.deepEqual(offered('', false), []);
  assert.deepEqual(offered('  ', true), [], 'blank words are none');
  assert.deepEqual(offered('lantern', false), [['コピー', 'copy']]);
  assert.deepEqual(offered('a lantern by the hearth in the old house', true), [
    ['「a lantern by the hearth…」を調べる', 'lookUp'],
    '—',
    ['コピー', 'copy'],
  ]);
});

test('text being written in offers the edit actions its state allows', () => {
  const entries = textMenu(
    place({ isEditable: true, editFlags: { ...flags, canCut: false, canCopy: false } }),
    false,
  );
  assert.deepEqual(labels(entries), ['切り取り', 'コピー', '貼り付け', '—', 'すべて選択']);
  assert.deepEqual(
    entries.map((entry) => entry !== 'separator' && [entry.enabled, entry.action?.do]),
    [[false, 'cut'], [false, 'copy'], [true, 'paste'], false, [true, 'selectAll']],
  );
});

test('a misspelled word offers suggestions and the dictionary before the edit actions', () => {
  setLanguage('en');
  try {
    const entries = textMenu(
      place({
        isEditable: true,
        misspelledWord: 'teh',
        dictionarySuggestions: ['the', 'ten', 'tea', 'tech', 'Ted', 'tel', 'R&D'],
      }),
      false,
    );
    assert.deepEqual(labels(entries), [
      'the',
      'ten',
      'tea',
      'tech',
      'Ted',
      'Add to dictionary',
      '—',
      'Cut',
      'Copy',
      'Paste',
      '—',
      'Select all',
    ]);
    assert.deepEqual(entries[0], {
      label: 'the',
      enabled: true,
      action: { do: 'replace', word: 'the' },
    });
    assert.deepEqual(entries[5], {
      label: 'Add to dictionary',
      enabled: true,
      action: { do: 'learn', word: 'teh' },
    });
    // No suggestion: the menu says so and still learns the word. Off a Mac, an `&` in a
    // suggestion is shown, not taken as an access key.
    const none = textMenu(place({ isEditable: true, misspelledWord: 'qzx' }), false);
    assert.deepEqual(labels(none).slice(0, 2), ['No suggestions', 'Add to dictionary']);
    assert.equal(none[0] !== 'separator' && none[0].enabled, false);
    const amp = textMenu(
      place({ isEditable: true, misspelledWord: 'RnD', dictionarySuggestions: ['R&D'] }),
      false,
    );
    assert.equal(labels(amp)[0], 'R&&D');
    assert.equal(
      amp[0] !== 'separator' && amp[0].action?.do === 'replace' && amp[0].action.word,
      'R&D',
    );
    assert.equal(
      labels(
        textMenu(
          place({ isEditable: true, misspelledWord: 'RnD', dictionarySuggestions: ['R&D'] }),
          true,
        ),
      )[0],
      'R&D',
    );
  } finally {
    setLanguage('ja');
  }
});
