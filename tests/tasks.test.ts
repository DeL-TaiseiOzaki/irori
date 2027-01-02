import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  cp,
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AgentService } from '../src/agents/service';
import type { RemoteVaults } from '../src/agents/remote-vaults';
import type { WorkFile } from '../src/agents/work-snapshot';
import { newMeta, sessionHeader } from '../src/agents/conversations';
import { YourAiService } from '../src/host/you';
import { SessionWork, sandboxUsed } from '../src/agents/session-work';
import { TaskStore } from '../src/agents/tasks';
import { WorkLog } from '../src/agents/work-log';
import { setLanguage } from '../src/domain/i18n';
import { hostArguments } from '../src/domain/host-requests';
import type { AgentEvent, StartRun } from '../src/domain/types';
import { FileService } from '../src/host/files';
import { WorkFolders } from '../src/host/work-folders';
import type { SentLogEntry } from '../src/remote/log-outbox';
import { HostedWork } from '../src/remote/session-work';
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

test('a work folder is one kind of work for as long as it is there', async (t) => {
  const root = await folder(t, 'irori task kinds ');
  const data = path.join(root, 'data');
  const base = path.join(root, 'work');
  const second = path.join(root, 'other work');
  for (const made of [data, base, second]) await mkdir(made);
  let now = Date.now();
  const work = new SessionWork(data, () => now);
  const elsewhere = /Sandbox is not where this conversation works|作業場所にありません/;
  const unplaced = /conversation it began with is gone|始めた会話が残っていない/;
  const far = randomUUID();
  // Work done here is not taken as the copy of a host's, which the host's files replace:
  // not while it holds a file, and not once it holds none.
  const task = randomUUID();
  const own = await work.acquire(base, task, { place: 'local' });
  await writeFile(path.join(own.path, '.env'), 'kept');
  await own.release();
  assert.equal((await work.under(base))[0].place, 'local');
  await assert.rejects(work.acquire(base, task, { place: `remote:${far}` }), elsewhere);
  await rm(path.join(own.path, '.env'));
  await assert.rejects(work.acquire(base, task, { place: `remote:${far}` }), elsewhere);
  await (await work.acquire(base, task, { place: 'local' })).release();
  // Nor the other way round, nor as the copy of another vault.
  const copy = randomUUID();
  await (await work.acquire(base, copy, { place: `remote:${far}` })).release();
  await assert.rejects(work.acquire(base, copy, { place: 'local' }), elsewhere);
  await assert.rejects(work.acquire(base, copy, { place: `remote:${randomUUID()}` }), elsewhere);
  // A folder from before kinds were kept: its record says none.
  const records = path.join(data, 'session-work');
  const before = async (id: string, change: (record: Record<string, unknown>) => object) => {
    for (const name of await readdir(records)) {
      const file = path.join(records, name);
      const { place: _place, ...record } = JSON.parse(await readFile(file, 'utf8'));
      if (record.id === id) await writeFile(file, JSON.stringify(change(record)));
    }
  };
  const legacy = async (id: string, file?: string) => {
    const made = await work.acquire(base, id);
    if (file) await writeFile(path.join(made.path, file), 'kept');
    await made.release();
    await before(id, (record) => record);
    return made.path;
  };
  // Holding nothing, it is of the kind asked for.
  const bare = randomUUID();
  await legacy(bare);
  await (await work.acquire(base, bare, { place: `remote:${far}` })).release();
  assert.equal((await work.under(base)).find((item) => item.id === bare)?.place, `remote:${far}`);
  // With what it did not send to a host, it is that vault's copy, whoever asks.
  const unsent = randomUUID();
  await legacy(unsent, 'draft.md');
  await before(unsent, (record) => ({ ...record, pending: `${far}/revision` }));
  assert.equal((await work.find(unsent))[0].place, `remote:${far}`);
  await assert.rejects(
    work.acquire(base, unsent, { place: 'local', legacy: async () => 'local' }),
    elsewhere,
  );
  await (await work.acquire(base, unsent, { place: `remote:${far}` })).release();
  // Otherwise it is of the kind somebody knows, and nobody's to take when nobody does.
  const known = randomUUID();
  const held = await legacy(known, '.notes');
  assert.equal((await work.find(known))[0].place, undefined);
  await assert.rejects(work.acquire(base, known, { place: 'local' }), unplaced);
  await assert.rejects(
    work.acquire(base, known, { place: 'local', legacy: async () => undefined }),
    unplaced,
  );
  await assert.rejects(
    work.acquire(base, known, { place: `remote:${far}`, legacy: async () => 'local' }),
    elsewhere,
  );
  assert.equal(await readFile(path.join(held, '.notes'), 'utf8'), 'kept');
  const seen: string[] = [];
  const taken = await work.acquire(base, known, {
    place: 'local',
    legacy: async (item) => {
      seen.push(item.id);
      return 'local';
    },
  });
  await taken.release();
  assert.deepEqual(seen, [known]);
  // A session that asks for no kind, as before, is refused nothing.
  await (await work.acquire(base, known)).release();
  // The id is gone once no folder of it is recorded: with the last of two, not the first.
  const twice = randomUUID();
  for (const at of [base, second]) await (await work.acquire(at, twice)).release();
  now += 2 * week;
  await (await work.acquire(second, twice)).release();
  const gone: string[] = [];
  const hears = { gone: async (id: string) => void gone.push(id) };
  await work.cleanup(hears);
  assert.ok(!gone.includes(twice));
  assert.ok(gone.includes(task));
  assert.deepEqual((await work.find(twice)).length, 1);
  now += 2 * week;
  await work.cleanup(hears);
  assert.deepEqual(
    gone.filter((id) => id === twice),
    [twice],
  );
  // A folder the caller cannot speak for stays.
  const stays = randomUUID();
  const kept = await work.acquire(base, stays);
  await kept.release();
  now += 2 * week;
  await work.cleanup({
    before: async () => {
      throw Error('The log cannot be written');
    },
  });
  assert.ok((await stat(kept.path)).isDirectory());
  // What goes with a folder is said once, also when the folder cannot be removed at the
  // first try: it keeps its marker, and a later cleanup removes the rest.
  const stuck = randomUUID();
  const hard = await work.acquire(base, stuck);
  await mkdir(path.join(hard.path, 'locked'));
  await writeFile(path.join(hard.path, 'locked', 'x.md'), 'x');
  await writeFile(path.join(hard.path, 'a.md'), 'a');
  await hard.release();
  await chmod(path.join(hard.path, 'locked'), 0o500);
  t.after(() => chmod(path.join(hard.path, 'locked'), 0o700).catch(() => {}));
  const told: string[] = [];
  const said = { before: async (item: { id: string }) => void told.push(item.id) };
  const heard = () => told.filter((id) => id === stuck).length;
  now += 2 * week;
  await work.cleanup(said);
  await work.cleanup(said);
  assert.equal(heard(), 1);
  // As root nothing is locked, and the folder went at the first try.
  if (await stat(hard.path).catch(() => undefined)) {
    assert.ok((await readdir(hard.path)).includes('.gitignore'));
    // Used again, it is a folder like any other, and what goes with it later is said then.
    await (await work.acquire(base, stuck)).release();
    now += 2 * week;
    await work.cleanup(said);
    assert.equal(heard(), 2);
    await chmod(path.join(hard.path, 'locked'), 0o700);
    await work.cleanup(said);
    assert.equal(heard(), 2);
    await assert.rejects(stat(hard.path), { code: 'ENOENT' });
  }
  // A removal that was cut short, as when irori is quit, took the marker and left files:
  // the folder is still the directory made here, and the next cleanup removes the rest
  // without saying again what goes.
  const half = async (halted: boolean) => {
    const id = randomUUID();
    const made = await work.acquire(base, id);
    await writeFile(path.join(made.path, 'left.md'), 'left');
    await made.release();
    if (halted) await before(id, (record) => ({ ...record, told: true }));
    await rm(path.join(made.path, '.gitignore'));
    return { id, path: made.path };
  };
  const cut = await half(true);
  // One whose marker went otherwise is not known again, and stays.
  const unmarked = await half(false);
  // Nor is a directory put in the place of one that was being removed.
  const swapped = await half(true);
  await rename(swapped.path, path.join(root, 'moved away'));
  await mkdir(path.join(swapped.path, 'theirs'), { recursive: true });
  // A session that comes for a folder whose removal was cut short works in what is left.
  const resumed = await half(true);
  await (await work.acquire(base, resumed.id)).release();
  assert.deepEqual((await readdir(resumed.path)).sort(), ['.gitignore', 'left.md']);
  await assert.rejects(work.acquire(base, unmarked.id));
  now += 2 * week;
  await work.cleanup(said);
  await assert.rejects(stat(cut.path), { code: 'ENOENT' });
  assert.ok(!told.includes(cut.id));
  assert.deepEqual(await readdir(unmarked.path), ['left.md']);
  assert.deepEqual(await readdir(swapped.path), ['theirs']);
  // What is written of an id is written while a folder of it is kept, and not after.
  const fresh = randomUUID();
  await (await work.acquire(base, fresh)).release();
  assert.equal(await work.whileKept(fresh, async () => 'written'), 'written');
  assert.equal(await work.whileKept(randomUUID(), async () => 'written'), undefined);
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
    ['joinTask', 3],
    ['renameTask', 3],
  ] as const) {
    assert.ok(forwardedAgent.includes(method));
    assert.equal(hostArity[method], taken);
  }
});

