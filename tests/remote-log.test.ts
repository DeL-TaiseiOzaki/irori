// The work log of the vaults on SSH hosts, which is on the person's device (ADR 112
// decision 9): what a host keeps until a device has written it down, and what a device takes.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WorkLog } from '../src/agents/work-log';
import type { RunLogEntry } from '../src/domain/work-log';
import { LogOutbox, type SentLogEntry } from '../src/remote/log-outbox';
import { alive, farHost, farHostOnly, hub, until } from './fixtures/remote-hosts';
import { deviceWith, standIn } from './fixtures/ssh-hosts-stand-in';

async function folder(t: TestContext) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'irori sent log ')));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
const worked = (scopeId: string, at: string, extra: Partial<RunLogEntry> = {}): RunLogEntry => ({
  type: 'run',
  at,
  runId: randomUUID(),
  session: {
    id: randomUUID(),
    title: 'Suppliers',
    agent: 'codex',
    model: null,
    owner: { kind: 'vault', id: scopeId, name: 'KB' },
  },
  request: 'Compare the three suppliers',
  outcome: 'completed',
  changes: [],
  ...extra,
});
const gone = async (place: string) =>
  (await readdir(place).catch(() => [])).filter((name) => name.endsWith('.json')).length === 0;

test('a host keeps each fact until it is taken, and sends a device those of the vaults it asks for, oldest first', async (t) => {
  const place = path.join(await folder(t), 'log-outbox');
  const outbox = new LogOutbox(place);
  const [mine, other] = [randomUUID(), randomUUID()];
  const fact = (scopeId: string, at: string): SentLogEntry => ({
    scopeId,
    task: randomUUID(),
    title: 'Suppliers',
    entry: worked(scopeId, at),
  });
  assert.deepEqual(await outbox.waiting([mine]), []);
  const later = fact(mine, '2027-01-02T00:00:00.000Z');
  const first = fact(mine, '2027-01-01T00:00:00.000Z');
  for (const item of [later, fact(other, '2026-12-31T00:00:00.000Z'), first])
    await outbox.add(item);
  // Another vault host process of the same folder, as after a restart, has them too.
  const again = new LogOutbox(place);
  const waiting = await again.waiting([mine]);
  assert.deepEqual(
    waiting.map(({ id: _, ...item }) => item),
    [first, later],
  );
  await again.taken([waiting[0].id]);
  assert.deepEqual(
    (await again.waiting([mine])).map((item) => item.entry.at),
    [later.entry.at],
  );
  assert.equal((await again.waiting([mine, other])).length, 2);
  // An id is a name in that folder and leads nowhere else.
  await assert.rejects(again.taken(['../../device']));
  // One that cannot be read is set aside, and holds up none of the others.
  await writeFile(path.join(place, `${waiting[0].id}.json`), '{"scopeId":');
  assert.equal((await again.waiting([mine, other])).length, 2);
  // More than is sent at once is sent in parts.
  const long = path.posix.join('contents', 'x'.repeat(4000));
  for (const minute of [1, 2, 3, 4, 5, 6])
    await outbox.add({
      ...fact(mine, `2027-01-03T00:0${minute}:00.000Z`),
      entry: worked(mine, `2027-01-03T00:0${minute}:00.000Z`, {
        sandbox: Array.from({ length: 200 }, () => long),
      }),
    });
  let parts = 0;
  for (let part = await again.waiting([mine]); part.length; part = await again.waiting([mine])) {
    await again.taken(part.map((item) => item.id));
    parts++;
  }
  assert.equal(parts, 2);
});

test('the logs a host kept in its own data are sent as the others are', async (t) => {
  const root = await folder(t);
  const scopeId = randomUUID();
  const old = path.join(root, 'logs');
  const logs = new WorkLog(old);
  const task = randomUUID();
  const at = '2027-01-01T00:00:00.000Z';
  const entry = worked(scopeId, at);
  entry.session.id = task;
  await logs.append(task, entry, 'Suppliers');
  const deleted = {
    type: 'deleted' as const,
    at: '2027-01-08T00:00:00.000Z',
    files: ['draft.md'],
  };
  await logs.append(task, deleted);
  // One the person wrote in: what reads is sent, and the file is kept under another name.
  const damaged = randomUUID();
  await logs.append(damaged, worked(scopeId, '2027-01-02T00:00:00.000Z'));
  await writeFile(
    path.join(old, damaged + '.md'),
    (await readFile(path.join(old, damaged + '.md'), 'utf8')) + '\n## Mine\n\nA note.\n',
  );
  const outbox = new LogOutbox(path.join(root, 'log-outbox'));
  await outbox.adopt(old);
  await outbox.adopt(old);
  assert.deepEqual(
    (await outbox.waiting([scopeId])).map((item) => [item.task, item.title, item.entry.at]),
    [
      [task, 'Suppliers', at],
      [damaged, undefined, '2027-01-02T00:00:00.000Z'],
      [task, 'Suppliers', deleted.at],
    ],
  );
  const left = await readdir(old);
  assert.equal(left.length, 1);
  assert.match(left[0], new RegExp(`^${damaged}\\.damaged-.*\\.md$`));
  await outbox.adopt(path.join(root, 'nowhere'));
});

