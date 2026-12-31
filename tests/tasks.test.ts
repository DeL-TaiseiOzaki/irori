import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AgentService } from '../src/agents/service';
import type { RemoteVaults } from '../src/agents/remote-vaults';
import type { WorkFile } from '../src/agents/work-snapshot';
import { YourAiService } from '../src/host/you';
import { SessionWork, sandboxUsed } from '../src/agents/session-work';
import { TaskStore } from '../src/agents/tasks';
import { WorkLog } from '../src/agents/work-log';
import { hostArguments } from '../src/domain/host-requests';
import type { AgentEvent, StartRun } from '../src/domain/types';
import { FileService } from '../src/host/files';
import { WorkFolders } from '../src/host/work-folders';
import { forwardedAgent, hostArity } from '../src/remote/protocol';
import * as prompts from '../prompts';

const week = 7 * 24 * 60 * 60 * 1000;
const fixtureOptions = {
  skip: process.platform === 'win32' && 'POSIX executable fixture',
  timeout: 60000,
};

async function folder(t: TestContext, name: string) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), name)));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('a task is named once, from the request it began with, until the person names it', async (t) => {
  const data = await folder(t, 'irori task records ');
  const tasks = new TaskStore(data, () => '2027-01-01T00:00:00.000Z');
  const id = randomUUID();
  assert.equal(await tasks.get(id), undefined);
  const begun = await tasks.begin(id, '  Compare the three\n  suppliers ');
  assert.equal(begun.made, true);
  assert.deepEqual(begun.record, {
    schemaVersion: 1,
    id,
    title: 'Compare the three suppliers',
    titleSource: 'request',
    createdAt: '2027-01-01T00:00:00.000Z',
  });
  // A later request of the task does not name it again.
  const again = await tasks.begin(id, 'Now draw a chart');
  assert.equal(again.made, false);
  assert.equal(again.record.title, 'Compare the three suppliers');
  assert.equal((await tasks.rename(id, 'Suppliers')).titleSource, 'person');
  assert.equal((await tasks.begin(id, 'Another')).record.title, 'Suppliers');
  assert.equal((await tasks.get(id))?.createdAt, '2027-01-01T00:00:00.000Z');
  // The same record after a restart, whatever case the id is asked in.
  assert.equal((await new TaskStore(data).get(id.toUpperCase()))?.title, 'Suppliers');
  await assert.rejects(tasks.rename(id, '   '), /needs a name/);
  // A request with no words still names the task something.
  const blank = randomUUID();
  assert.match((await tasks.begin(blank, ' ')).record.title, /Untitled task|無題のタスク/);
  // A record that cannot be read is no record, and is written anew.
  await writeFile(path.join(data, 'tasks', id + '.json'), '{"schemaVersion":1,"id":');
  assert.equal(await tasks.get(id), undefined);
  assert.equal((await tasks.begin(id, 'Suppliers again')).made, true);
  await tasks.remove(id);
  await tasks.remove(id);
  assert.equal(await tasks.get(id), undefined);
  assert.deepEqual(await readdir(path.join(data, 'tasks')), [blank + '.json']);
  await assert.rejects(tasks.get('../x'));
});

test('a work folder is one task’s: its sessions share it, and it is used once it holds a file', async (t) => {
  const root = await folder(t, 'irori task work ');
  const data = path.join(root, 'data');
  const base = path.join(root, 'work');
  const other = path.join(root, 'other work');
  for (const made of [data, base, other]) await mkdir(made);
  let now = Date.now();
  const work = new SessionWork(data, () => now);
  const task = randomUUID();
  const alone = randomUUID();
  const first = await work.acquire(base, task);
  assert.equal(first.id, task);
  // What irori and a CLI keep there by themselves does not make it used.
  assert.equal(await sandboxUsed(first.path), false);
  await mkdir(path.join(first.path, '.claude'));
  assert.equal(await sandboxUsed(first.path), false);
  assert.equal(await sandboxUsed(path.join(base, 'nowhere')), false);
  // A second session of the task holds the same folder, and sees what the first left.
  const second = await work.acquire(base, task.toUpperCase());
  assert.equal(second.path, first.path);
  await writeFile(path.join(first.path, 'draft.md'), 'draft');
  assert.equal(await sandboxUsed(second.path), true);
  assert.equal(await readFile(path.join(second.path, 'draft.md'), 'utf8'), 'draft');
  const single = await work.acquire(base, alone);
  const elsewhere = await work.acquire(other, alone);
  assert.deepEqual((await work.under(base)).map((item) => item.id).sort(), [task, alone].sort());
  assert.deepEqual(await work.under(path.join(root, 'missing')), []);
  assert.deepEqual((await work.find(alone)).map((item) => item.base).sort(), [base, other].sort());
  assert.deepEqual(await work.find(randomUUID()), []);
  const kept = (await work.under(base)).find((item) => item.id === task)!;
  assert.equal(kept.path, first.path);
  assert.equal(kept.lastUse, now);
  // The folder is in use while any session of the task runs, and its time starts with the last.
  await first.release();
  now += week;
  assert.deepEqual(await work.cleanup(), []);
  await single.release();
  await elsewhere.release();
  await second.release();
  assert.equal((await work.find(task))[0].lastUse, now);
  now += week - 1;
  assert.deepEqual(await work.cleanup(), []);
  now += 1;
  // What went is named, so that its task can go with it.
  assert.deepEqual((await work.cleanup()).sort(), [task, alone, alone].sort());
  assert.deepEqual(await work.under(base), []);
  await assert.rejects(stat(first.path), { code: 'ENOENT' });
  // A folder replaced at the same name is not listed as the task's.
  const replaced = await work.acquire(base, task);
  await replaced.release();
  await rm(replaced.path, { recursive: true });
  await mkdir(replaced.path);
  assert.deepEqual(await work.under(base), []);
});