test('an agent is told when other sessions of its task work in its folder', () => {
  const alone = prompts.workFolder('/work/x', 7);
  const shared = prompts.workFolder('/work/x', 7, {
    board: '/work/x/.sessions/board.md',
    notes: '/work/x/.sessions/1/notes.md',
  });
  assert.doesNotMatch(alone, /Other sessions of the same task/);
  assert.match(shared, /Other sessions of the same task work in this folder too/);
  assert.match(shared, /Deliverables and their dependencies belong outside work/);
  assert.doesNotMatch(prompts.sessionWork('/work/x', 7), /Other sessions of the same task/);
  assert.match(prompts.sessionWork('/work/x', 7, undefined, {}), /Other sessions of the same task/);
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
  // What the person's device saves a result with: the vault's own folders.
  service.saveResult = async (source, to) => {
    const { root } = files.get(to.scopeId);
    await mkdir(path.dirname(path.join(root, to.path)), { recursive: true });
    await cp(source, path.join(root, to.path), { recursive: true });
    return to;
  };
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
    yours,
    service,
    serve,
    events,
    changed,
    run,
    asked,
    sandbox,
  };
}
/** What a Sandbox holds beside what its sessions tell each other (`task-board.ts`). */
const holds = async (sandbox: string) =>
  (await readdir(sandbox)).filter((name) => name !== '.sessions').sort();
const make = (name: string) => `run: echo made > "$IRORI_SESSION_WORK/${name}"`;
/** Rewrites what is kept of a work folder as an earlier version left it: no kind of work. */
async function asBefore(data: string, id: string) {
  const records = path.join(data, 'session-work');
  let found = 0;
  for (const name of await readdir(records)) {
    const file = path.join(records, name);
    const { place: _place, ...record } = JSON.parse(await readFile(file, 'utf8'));
    if (record.id !== id) continue;
    await writeFile(file, JSON.stringify(record));
    found++;
  }
  assert.ok(found);
}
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
    assert.deepEqual(await holds(await sandbox(id)), ['.gitignore', 'chart.md', 'suppliers.md']);
  },
);

test(
  'a new conversation in a task works in the task’s Sandbox, and so does a copy of one',
  fixtureOptions,
  async (t) => {
    const { home, space, vault, service, serve, run, asked, sandbox } = await desk(t);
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
    assert.deepEqual(await holds(await sandbox(first)), ['.gitignore', 'figures.md', 'report.md']);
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
    // A copy of a session is a session of the same task, and works in its folder.
    const asks = async (id: string) =>
      (await service.conversation(space.scopeId, 'codex', id)).events
        .filter((event) => event.role === 'user')
        .at(-1)!;
    const copy = await service.fork(space.scopeId, joined, (await asks(joined)).id!);
    await run(copy, 'Try another way');
    assert.equal((await asked()).at(-1)!.work, await sandbox(first));
    // Its run is logged with the task, under no id of its own.
    const logs = new WorkLog(path.join(home, 'irori', 'logs'));
    const logged = (await logs.read(first)).entries.at(-1)!;
    assert.ok(logged.type === 'run' && logged.session.id === copy);
    assert.deepEqual(await readdir(logs.usual), [first + '.md']);
    const after = await service.taskList(space.scopeId);
    assert.deepEqual(
      after.map((task) => [task.id, task.partOf]),
      [[first, undefined]],
    );
    assert.deepEqual(
      after[0].sessions.map((session) => session.id).sort(),
      [first, joined, copy].sort(),
    );
    // So is a copy of a conversation that has no task yet: the first file there begins it.
    const plain = service.createConversation(space.scopeId, 'codex');
    await run(plain, 'Only answer');
    const twin = await service.fork(space.scopeId, plain, (await asks(plain)).id!);
    await run(twin, `Now write it\n${make('twin.md')}`);
    assert.ok((await stat(path.join(await sandbox(plain), 'twin.md'))).isFile());
    const begun = (await service.taskList(space.scopeId)).find((task) => task.id === plain)!;
    assert.deepEqual(begun.sessions.map((session) => session.id).sort(), [plain, twin].sort());
    assert.deepEqual(
      (await logs.read(plain)).entries.map((entry) => entry.type === 'run' && entry.session.id),
      [plain, twin],
    );
    assert.deepEqual(await holds(logs.usual), [first + '.md', plain + '.md'].sort());
    // And so is a new conversation opened beside one that has no file yet: the first file
    // of either begins the task of both.
    const talk = service.createConversation(space.scopeId, 'codex');
    await run(talk, 'Only talk');
    const next = await service.createTaskConversation(space.scopeId, 'codex', talk);
    await run(next, `Now write it\n${make('next.md')}`);
    assert.ok((await stat(path.join(await sandbox(talk), 'next.md'))).isFile());
    const both = (await service.taskList(space.scopeId)).find((task) => task.id === talk)!;
    assert.deepEqual(both.sessions.map((session) => session.id).sort(), [talk, next].sort());
    // Another vault's conversation is not one to begin a task beside.
    const apart = service.createConversation(space.scopeId, 'codex');
    await run(apart, 'Only talk here');
    const far = await vault('Far');
    await assert.rejects(
      service.createTaskConversation(far.scopeId, 'codex', apart),
      /This task no longer exists|このタスクはありません/,
    );
    // Deleting the conversation that began a task leaves the task and its other sessions.
    await service.deleteConversation(first);
    const left = (await service.taskList(space.scopeId)).find((task) => task.id === first)!;
    assert.deepEqual(left.sessions.map((session) => session.id).sort(), [joined, copy].sort());
    assert.equal(left.title, 'Draft the report');
    assert.ok((await stat(path.join(await sandbox(first), 'report.md'))).isFile());
  },
);

