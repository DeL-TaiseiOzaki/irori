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

test('off macOS, Ctrl+C copies a selection and is the interrupt without one', () => {
  assert.equal(terminalClipboardKey(key('c'), true, false), 'copy');
  assert.equal(terminalClipboardKey(key('c'), false, false), undefined);
  assert.equal(terminalClipboardKey(key('C', { shiftKey: true }), false, false), 'copy');
});

test('off macOS, Ctrl+V and Ctrl+Shift+V paste', () => {
  assert.equal(terminalClipboardKey(key('v'), false, false), 'paste');
  assert.equal(terminalClipboardKey(key('V', { shiftKey: true }), true, false), 'paste');
});

test('other keys, Alt and Meta chords and a composition reach the shell', () => {
  for (const other of [
    key('d'),
    key('v', { ctrlKey: false }),
    key('v', { altKey: true }),
    key('c', { metaKey: true }),
    key('v', { isComposing: true }),
  ])
    assert.equal(terminalClipboardKey(other, true, false), undefined);
});

test('a layout without Latin letters is read by the key’s place', () => {
  assert.equal(terminalClipboardKey(key('м', { code: 'KeyV' }), false, false), 'paste');
  assert.equal(terminalClipboardKey(key('с', { code: 'KeyC' }), true, false), 'copy');
  // A Latin layout that puts another letter there follows the letter.
  assert.equal(terminalClipboardKey(key('j', { code: 'KeyC' }), true, false), undefined);
});

test('on macOS the Edit menu owns ⌘C and ⌘V, and Ctrl keeps its meaning to the shell', () => {
  assert.equal(terminalClipboardKey(key('c'), true, true), undefined);
  assert.equal(terminalClipboardKey(key('v'), false, true), undefined);
});