test('a folder is used once it holds a file, wherever in it', async (t) => {
  const root = await folder(t, 'irori task use ');
  assert.equal(await sandboxUsed(root), false);
  // Folders alone are no work: a host makes one for a copy before anything is in it.
  await mkdir(path.join(root, 'center', 'deep'), { recursive: true });
  await mkdir(path.join(root, 'incoming'));
  assert.equal(await sandboxUsed(root), false);
  await writeFile(path.join(root, '.gitignore'), '*\n');
  await mkdir(path.join(root, '.claude'));
  await writeFile(path.join(root, '.claude', 'settings.local.json'), '{}');
  assert.equal(await sandboxUsed(root), false);
  await writeFile(path.join(root, 'center', 'deep', '.env'), 'x');
  assert.equal(await sandboxUsed(root), true);
  await rm(path.join(root, 'center'), { recursive: true });
  assert.equal(await sandboxUsed(root), false);
  // More folders than are looked into count as use.
  await mkdir(path.join(root, 'a', 'b', 'c'), { recursive: true });
  assert.equal(await sandboxUsed(root, 2), true);
  assert.equal(await sandboxUsed(root), false);
});

test('each session keeps the folder for its own result, and a host’s copy is marked', async (t) => {
  const root = await folder(t, 'irori task holds ');
  const data = path.join(root, 'data');
  const base = path.join(root, 'work');
  for (const made of [data, base]) await mkdir(made);
  let now = Date.now();
  const work = new SessionWork(data, () => now);
  const task = randomUUID();
  const joined = randomUUID();
  const first = await work.acquire(base, task, { holder: task });
  const second = await work.acquire(base, task, { holder: joined });
  assert.equal(first.protected, false);
  // One session's unsaved result keeps the folder, whatever the other reports.
  await first.protect();
  assert.equal(second.protected, true);
  await second.protect();
  await second.unprotect();
  assert.equal(first.protected, true);
  assert.equal(second.protected, true);
  await first.release();
  await second.release();
  now += 2 * week;
  assert.deepEqual(await work.cleanup(), []);
  const again = await work.acquire(base, task, { holder: joined });
  await again.unprotect();
  assert.equal(again.protected, true);
  await again.release();
  const own = await work.acquire(base, task);
  assert.equal(own.protected, true);
  await own.unprotect();
  assert.equal(own.protected, false);
  await own.release();
  // An empty folder keeps nothing for anyone: every hold ends, a session's that is gone too.
  const gone = await work.acquire(base, task, { holder: randomUUID() });
  await gone.protect();
  await gone.release();
  const last = await work.acquire(base, task, { holder: joined });
  await last.unprotect();
  assert.equal(last.protected, true);
  await last.unprotect(true);
  assert.equal(last.protected, false);
  await last.release();
  // A record from before sessions were named is held by its one conversation.
  const records = path.join(data, 'session-work');
  const [name] = await readdir(records);
  const record = JSON.parse(await readFile(path.join(records, name), 'utf8'));
  assert.equal(record.protected, false);
  assert.equal(record.holders, undefined);
  await writeFile(path.join(records, name), JSON.stringify({ ...record, protected: true }));
  const other = await work.acquire(base, task, { holder: joined });
  assert.equal(other.protected, true);
  await other.unprotect();
  assert.equal(other.protected, true);
  await other.release();
  const legacy = await work.acquire(base, task);
  await legacy.unprotect();
  assert.equal(legacy.protected, false);
  await legacy.release();
  // A host's copy for the person's device says so, from then on.
  assert.equal((await work.under(base))[0].hosted, undefined);
  await (await work.acquire(base, task, { hosted: true })).release();
  await (await work.acquire(base, task)).release();
  assert.equal((await work.under(base))[0].hosted, true);
  // A folder on a drive that is away is still recorded, and is not listed.
  assert.equal(await work.recorded(task), true);
  assert.equal(await work.recorded(randomUUID()), false);
  await rm(path.join(base, '.irori-sessions'), { recursive: true });
  assert.deepEqual(await work.find(task), []);
  assert.equal(await work.recorded(task), true);
});

test('the window asks for tasks by ids, and a vault host answers for its vaults', () => {
  const id = randomUUID();
  const other = randomUUID();
  assert.equal(hostArguments.agentTasks.safeParse([id]).success, true);
  assert.equal(hostArguments.agentTasks.safeParse([id, other]).success, true);
  assert.equal(hostArguments.agentTasks.safeParse(['../x']).success, false);
  assert.equal(hostArguments.createTaskConversation.safeParse([id, 'codex', other]).success, true);
  assert.equal(hostArguments.createTaskConversation.safeParse([id, 'codex']).success, false);
  assert.equal(
    hostArguments.createTaskConversation.safeParse([id, 'codex', 'task', other]).success,
    false,
  );
  assert.equal(hostArguments.renameTask.safeParse([id, other, 'Suppliers']).success, true);
  assert.equal(hostArguments.renameTask.safeParse([id, 'x', 'Suppliers']).success, false);
  // A workspace is the irori agent's alone: a vault host is not sent it.
  for (const [method, taken] of [
    ['agentTasks', 1],
    ['createTaskConversation', 3],
    ['renameTask', 3],
  ] as const) {
    assert.ok(forwardedAgent.includes(method));
    assert.equal(hostArity[method], taken);
  }
});

test('an agent is told when other sessions of its task work in its folder', () => {
  const alone = prompts.workFolder('/work/x');
  const shared = prompts.workFolder('/work/x', true);
  assert.doesNotMatch(alone, /Other sessions of the same task/);
  assert.match(shared, /Other sessions of the same task work in this folder too/);
  assert.match(shared, /Deliverables and their dependencies belong outside work/);
  assert.doesNotMatch(prompts.sessionWork('/work/x'), /Other sessions of the same task/);
  assert.match(prompts.sessionWork('/work/x', undefined, true), /Other sessions of the same task/);
});