test(
  'a conversation already begun goes on in a task, where its own work is',
  fixtureOptions,
  async (t) => {
    const { space, vault, you, service, run, asked, sandbox, home } = await desk(t);
    const task = service.createConversation(space.scopeId, 'codex');
    await run(task, `Draft the report\n${make('report.md')}`);
    const talk = service.createConversation(space.scopeId, 'codex');
    await run(talk, 'Only talk');
    const join = (id: string, to = task, scopeId = space.scopeId) =>
      service.joinTask(scopeId, id, to);
    await join(talk);
    const [listed] = await service.taskList(space.scopeId);
    assert.deepEqual(listed.sessions.map((session) => session.id).sort(), [task, talk].sort());
    await run(talk, 'Read it\nrun: cat "$IRORI_SESSION_WORK/report.md"');
    const request = (await asked()).at(-1)!;
    assert.equal(request.work, await sandbox(task));
    assert.match(request.message, /Other sessions of the same task/);
    const logged = (await new WorkLog(path.join(home, 'irori', 'logs')).read(task)).entries.at(-1)!;
    assert.ok(logged.type === 'run' && logged.session.id === talk);

    // One in a task already, or with files of its own, stays where it is.
    const inTask = /in a task already|すでにタスクに入っています/;
    await assert.rejects(join(talk), inTask);
    const other = service.createConversation(space.scopeId, 'codex');
    await run(other, `Draft another\n${make('other.md')}`);
    await assert.rejects(join(other), inTask);
    // So does one whose work is elsewhere, and one of no such task.
    const apart = service.createConversation(space.scopeId, 'codex');
    await run(apart, 'Only talk');
    await assert.rejects(join(apart, randomUUID()), /no longer exists|このタスクはありません/);
    const far = await vault('Far');
    const abroad = service.createConversation(far.scopeId, 'codex');
    await run(abroad, 'Only talk', { scopeId: far.scopeId });
    const elsewhere = /not where this conversation works|作業場所にありません/;
    await assert.rejects(join(abroad, task, far.scopeId), elsewhere);
    // The irori agent's works in the vault it is centred on.
    const workspace = randomUUID();
    const yours = { scopeId: you.id, workspace, brains: [space.scopeId] };
    const centred = service.createConversation(you.id, 'codex', workspace);
    await run(centred, 'Only talk', { ...yours, centerId: space.scopeId });
    await service.joinTask(you.id, centred, task, workspace);
    const loose = service.createConversation(you.id, 'codex', workspace);
    await run(loose, 'Only talk', yours);
    await assert.rejects(service.joinTask(you.id, loose, task, workspace), elsewhere);
    // Nothing moves under a run.
    const busy = run(apart, 'Work\nrun: sleep 1');
    await until(async () =>
      (await service.conversationList(space.scopeId)).some(
        (row) => row.id === apart && 'running' in row && row.running,
      ),
    );
    await assert.rejects(join(apart), /Stop|停止/);
    await busy;
    await join(apart);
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
    // What an earlier version left: files in the conversation's folder, and no record of a
    // task or of a kind of work.
    await writeFile(path.join(await sandbox(old), 'notes.md'), 'kept');
    await asBefore(data, old);
    assert.deepEqual(await readdir(path.join(data, 'tasks')).catch(() => []), []);
    const [task] = await service.taskList(space.scopeId);
    assert.equal(task.id, old);
    assert.equal(task.title, 'An earlier conversation');
    assert.deepEqual(await readdir(path.join(data, 'tasks')), [old + '.json']);
    // A folder whose conversation was deleted is still a task, with no session.
    const gone = service.createConversation(space.scopeId, 'codex');
    await run(gone, `Leave a file\n${make('left.md')}`);
    await rm(path.join(data, 'tasks', gone + '.json'));
    await asBefore(data, gone);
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
  'a message in a conversation whose work folder holds what irori has no record of names that folder in its vault',
  fixtureOptions,
  async (t) => {
    const { service, space, run } = await desk(t);
    t.after(() => setLanguage('ja'));
    const id = service.createConversation(space.scopeId, 'codex');
    const place = `contents/work/.irori-sessions/${id}`;
    await mkdir(path.join(space.root, place), { recursive: true });
    await writeFile(path.join(space.root, place, 'draft'), 'keep');
    for (const [language, message] of [
      ['ja', `作業フォルダ ${place} に、irori の記録にないファイルがあります。`],
      ['en', `The work folder ${place} holds files that irori has no record of.`],
    ] as const) {
      setLanguage(language);
      const events = await run(id, 'Answer');
      assert.equal(events.at(-1)?.outcome, 'failed');
      assert.deepEqual(
        events.filter((event) => event.type === 'error').map((event) => event.text),
        [message],
      );
    }
    assert.equal(await readFile(path.join(space.root, place, 'draft'), 'utf8'), 'keep');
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
    // A host names the session that handed a task over by its conversation: the task that
    // conversation is in is known here. One this device does not know stands as it is.
    // So is the task of one that is about to join with its first instruction.
    const joined = await service.createTaskConversation(space.scopeId, 'codex', mine);
    await run(joined, 'Join in');
    const reserved = await service.createTaskConversation(space.scopeId, 'codex', mine);
    const elsewhere = randomUUID();
    const parts = await service.withOwnSessions(
      [joined, reserved, mine, elsewhere].map((partOf) =>
        listed(randomUUID(), { partOf, sessions: [kept] }),
      ),
    );
    assert.deepEqual(
      parts.map((task) => task.partOf),
      [mine, mine, mine, elsewhere],
    );
    // Named from the host's list, a task kept here is named here, and no other is.
    const far = randomUUID();
    changed.length = 0;
    assert.equal(await service.renameKept(far, mine, 'Fourth quarter'), true);
    assert.deepEqual(changed, [far, you.id]);
    assert.equal((await service.withOwnSessions([listed(mine, copy)]))[0].title, 'Fourth quarter');
    assert.equal(await service.renameKept(far, theirs, 'Not here'), false);
    assert.deepEqual(await readdir(path.join(data, 'tasks')), [mine + '.json']);
    // One whose folder is here and whose name is not kept yet, as after an update, too.
    const unnamed = service.createConversation(space.scopeId, 'codex');
    await run(unnamed, `Draft another\n${make('other.md')}`);
    await rm(path.join(data, 'tasks', unnamed + '.json'));
    assert.equal(await service.renameKept(far, unnamed, 'Named from the list'), true);
    assert.equal(
      (await service.taskList(space.scopeId)).find((task) => task.id === unnamed)?.title,
      'Named from the list',
    );
  },
);

test(
  'a copy goes on in a folder from before, with the conversation it was copied from gone',
  fixtureOptions,
  async (t) => {
    const { data, you, service, run, asked } = await desk(t);
    const workspace = randomUUID();
    const irori = { scopeId: you.id, workspace };
    // An earlier version left the irori agent's folder in a workspace with no kind of
    // work: only the conversation it began with says what it is.
    const old = service.createConversation(you.id, 'codex', workspace);
    assert.equal(
      outcome(await run(old, 'Plan the week\nrun: echo plan > plan.md', irori)),
      'completed',
    );
    await asBefore(data, old);
    const asks = (await service.conversation(you.id, 'codex', old, workspace)).events
      .filter((event) => event.role === 'user')
      .at(-1)!;
    const copy = await service.fork(you.id, old, asks.id!, workspace);
    // Written down as the copy is made, it is known with that conversation deleted.
    assert.deepEqual(
      (await new SessionWork(data).find(old)).map((item) => item.place),
      ['local'],
    );
    await service.deleteConversation(old);
    assert.equal(outcome(await run(copy, 'Go on', irori)), 'completed');
    const requests = await asked(you.root);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].work, requests[0].work);
  },
);

test(
  'an old folder is named as its conversation is, whatever is asked next',
  fixtureOptions,
  async (t) => {
    const { data, space, service, run, sandbox } = await desk(t);
    const old = service.createConversation(space.scopeId, 'codex');
    await run(old, 'Plan the offsite');
    // An earlier version left files there, and kept no task and no kind of work.
    await writeFile(path.join(await sandbox(old), 'plan.md'), 'kept');
    await asBefore(data, old);
    assert.equal(outcome(await run(old, 'continue')), 'completed');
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
    // The irori agent's work is logged with the workspace it was done in.
    const [line] = (await new WorkLog(path.join(home, 'irori', 'logs')).read(plain)).entries;
    assert.ok(line.type === 'run');
    assert.deepEqual(
      [line.session.owner.kind, line.session.workspace, line.request],
      ['irori-agent', workspace, 'Plan the week\nrun: echo plan > plan.md'],
    );
  },
);

