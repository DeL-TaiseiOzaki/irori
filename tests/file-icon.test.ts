import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileIcon } from '../src/app/PageMark';

test('A file’s icon says what kind it is', () => {
  const names = [
    ['page.HTML', 'web'],
    ['photo.jpeg', 'image'],
    ['scores.csv', 'table'],
    ['budget.xlsx', 'table'],
    ['paper.pdf', 'pdf'],
    ['talk.pptx', 'slides'],
    ['train.py', 'codeFile'],
    ['package.json', 'codeFile'],
    ['note.md', 'file'],
    ['memo.txt', 'file'],
    ['LICENSE', 'file'],
  ];
  assert.deepEqual(
    names.map(([name]) => [name, fileIcon(name)]),
    names,
  );
});
