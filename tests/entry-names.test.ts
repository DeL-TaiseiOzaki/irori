import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entryNameError } from '../src/domain/connections';

test('a name is refused when one of the systems a vault may be opened on could not hold it', () => {
  const refused: [reason: RegExp, names: string[]][] = [
    [/入力してください/, ['', '   ']],
    [/前後の空白や末尾のピリオド/, [' a.md', 'a.md ', 'trailing.', '.', '..']],
    [
      /使用できない文字/,
      [...'\\/:*?"<>|\u0000\u001f\u007f'].map((character) => `bad${character}name.md`),
    ],
    [/Windowsで予約/, ['CON', 'nul.md', 'Aux.tar.gz', 'com1', 'COM¹.txt', 'lpt9.md']],
    // 200 bytes of UTF-8, not characters: three bytes for each of these.
    [/200バイト以内/, ['a'.repeat(201), '図'.repeat(67)]],
  ];
  for (const [reason, names] of refused)
    for (const name of names)
      assert.match(entryNameError(name) ?? '', reason, JSON.stringify(name));
  for (const name of [
    '.env',
    'Makefile',
    'data.tar.gz',
    '議事録 2026.md',
    'console.md',
    'com10',
    'a'.repeat(200),
    '図'.repeat(66),
  ])
    assert.equal(entryNameError(name), undefined, JSON.stringify(name));
});