test(
  'sessions of a task centred on an SSH host take its copy in turn',
  fixtureOptions,
  async (t) => {
    const { data, home, space, you, yours, service, serve, events, run, sandbox } = await desk(t);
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
    // The folder says from when it is made that it is that vault's copy.
    assert.equal((await new SessionWork(data).find(first))[0].place, `remote:${far}`);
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
    // Refused before its turn was taken: it is no session of the task yet.
    assert.equal((await service.taskList(you.id, workspace))[0].sessions.length, 1);
    await service.cancel(you.id, first);
    await until(() => events.some((event) => event.type === 'done' && event.runId === held));
    // Then it takes the same copy, by the task's id and not its own.
    assert.equal(
      outcome(await run(joined, 'Add to it\nrun: cat draft.md && echo more > more.md', centred)),
      'completed',
    );
    assert.deepEqual(opened, [first, first, first]);
    // The host is given what its sessions tell each other with the rest.
    assert.deepEqual(stored.map((file) => file.path).sort(), [
      '.sessions/board.md',
      'draft.md',
      'more.md',
    ]);
    assert.deepEqual(await holds(folder), ['.gitignore', 'draft.md', 'more.md']);
    // A session with no centre would have the copy replaced under it: it does not join.
    const plain = await service.createTaskConversation(you.id, 'codex', first, workspace);
    assert.equal(outcome(await run(plain, 'Join in', { scopeId: you.id, workspace })), 'failed');
    assert.deepEqual(await holds(folder), ['.gitignore', 'draft.md', 'more.md']);
    const [task] = await service.taskList(you.id, workspace);
    assert.equal(task.centerId, far);
    assert.equal(task.sessions.length, 2);
    // While the copy is out, a report for another session of the task waits for it, and
    // an instruction that waited stays in its queue: no turn is taken and then refused.
    const lentWords = /Another session of this task is using|SSH 側の作業場所を使っています/;
    const handing = { ...centred, brains: [far, space.scopeId] };
    assert.equal(
      outcome(await run(joined, 'Hand over\nrun: irori call vault-kb "hold"', handing)),
      'completed',
    );
    const read = () => service.conversation(you.id, 'codex', joined, workspace);
    const [sub] = (await read()).subSessions ?? [];
    assert.equal(sub?.state, 'working');
    const outs = opened.length;
    const busy = service.start({
      ...centred,
      agent: 'codex',
      conversationId: first,
      prompt: 'hold',
    });
    await until(() => opened.length === outs + 1);
    const mark = events.length;
    const turns = () =>
      events.filter(
        (event) =>
          event.type === 'done' && event.conversationId === joined && event.outcome === 'completed',
      ).length;
    const turned = turns();
    await service.stopSubSession(sub.task);
    await until(() => service.reportsWaiting);
    // Nothing of a turn is taken for the report meanwhile: read as the window reads it.
    assert.deepEqual((await read()).queued, []);
    assert.equal(service.reportsWaiting, true);
    assert.equal(turns(), turned);
    assert.ok(!events.slice(mark).some((event) => event.conversationId === joined));
    await service.queueMessage({
      ...centred,
      agent: 'codex',
      conversationId: joined,
      prompt: 'Read on\nrun: cat more.md',
    });
    assert.equal(turns(), turned);
    assert.ok(!events.slice(mark).some((event) => event.conversationId === joined));
    await assert.rejects(service.startNextQueued(you.id, joined, undefined, workspace), lentWords);
    assert.equal((await read()).queued.length, 1);
    assert.equal(opened.length, outs + 1);
    assert.equal(service.reportsWaiting, true);
    // With the copy back, the instruction starts from the queue, and the report follows it.
    await service.cancel(you.id, first);
    await until(() => events.some((event) => event.type === 'done' && event.runId === busy));
    // An instruction sent past the queue is refused once the copy was taken for it, and
    // gives the copy up.
    const past = await run(joined, 'Past the queue', centred);
    assert.equal(outcome(past), 'failed');
    assert.match(words(past), /There are queued instructions|送信待ちがあります/);
    await service.startNextQueued(you.id, joined, undefined, workspace);
    await until(() => turns() === turned + 2);
    assert.equal(service.reportsWaiting, false);
    const said = (await read()).events;
    assert.ok(said.some((event) => event.role === 'user' && event.text?.startsWith('Read on')));
    assert.ok(said.some((event) => event.role === 'user' && event.delegate?.state === 'stopped'));
    assert.deepEqual((await read()).queued, []);
    const reserved = await service.createTaskConversation(you.id, 'codex', first, workspace);
    // A sync that fails leaves the copy free and the unsent files where they are: the
    // task's next session starts, works on them and sends them.
    broken = true;
    const unsent = await run(first, 'More\nrun: echo late > late.md', centred);
    assert.equal(outcome(unsent), 'failed');
    assert.match(words(unsent), /Cannot sync to SSH|SSH に同期できません/);
    broken = false;
    assert.deepEqual(stored.map((file) => file.path).sort(), [
      '.sessions/board.md',
      'draft.md',
      'more.md',
    ]);
    assert.equal(outcome(await run(joined, 'Read it\nrun: cat late.md', centred)), 'completed');
    assert.deepEqual(stored.map((file) => file.path).sort(), [
      '.sessions/board.md',
      'draft.md',
      'late.md',
      'more.md',
    ]);
    // A copy an earlier version made says no kind. It is the copy of the vault its
    // conversation is centred on: no session with another centre joins it, and its own go on.
    await asBefore(data, first);
    const before = await service.createTaskConversation(you.id, 'codex', first, workspace);
    assert.equal(outcome(await run(before, 'Join in', { scopeId: you.id, workspace })), 'failed');
    // Asked of its own conversation alone, as when nothing listed it first. While where the
    // workspaces are cannot be read, nobody knows what the folder is, and it is not written
    // down as work done here.
    await asBefore(data, first);
    const where = yours.workspaceWorkPath;
    yours.workspaceWorkPath = async () => {
      throw Error('The record cannot be read');
    };
    await assert.rejects(
      service.createTaskConversation(you.id, 'codex', first, workspace),
      /conversation it began with is gone|始めた会話が残っていない/,
    );
    yours.workspaceWorkPath = where;
    assert.equal(outcome(await run(first, 'Read on\nrun: cat late.md', centred)), 'completed');
    assert.equal(outcome(await run(before, 'Join in\nrun: cat more.md', centred)), 'completed');
    // Emptied on both sides, the folder is still the host's copy: a session with no centre
    // writes nothing there for the next checkout to take away.
    assert.equal(outcome(await run(first, 'Clear it\nrun: rm -f *.md', centred)), 'completed');
    assert.deepEqual(
      stored.map((file) => file.path),
      ['.sessions/board.md'],
    );
    const stray = await run(reserved, 'Plan here\nrun: echo plan > plan.md', {
      scopeId: you.id,
      workspace,
    });
    assert.equal(outcome(stray), 'failed');
    assert.deepEqual(await holds(folder), ['.gitignore']);
    assert.equal(
      outcome(await run(first, 'Go on\nrun: echo next > next.md', centred)),
      'completed',
    );
    assert.deepEqual(stored.map((file) => file.path).sort(), ['.sessions/board.md', 'next.md']);
    // A vault of this device that is reached over SSH from now on: the conversation that
    // began a task in it goes on in the workspace's copy, and the task is of that place.
    const near = { scopeId: you.id, workspace, centerId: space.scopeId, brains: [space.scopeId] };
    const began = service.createConversation(you.id, 'codex', workspace);
    assert.equal(
      outcome(await run(began, 'Start here\nrun: echo near > near.md', near)),
      'completed',
    );
    assert.equal((await new SessionWork(data).find(began))[0].place, 'local');
    assert.equal((await service.taskList(space.scopeId))[0].id, began);
    const early = await service.createTaskConversation(you.id, 'codex', began, workspace);
    assert.equal(outcome(await run(early, 'Join in\nrun: cat near.md', near)), 'completed');
    reached.push(onHost(space.scopeId, 'KB'));
    // A session that is of the task already goes on there too, before any other does.
    assert.equal(outcome(await run(early, 'Go on\nrun: echo copy > copy.md', near)), 'completed');
    assert.equal(outcome(await run(began, 'Read it\nrun: cat copy.md', near)), 'completed');
    const copies = await service.taskList(you.id, workspace);
    assert.equal(copies.find((item) => item.id === began)?.centerId, space.scopeId);
    const beside = await service.createTaskConversation(you.id, 'codex', began, workspace);
    assert.equal(outcome(await run(beside, 'Join in\nrun: cat copy.md', near)), 'completed');
    assert.deepEqual(ofOthers.map((file) => file.path).sort(), ['.sessions/board.md', 'copy.md']);
    // What the first folder held stays where it was.
    assert.equal(await readFile(path.join(await sandbox(began), 'near.md'), 'utf8'), 'near\n');
    // On a device whose copy went with its time, a task that goes on in the host's copy is
    // not new: it is named as its conversation is, not from the request that brought it back.
    const records = path.join(data, 'session-work');
    for (const name of await readdir(records)) {
      const file = path.join(records, name);
      const record = JSON.parse(await readFile(file, 'utf8'));
      if (record.id === first)
        await writeFile(file, JSON.stringify({ ...record, lastUse: Date.now() - week - 1 }));
    }
    serve().startWorkCleanup();
    await until(async () => !(await stat(folder).catch(() => 0)));
    await until(async () => !(await readdir(path.join(data, 'tasks'))).includes(first + '.json'));
    assert.equal(outcome(await run(first, 'Carry on\nrun: cat next.md', centred)), 'completed');
    const back = (await service.taskList(you.id, workspace)).find((item) => item.id === first);
    assert.equal(back?.title, 'Draft on the host');
  },
);

test(
  'a Sandbox that is emptied is still the work it was, and takes no session of another',
  fixtureOptions,
  async (t) => {
    const { home, space, you, service, run } = await desk(t);
    const workspace = randomUUID();
    const far = randomUUID();
    let opened = 0;
    service.remote = {
      list: () => [
        {
          scopeId: far,
          name: 'Far',
          root: '/far/vault',
          kind: 'personal',
          knowledge: ['Knowledge_Base'],
          contents: ['contents'],
          host: { id: randomUUID(), name: 'far' },
        },
      ],
      brief: async () => ({}),
      openWork: async () => ({ token: `lease-${++opened}`, path: '/far/work', files: [] }),
      closeWork: async () => {},
    } as unknown as RemoteVaults;
    const irori = { scopeId: you.id, workspace };
    const plain = service.createConversation(you.id, 'codex', workspace);
    await run(plain, 'Plan the week\nrun: echo plan > plan.md', irori);
    const folder = path.join(
      home,
      'irori',
      'workspaces',
      workspace,
      'work',
      '.irori-sessions',
      plain,
    );
    const late = await service.createTaskConversation(you.id, 'codex', plain, workspace);
    // The plan is gone before the reserved session says a word. What an agent keeps for
    // itself is still there, and is nothing a copy of a host may be written over.
    await rm(path.join(folder, 'plan.md'));
    await mkdir(path.join(folder, '.notes'));
    await writeFile(path.join(folder, '.notes', 'next.md'), 'kept');
    const [empty] = await service.taskList(you.id, workspace);
    assert.equal(empty.id, plain);
    assert.deepEqual((await service.taskSandbox(you.id, plain, workspace)).files, []);
    const elsewhere =
      /Sandbox is not where this conversation works|Sandbox は、この会話の作業場所にありません/;
    // Centred on a vault on an SSH host, its work would be that vault's copy, in this folder.
    const onHost = { ...irori, centerId: far, brains: [far] };
    const refused = await run(late, 'Start over on the host', onHost);
    assert.equal(outcome(refused), 'failed');
    assert.match(words(refused), elsewhere);
    assert.equal(opened, 0);
    assert.equal(await readFile(path.join(folder, '.notes', 'next.md'), 'utf8'), 'kept');
    // Centred on a vault of this device, its work would be in that vault's work folder.
    const inVault = { ...irori, centerId: space.scopeId, brains: [space.scopeId] };
    assert.match(words(await run(late, 'Start over in the vault', inVault)), elsewhere);
    await assert.rejects(stat(path.join(space.root, 'contents', 'work')), { code: 'ENOENT' });
    // Refused each time before it was made, it is sent as the workspace's own work, and joins.
    assert.equal(outcome(await run(late, 'Go on\nrun: echo again > again.md', irori)), 'completed');
    assert.deepEqual(await holds(folder), ['.gitignore', '.notes', 'again.md']);
    const [task] = await service.taskList(you.id, workspace);
    assert.deepEqual([task.id, task.title, task.sessions.length], [plain, 'Plan the week', 2]);
  },
);