/** A device with one vault, whose agent is the Codex stand-in: `run: <command>` runs in a shell. */
async function desk(t: TestContext) {
  const base = await folder(t, 'irori tasks ');
  const bin = path.join(base, 'bin');
  await mkdir(bin);
  await writeFile(
    path.join(bin, 'codex'),
    `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('codex'));\n`,
    { mode: 0o700 },
  );
  const previous = process.env.PATH;
  process.env.PATH = bin + path.delimiter + previous;
  t.after(() => {
    process.env.PATH = previous;
  });
  const data = path.join(base, 'device');
  const files = new FileService(data);
  await files.init();
  const vault = async (name: string) => {
    const root = path.join(base, name);
    await mkdir(root);
    return files.register(root, name, 'personal');
  };
  const space = await vault('KB');
  const work = new WorkFolders(files);
  // The irori agent, whose folder is beside the conversations in the person's home.
  const home = path.join(base, 'home');
  await mkdir(home);
  const yours = new YourAiService(data, home);
  const you = await yours.create();
  const events: AgentEvent[] = [];
  const changed: string[] = [];
  let done: (() => void) | undefined;
  const serve = () => {
    const service = new AgentService(
      files,
      (event) => {
        events.push(event);
        if (event.type === 'done') done?.();
      },
      undefined,
      undefined,
      yours,
    );
    service.workspaceContains = async () => true;
    service.workFolder = (scopeId) => work.prepare(scopeId);
    service.workPlace = async (scopeId) => (await work.folder(scopeId)).path;
    service.tasksChanged = (scopeId) => changed.push(scopeId);
    t.after(() => service.cancel());
    return service;
  };
  const service = serve();
  /** One run of a conversation of the vault's agent, to its end. */
  async function run(conversationId: string, prompt: string, input: Partial<StartRun> = {}) {
    const from = events.length;
    const completed = new Promise<void>((resolve) => {
      done = resolve;
    });
    service.start({ scopeId: space.scopeId, agent: 'codex', conversationId, prompt, ...input });
    await completed;
    return events.slice(from);
  }
  /** What the stand-in was asked in a vault: each request's words and its work folder. */
  const asked = async (root = space.root) =>
    (await readFile(path.join(root, 'fixture-requests.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { type: string; message: string; work: string })
      .filter((line) => line.type === 'prompt');
  const sandbox = async (id: string, of = space) =>
    path.join(await realpath((await work.folder(of.scopeId)).path), '.irori-sessions', id);
  return {
    base,
    data,
    files,
    space,
    vault,
    work,
    home,
    you,
    service,
    serve,
    events,
    changed,
    run,
    asked,
    sandbox,
  };
}
const make = (name: string) => `run: echo made > "$IRORI_SESSION_WORK/${name}"`;
const until = async (found: () => boolean | Promise<boolean>) => {
  for (let tries = 0; tries < 800 && !(await found()); tries++)
    await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(await found());
};
const words = (events: AgentEvent[]) => events.map((event) => event.text ?? '').join('\n');
const outcome = (events: AgentEvent[]) =>
  events.filter((event) => event.type === 'done').at(-1)?.outcome;

test(
  'a session that only answers has no task; the first file in its work folder begins one',
  fixtureOptions,
  async (t) => {
    const { data, space, service, changed, run, sandbox } = await desk(t);
    const id = service.createConversation(space.scopeId, 'codex');
    assert.deepEqual(await service.taskList(space.scopeId), []);
    assert.equal(outcome(await run(id, 'What is in this vault?')), 'completed');
    // Its folder is there, as before, and is no task: nothing is listed, named or told.
    assert.ok((await stat(await sandbox(id))).isDirectory());
    assert.deepEqual(await service.taskList(space.scopeId), []);
    assert.deepEqual(changed, []);
    assert.deepEqual(await readdir(path.join(data, 'tasks')).catch(() => []), []);
    assert.equal(
      outcome(await run(id, `Compare the three suppliers\n${make('suppliers.md')}`)),
      'completed',
    );
    const [task, ...rest] = await service.taskList(space.scopeId);
    assert.deepEqual(rest, []);
    // The task is the conversation's folder, named from the request that first used it.
    assert.equal(task.id, id);
    assert.equal(task.title, 'Compare the three suppliers');
    assert.equal(task.named, false);
    assert.equal(task.path, `contents/work/.irori-sessions/${id}`);
    assert.deepEqual(
      task.sessions.map((session) => [session.id, session.agent, session.owner, session.running]),
      [[id, 'codex', 'vault', false]],
    );
    assert.equal(task.sessions[0].title, 'What is in this vault?');
    assert.ok(Date.now() - Date.parse(task.lastUse) < 60000);
    // The vault's explorer is told, for its Contents are not watched.
    assert.deepEqual(changed, [space.scopeId]);
    // A later request does not name the task again.
    await run(id, `Now a chart\n${make('chart.md')}`);
    assert.equal((await service.taskList(space.scopeId))[0].title, 'Compare the three suppliers');
    assert.deepEqual((await readdir(await sandbox(id))).sort(), [
      '.gitignore',
      'chart.md',
      'suppliers.md',
    ]);
  },
);

test(
  'a new conversation in a task works in the task’s Sandbox, and a copy in a folder of its own',
  fixtureOptions,
  async (t) => {
    const { space, service, serve, run, asked, sandbox } = await desk(t);
    const first = service.createConversation(space.scopeId, 'codex');
    await run(first, `Draft the report\n${make('report.md')}`);
    const joined = await service.createTaskConversation(space.scopeId, 'codex', first);
    assert.notEqual(joined, first);
    // Reserved, it is nothing yet: the task has the one session.
    assert.equal((await service.taskList(space.scopeId))[0].sessions.length, 1);
    assert.equal(
      outcome(
        await run(
          joined,
          'Check the figures\nrun: cat "$IRORI_SESSION_WORK/report.md" && echo checked > "$IRORI_SESSION_WORK/figures.md"',
        ),
      ),
      'completed',
    );
    const requests = await asked();
    // The same folder, with what the first session left in it.
    assert.equal(requests[0].work, await sandbox(first));
    assert.equal(requests[1].work, await sandbox(first));
    await assert.rejects(stat(await sandbox(joined)), { code: 'ENOENT' });
    assert.deepEqual((await readdir(await sandbox(first))).sort(), [
      '.gitignore',
      'figures.md',
      'report.md',
    ]);
    // Only the session that has others beside it is told so.
    assert.doesNotMatch(requests[0].message, /Other sessions of the same task/);
    assert.match(requests[1].message, /Other sessions of the same task work in this folder too/);
    const tasks = await service.taskList(space.scopeId);
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].id, first);
    assert.equal(tasks[0].title, 'Draft the report');
    assert.deepEqual(
      tasks[0].sessions.map((session) => session.id),
      [joined, first],
    );
    assert.equal(
      (await service.conversationList(space.scopeId)).find(
        (row) => row.id === joined && 'task' in row && row.task === first,
      )?.id,
      joined,
    );
    // The first session hears of the other with its next request.
    await run(first, 'Go on');
    assert.match((await asked())[2].message, /Other sessions of the same task/);
    // After a restart the conversation still works in its task's folder.
    const again = serve();
    assert.deepEqual(
      (await again.taskList(space.scopeId))[0].sessions.map((session) => session.id).sort(),
      [first, joined].sort(),
    );
    // A copy of a session is a conversation of its own, with a folder of its own.
    const said = await service.conversation(space.scopeId, 'codex', joined);
    const last = said.events.filter((event) => event.role === 'user').at(-1)!;
    const copy = await service.fork(space.scopeId, joined, last.id!);
    await run(copy, `Try another way\n${make('other.md')}`);
    assert.equal((await asked()).at(-1)!.work, await sandbox(copy));
    const after = await service.taskList(space.scopeId);
    assert.deepEqual(after.map((task) => task.id).sort(), [first, copy].sort());
    assert.equal(after.find((task) => task.id === first)!.sessions.length, 2);
    // Deleting the conversation that began a task leaves the task and its other session.
    await service.deleteConversation(first);
    const left = (await service.taskList(space.scopeId)).find((task) => task.id === first)!;
    assert.deepEqual(
      left.sessions.map((session) => session.id),
      [joined],
    );
    assert.equal(left.title, 'Draft the report');
    assert.ok((await stat(path.join(await sandbox(first), 'report.md'))).isFile());
  },
);

test(
  'a task is one this device keeps, in the work folder where it began',
  fixtureOptions,
  async (t) => {
    const { space, vault, service, events, run, sandbox } = await desk(t);
    await assert.rejects(
      service.createTaskConversation(space.scopeId, 'codex', randomUUID()),
      /This task no longer exists|このタスクはありません/,
    );
    const first = service.createConversation(space.scopeId, 'codex');
    await run(first, `Draft the report\n${make('report.md')}`);
    // Another vault's conversation cannot open the Sandbox a second time in its own work folder.
    const other = await vault('Other');
    const stray = await service.createTaskConversation(other.scopeId, 'codex', first);
    const from = events.length;
    const completed = new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        if (events.slice(from).some((event) => event.type === 'done')) {
          clearInterval(timer);
          resolve();
        }
      }, 20);
    });
    service.start({ scopeId: other.scopeId, agent: 'codex', conversationId: stray, prompt: 'x' });
    await completed;
    const ended = events.slice(from);
    assert.equal(outcome(ended), 'failed');
    assert.match(
      ended.map((event) => event.text ?? '').join('\n'),
      /Sandbox is not where this conversation works|Sandbox は、この会話の作業場所にありません/,
    );
    // Nothing was made for it: no folder, and no conversation left as a session of the task.
    await assert.rejects(stat(path.join(other.root, 'contents', 'work')), { code: 'ENOENT' });
    assert.deepEqual(await service.conversationList(other.scopeId), []);
    assert.deepEqual(await service.taskList(other.scopeId), []);
    // Renaming is the person's, of a task of this place only.
    await service.renameTask(space.scopeId, first, ' Quarterly\n report ');
    await assert.rejects(
      service.renameTask(other.scopeId, first, 'Theirs'),
      /This task no longer exists|このタスクはありません/,
    );
    await assert.rejects(service.renameTask(space.scopeId, first, '  '));
    const [task] = await service.taskList(space.scopeId);
    assert.equal(task.title, 'Quarterly report');
    assert.equal(task.named, true);
    await run(first, `More\n${make('more.md')}`);
    assert.equal((await service.taskList(space.scopeId))[0].title, 'Quarterly report');
  },
);

