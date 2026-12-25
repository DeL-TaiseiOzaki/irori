import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matching, slashTrigger } from '../src/domain/slash-match';

const entries = [
  { words: ['本文', 'Text', 'ほんぶん'] },
  { words: ['見出し1', 'Heading 1', 'みだし1', 'h1', '#'] },
  { words: ['見出し4', 'Heading 4', 'みだし4', 'h4', '####'], typed: true },
  { words: ['タスク', 'To-do', 'Task list', 'たすく', 'todo', '[]'] },
  { words: ['コールアウト', 'Callout', 'こーるあうと'] },
];
const found = (query: string) => matching(entries, query).map((entry) => entry.words[0]);

test('A block is found by its name, its reading or its Markdown, in either language', () => {
  assert.deepEqual(found(''), ['本文', '見出し1', 'タスク', 'コールアウト']);
  assert.deepEqual(found('見出し'), ['見出し1', '見出し4']);
  assert.deepEqual(found('ミダシ'), ['見出し1', '見出し4']);
  assert.deepEqual(found('h1'), ['見出し1']);
  assert.deepEqual(found('Heading4'), ['見出し4']);
  assert.deepEqual(found('##'), ['見出し4']);
  assert.deepEqual(found('callout'), ['コールアウト']);
  assert.deepEqual(found('todo'), ['タスク']);
  assert.deepEqual(found('[]'), ['タスク']);
  assert.deepEqual(found('list'), ['タスク']);
  assert.deepEqual(found('out'), ['コールアウト']);
  assert.deepEqual(found('ないもの'), []);
});

test('`/` opens the list at a word’s start, not inside an address or a date', () => {
  const query = (line: string) => slashTrigger.exec(line)?.[1];
  assert.equal(query('/'), '');
  assert.equal(query('/見出し'), '見出し');
  assert.equal(query('これは/'), '');
  assert.equal(query('word ／h2'), 'h2');
  for (const line of ['and/or', '2026/12', 'https://', './file', '</', '~/x', '/ x', '/a/b'])
    assert.equal(query(line), undefined, line);
});
