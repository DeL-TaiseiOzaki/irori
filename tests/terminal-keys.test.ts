import test from 'node:test';
import assert from 'node:assert/strict';
import { terminalClipboardKey } from '../src/domain/terminal-keys';

const key = (
  name: string,
  extra: Partial<{
    code: string;
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
    metaKey: boolean;
    isComposing: boolean;
  }> = {},
) => ({
  key: name,
  code: `Key${name.toUpperCase()}`,
  ctrlKey: true,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  isComposing: false,
  ...extra,
});

test('off macOS Ctrl+C copies a selection and otherwise interrupts, Ctrl+V pastes, and every other key reaches the shell', () => {
  const selected = true;
  const mac = true;
  for (const [what, event, selection, onMac, does] of [
    ['Ctrl+C with a selection', key('c'), selected, !mac, 'copy'],
    ['Ctrl+C without one, the interrupt', key('c'), !selected, !mac, undefined],
    ['Ctrl+Shift+C', key('C', { shiftKey: true }), !selected, !mac, 'copy'],
    ['Ctrl+V', key('v'), !selected, !mac, 'paste'],
    ['Ctrl+Shift+V', key('V', { shiftKey: true }), selected, !mac, 'paste'],
    ['another letter', key('d'), selected, !mac, undefined],
    ['V alone', key('v', { ctrlKey: false }), selected, !mac, undefined],
    ['Ctrl+Alt+V', key('v', { altKey: true }), selected, !mac, undefined],
    ['Ctrl+Meta+C', key('c', { metaKey: true }), selected, !mac, undefined],
    ['a composition', key('v', { isComposing: true }), selected, !mac, undefined],
    // A layout without Latin letters is read by the key's place.
    ['Ctrl and the V key, Cyrillic', key('м', { code: 'KeyV' }), !selected, !mac, 'paste'],
    ['Ctrl and the C key, Cyrillic', key('с', { code: 'KeyC' }), selected, !mac, 'copy'],
    // A Latin layout that puts another letter there follows the letter.
    ['Ctrl+J in the place of C', key('j', { code: 'KeyC' }), selected, !mac, undefined],
    // There the Edit menu owns ⌘C and ⌘V, and Ctrl keeps its meaning to the shell.
    ['Ctrl+C on macOS', key('c'), selected, mac, undefined],
    ['Ctrl+V on macOS', key('v'), !selected, mac, undefined],
  ] as const)
    assert.equal(terminalClipboardKey(event, selection, onMac), does, what);
});