test(
  'a used folder nobody is known to have worked in takes no new session',
  fixtureOptions,
  async (t) => {
    const { data, home, space, you, work, service, run } = await desk(t);
    const workspace = randomUUID();
    // An earlier version kept no kind of work with a folder.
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
    // The same id can keep a second folder where its kind is known, in a vault's work
    // folder. A session begun for the task is refused where nobody knows the folder,
    // before it is made, and is taken where somebody does.
    const twin = await kept.acquire(await work.prepare(space.scopeId), orphan.id);
    await writeFile(path.join(twin.path, 'twin.md'), 'kept');
    await twin.release();
    const irori = { scopeId: you.id, workspace };
    const late = await service.createTaskConversation(you.id, 'codex', orphan.id, workspace);
    const refused = await run(late, 'Go on', irori);
    assert.equal(outcome(refused), 'failed');
    assert.match(words(refused), unplaced);
    assert.deepEqual((await service.taskList(you.id, workspace))[0].sessions, []);
    const centred = { ...irori, centerId: space.scopeId, brains: [space.scopeId] };
    assert.equal(outcome(await run(late, 'Go on\nrun: cat twin.md', centred)), 'completed');
    // What says the kind of an earlier folder, its conversation, can go once a session was
    // begun for its task: the kind was written down then, and the session joins.
    const plain = service.createConversation(you.id, 'codex', workspace);
    assert.equal(outcome(await run(plain, 'Plan\nrun: echo plan > plan.md', irori)), 'completed');
    await asBefore(data, plain);
    const next = await service.createTaskConversation(you.id, 'codex', plain, workspace);
    assert.equal((await kept.find(plain))[0].place, 'local');
    await service.deleteConversation(plain);
    assert.equal(outcome(await run(next, 'Go on\nrun: cat plan.md', irori)), 'completed');
    // In a vault's work folder such a folder is work done here, named first or not.
    const inVault = await left(await work.prepare(space.scopeId));
    await service.renameTask(space.scopeId, inVault.id, 'Vault leftovers');
    const joined = await service.createTaskConversation(space.scopeId, 'codex', inVault.id);
    assert.equal(
      outcome(await run(joined, 'Read it\nrun: cat "$IRORI_SESSION_WORK/left.md"')),
      'completed',
    );
    const [listed] = await service.taskList(space.scopeId);
    assert.deepEqual(
      [listed.id, listed.title, listed.sessions.length],
      [inVault.id, 'Vault leftovers', 1],
    );
    // From then on its record says so.
    assert.equal((await kept.find(inVault.id))[0].place, 'local');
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
    const { entries: lines, damaged } = await logs.read(first);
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
    assert.deepEqual(await readdir(folder), [first + '.md']);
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
    const last = (await logs.read(first)).entries.at(-1)!;
    assert.ok(last.type === 'deleted');
    assert.deepEqual(last.files, ['report.md']);
    assert.equal((await logs.read(first)).entries.length, 5);
  },
);

test(
  'what a vault’s SSH host sends is logged once, with the task of the conversation that handed the work',
  fixtureOptions,
  async (t) => {
    const { home, space, service, run } = await desk(t);
    const logs = new WorkLog(path.join(home, 'irori', 'logs'));
    const first = service.createConversation(space.scopeId, 'codex');
    await run(first, `Draft the report\n${make('report.md')}`);
    const joined = await service.createTaskConversation(space.scopeId, 'codex', first);
    await run(joined, 'Go on');
    const far = randomUUID();
    const sent = (task: string): SentLogEntry => ({
      scopeId: far,
      task,
      title: 'Named on the host',
      entry: {
        type: 'run',
        // It ended before what was done here since, and arrives after it.
        at: '2026-12-31T00:00:00.000Z',
        runId: randomUUID(),
        session: {
          id: randomUUID(),
          title: 'Theirs',
          agent: 'claude',
          model: null,
          owner: { kind: 'vault', id: far, name: 'Far' },
        },
        origin: 'hand-off',
        request: 'Read the archive',
        outcome: 'completed',
        changes: [],
      },
    });
    const handed = sent(joined);
    await service.keepLog(handed);
    await service.keepLog(handed);
    const { entries, damaged } = await logs.read(first);
    assert.equal(damaged, 0);
    assert.deepEqual(
      entries.map((entry) => entry.type === 'run' && entry.request.split('\n')[0]),
      ['Read the archive', 'Draft the report', 'Go on'],
    );
    // A task of the vault's own is known on the host alone, which says what it is called.
    const theirs = sent(randomUUID());
    await service.keepLog(theirs);
    const text = await readFile(path.join(logs.usual, theirs.task + '.md'), 'utf8');
    assert.ok(text.startsWith('# Named on the host\n'));
    assert.deepEqual(await holds(logs.usual), [first, theirs.task].map((id) => id + '.md').sort());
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
    // Alone in the folder, a run lists the file its command made.
    const alone = await run(first, `Draft the report\n${make('report.md')}`);
    assert.deepEqual(
      alone.find((event) => event.type === 'done')?.changes?.map((change) => change.path),
      [`contents/work/.irori-sessions/${first}/report.md`],
    );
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
    assert.deepEqual(await holds(folder), ['.gitignore', 'a.md', 'b.md', 'report.md']);
    // Neither run's own steps named a file: what one made is not the other's to take back.
    assert.deepEqual(ended(slow)!.changes ?? [], []);
    assert.deepEqual(ended(quick)!.changes ?? [], []);
    assert.deepEqual(await service.runFiles(space.scopeId, slow), []);
    assert.deepEqual(await service.runFiles(space.scopeId, quick), []);
    assert.equal(await readFile(path.join(folder, 'b.md'), 'utf8'), 'b\n');
  },
);

test(
  'when a vault’s work folder is changed, its tasks go on in new folders there',
  fixtureOptions,
  async (t) => {
    const { base, data, home, space, you, work, service, run, sandbox } = await desk(t);
    const first = service.createConversation(space.scopeId, 'codex');
    await run(first, `Draft\n${make('report.md')}`);
    const joined = await service.createTaskConversation(space.scopeId, 'codex', first);
    await run(joined, `Add\n${make('more.md')}`);
    const before = await sandbox(first);
    const chosen = path.join(base, 'elsewhere');
    await mkdir(chosen);
    await work.choose(space.scopeId, chosen);
    // A session of the task goes on first, then the one that began it: in one new folder.
    assert.equal(outcome(await run(joined, `Go on\n${make('next.md')}`)), 'completed');
    assert.equal(
      outcome(await run(first, 'Read it\nrun: cat "$IRORI_SESSION_WORK/next.md"')),
      'completed',
    );
    const after = await sandbox(first);
    assert.notEqual(after, before);
    assert.deepEqual(await holds(after), ['.gitignore', 'next.md']);
    // What the earlier folder holds stays where it is.
    assert.deepEqual(await holds(before), ['.gitignore', 'more.md', 'report.md']);
    const [task] = await service.taskList(space.scopeId);
    assert.deepEqual([task.id, task.title, task.sessions.length], [first, 'Draft', 2]);
    // A new session joins where the Sandbox is now.
    const third = await service.createTaskConversation(space.scopeId, 'codex', first);
    assert.equal(
      outcome(await run(third, 'Join\nrun: cat "$IRORI_SESSION_WORK/next.md"')),
      'completed',
    );
    // The irori agent's work centred on the vault follows it the same way. What an earlier
    // version left in the work folder the vault had before is work done here, not the copy
    // of a host's, whoever asks of it: with the folder set back, it is used again.
    const workspace = randomUUID();
    const centred = {
      scopeId: you.id,
      workspace,
      centerId: space.scopeId,
      brains: [space.scopeId],
    };
    await work.choose(space.scopeId, null);
    const mine = service.createConversation(you.id, 'codex', workspace);
    assert.equal(outcome(await run(mine, 'Plan\nrun: echo plan > plan.md', centred)), 'completed');
    await asBefore(data, mine);
    await work.choose(space.scopeId, chosen);
    assert.equal(outcome(await run(mine, 'Go on\nrun: echo more > more.md', centred)), 'completed');
    await service.createTaskConversation(you.id, 'codex', mine, workspace);
    assert.deepEqual(
      (await new SessionWork(data).find(mine)).map((item) => item.place),
      ['local', 'local'],
    );
    await work.choose(space.scopeId, null);
    assert.equal(outcome(await run(mine, 'Back\nrun: cat plan.md', centred)), 'completed');
    // So is what a vault's work folder of now holds, also one chosen among the irori
    // agent's workspaces, where the copies of hosts' Sandboxes are.
    const among = path.join(home, 'irori', 'workspaces', 'kept');
    await mkdir(among, { recursive: true });
    await work.choose(space.scopeId, among);
    const near = service.createConversation(you.id, 'codex', workspace);
    assert.equal(outcome(await run(near, `Note\n${make('note.md')}`, centred)), 'completed');
    const noted = path.join(await realpath(among), '.irori-sessions', near, 'note.md');
    assert.equal(await readFile(noted, 'utf8'), 'made\n');
    await asBefore(data, near);
    assert.equal(outcome(await run(near, `Read\nrun: cat "${noted}"`, centred)), 'completed');
  },
);

