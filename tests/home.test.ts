import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canJoin,
  homeRows,
  sessionToOpen,
  type HomeSession,
  type HomeTask,
} from '../src/domain/home';
import type { RunState } from '../src/domain/run-state';

let clock = 0;
/** A vault agent's conversation, each newer than the one made before it. */
const session = (id: string, more: Partial<HomeSession> = {}): HomeSession => {
  const at = new Date(Date.UTC(2027, 0, 1, 0, clock++)).toISOString();
  return {
    id,
    agent: 'codex',
    model: null,
    title: `Title of ${id}`,
    createdAt: at,
    updatedAt: at,
    linkedNote: null,
    pinned: false,
    archived: false,
    running: false,
    queued: 0,
    scopeId: 'kb',
    vaults: ['kb'],
    ...more,
  };
};
const irori = (id: string, more: Partial<HomeSession> = {}) =>
  session(id, { scopeId: 'you', irori: true, workspace: 'ws', vaults: [], ...more });
const task = (id: string, more: Partial<HomeTask> = {}): HomeTask => ({
  id,
  title: `Task ${id}`,
  named: false,
  lastUse: '2027-01-01T00:00:00.000Z',
  sessions: [],
  scopeId: 'kb',
  ...more,
});
const idle = (): RunState => 'idle';
/** A place's rows in short: a task by its id in brackets, a handed session behind a `>`. */
const short = (rows: ReturnType<typeof homeRows>['list']) =>
  rows.map((row) =>
    [
      ...(row.task ? [`[${row.id}]`] : []),
      ...row.lines.map((line) => (line.handed ? '>' : '') + line.session.id),
    ].join(' '),
  );

test('the home groups sessions by task, the newest first and the pinned before them', () => {
  const sessions = [
    session('first'),
    session('joined', { task: 'first' }),
    session('alone'),
    session('kept', { pinned: true }),
    session('last'),
  ];
  const rows = homeRows({ sessions, tasks: [task('first'), task('nobody')] }, idle);
  assert.deepEqual(short(rows.list), ['kept', 'last', 'alone', '[first] joined first']);
  assert.deepEqual([rows.archive, rows.trash], [[], []]);
  // A task is called by its own name and is as new as its newest session.
  const grouped = rows.list.at(-1)!;
  assert.equal(grouped.title, 'Task first');
  assert.equal(grouped.updatedAt, sessions[1].updatedAt);
});

test('a task is in the archive or the trash only once every session of it is there', () => {
  const trashed = '2027-01-01T00:00:00.000Z';
  const first = session('first');
  const second = session('second', { task: 'first' });
  const rows = (a: Partial<HomeSession>, b: Partial<HomeSession>) => {
    const { list, archive, trash } = homeRows(
      {
        sessions: [
          { ...first, ...a },
          { ...second, ...b },
        ],
        tasks: [task('first')],
      },
      idle,
    );
    return [short(list), short(archive), short(trash)];
  };
  const whole = '[first] second first';
  for (const [name, a, b, expected] of [
    ['one archived', { archived: true }, {}, [['[first] second'], ['first'], []]],
    ['both archived', { archived: true }, { archived: true }, [[], [whole], []]],
    ['one of each', { archived: true }, { trashed }, [[], ['first'], ['second']]],
    ['both in the trash', { trashed }, { trashed }, [[], [], [whole]]],
    // The trash goes before the archive, which it is put back into.
    ['archived, then trashed', { trashed, archived: true }, { trashed }, [[], [], [whole]]],
  ] as const)
    assert.deepEqual(rows(a, b), expected, name);
});

test('a session handed to a vault’s agent is under the one that handed it, wherever that is', () => {
  const from = irori('from');
  const sub = session('sub', { handedBy: 'from', task: undefined });
  // Its work folder is a part of the task that handed it, not a task of the vault.
  const tasks = [task('sub', { partOf: 'from' })];
  const rows = (a: Partial<HomeSession>, b: Partial<HomeSession> = {}, known = tasks) => {
    const { list, archive, trash } = homeRows(
      {
        sessions: [
          { ...from, ...a },
          { ...sub, ...b },
        ],
        tasks: known,
      },
      idle,
    );
    return [short(list), short(archive), short(trash)];
  };
  assert.deepEqual(rows({}), [['from >sub'], [], []]);
  assert.deepEqual(rows({ archived: true }), [[], ['from >sub'], []]);
  assert.deepEqual(rows({}, { archived: true })[0], ['from']);
  assert.deepEqual(rows({}, {}, [...tasks, task('from')]), [['[from] from >sub'], [], []]);
  // With the session that handed it deleted, it is listed by itself, or with what is left.
  const left = (known: HomeTask[], more: HomeSession[] = []) =>
    short(homeRows({ sessions: [sub, ...more], tasks: known }, idle).list);
  assert.deepEqual(left(tasks), ['[sub] sub']);
  const other = irori('other', { task: 'from' });
  assert.deepEqual(left([...tasks, task('from')], [other]), ['[from] other sub']);
});

test('a row shows the state and opens the session that needs the person', () => {
  const states: Record<string, RunState> = { old: 'waiting', new: 'running' };
  const sessions = [session('old'), session('new', { task: 'old' })];
  const [row] = homeRows({ sessions, tasks: [task('old')] }, ({ id }) => states[id]).list;
  assert.equal(row.state, 'waiting');
  assert.equal(sessionToOpen(row).id, 'old');
  states.old = 'failed';
  const [after] = homeRows({ sessions, tasks: [task('old')] }, ({ id }) => states[id]).list;
  assert.equal(after.state, 'failed');
  // Nothing waits for an answer: the newest is the one gone on with.
  assert.equal(sessionToOpen(after).id, 'new');
});

test('a session of no task can be added to a task whose Sandbox is where it works', () => {
  const sessions = [
    session('vault'),
    session('mine', { task: 'begun' }),
    irori('bare'),
    irori('centered', { centerId: 'kb' }),
    irori('far', { centerId: 'ssh' }),
    irori('asking'),
    session('asked', { handedBy: 'asking' }),
  ];
  const { list } = homeRows({ sessions, tasks: [task('begun')] }, idle);
  const fits = (to: HomeTask) =>
    list.flatMap((row) => (canJoin(row, to) ? [row.lines[0].session.id] : [])).sort();
  assert.deepEqual(fits(task('a')), ['centered', 'vault']);
  const yours = { scopeId: 'you', workspace: 'ws' };
  assert.deepEqual(fits(task('b', yours)), ['bare']);
  assert.deepEqual(fits(task('c', { ...yours, centerId: 'ssh' })), ['far']);
  assert.deepEqual(fits(task('d', { ...yours, workspace: 'other' })), []);
  // What a host keeps for the person's device is not its vault's to work in.
  assert.deepEqual(fits(task('e', { hosted: true })), []);
});