test('a device takes no fact of a vault that is not that host’s, and lets a host forget only what it wrote down', async (t) => {
  const facts = { owner: [] as unknown[], other: [] as unknown[] };
  const owner = standIn('owner', { waitingLog: () => facts.owner });
  const other = standIn('other', { waitingLog: () => facts.other });
  const taken = (host: typeof owner) => host.calls.filter(([method]) => method === 'takenLog');
  const asked = (host: typeof owner) => host.calls.filter(([method]) => method === 'waitingLog');
  const { remote } = await deviceWith(t, [owner, other]);
  const warn = t.mock.method(console, 'warn', () => {});
  const kept: SentLogEntry[] = [];
  let full = false;
  remote.keepLog = async (fact) => {
    if (full) throw Error('No space left on device');
    kept.push(fact);
  };
  const fact = (scopeId: string, of = scopeId) => ({
    id: `2027-01-01T00-00-00-000Z-${randomUUID()}`,
    scopeId,
    task: randomUUID(),
    entry: worked(of, '2027-01-01T00:00:00.000Z'),
  });
  // A vault of the other host's, and its own vault said to have done another's work.
  for (const wrong of [fact(owner.scopeId), fact(other.scopeId, owner.scopeId), { id: '../x' }]) {
    facts.other = [wrong];
    const before = warn.mock.callCount();
    if (!other.logins.length) await remote.read(other.scopeId, 'a.md');
    else other.emit({ type: 'log' } as never);
    await until(() => warn.mock.callCount() > before);
  }
  assert.deepEqual([kept, taken(other)], [[], []]);
  // What cannot be written down stays with the host, and is asked for the next time.
  full = true;
  const mine = fact(owner.scopeId);
  facts.owner = [mine];
  const before = warn.mock.callCount();
  await remote.read(owner.scopeId, 'a.md');
  await until(() => warn.mock.callCount() > before);
  assert.deepEqual([kept, taken(owner)], [[], []]);
  full = false;
  owner.emit({ type: 'log' } as never);
  // This one goes on naming what it was told to forget: it is not asked without end.
  await until(() => asked(owner).length === 3);
  const { id, ...written } = mine;
  assert.deepEqual(kept[0], written);
  assert.deepEqual(taken(owner)[0], ['takenLog', [id]]);
  assert.deepEqual(asked(owner)[0], ['waitingLog', [owner.scopeId]]);
});

test(
  'what a vault on an SSH host did is in the log on the person’s device, once, whenever the device comes for it (protocol fixture)',
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host, dataDir, events } = await hub(t, far);
    const warn = t.mock.method(console, 'warn', () => {});
    const logs = new WorkLog(path.join(dataDir, 'logs'));
    // The answer that a fact was written down is lost the first time: the host sends it again.
    let lost = 1;
    remote.keepLog = async ({ task, title, entry }) => {
      await logs.append(task, entry, title, true);
      if (lost-- > 0) throw Error('The connection ended');
    };
    // What a run changed is told from Git.
    execFileSync('git', ['init', '-q'], { cwd: far.code });
    const vault = await remote.register(host.id, far.code, 'Code', 'team');
    const id = await remote.agent<string>('createConversation', [vault.scopeId, 'antigravity']);
    const run = async (prompt: string) => {
      const runId = await remote.agent<string>('start', [
        { scopeId: vault.scopeId, agent: 'antigravity', conversationId: id, prompt },
      ]);
      await until(() =>
        events.some(
          (event) =>
            event.type === 'agent' && event.event.runId === runId && event.event.type === 'done',
        ),
      );
    };
    const entries = async () => (await logs.read(id)).entries;
    await run('run: echo draft > "$IRORI_SESSION_WORK/draft.md"');
    await until(() => warn.mock.callCount() > 0);
    const data = path.join(far.home, '.irori-host', 'data');
    const outbox = path.join(data, 'log-outbox');
    assert.equal(await gone(outbox), false);
    await run('run: echo done > done.txt');
    await until(async () => (await entries()).length === 2 && (await gone(outbox)));
    const [first, second] = await entries();
    assert.ok(first.type === 'run' && second.type === 'run');
    assert.deepEqual(first.sandbox, ['draft.md']);
    assert.deepEqual(first.session.owner, { kind: 'vault', id: vault.scopeId, name: 'Code' });
    assert.ok(second.changes.some((change) => change.path === 'done.txt'));
    assert.ok(second.changes.every((change) => change.vault === 'Code'));
    assert.match(await readFile(path.join(logs.folder, id + '.md'), 'utf8'), /^# run: echo draft/);
    assert.deepEqual(await readdir(path.join(data, 'logs')).catch(() => []), []);
    // With no device attached the host goes on to its end; a Sandbox past its time goes as
    // the next one begins, and the device that comes back hears what went with it.
    const pid = Number(await readFile(path.join(data, 'host.pid'), 'utf8'));
    for (const login of far.logins) login.kill('SIGKILL');
    await until(async () => !(await alive(pid)));
    const records = path.join(data, 'session-work');
    for (const name of await readdir(records)) {
      const file = path.join(records, name);
      const record = JSON.parse(await readFile(file, 'utf8'));
      await writeFile(file, JSON.stringify({ ...record, lastUse: 0 }));
    }
    await remote.connect(host.id);
    await until(async () => (await entries()).length === 3 && (await gone(outbox)));
    const last = (await entries()).at(-1)!;
    assert.ok(last.type === 'deleted');
    assert.deepEqual(last.files, ['draft.md']);
    // A vault taken off the list leaves nothing of its work behind on the host.
    await run('run: echo more > more.txt');
    await remote.unregister(vault.scopeId);
    assert.equal((await entries()).length, 4);
    assert.equal(await gone(outbox), true);
  },
);