test(
  'what a handed task leaves is logged with the session that handed it, once as it goes',
  fixtureOptions,
  async (t) => {
    const { data, home, space, you, service, serve, events, run } = await desk(t);
    const workspace = randomUUID();
    const irori = { scopeId: you.id, workspace, brains: [space.scopeId] };
    const asking = service.createConversation(you.id, 'codex', workspace);
    const turns = () =>
      events.filter(
        (event) =>
          event.type === 'done' && event.conversationId === asking && event.outcome === 'completed',
      ).length;
    // The vault's agent is asked to leave a file in its own work folder.
    const handed = `$(printf 'Make it\\nrun: echo made > "$IRORI_SESSION_WORK/h.md"')`;
    await run(asking, `Hand over\nrun: irori call vault-kb "${handed}"`, irori);
    // The person's turn, then the turn that takes the report.
    await until(() => turns() === 2 && !service.reportsWaiting);
    const folder = path.join(home, 'irori', 'logs');
    const logs = new WorkLog(folder);
    const lines = (await logs.read(asking)).entries;
    assert.deepEqual(
      lines
        .map((line) => line.type === 'run' && [line.origin ?? 'person', line.session.owner.kind])
        .sort(),
      [
        ['hand-off', 'vault'],
        ['person', 'irori-agent'],
        ['report', 'irori-agent'],
      ],
    );
    const made = lines.find((line) => line.type === 'run' && line.origin === 'hand-off');
    assert.ok(made?.type === 'run');
    assert.deepEqual(made.sandbox, ['h.md']);
    const theirs = made.session.id;
    // Its folder says which log its facts are in.
    const kept = async () => (await new SessionWork(data).find(theirs))[0];
    const { path: held, log } = await kept();
    assert.equal(log, asking);
    const records = path.join(data, 'session-work');
    /** Rewrites what is kept of the folder: left unused past its time, or naming no log. */
    const left = async (change: (record: Record<string, unknown>) => object) => {
      for (const name of await readdir(records)) {
        const file = path.join(records, name);
        const record = JSON.parse(await readFile(file, 'utf8'));
        if (record.id === theirs) await writeFile(file, JSON.stringify(change(record)));
      }
    };
    const old = (record: object) => ({ ...record, lastUse: Date.now() - week - 1 });
    const runs = async (session: string) =>
      (await logs.read(asking)).entries.filter(
        (line) => line.type === 'run' && line.session.id === session,
      ).length;
    // In the vault's list the folder is a part of the task of the session that handed it,
    // not a task of the vault: also for a folder whose record does not say so yet, which
    // is written down as it is listed.
    const part = async () =>
      (await service.taskList(space.scopeId)).find((task) => task.id === theirs)?.partOf;
    assert.equal(await part(), asking);
    await left(({ log: _log, ...record }) => record);
    assert.equal(await part(), asking);
    assert.equal((await kept()).log, asking);
    // A folder that names none yet is logged as the conversation it began with says: for
    // an instruction the person gives that conversation, and for a session they add.
    await left(({ log: _log, ...record }) => record);
    assert.equal(outcome(await run(theirs, 'Say more')), 'completed');
    assert.equal(await runs(theirs), 2);
    assert.equal((await kept()).log, asking);
    await left(({ log: _log, ...record }) => record);
    const added = await service.createTaskConversation(space.scopeId, 'codex', theirs);
    assert.equal(outcome(await run(added, `Add\n${make('j.md')}`)), 'completed');
    assert.equal(await runs(added), 1);
    assert.equal((await kept()).log, asking);
    // The folder goes at its time. One that cannot be removed at once is said to have
    // gone once, in the log its runs are in, and not in one of its own.
    const locked = path.join(held, 'locked');
    await mkdir(locked);
    await writeFile(path.join(locked, 'x.md'), 'x');
    await chmod(locked, 0o500);
    t.after(() => chmod(locked, 0o700).catch(() => {}));
    const gone = async () =>
      (await logs.read(asking)).entries.filter((line) => line.type === 'deleted');
    await left(({ log: _log, ...record }) => old(record));
    serve().startWorkCleanup();
    await until(async () => (await gone()).length > 0);
    const [once] = await gone();
    assert.ok(once.type === 'deleted');
    assert.deepEqual([once.files, once.session], [['h.md', 'j.md', 'locked/x.md'], theirs]);
    // As root nothing is locked, and the folder goes at the first try.
    if (process.getuid?.() === 0) return;
    // Used again, it is said to go again at its later time. The vault's own conversation
    // of it is deleted meanwhile: the folder still says where.
    assert.equal(outcome(await run(added, `Go on\n${make('k.md')}`)), 'completed');
    await service.deleteConversation(theirs);
    assert.equal(
      outcome(await run(added, 'Read\nrun: cat "$IRORI_SESSION_WORK/k.md"')),
      'completed',
    );
    assert.equal(await runs(added), 3);
    await left(old);
    serve().startWorkCleanup();
    await until(async () => (await gone()).length > 1);
    serve().startWorkCleanup();
    await chmod(locked, 0o700);
    serve().startWorkCleanup();
    await until(async () => !(await stat(held).catch(() => 0)));
    // What the first try could remove it did: the second line names what was there then.
    const said = (await gone()).map((line) => (line.type === 'deleted' ? line : undefined));
    assert.deepEqual(
      said.map((line) => line?.session),
      [theirs, theirs],
    );
    for (const name of ['k.md', 'locked/x.md']) assert.ok(said[1]?.files.includes(name));
    assert.deepEqual(await readdir(folder), [asking + '.md']);
  },
);