test(
  'a folder from before tasks is its conversation’s task, and a task goes with its Sandbox',
  fixtureOptions,
  async (t) => {
    const { data, space, service, serve, run, sandbox } = await desk(t);
    const old = service.createConversation(space.scopeId, 'codex');
    await run(old, 'An earlier conversation');
    // What an earlier version left: files in the conversation's folder, and no record of a task.
    await writeFile(path.join(await sandbox(old), 'notes.md'), 'kept');
    assert.deepEqual(await readdir(path.join(data, 'tasks')).catch(() => []), []);
    const [task] = await service.taskList(space.scopeId);
    assert.equal(task.id, old);
    assert.equal(task.title, 'An earlier conversation');
    assert.deepEqual(await readdir(path.join(data, 'tasks')), [old + '.json']);
    // A folder whose conversation was deleted is still a task, with no session.
    const gone = service.createConversation(space.scopeId, 'codex');
    await run(gone, `Leave a file\n${make('left.md')}`);
    await rm(path.join(data, 'tasks', gone + '.json'));
    await service.deleteConversation(gone);
    const orphan = (await service.taskList(space.scopeId)).find((item) => item.id === gone)!;
    assert.deepEqual(orphan.sessions, []);
    assert.match(orphan.title, /Untitled task|無題のタスク/);
    // Seven days after its last use the Sandbox is deleted, and the task with it.
    const records = path.join(data, 'session-work');
    for (const name of await readdir(records)) {
      const file = path.join(records, name);
      const record = JSON.parse(await readFile(file, 'utf8'));
      if (record.id === old)
        await writeFile(file, JSON.stringify({ ...record, lastUse: Date.now() - week - 1 }));
    }
    const restarted = serve();
    restarted.startWorkCleanup();
    for (let tries = 0; tries < 200; tries++) {
      if (!(await readdir(path.join(data, 'tasks'))).includes(old + '.json')) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.deepEqual(await readdir(path.join(data, 'tasks')), [gone + '.json']);
    await assert.rejects(stat(await sandbox(old)), { code: 'ENOENT' });
    assert.deepEqual(
      (await restarted.taskList(space.scopeId)).map((item) => item.id),
      [gone],
    );
  },
);

test(
  'a host’s list of tasks takes the sessions and the name this device keeps',
  fixtureOptions,
  async (t) => {
    const { data, space, you, service, changed, run } = await desk(t);
    const mine = service.createConversation(space.scopeId, 'codex');
    await run(mine, `Draft the report\n${make('report.md')}`);
    await service.renameTask(space.scopeId, mine, 'Quarterly report');
    const theirs = randomUUID();
    const listed = (id: string, extra = {}) => ({
      id,
      title: 'Untitled task',
      named: false,
      lastUse: '2027-01-01T00:00:00.000Z',
      path: `contents/work/.irori-sessions/${id}`,
      sessions: [],
      ...extra,
    });
    const kept = {
      id: randomUUID(),
      agent: 'codex',
      title: 'x',
      owner: 'vault',
      running: false,
      archived: false,
    } as const;
    // The host keeps a copy for this device's sessions; whatever it calls it, the name is here.
    const copy = { hosted: true, title: 'Named on the host', named: true };
    const [own, unknown, full] = await service.withOwnSessions([
      listed(mine, copy),
      listed(theirs, { hosted: true }),
      listed(randomUUID(), { sessions: [kept], title: 'On the host' }),
    ]);
    assert.equal(own.title, 'Quarterly report');
    assert.equal(own.named, true);
    assert.deepEqual(
      own.sessions.map((session) => session.id),
      [mine],
    );
    assert.equal(own.path, `contents/work/.irori-sessions/${mine}`);
    // What the host knows stands: a task with no session here, and one with its own.
    assert.deepEqual(unknown, listed(theirs, { hosted: true }));
    assert.equal(full.title, 'On the host');
    assert.deepEqual(full.sessions, [kept]);
    // Named from the host's list, a task kept here is named here, and no other is.
    const far = randomUUID();
    changed.length = 0;
    assert.equal(await service.renameKept(far, mine, 'Fourth quarter'), true);
    assert.deepEqual(changed, [far, you.id]);
    assert.equal((await service.withOwnSessions([listed(mine, copy)]))[0].title, 'Fourth quarter');
    assert.equal(await service.renameKept(far, theirs, 'Not here'), false);
    assert.deepEqual(await readdir(path.join(data, 'tasks')), [mine + '.json']);
  },
);

test(
  'an old folder is named as its conversation is, whatever is asked next',
  fixtureOptions,
  async (t) => {
    const { space, service, run, sandbox } = await desk(t);
    const old = service.createConversation(space.scopeId, 'codex');
    await run(old, 'Plan the offsite');
    // An earlier version left files there and kept no task.
    await writeFile(path.join(await sandbox(old), 'plan.md'), 'kept');
    await run(old, 'continue');
    const [task] = await service.taskList(space.scopeId);
    assert.equal(task.title, 'Plan the offsite');
    assert.equal(task.named, false);
  },
);

test(
  'the irori agent’s tasks are its workspace’s or its centre vault’s, and no other centre joins one',
  fixtureOptions,
  async (t) => {
    const { home, space, you, service, changed, run, asked, sandbox } = await desk(t);
    const workspace = randomUUID();
    const irori = { scopeId: you.id, workspace };
    const centred = { ...irori, centerId: space.scopeId, brains: [space.scopeId] };
    assert.deepEqual(await service.taskList(you.id, workspace), []);
    // With no centre the work is the workspace's: in no vault, and of no other workspace.
    const plain = service.createConversation(you.id, 'codex', workspace);
    assert.equal(
      outcome(await run(plain, 'Plan the week\nrun: echo plan > plan.md', irori)),
      'completed',
    );
    const [own, ...rest] = await service.taskList(you.id, workspace);
    assert.deepEqual(rest, []);
    assert.equal(own.id, plain);
    assert.equal(own.title, 'Plan the week');
    assert.equal(own.path, undefined);
    assert.deepEqual(
      own.sessions.map((session) => [session.id, session.owner]),
      [[plain, 'irori-agent']],
    );
    assert.deepEqual(await service.taskList(you.id, randomUUID()), []);
    assert.deepEqual(await service.taskList(space.scopeId), []);
    assert.deepEqual(changed, [you.id]);
    const folder = path.join(
      home,
      'irori',
      'workspaces',
      workspace,
      'work',
      '.irori-sessions',
      plain,
    );
    assert.equal(await readFile(path.join(folder, 'plan.md'), 'utf8'), 'plan\n');
    // A session centred on a vault is another's work: it does not join, and nothing is touched.
    const stray = await service.createTaskConversation(you.id, 'codex', plain, workspace);
    const elsewhere =
      /Sandbox is not where this conversation works|Sandbox は、この会話の作業場所にありません/;
    // Left to wait or started, it is refused before the conversation is made.
    await assert.rejects(
      service.queueMessage({
        ...centred,
        agent: 'codex',
        conversationId: stray,
        prompt: 'Join in',
      }),
      elsewhere,
    );
    const refused = await run(stray, 'Join in', centred);
    assert.equal(outcome(refused), 'failed');
    assert.match(words(refused), elsewhere);
    await assert.rejects(stat(path.join(space.root, 'contents', 'work')), { code: 'ENOENT' });
    assert.equal(await readFile(path.join(folder, 'plan.md'), 'utf8'), 'plan\n');
    assert.equal((await service.taskList(you.id, workspace))[0].sessions.length, 1);
    // So the same conversation is sent again as the task's work, and joins.
    assert.equal(outcome(await run(stray, 'Join in\nrun: cat plan.md', irori)), 'completed');
    // One with no centre does, and reads what is there.
    const beside = await service.createTaskConversation(you.id, 'codex', plain, workspace);
    assert.equal(outcome(await run(beside, 'Go on\nrun: cat plan.md', irori)), 'completed');
    const requests = await asked(you.root);
    assert.equal(requests.at(-1)!.work, await realpath(folder));
    assert.equal((await service.taskList(you.id, workspace))[0].sessions.length, 3);
    // Centred on a vault, the Sandbox is in that vault's work folder and is listed there.
    changed.length = 0;
    const inVault = service.createConversation(you.id, 'codex', workspace);
    assert.equal(
      outcome(await run(inVault, 'Draft for the vault\nrun: echo draft > draft.md', centred)),
      'completed',
    );
    assert.deepEqual(changed, [space.scopeId]);
    const [listed] = await service.taskList(space.scopeId);
    assert.equal(listed.id, inVault);
    assert.equal(listed.path, `contents/work/.irori-sessions/${inVault}`);
    assert.equal(listed.sessions[0].owner, 'irori-agent');
    assert.equal((await service.taskList(you.id, workspace)).length, 1);
    // The vault's own agent works on the same files: its work is the vault's too.
    const vaultSide = await service.createTaskConversation(space.scopeId, 'codex', inVault);
    assert.equal(
      outcome(await run(vaultSide, 'Check it\nrun: cat "$IRORI_SESSION_WORK/draft.md"')),
      'completed',
    );
    assert.equal((await asked()).at(-1)!.work, await sandbox(inVault));
    assert.deepEqual(
      (await service.taskList(space.scopeId))[0].sessions.map((session) => session.owner).sort(),
      ['irori-agent', 'vault'],
    );
    // And a session with no centre does not join the vault's task.
    const wrong = await service.createTaskConversation(you.id, 'codex', inVault, workspace);
    assert.equal(outcome(await run(wrong, 'Join in', irori)), 'failed');
    assert.equal(await readFile(path.join(await sandbox(inVault), 'draft.md'), 'utf8'), 'draft\n');
  },
);

test(
  'sessions of a task centred on an SSH host take its copy in turn',
  fixtureOptions,
  async (t) => {
    const { home, space, you, service, events, run, sandbox } = await desk(t);
    const workspace = randomUUID();
    const far = randomUUID();
    // The host as the irori agent meets it: it keeps the one copy of each Sandbox.
    let stored: WorkFile[] = [];
    let ofOthers: WorkFile[] = [];
    const opened: string[] = [];
    let tokens = 0;
    let broken = false;
    const onHost = (scopeId: string, name: string) => ({
      scopeId,
      name,
      root: `/far/${name}`,
      kind: 'personal',
      knowledge: ['Knowledge_Base'],
      contents: ['contents'],
      host: { id: randomUUID(), name: 'far' },
    });
    const reached = [onHost(far, 'Far')];
    service.remote = {
      list: () => reached,
      brief: async () => ({}),
      openWork: async (scopeId: string, id: string) => {
        opened.push(id);
        return {
          token: `lease-${++tokens}`,
          path: '/far/work',
          files: scopeId === far ? stored : ofOthers,
        };
      },
      closeWork: async (scopeId: string, _token: string, files?: WorkFile[]) => {
        if (broken) throw Error('The connection was lost');
        if (files && scopeId === far) stored = files;
        else if (files) ofOthers = files;
      },
    } as unknown as RemoteVaults;
    const centred = { scopeId: you.id, workspace, centerId: far, brains: [far] };
    const first = service.createConversation(you.id, 'codex', workspace);
    assert.equal(
      outcome(await run(first, 'Draft on the host\nrun: echo draft > draft.md', centred)),
      'completed',
    );
    assert.deepEqual(opened, [first]);
    assert.deepEqual(
      stored.map((file) => file.path),
      ['draft.md'],
    );
    const folder = path.join(
      home,
      'irori',
      'workspaces',
      workspace,
      'work',
      '.irori-sessions',
      first,
    );
    // While one session has the copy out, another of the task is refused, and waits for none.
    const joined = await service.createTaskConversation(you.id, 'codex', first, workspace);
    const held = service.start({
      ...centred,
      agent: 'codex',
      conversationId: first,
      prompt: 'hold',
    });
    await until(() => opened.length === 2);
    const from = events.length;
    service.start({ ...centred, agent: 'codex', conversationId: joined, prompt: 'Join in' });
    await until(() =>
      events.slice(from).some((event) => event.type === 'done' && event.runId !== held),
    );
    assert.match(
      events
        .slice(from)
        .map((event) => event.text ?? '')
        .join('\n'),
      /Another session of this task is using its work place on the SSH host|SSH 側の作業場所を使っています/,
    );
    assert.equal(opened.length, 2);
    await service.cancel(you.id, first);
    await until(() => events.some((event) => event.type === 'done' && event.runId === held));
    // Then it takes the same copy, by the task's id and not its own.
    assert.equal(
      outcome(await run(joined, 'Add to it\nrun: cat draft.md && echo more > more.md', centred)),
      'completed',
    );
    assert.deepEqual(opened, [first, first, first]);
    assert.deepEqual(stored.map((file) => file.path).sort(), ['draft.md', 'more.md']);
    assert.deepEqual((await readdir(folder)).sort(), ['.gitignore', 'draft.md', 'more.md']);
    // A session with no centre would have the copy replaced under it: it does not join.
    const plain = await service.createTaskConversation(you.id, 'codex', first, workspace);
    assert.equal(outcome(await run(plain, 'Join in', { scopeId: you.id, workspace })), 'failed');
    assert.deepEqual((await readdir(folder)).sort(), ['.gitignore', 'draft.md', 'more.md']);
    const [task] = await service.taskList(you.id, workspace);
    assert.equal(task.centerId, far);
    assert.equal(task.sessions.length, 2);
    // A sync that fails leaves the copy free and the unsent files where they are: the
    // task's next session starts, works on them and sends them.
    broken = true;
    const unsent = await run(first, 'More\nrun: echo late > late.md', centred);
    assert.equal(outcome(unsent), 'failed');
    assert.match(words(unsent), /Cannot sync to SSH|SSH に同期できません/);
    broken = false;
    assert.deepEqual(stored.map((file) => file.path).sort(), ['draft.md', 'more.md']);
    assert.equal(outcome(await run(joined, 'Read it\nrun: cat late.md', centred)), 'completed');
    assert.deepEqual(stored.map((file) => file.path).sort(), ['draft.md', 'late.md', 'more.md']);
    // A vault of this device that is reached over SSH from now on: the conversation that
    // began a task in it goes on in the workspace's copy, and the task is of that place.
    const near = { scopeId: you.id, workspace, centerId: space.scopeId, brains: [space.scopeId] };
    const began = service.createConversation(you.id, 'codex', workspace);
    assert.equal(
      outcome(await run(began, 'Start here\nrun: echo near > near.md', near)),
      'completed',
    );
    assert.equal((await service.taskList(space.scopeId))[0].id, began);
    reached.push(onHost(space.scopeId, 'KB'));
    assert.equal(outcome(await run(began, 'Go on\nrun: echo copy > copy.md', near)), 'completed');
    const copies = await service.taskList(you.id, workspace);
    assert.equal(copies.find((item) => item.id === began)?.centerId, space.scopeId);
    const beside = await service.createTaskConversation(you.id, 'codex', began, workspace);
    assert.equal(outcome(await run(beside, 'Join in\nrun: cat copy.md', near)), 'completed');
    assert.deepEqual(
      ofOthers.map((file) => file.path),
      ['copy.md'],
    );
    // What the first folder held stays where it was.
    assert.equal(await readFile(path.join(await sandbox(began), 'near.md'), 'utf8'), 'near\n');
  },
);

test(
  'a task whose Sandbox holds nothing here any more goes on where its next session works',
  fixtureOptions,
  async (t) => {
    const { home, space, you, service, events, run, sandbox } = await desk(t);
    const workspace = randomUUID();
    const irori = { scopeId: you.id, workspace };
    const centred = { ...irori, centerId: space.scopeId, brains: [space.scopeId] };
    const plain = service.createConversation(you.id, 'codex', workspace);
    await run(plain, 'Plan the week\nrun: echo plan > plan.md', irori);
    const late = await service.createTaskConversation(you.id, 'codex', plain, workspace);
    const other = await service.createTaskConversation(you.id, 'codex', plain, workspace);
    // Emptied before the reserved session says a word, the Sandbox is no task's place.
    await rm(
      path.join(
        home,
        'irori',
        'workspaces',
        workspace,
        'work',
        '.irori-sessions',
        plain,
        'plan.md',
      ),
    );
    assert.deepEqual(await service.taskList(you.id, workspace), []);
    // Even so, two at work at once are of one place: the second, of another, is refused.
    const from = events.length;
    const ended = (runId: string) =>
      events.slice(from).find((event) => event.runId === runId && event.type === 'done');
    const slow = service.start({
      ...irori,
      agent: 'codex',
      conversationId: other,
      prompt: 'Look again\nrun: sleep 2',
    });
    await until(() => events.slice(from).some((event) => event.runId === slow && !!event.call));
    const refused = service.start({
      ...centred,
      agent: 'codex',
      conversationId: late,
      prompt: 'Start over in the vault',
    });
    await until(() => !!ended(refused) && !!ended(slow));
    assert.deepEqual([ended(slow)!.outcome, ended(refused)!.outcome], ['completed', 'failed']);
    await assert.rejects(stat(path.join(space.root, 'contents', 'work')), { code: 'ENOENT' });
    // The first left nothing, and the one refused was not made: it is sent again.
    assert.equal(
      outcome(await run(late, 'Start over in the vault\nrun: echo again > again.md', centred)),
      'completed',
    );
    // The task, with its name, is the vault's work from then on.
    const [moved] = await service.taskList(space.scopeId);
    assert.equal(moved.id, plain);
    assert.equal(moved.title, 'Plan the week');
    assert.equal(await readFile(path.join(await sandbox(plain), 'again.md'), 'utf8'), 'again\n');
    const back = await service.createTaskConversation(you.id, 'codex', plain, workspace);
    assert.equal(outcome(await run(back, 'Join in', irori)), 'failed');
  },
);

test(
  'a used folder nobody is known to have worked in takes no new session',
  fixtureOptions,
  async (t) => {
    const { data, home, space, you, work, service, run } = await desk(t);
    const workspace = randomUUID();
    const kept = new SessionWork(data);
    const left = async (base: string) => {
      const session = await kept.acquire(base, randomUUID());
      await writeFile(path.join(session.path, 'left.md'), 'kept');
      await session.release();
      return session;
    };
    // What an earlier version left in a workspace's work folder, its conversation deleted
    // since: the workspace's own work, or the copy of a vault on an SSH host that a new
    // session would have replaced. Nothing says which.
    const base = path.join(home, 'irori', 'workspaces', workspace, 'work');
    await mkdir(base, { recursive: true });
    const orphan = await left(base);
    const [task] = await service.taskList(you.id, workspace);
    assert.equal(task.id, orphan.id);
    assert.deepEqual(task.sessions, []);
    const unplaced = /conversation it began with is gone|始めた会話が残っていない/;
    await assert.rejects(
      service.createTaskConversation(you.id, 'codex', orphan.id, workspace),
      unplaced,
    );
    // Naming it says no more of whose work it is.
    await service.renameTask(you.id, orphan.id, 'Left over', workspace);
    assert.equal((await service.taskList(you.id, workspace))[0].title, 'Left over');
    await assert.rejects(
      service.createTaskConversation(you.id, 'codex', orphan.id, workspace),
      unplaced,
    );
    assert.equal(await readFile(path.join(orphan.path, 'left.md'), 'utf8'), 'kept');
    // In a vault's work folder such a folder is that vault's work, named first or not.
    const record = async (id: string) =>
      JSON.parse(await readFile(path.join(data, 'tasks', id + '.json'), 'utf8'));
    const inVault = await left(await work.prepare(space.scopeId));
    await service.renameTask(space.scopeId, inVault.id, 'Vault leftovers');
    assert.equal((await record(inVault.id)).place, `vault:${space.scopeId}`);
    const named = await left(await work.prepare(space.scopeId));
    await new TaskStore(data).rename(named.id, 'Named before its place was known');
    assert.equal((await record(named.id)).place, undefined);
    const joined = await service.createTaskConversation(space.scopeId, 'codex', named.id);
    assert.equal((await record(named.id)).place, `vault:${space.scopeId}`);
    assert.equal(
      outcome(await run(joined, 'Read it\nrun: cat "$IRORI_SESSION_WORK/left.md"')),
      'completed',
    );
    assert.equal((await record(named.id)).title, 'Named before its place was known');
  },
);

test(
  'work is logged a line a run with its task, and what goes with a Sandbox is named first',
  fixtureOptions,
  async (t) => {
    const { data, home, space, service, serve, run, sandbox } = await desk(t);
    // Beside the irori agent's folder, whichever vault and CLI did the work.
    const folder = path.join(home, 'irori', 'logs');
    const logs = new WorkLog(folder);
    const first = service.createConversation(space.scopeId, 'codex');
    assert.deepEqual(await readdir(folder).catch(() => []), []);
    await run(first, 'What is in this vault?');
    const drafted = `Draft the report\n${make('report.md')}`;
    await run(first, drafted);
    // A note of the vault changed: what was saved, and where.
    await run(first, 'Save it\nwrite: note.md');
    const joined = await service.createTaskConversation(space.scopeId, 'codex', first);
    await run(joined, 'fail');
    const { lines, damaged } = await logs.read(first);
    assert.equal(damaged, 0);
    assert.deepEqual(
      lines.map(
        (line) =>
          line.type === 'run' && [
            line.session.id,
            line.request,
            line.outcome,
            line.changes.map((change) => [change.vault, change.path]),
            line.sandbox,
          ],
      ),
      [
        // A run that only answered is a line too: what a run changed is not always seen.
        [first, 'What is in this vault?', 'completed', [], undefined],
        [first, drafted, 'completed', [], ['report.md']],
        [first, 'Save it\nwrite: note.md', 'completed', [['KB', 'note.md']], ['report.md']],
        [joined, 'fail', 'failed', [], ['report.md']],
      ],
    );
    const [line] = lines;
    assert.ok(line.type === 'run');
    assert.deepEqual(line.session, {
      id: first,
      title: 'What is in this vault?',
      agent: 'codex',
      model: null,
      owner: { kind: 'vault', id: space.scopeId, name: 'KB' },
    });
    assert.equal(line.origin, undefined);
    assert.ok(Date.now() - Date.parse(line.at) < 60000);
    // A session of a task is logged with the task, under no id of its own.
    assert.deepEqual(await readdir(folder), [first + '.jsonl']);
    // Past its time the Sandbox goes, and the log names what went with it.
    const records = path.join(data, 'session-work');
    for (const name of await readdir(records)) {
      const file = path.join(records, name);
      const record = JSON.parse(await readFile(file, 'utf8'));
      await writeFile(file, JSON.stringify({ ...record, lastUse: Date.now() - week - 1 }));
    }
    const kept = await sandbox(first);
    serve().startWorkCleanup();
    await until(async () => !(await stat(kept).catch(() => undefined)));
    const last = (await logs.read(first)).lines.at(-1)!;
    assert.ok(last.type === 'deleted');
    assert.deepEqual(last.files, ['report.md']);
    assert.equal((await logs.read(first)).lines.length, 5);
  },
);

test(
  'a task listed while the run that leaves its first file is at work is named from that run',
  fixtureOptions,
  async (t) => {
    const { space, service, events, run, sandbox } = await desk(t);
    const id = service.createConversation(space.scopeId, 'codex');
    await run(id, 'What is in this vault?');
    const from = events.length;
    service.start({
      scopeId: space.scopeId,
      agent: 'codex',
      conversationId: id,
      prompt:
        'Compare the suppliers\nrun: echo made > "$IRORI_SESSION_WORK/suppliers.md" && sleep 2',
    });
    const file = path.join(await sandbox(id), 'suppliers.md');
    await until(async () => !!(await stat(file).catch(() => undefined)));
    const [during] = await service.taskList(space.scopeId);
    assert.equal(during.title, 'Compare the suppliers');
    assert.equal(during.sessions[0].running, true);
    await until(() => events.slice(from).some((event) => event.type === 'done'));
    assert.equal(outcome(events.slice(from)), 'completed');
    assert.equal((await service.taskList(space.scopeId))[0].title, 'Compare the suppliers');
  },
);

test(
  'sessions of a task at work in its Sandbox at once do not list each other’s files as their own',
  fixtureOptions,
  async (t) => {
    const { space, service, events, run, sandbox } = await desk(t);
    const first = service.createConversation(space.scopeId, 'codex');
    await run(first, `Draft the report\n${make('report.md')}`);
    const joined = await service.createTaskConversation(space.scopeId, 'codex', first);
    const from = events.length;
    const start = (conversationId: string, prompt: string) =>
      service.start({ scopeId: space.scopeId, agent: 'codex', conversationId, prompt });
    const ended = (runId: string) =>
      events.slice(from).find((event) => event.runId === runId && event.type === 'done');
    const slow = start(first, 'Go on\nrun: sleep 3 && echo a > "$IRORI_SESSION_WORK/a.md"');
    // The first is at its command when the second begins.
    await until(() => events.slice(from).some((event) => event.runId === slow && !!event.call));
    const quick = start(joined, 'Add to it\nrun: echo b > "$IRORI_SESSION_WORK/b.md"');
    await until(() => !!ended(slow) && !!ended(quick));
    assert.deepEqual([ended(slow)!.outcome, ended(quick)!.outcome], ['completed', 'completed']);
    const folder = await sandbox(first);
    assert.deepEqual((await readdir(folder)).sort(), ['.gitignore', 'a.md', 'b.md', 'report.md']);
    // Neither run's own steps named a file: what one made is not the other's to take back.
    assert.deepEqual(ended(slow)!.changes ?? [], []);
    assert.deepEqual(ended(quick)!.changes ?? [], []);
    assert.deepEqual(await service.runFiles(space.scopeId, slow).catch(() => []), []);
    await service.putRunFiles(space.scopeId, slow, 'before', () => {}).catch(() => {});
    assert.equal(await readFile(path.join(folder, 'b.md'), 'utf8'), 'b\n');
  },
);

test(
  'a vault host’s copy for the person’s device is a task its own agent does not join',
  fixtureOptions,
  async (t) => {
    const { data, space, work, service } = await desk(t);
    // What `HostedWork` leaves for an irori agent's session centred on the vault.
    const kept = new SessionWork(data);
    const base = await work.prepare(space.scopeId);
    const empty = randomUUID();
    const used = randomUUID();
    const sent = randomUUID();
    for (const id of [empty, used, sent]) {
      const session = await kept.acquire(base, id, { hosted: true });
      await mkdir(path.join(session.path, 'center'));
      if (id === used) await writeFile(path.join(session.path, 'center', 'draft.md'), 'x');
      // What a session centred elsewhere sent to this vault waits beside the copy.
      if (id === sent) {
        await mkdir(path.join(session.path, 'incoming'));
        await writeFile(path.join(session.path, 'incoming', 'sent.md'), 'x');
      }
      await session.release();
    }
    // A session that only answered left an empty copy, and one that only sent has none: no task.
    const tasks = await service.taskList(space.scopeId);
    assert.deepEqual(
      tasks.map((task) => [task.id, task.hosted, task.sessions.length]),
      [[used, true, 0]],
    );
    assert.equal(tasks[0].path, `contents/work/.irori-sessions/${used}/center`);
    await assert.rejects(
      service.createTaskConversation(space.scopeId, 'codex', used),
      /of the irori agent’s sessions|of the irori agent's sessions|irori agent のセッションのもの/,
    );
    await assert.rejects(
      service.createTaskConversation(space.scopeId, 'codex', empty),
      /This task no longer exists|このタスクはありません/,
    );
    // What a host answers is read as a list of tasks and as nothing else.
    await assert.rejects(service.withOwnSessions({ tasks: [] }));
    await assert.rejects(service.withOwnSessions([{ id: '../x', title: 'x' }]));
    const shaped = { title: 'x', named: false, lastUse: '2027-01-01T00:00:00.000Z', sessions: [] };
    await assert.rejects(service.withOwnSessions([{ ...shaped, id: '../x' }]));
    assert.equal((await service.withOwnSessions([{ ...shaped, id: used }])).length, 1);
    assert.deepEqual(await service.withOwnSessions([]), []);
  },
);
