import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  WorkLog,
  listedFiles,
  loggedFileLimit,
  loggedName,
  loggedRequest,
  loggedRequestLimit,
  logsFolder,
  type RunLogLine,
} from '../src/agents/work-log';

async function folder(t: TestContext) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'irori work log ')));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
const run = (extra: Partial<RunLogLine> = {}): RunLogLine => ({
  type: 'run',
  at: '2027-01-01T00:00:00.000Z',
  runId: randomUUID(),
  session: {
    id: randomUUID(),
    title: 'Suppliers',
    agent: 'codex',
    model: null,
    owner: { kind: 'vault', id: randomUUID(), name: 'KB' },
  },
  request: 'Compare the three suppliers',
  outcome: 'completed',
  changes: [],
  ...extra,
});

test('the logs are one folder beside the irori agent’s and the conversations', () => {
  assert.equal(
    logsFolder(path.join('/home/person', 'irori', 'you')),
    path.join('/home/person', 'irori', 'logs'),
  );
});

test('a task’s log is one file of lines, added to and never rewritten', async (t) => {
  const root = await folder(t);
  const log = new WorkLog(path.join(root, 'logs'));
  const task = randomUUID();
  // Nothing is made until there is something to say.
  assert.deepEqual(await log.read(task), { lines: [], damaged: 0 });
  await assert.rejects(stat(log.folder), { code: 'ENOENT' });
  const first = run({
    changes: [{ scopeId: randomUUID(), vault: 'KB', path: 'contents/suppliers.md', kind: 'added' }],
    sandbox: ['draft.md', 'data/prices.csv'],
  });
  const second = run({ origin: 'hand-off', outcome: 'failed', more: { sandbox: 3 } });
  await log.append(task, first);
  await log.append(task.toUpperCase(), second);
  await log.append(task, { type: 'deleted', at: '2027-01-08T00:00:00.000Z', files: ['draft.md'] });
  const file = path.join(log.folder, task + '.jsonl');
  const text = await readFile(file, 'utf8');
  assert.equal(text.split('\n').length, 4);
  assert.deepEqual(JSON.parse(text.split('\n')[0]), first);
  const { lines, damaged } = await new WorkLog(log.folder).read(task);
  assert.equal(damaged, 0);
  assert.deepEqual(lines.slice(0, 2), [first, second]);
  assert.equal(lines[2].type, 'deleted');
  // Another task's log is another file.
  assert.deepEqual(await log.read(randomUUID()), { lines: [], damaged: 0 });
  // A line that cannot be read is passed over, and the rest is still there.
  await appendFile(file, '{"type":"run","at":\n{"type":"unknown"}\n');
  await log.append(task, run({ request: 'After the damage' }));
  const after = await log.read(task);
  assert.equal(after.damaged, 2);
  assert.equal(after.lines.length, 4);
  assert.equal((after.lines[3] as RunLogLine).request, 'After the damage');
  // Only what a line may hold is written, and only under an id.
  assert.throws(() => log.append(task, { ...run(), outcome: 'done' } as never));
  assert.throws(() => log.append('../x', run()));
  assert.throws(() => log.read('../x'));
  assert.equal((await readFile(file, 'utf8')).split('\n').length, 7);
});

test('a link where a log goes is refused', { skip: process.platform === 'win32' }, async (t) => {
  const root = await folder(t);
  const log = new WorkLog(path.join(root, 'logs'));
  const task = randomUUID();
  await mkdir(log.folder);
  const elsewhere = path.join(root, 'elsewhere.txt');
  await writeFile(elsewhere, 'mine\n');
  await symlink(elsewhere, path.join(log.folder, task + '.jsonl'));
  await assert.rejects(log.append(task, run()), /regular file/);
  assert.equal(await readFile(elsewhere, 'utf8'), 'mine\n');
});

test('a long request is kept to its beginning, with its length', () => {
  assert.deepEqual(loggedRequest('  Compare them \n'), { request: 'Compare them' });
  const long = '語'.repeat(loggedRequestLimit + 5);
  const kept = loggedRequest(long);
  assert.equal([...kept.request].length, loggedRequestLimit);
  assert.equal(kept.requestLength, loggedRequestLimit + 5);
});

test('a line takes a request and a name with characters outside the basic plane', async (t) => {
  const root = await folder(t);
  const log = new WorkLog(path.join(root, 'logs'));
  const task = randomUUID();
  // One such character where the cut falls, and one before it: a line counts each as two.
  for (const request of [
    'a'.repeat(loggedRequestLimit - 1) + '𠮷' + 'more',
    '😀' + 'a'.repeat(loggedRequestLimit),
    '😀'.repeat(loggedRequestLimit),
  ]) {
    const kept = loggedRequest(request);
    assert.ok(kept.request.length <= loggedRequestLimit);
    assert.equal(kept.requestLength, request.length);
    // Whole characters only, and the request's own beginning.
    assert.ok(request.startsWith(kept.request));
    assert.ok(!/[\ud800-\udbff]$/.test(kept.request));
    const line = run();
    await log.append(task, {
      ...line,
      ...kept,
      session: { ...line.session, title: loggedName('😀'.repeat(150)) },
    });
  }
  const { lines, damaged } = await log.read(task);
  assert.deepEqual([lines.length, damaged], [3, 0]);
  assert.equal(loggedName('😀'.repeat(150)), '😀'.repeat(100));
});

test('a Sandbox’s files are named by their paths inside it, up to a limit', async (t) => {
  const root = await folder(t);
  await mkdir(path.join(root, 'data', 'raw'), { recursive: true });
  await mkdir(path.join(root, '.claude'));
  await writeFile(path.join(root, '.gitignore'), '*\n');
  await writeFile(path.join(root, '.claude', 'settings.json'), '{}');
  await writeFile(path.join(root, 'draft.md'), 'x');
  await writeFile(path.join(root, 'data', 'prices.csv'), 'x');
  await writeFile(path.join(root, 'data', '.hidden'), 'x');
  await writeFile(path.join(root, 'data', 'raw', 'a.json'), 'x');
  if (process.platform !== 'win32') await symlink(root, path.join(root, 'data', 'loop'));
  const listed = await listedFiles(root);
  assert.deepEqual(
    listed.files.filter((name) => name !== 'data/loop'),
    ['data/.hidden', 'data/prices.csv', 'data/raw/a.json', 'draft.md'],
  );
  assert.equal(listed.more, undefined);
  // Past the limit the rest is counted, not named.
  const few = await listedFiles(root, 2);
  assert.equal(few.files.length, 2);
  assert.equal(few.more, listed.files.length - 2);
  assert.deepEqual(await listedFiles(path.join(root, 'missing')), { files: [] });
  assert.equal(loggedFileLimit, 200);
});
