import assert from 'node:assert/strict';
import test from 'node:test';
import { PageTyping, letter } from '../src/host/page-typing';

test('a key reaches a page only when the person brought the keyboard there', () => {
  const typing = new PageTyping();
  // Nothing was pressed: a page that took the keyboard by itself gets no key.
  assert.equal(typing.down('a', false), false);
  assert.equal(typing.up('a'), false);
  // A press, then keys in the page it was on.
  typing.pressed();
  assert.equal(typing.down('a', false), true);
  assert.equal(typing.down('a', false), true);
  assert.equal(typing.up('a'), true);
  // Another page takes the keyboard while the person writes in the first.
  assert.equal(typing.down('b', false), false);
  assert.equal(typing.down('a', false), true);
});

test('one press gives the keyboard to one page', () => {
  const typing = new PageTyping();
  typing.pressed();
  assert.equal(typing.down('a', false), true);
  assert.equal(typing.down('b', false), false);
});

test('a key in the window ends what a press gave the pages', () => {
  const typing = new PageTyping();
  typing.pressed();
  assert.equal(typing.down('a', false), true);
  // The person pressed the window and writes there; the page takes the keyboard back.
  typing.pressed();
  assert.equal(typing.down(undefined, false), true);
  assert.equal(typing.down('a', false), false);
});

test('the window says the person left before a key tells', () => {
  const typing = new PageTyping();
  typing.pressed();
  assert.equal(typing.down('a', false), true);
  // A press on the window, and its word of it: the page has nothing of that press.
  typing.pressed();
  typing.said(undefined, 0);
  assert.equal(typing.down('a', false), false);
});

test('Tab takes the keyboard into a page, and from one page to the next', () => {
  const typing = new PageTyping();
  assert.equal(typing.down(undefined, true), true);
  assert.equal(typing.down('a', false), true);
  assert.equal(typing.down('a', true), true);
  assert.equal(typing.down('b', false), true);
  assert.equal(typing.down('a', false), false);
});

test('a press or Tab allows the next key one move, and no later one', () => {
  const typing = new PageTyping();
  typing.pressed();
  assert.equal(typing.down('a', false), true);
  // Tab inside the page, from one of its fields to the next, and the person writes on.
  assert.equal(typing.down('a', true), true);
  assert.equal(typing.down('a', false), true);
  assert.equal(typing.down('b', false), false);
  // A press inside the page being written in, of which the window says nothing.
  typing.pressed();
  assert.equal(typing.down('a', false), true);
  assert.equal(typing.down('b', false), false);
});

test('an account from before the last press does not undo that press', () => {
  const typing = new PageTyping();
  // The window, busy, says "none" of a press on it; the person has pressed a page since.
  typing.pressed(100);
  typing.pressed(200);
  assert.equal(typing.down('a', false), true);
  typing.said(undefined, 100);
  assert.equal(typing.down('a', false), true);
  // Its account of the later press counts.
  typing.said(undefined, 200);
  assert.equal(typing.down('a', false), false);
  // A press it is not told of (no page is drawn) leaves its accounts standing.
  typing.pressed();
  typing.said('b', 200);
  assert.equal(typing.down('b', false), true);
});

test('a page the window gave the keyboard gets the keys', () => {
  const typing = new PageTyping();
  // A finger, or irori's own doing: the host saw no mouse button.
  typing.said('a', 0);
  assert.equal(typing.down('a', false), true);
  assert.equal(typing.down('b', false), false);
});

test('only a plain letter is written again where the keyboard goes back to', () => {
  const key = { key: 'o', isComposing: false, control: false, alt: false, meta: false };
  assert.equal(letter(key), true);
  assert.equal(letter({ ...key, key: 'O' }), true);
  assert.equal(letter({ ...key, key: ' ' }), true);
  assert.equal(letter({ ...key, key: 'Enter' }), false);
  assert.equal(letter({ ...key, key: 'Process' }), false);
  assert.equal(letter({ ...key, key: 'c', control: true }), false);
  assert.equal(letter({ ...key, key: 'あ' }), false);
  assert.equal(letter({ ...key, isComposing: true }), false);
});
