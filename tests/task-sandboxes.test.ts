import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  daysLeft,
  endsSoon,
  resultOf,
  sandboxesOf,
  type TaskPlace,
  type TaskSummary,
} from '../src/domain/task';

const task = (id: string, more: Partial<TaskSummary> = {}) =>
  ({ id, title: id, sessions: [], ...more }) as TaskSummary;
const session = (id: string) => ({ id }) as TaskSummary['sessions'][number];
const vault: TaskPlace = { scopeId: 'vault' };
const beside: TaskPlace = { scopeId: 'beside' };
const you: TaskPlace = { scopeId: 'you', workspaceId: 'space' };

test('a conversation has its own Sandbox and the ones it handed over', () => {
  const own = task('own', { sessions: [session('first'), session('second')] });
  const part = task('part', { partOf: 'own', sessions: [session('handed')] });
  const other = task('other', { sessions: [session('elsewhere')] });
  const places = [
    { ...you, tasks: [own] },
    { ...vault, tasks: [part, other] },
    // The same task, as a second place of it lists it.
    { ...vault, tasks: [part] },
  ];
  for (const id of ['first', 'second'])
    assert.deepEqual(sandboxesOf(id, places), {
      own: { ...you, task: own },
      parts: [{ ...vault, task: part }],
    });
  // The handed-over conversation has its Sandbox as its own.
  assert.deepEqual(sandboxesOf('handed', places), { own: { ...vault, task: part }, parts: [] });
  assert.deepEqual(sandboxesOf('elsewhere', places).own?.task, other);
  assert.deepEqual(sandboxesOf('unknown', places), { parts: [] });
  // One opened beside another is in no list yet.
  assert.deepEqual(sandboxesOf('unknown', places, 'other').own?.task, other);
  assert.deepEqual(sandboxesOf('first', places, 'other').own?.task, own);
});

test('a conversation without a Sandbox of its own still shows what it handed over', () => {
  const parts = [task('a', { partOf: 'asking' }), task('b', { partOf: 'asking' })];
  assert.deepEqual(
    sandboxesOf('asking', [
      { ...you, tasks: [] },
      { ...vault, tasks: [parts[0]] },
      { ...beside, tasks: [parts[1]] },
    ]),
    {
      parts: [
        { ...vault, task: parts[0] },
        { ...beside, task: parts[1] },
      ],
    },
  );
});

test('what was last said of a file is what becomes of it', () => {
  const to = (path: string) => ({ scopeId: 'vault', path });
  const results = [
    { file: 'chart.png', to: to('contents/a.png') },
    { file: 'table.csv', to: to('contents/table.csv') },
    { file: 'chart.png', to: to('contents/b.png') },
  ];
  assert.equal(resultOf({ results }, 'chart.png')?.to?.path, 'contents/b.png');
  assert.equal(resultOf({ results }, 'notes.md'), undefined);
  assert.equal(resultOf({}, 'chart.png'), undefined);
});

test('the days left count a day that has begun, and the last one is the day itself', () => {
  const now = Date.parse('2027-01-02T12:00:00.000Z');
  const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
  assert.deepEqual(
    [7 * 24, 25, 24, 1, 0, -5].map((hours) => daysLeft(at(hours), now)),
    [7, 2, 1, 1, 0, 0],
  );
  assert.equal(endsSoon({ deletesAt: at(50), remindsAt: at(2) }, now), false);
  assert.equal(endsSoon({ deletesAt: at(47), remindsAt: at(-1) }, now), true);
});
