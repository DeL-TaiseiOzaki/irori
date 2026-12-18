import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortcut } from '../src/app/shortcuts';

test("a shortcut hint is written as the platform's own menus write it", () => {
  assert.equal(shortcut('K', true), '⌘K');
  assert.equal(shortcut('Shift+M', true), '⇧⌘M');
  assert.equal(shortcut(',', true), '⌘,');
  assert.equal(shortcut('K', false), 'Ctrl+K');
  assert.equal(shortcut('Shift+M', false), 'Ctrl+Shift+M');
});