test(
  'a vault host’s copy for the person’s device is a task its own agent does not join',
  fixtureOptions,
  async (t) => {
    const { data, files, space, work, service } = await desk(t);
    // What `HostedWork` leaves for an irori agent's session centred on the vault.
    const kept = new SessionWork(data);
    const base = await work.prepare(space.scopeId);
    const empty = randomUUID();
    const used = randomUUID();
    const sent = randomUUID();
    for (const id of [empty, used, sent]) {
      const session = await kept.acquire(base, id, { place: 'hosted' });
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
    // A copy an earlier version made says no kind. On the vault's host, where no
    // conversation began it and it is laid out as a copy, it is the device's all the same.
    const earlier = randomUUID();
    const made = await kept.acquire(base, earlier);
    await mkdir(path.join(made.path, 'center'));
    await writeFile(path.join(made.path, 'center', 'draft.md'), 'x');
    await made.release();
    // The host's own keeper of copies goes on with one an earlier version made, before
    // anything listed it, and says from then on that it is one.
    const copies = new HostedWork(data, work);
    const unlisted = randomUUID();
    const before = await kept.acquire(base, unlisted);
    await mkdir(path.join(before.path, 'center'));
    await writeFile(path.join(before.path, 'center', 'draft.md'), 'x');
    await before.release();
    const lease = await copies.open(space.scopeId, unlisted);
    assert.deepEqual(
      lease.files.map((file) => file.path),
      ['draft.md'],
    );
    await copies.close(space.scopeId, lease.token);
    assert.equal((await kept.find(unlisted))[0].place, 'hosted');
    // A folder of the host's own agent, its conversation gone, may hold a directory of
    // such a name beside its files: it is the host's own work.
    const own = randomUUID();
    const mine = await kept.acquire(base, own);
    await mkdir(path.join(mine.path, 'center'));
    await writeFile(path.join(mine.path, 'center', 'a.md'), 'x');
    await writeFile(path.join(mine.path, 'notes.md'), 'x');
    await mine.release();
    const host = new AgentService(files, () => {});
    host.workFolder = (scopeId) => work.prepare(scopeId);
    host.workPlace = async (scopeId) => (await work.folder(scopeId)).path;
    t.after(() => host.cancel());
    assert.deepEqual(
      (await host.taskList(space.scopeId)).map((task) => [task.id, task.hosted]).sort(),
      [
        [earlier, true],
        [own, undefined],
        [unlisted, true],
        [used, true],
      ].sort(),
    );
    await assert.rejects(
      host.createTaskConversation(space.scopeId, 'codex', earlier),
      /of the irori agent’s sessions|of the irori agent's sessions|irori agent のセッションのもの/,
    );
    // Past its time a copy goes, and the host tells the log nothing of it: what goes with
    // the Sandbox is named on the device, from the files that one has. What the host's own
    // agent made there is named as that vault's.
    const facts: SentLogEntry[] = [];
    host.sendLog = async (fact) => void facts.push(fact);
    const records = path.join(data, 'session-work');
    for (const name of await readdir(records)) {
      const file = path.join(records, name);
      const record = JSON.parse(await readFile(file, 'utf8'));
      if ([used, own].includes(record.id))
        await writeFile(file, JSON.stringify({ ...record, lastUse: Date.now() - week - 1 }));
    }
    host.startWorkCleanup();
    for (const id of [used, own])
      await until(async () => !(await stat(path.join(base, '.irori-sessions', id)).catch(() => 0)));
    assert.deepEqual(
      facts.map(({ scopeId, task, entry }) => [
        scopeId,
        task,
        entry.type === 'deleted' && entry.files,
      ]),
      [[space.scopeId, own, ['center/a.md', 'notes.md']]],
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

test(
  'an agent names where a result goes, the person takes it out, and the log says both',
  fixtureOptions,
  async (t) => {
    const { space, service, run, sandbox, home, serve } = await desk(t);
    const id = service.createConversation(space.scopeId, 'codex');
    await run(id, 'Draft the report\nrun: irori destination report.md contents/reports/');
    // Said before anything is made: the task has begun with what was asked.
    const [begun] = await service.taskList(space.scopeId);
    assert.equal(begun.title, 'Draft the report');
    const to = { scopeId: space.scopeId, path: 'contents/reports/report.md' };
    assert.deepEqual(begun.results, [{ file: 'report.md', to }]);
    await run(id, `Write it\n${make('report.md')}`);
    await run(id, `Keep notes\nrun: mkdir -p "$IRORI_SESSION_WORK/notes/.cache"`);
    await run(id, `Keep more\n${make('notes/a.md')}`);
    const before = await service.taskSandbox(space.scopeId, id);
    assert.deepEqual(
      before.files.map((file) => [file.path, file.directory]),
      [
        ['notes', true],
        ['notes/.cache', true],
        ['notes/a.md', false],
        ['report.md', false],
      ],
    );
    assert.ok(Date.parse(before.task.deletesAt!) > Date.parse(before.task.remindsAt!));
    assert.equal(
      Buffer.from(await service.taskFileBytes(space.scopeId, id, 'report.md')).toString(),
      'made\n',
    );
    for (const file of ['../escape.md', '.gitignore', 'missing.md', 'notes/../report.md'])
      await assert.rejects(service.takeOut(space.scopeId, id, file, to), /Sandbox/, file);

    assert.deepEqual(await service.takeOut(space.scopeId, id, 'report.md', to), to);
    assert.equal(await readFile(path.join(space.root, to.path), 'utf8'), 'made\n');
    await assert.rejects(readFile(path.join(await sandbox(id), 'report.md')), { code: 'ENOENT' });
    // A folder that holds what a copy leaves behind is saved, and stays.
    const notes = { scopeId: space.scopeId, path: 'contents/notes' };
    await service.takeOut(space.scopeId, id, 'notes', notes);
    assert.ok((await readdir(await sandbox(id))).includes('notes'));
    const { task } = await service.taskSandbox(space.scopeId, id);
    assert.deepEqual(
      task.results!.map(({ file, to, taken }) => [file, to?.path, taken?.path]),
      [
        ['report.md', to.path, to.path],
        ['notes', undefined, notes.path],
      ],
    );
    // It is all known after a restart, and the log has it in order.
    const again = await serve().taskList(space.scopeId);
    assert.deepEqual(again[0].results, task.results);
    const log = await service.taskLog(space.scopeId, id);
    assert.equal(log.file, path.join(home, 'irori', 'logs', `${id}.md`));
    assert.equal(log.damaged, 0);
    assert.deepEqual(
      log.entries.filter((entry) => entry.type !== 'run').map(({ type }) => type),
      ['destination', 'taken-out', 'taken-out'],
    );
    const [named, taken] = log.entries.filter((entry) => entry.type !== 'run');
    assert.deepEqual(
      named.type === 'destination' && [named.session, named.file, named.to.vault, named.to.path],
      [id, 'report.md', 'KB', to.path],
    );
    assert.deepEqual(taken.type === 'taken-out' && [taken.by, taken.file, taken.to.path], [
      'person',
      'report.md',
      to.path,
    ]);
    // What changed while it was being saved is nowhere else, and stays.
    await run(id, `Write another\n${make('late.md')}`);
    const late = path.join(await sandbox(id), 'late.md');
    const save = service.saveResult!;
    service.saveResult = async (source, place) => {
      const saved = await save(source, place);
      await writeFile(late, 'more');
      return saved;
    };
    const there = { scopeId: space.scopeId, path: 'contents/late.md' };
    await service.takeOut(space.scopeId, id, 'late.md', there);
    service.saveResult = save;
    assert.equal(await readFile(path.join(space.root, there.path), 'utf8'), 'made\n');
    assert.equal(await readFile(late, 'utf8'), 'more');
    // The folder a file was alone in goes with it.
    await run(
      id,
      'Keep a table\nrun: cd "$IRORI_SESSION_WORK" && mkdir tables && echo made > tables/a.csv',
    );
    await service.takeOut(space.scopeId, id, 'tables/a.csv', {
      scopeId: space.scopeId,
      path: 'contents/a.csv',
    });
    assert.ok(!(await readdir(await sandbox(id))).includes('tables'));
  },
);

test(
  'a destination outside the knowledge and contents of the vaults at hand is refused',
  fixtureOptions,
  async (t) => {
    const { space, service, run, vault } = await desk(t);
    const other = await vault('Other');
    service.connectedFolders = async () => ['contents/shared'];
    const id = service.createConversation(space.scopeId, 'codex');
    const answers = await run(
      id,
      [
        'Draft\nrun: (irori destination a.md AGENTS.md; irori destination a.md contents/work/.irori-sessions/x/a.md;',
        `irori destination a.md ../out.md; irori destination ../a.md contents/; irori destination a.md "${other.root}/contents/a.md";`,
        'irori destination a.md contents/loose/; irori destination a.md; true) 2>&1',
      ].join(' '),
    );
    const said = JSON.stringify(answers);
    for (const words of [
      /AGENTS\.md.*is not a place/,
      /not a file in your work folder/,
      /not in a vault handed/,
      /contents\/loose\/.*no folder connected.*contents\/shared/,
      /irori destination <file> <path>/,
    ])
      assert.match(said, words);
    assert.deepEqual(await service.taskList(space.scopeId), []);
  },
);

test('a destination that is a folder takes the result into it', fixtureOptions, async (t) => {
  const { space, service, run } = await desk(t);
  const id = service.createConversation(space.scopeId, 'codex');
  const say = (file: string, to: string) => run(id, `Draft\nrun: irori destination ${file} ${to}`);
  await mkdir(path.join(space.root, 'contents', 'reports'), { recursive: true });
  await say('plan.md', 'contents/reports');
  await say('chart.png', 'contents/charts');
  // A folder of the same name is the one that is to be made anew, not one to go into.
  await say('reports', 'contents/reports');
  const [task] = await service.taskList(space.scopeId);
  assert.deepEqual(Object.fromEntries(task.results!.map(({ file, to }) => [file, to?.path])), {
    'plan.md': 'contents/reports/plan.md',
    'chart.png': 'contents/charts',
    reports: 'contents/reports',
  });
});

test('a result an agent saves where it said is taken out by that', fixtureOptions, async (t) => {
  const { space, service, run } = await desk(t);
  const id = service.createConversation(space.scopeId, 'codex');
  await run(id, 'Draft\nrun: irori destination plan.md contents/plan.md');
  await run(id, 'Save it\nrun: mkdir -p contents && echo plan > contents/plan.md');
  const [task] = await service.taskList(space.scopeId);
  assert.equal(task.results![0].taken?.path, 'contents/plan.md');
  const { entries } = await service.taskLog(space.scopeId, id);
  const last = entries.find((entry) => entry.type === 'taken-out');
  assert.equal(last?.type === 'taken-out' && last.by, 'agent');
});

test(
  'a closed task keeps its Sandbox, is summed up by its agent and opens again with the next message',
  fixtureOptions,
  async (t) => {
    const { space, service, run, events, sandbox } = await desk(t);
    const id = service.createConversation(space.scopeId, 'codex');
    await run(id, `Draft the report\n${make('report.md')}`);
    const before = events.length;
    await service.closeTask(space.scopeId, id);
    const [closed] = await service.taskList(space.scopeId);
    assert.ok(closed.closedAt);
    for (let tries = 0; tries < 400; tries++) {
      if ((await service.taskLog(space.scopeId, id)).entries.at(-1)?.type === 'summary') break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const { entries } = await service.taskLog(space.scopeId, id);
    assert.deepEqual(
      entries.map(({ type }) => type),
      ['run', 'closed', 'summary'],
    );
    const summary = entries.at(-1)!;
    assert.ok(summary.type === 'summary' && summary.session === id && summary.text);
    // The person reads what irori asked in a few words, and the task stays closed.
    const asked = events.slice(before).find((event) => event.role === 'user')!;
    assert.equal(asked.hook, true);
    assert.doesNotMatch(asked.text, /The person closed this task/);
    assert.ok((await service.taskList(space.scopeId))[0].closedAt);
    assert.ok((await readdir(await sandbox(id))).includes('report.md'));
    await run(id, 'One more thing');
    assert.equal((await service.taskList(space.scopeId))[0].closedAt, undefined);
  },
);

test(
  'a Sandbox is extended, and deleted at once with its task, but not while a session works there',
  fixtureOptions,
  async (t) => {
    const { space, service, run, sandbox, data } = await desk(t);
    const id = service.createConversation(space.scopeId, 'codex');
    await run(id, `Draft\n${make('report.md')}`);
    const ends = Date.parse((await service.taskList(space.scopeId))[0].deletesAt!);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await service.extendTask(space.scopeId, id);
    assert.ok(Date.parse((await service.taskList(space.scopeId))[0].deletesAt!) > ends);
    await service.chooseSandboxDays(3);
    const [short] = await service.taskList(space.scopeId);
    assert.ok(Date.parse(short.deletesAt!) < ends);
    const held = await new SessionWork(data).acquire(
      path.dirname(path.dirname(await sandbox(id))),
      id,
    );
    assert.equal((await service.taskList(space.scopeId))[0].deletesAt, undefined);
    await assert.rejects(service.deleteSandbox(space.scopeId, id), /Sandbox/);
    await held.release();
    await service.deleteSandbox(space.scopeId, id);
    assert.deepEqual(await service.taskList(space.scopeId), []);
    await assert.rejects(readdir(await sandbox(id)), { code: 'ENOENT' });
    await assert.rejects(readFile(path.join(data, 'tasks', `${id}.json`)), { code: 'ENOENT' });
    // What went is in the log, which stays; so does the conversation.
    const { entries } = await service.taskLog(space.scopeId, id);
    const last = entries.at(-1)!;
    assert.deepEqual(last.type === 'deleted' && last.files, ['report.md']);
    assert.equal((await service.conversationList(space.scopeId)).length, 1);
  },
);

test(
  'the sessions of a task read on its board what the others were asked, answered and noted',
  fixtureOptions,
  async (t) => {
    const { space, service, run, asked, sandbox } = await desk(t);
    const first = service.createConversation(space.scopeId, 'codex');
    await run(first, `Draft the report\n${make('report.md')}`);
    const page = path.join(await sandbox(first), '.sessions', 'board.md');
    // A task of one session has nobody to tell.
    await assert.rejects(readFile(page), { code: 'ENOENT' });
    const news = /have gone on since you last read of them/;
    const second = await service.createTaskConversation(space.scopeId, 'codex', first);
    const notes = path.join(path.dirname(page), second.slice(0, 8), 'notes.md');
    await run(second, `Draw the chart\nrun: echo 'The axis is in yen.' > '${notes}'`);
    const joined = (await asked()).at(-1)!.message;
    assert.match(joined, news);
    assert.ok(joined.includes(JSON.stringify(page)) && joined.includes(JSON.stringify(notes)));
    assert.match(await readFile(page, 'utf8'), /> Draft the report/);
    // Written again as the run ended: what it was asked and noted is there for the first.
    const board = await readFile(page, 'utf8');
    assert.match(board, /> Draw the chart[\s\S]*> The axis is in yen\./);
    const gone = await run(first, 'Go on');
    assert.match((await asked()).at(-1)!.message, news);
    await run(first, 'And on');
    assert.doesNotMatch((await asked()).at(-1)!.message, news);
    // What they tell each other is no result of a run.
    assert.deepEqual(gone.at(-1)!.changes ?? [], []);
    await service.closeTask(space.scopeId, first);
    await until(async () =>
      (await asked()).some(({ message }) => /The task's sessions, a record too/.test(message)),
    );
    await until(
      async () => (await service.taskLog(space.scopeId, first)).entries.at(-1)?.type === 'summary',
    );
  },
);

/** Conversations as a device keeps them, of these owners: none has run. */
async function keep(home: string, metas: Partial<Parameters<typeof newMeta>[0]>[]) {
  const sessions = path.join(home, 'irori', 'sessions');
  await mkdir(sessions, { recursive: true });
  const at = '2026-12-01T00:00:00.000Z';
  return Promise.all(
    metas.map(async (meta) => {
      const made = newMeta({
        id: randomUUID(),
        owner: { kind: 'vault', id: randomUUID(), name: 'KB' },
        agent: 'codex',
        model: null,
        title: 'Kept',
        titleSource: 'person',
        createdAt: at,
        linkedNote: null,
        ...meta,
      });
      await writeFile(path.join(sessions, made.id + '.jsonl'), sessionHeader(made));
      return made;
    }),
  );
}
const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  );

test(
  'a conversation in the trash is in no list but the home’s until it is put back or asked again',
  fixtureOptions,
  async (t) => {
    const { space, service, run } = await desk(t);
    const id = service.createConversation(space.scopeId, 'codex');
    await run(id, `Draft the report\n${make('report.md')}`);
    const shown = async () => ({
      history: (await service.conversationList(space.scopeId)).length,
      tasks: (await service.listedTasks(service.taskList(space.scopeId))).length,
      onShow: (await service.conversation(space.scopeId, 'codex')).id,
    });
    const before = await shown();
    assert.deepEqual(before, { history: 1, tasks: 1, onShow: id });
    await service.trashConversation(id, true);
    assert.deepEqual(await shown(), { history: 0, tasks: 0, onShow: undefined });
    const home = await service.homeSessions();
    assert.deepEqual(
      home.sessions.map((row) => [row.id, Date.now() - Date.parse(row.trashed!) < 60000]),
      [[id, true]],
    );
    // Its task is still there, with its Sandbox.
    assert.deepEqual(
      home.tasks.map((task) => [task.id, task.scopeId]),
      [[id, space.scopeId]],
    );
    await service.trashConversation(id, false);
    assert.deepEqual(await shown(), before);
    await service.trashConversation(id, true);
    await run(id, 'Go on');
    assert.deepEqual(await shown(), before);
    // What is at work, or has an instruction waiting, does not go there.
    await service.queueMessage({
      scopeId: space.scopeId,
      agent: 'codex',
      conversationId: id,
      prompt: 'Later',
    });
    await assert.rejects(service.trashConversation(id, true), /queued instructions|送信待ち/);
    assert.deepEqual(await shown(), before);
  },
);

test(
  'deleted for good from the trash, the last session of a task takes its Sandbox, and the log stays',
  fixtureOptions,
  async (t) => {
    const { home, data, space, service, run, sandbox } = await desk(t);
    const first = service.createConversation(space.scopeId, 'codex');
    await run(first, `Draft the report\n${make('report.md')}`);
    const joined = await service.createTaskConversation(space.scopeId, 'codex', first);
    await run(joined, 'Check it');
    for (const id of [first, joined]) await service.trashConversation(id, true);
    await service.deleteConversation(first);
    assert.ok(await exists(path.join(await sandbox(first), 'report.md')), 'one session is left');
    await service.deleteConversation(joined);
    assert.equal(await exists(await sandbox(first)), false);
    assert.deepEqual(await service.homeSessions(), { sessions: [], tasks: [] });
    assert.deepEqual(await readdir(path.join(data, 'tasks')), []);
    const { entries } = await new WorkLog(path.join(home, 'irori', 'logs')).read(first);
    assert.deepEqual(
      entries.map((entry) => entry.type),
      ['run', 'run', 'deleted'],
    );
    // A Sandbox in use is not deleted: another session's, or one somebody works in now.
    const work = new SessionWork(data);
    const held = await work.acquire((await realpath(space.root)) + '/contents/work', randomUUID());
    await assert.rejects(work.remove(held.id), /Sandbox/);
    assert.ok(await exists(held.path));
    await held.release();
    await work.remove(held.id.toUpperCase());
    assert.equal(await exists(held.path), false);
  },
);

test(
  'the trash keeps a conversation for 30 days, and what it handed on goes with it',
  fixtureOptions,
  async (t) => {
    const { home, you, space, serve } = await desk(t);
    const ago = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const vault = { kind: 'vault', id: space.scopeId, name: 'KB' } as const;
    const irori = { kind: 'irori-agent', id: you.id, name: 'irori agent' } as const;
    const [from, recent] = await keep(home, [
      { owner: irori, trashed: ago(31) },
      { owner: irori, trashed: ago(29) },
    ]);
    const handedBy = { conversationId: from.id };
    const [, apart] = await keep(home, [
      { owner: vault, handedBy, trashed: ago(31) },
      { owner: vault, handedBy: { conversationId: recent.id } },
    ]);
    const service = serve();
    service.startWorkCleanup();
    const left = async () => (await service.homeSessions()).sessions.map((row) => row.id).sort();
    await until(async () => (await left()).length === 2);
    assert.deepEqual(await left(), [recent.id, apart.id].sort());
    // Put in the trash or taken out, a session takes those it handed work to with it.
    const inTrash = async () =>
      (await service.homeSessions()).sessions.filter((row) => row.trashed).length;
    await service.trashConversation(recent.id, false);
    assert.equal(await inTrash(), 0);
    await service.trashConversation(recent.id, true);
    assert.equal(await inTrash(), 2);
  },
);

test(
  'the home lists the sessions and tasks of every vault and workspace, each with its vaults',
  fixtureOptions,
  async (t) => {
    const { home, you, space, vault, serve, run, service } = await desk(t);
    const other = await vault('Other');
    const [workspace, second] = [randomUUID(), randomUUID()];
    const owner = { kind: 'irori-agent', id: you.id, name: 'irori agent' } as const;
    const [centred, chosen] = await keep(home, [
      { owner, workspace, centerId: space.scopeId, vaults: [other.scopeId, space.scopeId] },
      { owner, workspace: second, chosen: [other.scopeId, space.scopeId] },
    ]);
    const id = service.createConversation(space.scopeId, 'codex');
    await run(id, `Draft\n${make('draft.md')}`);
    const yours = serve().createConversation(you.id, 'codex', workspace);
    const { sessions, tasks } = await serve().homeSessions();
    assert.ok(!sessions.some((row) => row.id === yours), 'one not begun is in no list');
    const of = (wanted: string) => sessions.find((row) => row.id === wanted)!;
    assert.equal(sessions.length, 3);
    for (const [row, scopeId, irori, place, vaults] of [
      [of(id), space.scopeId, undefined, undefined, [space.scopeId]],
      [of(centred.id), you.id, true, workspace, [space.scopeId, other.scopeId]],
      [of(chosen.id), you.id, true, second, [other.scopeId, space.scopeId]],
    ] as const)
      assert.deepEqual(
        [row.scopeId, row.irori, row.workspace, row.vaults],
        [scopeId, irori, place, vaults],
      );
    assert.deepEqual(
      tasks.map((task) => [task.id, task.scopeId, task.workspace]),
      [[id, space.scopeId, undefined]],
    );
  },
);
