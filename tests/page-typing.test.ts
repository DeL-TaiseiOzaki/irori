import assert from 'node:assert/strict';
import test from 'node:test';
import { PageTyping, letter, pageWait } from '../src/host/page-typing';

test('a key reaches a page only when the window said the person put the keyboard there, and no page after a press until it says where', () => {
  const typing = new PageTyping();
  // Nothing was said: a page that took the keyboard by itself gets no key.
  assert.equal(typing.down('a', 0), 'refused');
  assert.equal(typing.up('a'), false);
  // A press alone names no page: the page first to take the keyboard after it is not thereby
  // the one the person pressed.
  typing.pressed(100);
  assert.equal(typing.down('a', 0), 'refused');
  // The window says where the press landed.
  typing.said('a', 100);
  assert.equal(typing.down('a', 0), 'through');
  assert.equal(typing.down('a', 0), 'through');
  assert.equal(typing.up('a'), true);
  // Another page takes the keyboard while the person writes in the first.
  assert.equal(typing.down('b', 0), 'refused');
  assert.equal(typing.down('a', 0), 'through');
  // The person pressed the other page; the first takes the keyboard back before the window
  // has said anything.
  typing.pressed(200);
  assert.equal(typing.down('a', 0), 'refused');
  typing.said('b', 200);
  assert.equal(typing.down('a', 0), 'refused');
  assert.equal(typing.down('b', 0), 'through');
});

test('a key in the window ends what the pages had', () => {
  const typing = new PageTyping();
  typing.said('a', 0);
  assert.equal(typing.down('a', 0), 'through');
  // The person writes in the window; the page takes the keyboard back.
  assert.equal(typing.down(undefined, 0), 'through');
  assert.equal(typing.down('a', 0), 'refused');
  // Tab is a key like another: where it leads, the window says.
  assert.equal(typing.down(undefined, 0), 'through');
  assert.equal(typing.down('b', 0), 'refused');
  typing.said('b', 0);
  assert.equal(typing.down('b', 0), 'through');
});

test('an account from before the last press does not undo that press', () => {
  const typing = new PageTyping();
  // The window, busy, says where an earlier press landed; the person has pressed since.
  typing.pressed(100);
  typing.pressed(200);
  typing.said('a', 100);
  assert.equal(typing.down('a', 0), 'refused');
  // Its account of the later press counts.
  typing.said('b', 200);
  assert.equal(typing.down('b', 0), 'through');
  // A press it is not told of (no page is drawn) leaves its later accounts standing.
  typing.pressed();
  typing.said('b', 200);
  assert.equal(typing.down('b', 0), 'through');
});

test('what is written after pressing a page waits for it to take the keyboard', () => {
  const typing = new PageTyping();
  // A press bound for a frame inside the window: the page is busy with it, and the keyboard
  // is still where the person wrote before.
  typing.pressed(1000, true);
  assert.equal(typing.down(undefined, 1001), 'held');
  typing.hold('h', 'h');
  typing.said('a', 1000);
  assert.equal(typing.down(undefined, 1300), 'held');
  typing.hold('i', 'i');
  typing.hold('x', 'x');
  // The key that takes a letter back takes it back; one that writes nothing leaves them.
  typing.hold('Backspace', null);
  typing.hold('Shift', null);
  assert.deepEqual(typing.held, ['h', 'i']);
  // Not yet: the keyboard is in the window still.
  assert.equal(typing.settle(undefined, 1400), undefined);
  // The page has it: the letters are its, and the next key goes straight there.
  assert.equal(typing.settle('a', 1800), 'page');
  assert.equal(typing.down('a', 1801), 'through');
  // Back in the window later, nothing waits.
  assert.equal(typing.down(undefined, 1900), 'through');
});

test('the wait for a pressed page ends in the window when the page does not take the keyboard, and a shortcut never waits', () => {
  const ends: [string, number, (typing: PageTyping) => void][] = [
    ['the press was on no page', 1002, (typing) => typing.said(undefined, 1000)],
    [
      'the page had the press and left the keyboard where it was',
      1011,
      (typing) => {
        typing.said('a', 1000);
        assert.equal(typing.down(undefined, 1010), 'held');
        typing.said('a', 1000, false);
      },
    ],
    [
      'the page stays busy: no longer than the limit',
      1000 + pageWait,
      (typing) => {
        typing.said('a', 1000);
        assert.equal(typing.settle(undefined, 1000 + pageWait - 1), undefined);
      },
    ],
    [
      'a shortcut',
      1003,
      (typing) => assert.equal(typing.down(undefined, 1002, true), 'through', 'a shortcut'),
    ],
  ];
  for (const [name, at, end] of ends) {
    const typing = new PageTyping();
    typing.pressed(1000, true);
    assert.equal(typing.down(undefined, 1001), 'held', name);
    end(typing);
    assert.equal(typing.settle(undefined, at), 'window', name);
    assert.equal(typing.down(undefined, at), 'through', name);
  }
  // Another page that takes the keyboard meanwhile has nothing by it, and ends nothing.
  const typing = new PageTyping();
  typing.pressed(1000, true);
  typing.said('a', 1000);
  assert.equal(typing.down('b', 1001), 'refused');
  assert.equal(typing.settle('b', 1002), undefined);
  // A press in the window itself, or one the window is not told of (no page is drawn), ends
  // the wait of the press before it and starts none.
  typing.pressed(1100, false);
  assert.equal(typing.down(undefined, 1101), 'through');
  typing.pressed(1200, true);
  typing.pressed();
  assert.equal(typing.down(undefined, 1201), 'through');
});

test("letters held back are the window's to have again, unless a page has the keyboard after all", () => {
  const typing = new PageTyping();
  typing.letters.push('a', 'b');
  // Back in the window: they stay, for the host to write there.
  typing.said(undefined, 0);
  assert.deepEqual(typing.letters, ['a', 'b']);
  // The window gave a page the keyboard, and writes them there itself.
  typing.said('a', 0);
  assert.deepEqual(typing.letters, []);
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
