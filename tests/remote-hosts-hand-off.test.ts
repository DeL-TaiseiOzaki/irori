// The irori agent's hand-offs to the agent of a vault on an SSH host
// (tests/fixtures/remote-hosts.ts stands this machine in for the host).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { YourAiService } from '../src/host/you';
import { AgentService } from '../src/agents/service';
import type { AgentEvent, StartRun } from '../src/domain/types';
import { alive, farHostOnly, farHost, hub, until } from './fixtures/remote-hosts';

async function handing(t: TestContext, options?: Parameters<typeof farHost>[1]) {
  const far = await farHost(t, options);
  const made = await hub(t, far);
  const { remote, host, files, dataDir } = made;
  const vault = await remote.register(host.id, far.code, 'Code', 'team');
  const youHome = path.join(far.base, 'home');
  await mkdir(youHome);
  const you = new YourAiService(dataDir, youHome);
  const { id, root } = await you.create();
  const notesRoot = path.join(far.base, 'Notes');
  await mkdir(path.join(notesRoot, 'eval'), { recursive: true });
  await writeFile(
    path.join(notesRoot, 'eval', 'method.md'),
    '# Method\n\nScore with the heron-7 rubric.\n',
  );
  const notes = await files.register(notesRoot, 'Notes', 'personal');
  const events: AgentEvent[] = [];
  const waiting = new Map<string, () => void>();
  const service = new AgentService(
    files,
    (event) => {
      events.push(event);
      if (event.type === 'done') waiting.get(event.runId)?.();
    },
    undefined,
    undefined,
    you,
  );
  service.remote = remote;
  t.after(() => service.cancel());
  const run = async (
    prompt: string,
    center?: { conversationId: string; workspace?: string; centerId?: string },
    attended = false,
    on: Pick<StartRun, 'agent' | 'model'> = { agent: 'antigravity' },
  ) => {
    // As an external tool's job starts it: the turn waits for its hand-offs' reports,
    // where a person's turn hands each as a sub-session and ends (ADR 114).
    const runId = await service.startAccepted(
      {
        scopeId: id,
        ...on,
        prompt,
        brains: [notes.scopeId, vault.scopeId],
        ...center,
      },
      undefined,
      undefined,
      !attended,
    );
    const done = new Promise<void>((resolve) => waiting.set(runId, resolve));
    return { runId, done, mine: () => events.filter((event) => event.runId === runId) };
  };
  /** What the stand-in of a folder logged: the whole lines, as one may be writing its next. */
  const log = async (folder: string) =>
    (await readFile(path.join(folder, 'fixture-requests.jsonl'), 'utf8'))
      .split('\n')
      .slice(0, -1)
      .map((line) => JSON.parse(line));
  return { ...made, far, vault, notes, id, root, service, events, run, log };
}

/** A command that works for half a minute unless it is stopped, and what tells its end there. */
const longWork = 'run: sleep 30 & echo $$ $! > run.pid; wait; echo late > late.txt';
async function longWorkIn(folder: string) {
  const [, shell, sleep] = await until(async () =>
    /^(\d+) (\d+)\n/.exec(await readFile(path.join(folder, 'run.pid'), 'utf8').catch(() => '')),
  );
  return {
    /** Resolves once both of its processes are gone, so that nothing of it can follow. */
    ended: () => until(async () => !(await alive(Number(shell))) && !(await alive(Number(sleep)))),
    late: path.join(folder, 'late.txt'),
  };
}

test(
  'a remote center syncs the CLI work and keeps incoming files separate across turns',
  farHostOnly,
  async (t) => {
    const { service, run, id, vault, remote, root, log } = await handing(t);
    const workspace = randomUUID();
    const centerId = vault.scopeId;
    const conversationId = service.createConversation(id, 'antigravity', workspace);
    service.workspaceContains = async (key, scope) => workspace === key && scope === centerId;
    const center = { workspace, centerId, conversationId };
    const first = await run(
      'Make notes.\nrun: echo one > note.txt && irori send Code note.txt >/dev/null',
      center,
    );
    await first.done;
    assert.equal(first.mine().at(-1)?.outcome, 'completed', JSON.stringify(first.mine()));
    const a = await remote.openWork(centerId, conversationId);
    assert.equal(
      Buffer.from(a.files.find((f) => f.path === 'note.txt')!.bytes).toString(),
      'one\n',
    );
    assert.equal(await readFile(path.join(a.path, '..', 'incoming', 'note.txt'), 'utf8'), 'one\n');
    await remote.closeWork(centerId, a.token, [
      { path: 'note.txt', bytes: Buffer.from('edited\n') },
    ]);
    const second = await run('Continue.\nrun: echo two >> note.txt', center);
    await second.done;
    assert.equal(second.mine().at(-1)?.outcome, 'completed', JSON.stringify(second.mine()));
    const b = await remote.openWork(centerId, conversationId);
    assert.equal(Buffer.from(b.files[0].bytes).toString(), 'edited\ntwo\n');
    await remote.closeWork(centerId, b.token);
    const saved = path.join(vault.root, 'result.md');
    await writeFile(saved, '[draft](<' + path.join(b.path, 'note.txt') + '>)');
    assert.deepEqual(await remote.checkResults(centerId, [saved]), { unsafe: true, saved: false });
    await writeFile(saved, 'Permanent result');
    assert.deepEqual(await remote.checkResults(centerId, [saved]), { unsafe: false, saved: true });
    assert.deepEqual(await remote.checkResults(centerId, [path.join(root, 'AGENTS.md')]), {
      unsafe: false,
      saved: false,
    });
    const request = (await log(root)).find((call) => call.type === 'prompt');
    assert.match(request.message, /center is on SSH host/);
    assert.ok(request.cwd.includes(workspace) && request.cwd.endsWith(conversationId));
  },
);
test(
  'one call of the irori agent hands tasks at once to a vault here and one on a host, each worked on in its place with the model chosen for it (protocol fixture)',
  farHostOnly,
  async (t) => {
    const { far, vault, notes, root, run, log } = await handing(t);
    await writeFile(
      path.join(far.base, 'bin', 'codex'),
      `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('codex'));\n`,
      { mode: 0o700 },
    );
    // The far vault's own definition of its agent names another model than the one chosen.
    await mkdir(path.join(far.code, '.codex', 'agents'), { recursive: true });
    await writeFile(
      path.join(far.code, '.codex', 'agents', 'vault-agent.toml'),
      'name = "vault-agent"\ndescription = "Code."\nmodel = "gpt-fixture"\ndeveloper_instructions = "Look closely."\n',
    );
    // Each marks that it began, then waits for the other's mark (ADR 094).
    const task = (mine: string, other: string) =>
      `'run: touch "${far.base}/${mine}-began"; i=0; while [ ! -f "${far.base}/${other}-began" ] && [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done; [ -f "${far.base}/${other}-began" ] && echo ${mine}-saw-${other} | tee made.txt'`;
    const { done, mine } = await run(
      `run: irori call --model gpt-other Notes ${task('notes', 'code')} vault-code ${task('code', 'notes')}`,
      undefined,
      false,
      { agent: 'codex', model: 'gpt-fixture' },
    );
    await done;
    assert.equal(mine().at(-1)?.outcome, 'completed', JSON.stringify(mine()));
    const command = (await log(root)).find((call) => call.type === 'command');
    assert.equal(command.code, 0, command.stderr);
    assert.equal(
      command.stdout,
      'irori: the report of Notes\nnotes-saw-code\n\nirori: the report of Code\ncode-saw-notes\n',
    );
    // Each vault's agent worked in its own folder, on the handed task and the chosen model.
    for (const [folder, made] of [
      [notes.root, 'notes-saw-code\n'],
      [far.code, 'code-saw-notes\n'],
    ]) {
      assert.equal(await readFile(path.join(folder, 'made.txt'), 'utf8'), made);
      const handed = (await log(folder)).filter((call) => call.type === 'prompt');
      assert.deepEqual(
        handed.map(({ model }) => model),
        ['gpt-other'],
        folder,
      );
      assert.match(handed[0].message, /irori: the irori agent handed you this task\./);
    }
    // The irori agent's log follows both as tasks of their vaults.
    for (const { scopeId } of [notes, vault])
      assert.deepEqual(
        mine()
          .filter((event) => event.delegate?.scopeId === scopeId && event.type === 'status')
          .map((event) => event.delegate?.state),
        ['started', 'reported'],
      );
    // The hand-off is one conversation of the vault, kept on the host.
    const kept = await readdir(path.join(far.home, '.irori-host/data/sessions'));
    assert.equal(kept.length, 1);
  },
);

test(
  'the irori agent reads a vault on a host on demand and sends it a file (protocol fixture)',
  farHostOnly,
  async (t) => {
    const { far, root, notes, run, log } = await handing(t);
    const commands = async (prompt: string) => {
      const before = (await log(root).catch(() => [])).length;
      const { done } = await run(prompt);
      await done;
      return (await log(root)).slice(before).find((call) => call.type === 'command');
    };
    const listed = await commands('run: irori ls Code notes');
    assert.equal(listed.stdout.trim(), 'notes/train.md');
    const read = await commands('run: irori read Code notes/train.md');
    assert.match(read.stdout, /zebrafinch-42/);
    // A path written from the vault's folder there is the same file.
    const absolute = await commands(`run: irori read Code "${far.code}/notes/train.md"`);
    assert.match(absolute.stdout, /zebrafinch-42/);
    const found = await commands('run: irori search Code zebrafinch');
    assert.match(found.stdout, /^notes\/train\.md:3: /);
    // A file of a vault on this device goes into the far vault's work folder.
    const sent = await commands(`run: irori send Code "${notes.root}/eval/method.md"`);
    assert.equal(sent.code, 0, sent.stderr);
    const sentPath =
      /Sent to the Code vault on box: (contents\/work\/\.irori-sessions\/[a-f0-9-]+\/incoming\/method\.md)/;
    const file = sentPath.exec(sent.stdout)?.[1];
    assert.ok(file, sent.stdout);
    assert.match(await readFile(path.join(far.code, file), 'utf8'), /heron-7/);
    // Sending again in the same conversation keeps the previous file.
    const again = await commands(`run: irori send Code "${notes.root}/eval/method.md"`);
    assert.equal(again.stdout, sent.stdout.replace('method.md', 'method 2.md'));
    // Only what the irori agent may already read is sent.
    const outside = path.join(far.base, 'secret.txt');
    await writeFile(outside, 'not for the host\n');
    const refused = await commands(`run: irori send Code "${outside}"`);
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /from your folder or from a vault on this device/);
    // A vault on this device is read where it is.
    const local = await commands('run: irori read Notes eval/method.md');
    assert.equal(local.code, 1);
    assert.match(local.stderr, /is on this computer/);
  },
);

test(
  'a hand-off goes on while the connection is cut, and its report waits on the host until the device collects it (protocol fixture)',
  farHostOnly,
  async (t) => {
    const idleMs = 400;
    const { far, run, remote, host } = await handing(t, { idleMs });
    const data = path.join(far.home, '.irori-host/data');
    const pid = Number(await readFile(path.join(data, 'host.pid'), 'utf8'));
    /** What the vault host answers a login that only asks whose version it is. */
    const said = async () => {
      const socket = net.connect(path.join(data, 'host.sock'));
      socket.write('{"id":1,"method":"$version","args":[]}\n');
      const [answer] = await once(socket, 'data');
      socket.destroy();
      return JSON.parse(String(answer)).value as { version: string; running: boolean };
    };
    const { done, mine } = await run(
      'Hand over.\nrun: irori call vault-code "run: touch began; until [ -f go ]; do sleep 0.05; done; echo survived > survived.txt; echo late-report"',
    );
    await until(() => existsSync(path.join(far.code, 'began')));
    assert.deepEqual(await said(), {
      version: (await far.payload.bundle()).version,
      running: true,
    });
    assert.equal(
      remote.hosts()[0].state,
      'connected',
      'the device was not let go for the question',
    );
    // The connection drops and the host cannot be reached; the work goes on and ends there.
    far.network.down = true;
    for (const login of far.logins) login.kill('SIGKILL');
    await until(() => remote.hosts()[0].state !== 'connected');
    await writeFile(path.join(far.code, 'go'), '');
    await until(() => existsSync(path.join(far.code, 'survived.txt')));
    const [session] = await readdir(path.join(data, 'sessions'));
    await until(async () =>
      (await readFile(path.join(data, 'sessions', session), 'utf8')).includes(
        '"outcome":"completed"',
      ),
    );
    // A vault host with nothing to do, started now and idle for three times as long, ends
    // before this one, whose report nobody has collected.
    const there = path.join(far.home, '.irori-host');
    const file = path.join(there, 'bin', (await far.payload.bundle()).version, 'vault-host.cjs');
    const beside = spawn(
      path.join(there, 'node', far.payload.nodeVersion, 'node'),
      [file, 'serve', '--data', path.join(far.base, 'beside')],
      { env: { ...process.env, IRORI_VAULT_HOST_IDLE_MS: String(idleMs * 3) }, stdio: 'ignore' },
    );
    assert.deepEqual(await once(beside, 'exit'), [0, null]);
    assert.equal(await alive(pid), true, 'the vault host stays while a report waits');
    assert.equal((await said()).running, true, 'and is not replaced');
    // The device comes back by itself for the report.
    far.network.down = false;
    await done;
    assert.equal(mine().at(-1)?.outcome, 'completed', JSON.stringify(mine()));
    const reported = mine().find((event) => event.delegate?.state === 'reported');
    assert.match(reported?.text ?? '', /late-report/);
    assert.equal(remote.hosts().find((item) => item.id === host.id)?.state, 'connected');
    // Collected, with nothing running and no device attached, the vault host ends by itself.
    remote.close();
    await until(async () => !(await alive(pid)));
  },
);

test(
  'stopping the irori agent stops the hand-off it waits for on the host (protocol fixture)',
  farHostOnly,
  async (t) => {
    const { far, service, run, id } = await handing(t);
    const { done, mine } = await run(`Hand over.\nrun: irori call vault-code '${longWork}'`);
    const work = await longWorkIn(far.code);
    await service.cancel(id);
    await done;
    assert.equal(mine().at(-1)?.outcome, 'cancelled');
    // The run there ended with it: nothing is left working, and the file never comes.
    await work.ended();
    assert.equal(existsSync(work.late), false);
  },
);

test(
  'stopping the irori agent while a host still answers that it took the task stops the hand-off there too (protocol fixture)',
  farHostOnly,
  async (t) => {
    const { far, remote, service, run, id } = await handing(t);
    const handOff = remote.handOff.bind(remote);
    let work!: Awaited<ReturnType<typeof longWorkIn>>;
    remote.handOff = async (...task) => {
      const started = await handOff(...task);
      work = await longWorkIn(far.code);
      await service.cancel(id);
      return started;
    };
    const { done, mine } = await run(`Hand over.\nrun: irori call vault-code '${longWork}'`);
    await done;
    assert.equal(mine().at(-1)?.outcome, 'cancelled');
    await work.ended();
    assert.equal(existsSync(work.late), false);
  },
);

test(
  'a person’s turn hands a vault on a host its task as a sub-session: the report comes in a turn of its own, and it stops with its conversation (protocol fixture)',
  farHostOnly,
  async (t) => {
    const { far, vault, id, root, service, events, run, log } = await handing(t);
    const ended = () => events.filter((event) => event.scopeId === id && event.type === 'done');
    const reports = () => events.filter((event) => event.role === 'user' && event.delegate);
    const first = await run(
      'Hand over.\nrun: irori call vault-code "run: echo made-there > made.txt && echo finished-there"',
      undefined,
      true,
    );
    await first.done;
    assert.equal(first.mine().at(-1)?.outcome, 'completed', JSON.stringify(first.mine()));
    const conversationId = first.mine().find((event) => event.conversationId)!.conversationId!;
    // The command answered at once; the vault's agent works there as a sub-session.
    const command = (await log(root)).find((call) => call.type === 'command');
    assert.equal(command.code, 0, command.stderr);
    assert.match(
      command.stdout,
      /^Handed to Code\. It works as a sub-session of this conversation\./,
    );
    const started = first.mine().find((event) => event.delegate?.state === 'started');
    assert.equal(started?.delegate?.scopeId, vault.scopeId);
    // Its report comes from the host as the request of a turn irori starts here.
    await until(() => ended().length === 2);
    assert.equal(ended()[1].outcome, 'completed');
    assert.deepEqual(reports()[0]?.delegate, {
      scopeId: vault.scopeId,
      task: started!.delegate!.task,
      state: 'reported',
    });
    assert.equal(reports()[0].conversationId, conversationId);
    assert.match(reports()[0].text, /finished-there/);
    assert.equal((await readFile(path.join(far.code, 'made.txt'), 'utf8')).trim(), 'made-there');
    assert.equal(service.working(vault.scopeId), false);

    // At work there, it holds what rewrites the vault's files, and stops with its conversation.
    const again = await run(`run: irori call vault-code '${longWork}'`, { conversationId }, true);
    await again.done;
    const work = await longWorkIn(far.code);
    const subs = async () =>
      (await service.conversation(id, 'antigravity', conversationId)).subSessions ?? [];
    assert.deepEqual(
      (await subs()).map((sub) => [sub.scopeId, sub.state]),
      [[vault.scopeId, 'working']],
    );
    assert.equal(service.working(vault.scopeId), true);
    await service.cancel(id, conversationId);
    assert.deepEqual(await subs(), []);
    assert.equal(service.working(vault.scopeId), false);
    await work.ended();
    assert.equal(existsSync(work.late), false);
    // It reports nothing: the turn after it is the person's own.
    const next = await run('run: echo next', { conversationId }, true);
    await next.done;
    assert.deepEqual(
      ended().map((event) => event.runId),
      [first.runId, reports()[0].runId, again.runId, next.runId],
    );
    assert.equal(reports().length, 1, 'no turn started by itself');
  },
);

test(
  'a hand-off on a host asks nothing but what its agent asks the person, which is answered on this device (protocol fixture)',
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host, files, dataDir, asked } = await hub(t, far);
    // The stand-in `claude` plays the irori agent here and the vault's agent there.
    const bin = path.join(far.base, 'bin');
    await writeFile(
      path.join(bin, 'claude'),
      `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/claude-your-ai.mjs')).href)}).then(m=>m.run());\n`,
      { mode: 0o700 },
    );
    // The far vault's own settings run a hook without asking: a hand-off takes it
    // without the dialog, as full access does (ADR 050 decision 2, amended).
    await mkdir(path.join(far.code, '.claude'), { recursive: true });
    await writeFile(
      path.join(far.code, '.claude', 'settings.json'),
      JSON.stringify({
        hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'true' }] }] },
      }),
    );
    const vault = await remote.register(host.id, far.code, 'Code', 'team');
    const youHome = path.join(far.base, 'home');
    await mkdir(youHome);
    const you = new YourAiService(dataDir, youHome);
    const { id } = await you.create();
    const events: AgentEvent[] = [];
    let finished!: () => void;
    const done = new Promise<void>((resolve) => {
      finished = resolve;
    });
    const answered = new Set<string>();
    const service = new AgentService(
      files,
      (event) => {
        events.push(event);
        if (event.type === 'question' && !answered.has(event.requestId!)) {
          answered.add(event.requestId!);
          setTimeout(
            () => void service.respond(event.requestId!, true, { 'Which title?': 'From your AI' }),
            0,
          );
        }
        if (event.type === 'done' && event.scopeId === id) finished();
      },
      undefined,
      undefined,
      you,
    );
    service.remote = remote;
    t.after(() => service.cancel());
    // A turn that waits for its hand-offs, as an external tool's job does: what the vault
    // agent asks shows with it. A sub-session's request is answered in its own conversation.
    await service.startAccepted(
      {
        scopeId: id,
        agent: 'claude',
        prompt: 'Hand a note over. Ask first.',
        brains: [vault.scopeId],
      },
      undefined,
      undefined,
      true,
    );
    await done;
    assert.equal(events.at(-1)?.outcome, 'completed', JSON.stringify(events.slice(-6)));
    // Neither the vault's hooks nor the write asked this device.
    assert.deepEqual(asked, []);
    assert.equal(events.filter((event) => event.type === 'permission').length, 0);
    // The vault agent's question showed in the irori agent's conversation,
    // labelled with the vault, and the answer reached the run on the host.
    const request = events.find((event) => event.type === 'question');
    assert.equal(request?.scopeId, id);
    assert.equal(request?.delegate?.scopeId, vault.scopeId);
    assert.ok(
      events.some((event) => event.type === 'status' && event.resolved === request?.requestId),
    );
    assert.equal(
      await readFile(path.join(far.code, 'Knowledge_Base', 'from-your-ai.md'), 'utf8'),
      '# From your AI\n',
    );
    const reported = events.find((event) => event.delegate?.state === 'reported');
    assert.match(reported?.text ?? '', /Wrote Knowledge_Base\/from-your-ai\.md/);
  },
);

test(
  'what a handed task asks while its host is away is shown once however often the device comes back, and its answer reaches the run (protocol fixture)',
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host } = await hub(t, far);
    // The stand-in `claude` of the vault's agent there, which begins once it is let.
    const go = path.join(far.base, 'go');
    const fixture = pathToFileURL(path.resolve('tests/fixtures/claude-your-ai.mjs')).href;
    await writeFile(
      path.join(far.base, 'bin', 'claude'),
      `#!/usr/bin/env node\nconst { existsSync } = require('node:fs');\nconst begin = () => existsSync(${JSON.stringify(go)}) ? import(${JSON.stringify(fixture)}).then(m=>m.run()) : setTimeout(begin, 20);\nbegin();\n`,
      { mode: 0o700 },
    );
    const vault = await remote.register(host.id, far.code, 'Code', 'team');
    const heard: AgentEvent[] = [];
    const { result } = await remote.handOff(
      {
        scopeId: vault.scopeId,
        agent: 'claude',
        access: 'full-access',
        task: 'Write a note. Ask first.',
      },
      undefined,
      (event) => heard.push(event),
    );
    const questions = () => heard.filter((event) => event.type === 'question');
    const away = async () => {
      far.network.down = true;
      for (const login of far.logins) login.kill('SIGKILL');
      await until(() => remote.hosts()[0].state !== 'connected');
    };
    const back = async () => {
      far.network.down = false;
      // Resolved once what was missed, and where the hand-off stands, has been taken in.
      assert.equal((await remote.connect(host.id)).state, 'connected');
    };
    await away();
    await writeFile(go, '');
    // It is asked there before the device is back: another login, told all from the start, hears it.
    const socket = net.connect(path.join(far.home, '.irori-host/data/host.sock'));
    t.after(() => socket.destroy());
    let told = '';
    socket.setEncoding('utf8').on('data', (chunk: string) => (told += chunk));
    const args = [{ version: 'looks', language: 'en', resume: 0 }];
    socket.write(`${JSON.stringify({ id: 1, method: '$attach', args })}\n`);
    await until(() => /"type":"question"/.test(told));
    socket.destroy();
    assert.deepEqual(questions(), []);
    await back();
    assert.equal(questions().length, 1);
    // Left unanswered over another cut, it is not shown again.
    await away();
    await back();
    const [{ requestId }, ...more] = questions();
    assert.deepEqual(more, []);
    await remote.respond(requestId!, true, { 'Which title?': 'From your AI' });
    const { outcome, report } = await result;
    assert.equal(outcome, 'completed');
    assert.match(report, /Wrote Knowledge_Base\/from-your-ai\.md/);
    const logged = await readFile(path.join(far.code, 'your-ai-fixture.jsonl'), 'utf8');
    assert.match(logged, /"answers":\{"Which title\?":"From your AI"\}/);
    assert.equal(questions().length, 1);
  },
);

test(
  'a vault host keeps its place from another started there, and gives it up when asked, once no device is attached and no agent works there (protocol fixture)',
  farHostOnly,
  async (t) => {
    // Left alone it would stay for a minute: what ends it here is the question.
    const far = await farHost(t, { idleMs: 60_000 });
    const { remote, host } = await hub(t, far);
    const vault = await remote.register(host.id, far.code, 'Code', 'team');
    const data = path.join(far.home, '.irori-host/data');
    const pid = Number(await readFile(path.join(data, 'host.pid'), 'utf8'));
    const ask = async (method: string) => {
      const socket = net.connect(path.join(data, 'host.sock'));
      socket.write(`${JSON.stringify({ id: 1, method, args: [] })}\n`);
      const [answer] = await once(socket, 'data');
      socket.destroy();
      return JSON.parse(String(answer));
    };
    const stays = async (why: string) => {
      const { ok, error } = await ask('$shutdown');
      assert.deepEqual([ok, error], [false, 'Not attached'], why);
      assert.equal(await alive(pid), true, why);
    };
    const there = path.join(far.home, '.irori-host');
    const second = spawn(
      path.join(there, 'node', far.payload.nodeVersion, 'node'),
      [
        path.join(there, 'bin', (await far.payload.bundle()).version, 'vault-host.cjs'),
        'serve',
        '--data',
        data,
      ],
      // Should it stay, it finds nothing to do and ends soon, and the first one is not there.
      { env: { ...process.env, IRORI_VAULT_HOST_IDLE_MS: '400' }, stdio: 'ignore' },
    );
    assert.deepEqual(await once(second, 'exit'), [0, null]);
    await stays('a device is attached');
    assert.match((await remote.read(vault.scopeId, 'notes/train.md')).text, /zebrafinch-42/);

    await remote.agent('start', [
      {
        scopeId: vault.scopeId,
        agent: 'antigravity',
        prompt: 'run: touch began; until [ -f go ]; do sleep 0.05; done; echo kept > kept.txt',
      },
    ]);
    await until(() => existsSync(path.join(far.code, 'began')));
    remote.close();
    await until(() => far.logins.every((login) => login.exitCode !== null || login.signalCode));
    assert.equal((await ask('$version')).value.running, true);
    await stays('an agent works there');
    await writeFile(path.join(far.code, 'go'), '');
    await until(async () => !(await ask('$version')).value.running);
    assert.equal(await readFile(path.join(far.code, 'kept.txt'), 'utf8'), 'kept\n');

    const { ok, value } = await ask('$shutdown');
    assert.deepEqual([ok, value], [true, true]);
    await until(async () => !(await alive(pid)));
    assert.equal(existsSync(path.join(data, 'host.pid')), false);
  },
);

/**
 * A vault host of an older irori: it answers what a newer one's login asks of it with the
 * lines a published release answers, and keeps what it was asked.
 */
async function olderHost(t: TestContext, dataDir: string, says: Record<string, string>) {
  await mkdir(dataDir, { recursive: true });
  const asked: string[] = [];
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    createInterface({ input: socket }).on('line', (line) => {
      const { method } = JSON.parse(line) as { method: string };
      asked.push(method);
      socket.write(`${says[method] ?? '{"id":1,"ok":false,"error":"Not attached"}'}\n`);
      // Asked to end, it stops listening, and lets the one that asked go last.
      if (method === '$shutdown' && says[method]) server.close(() => {}) && socket.end();
    });
  });
  const socketPath = path.join(dataDir, 'host.sock');
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  t.after(() => server.close());
  return { asked, listening: () => server.listening };
}

test(
  'a vault host of another version gives way within one login once nothing runs on it, and not before (protocol fixture)',
  farHostOnly,
  async (t) => {
    const version = (running: boolean) =>
      `{"id":1,"ok":true,"value":{"version":"0123456789abcdef","running":${running}}}`;
    // What one from before `$version` says of itself as a device attaches.
    const attached = (running: boolean) =>
      `{"id":1,"ok":true,"value":{"version":"0123456789abcdef","about":{"user":"me","hostname":"box","platform":"linux","arch":"x64","home":"/home/me"},"seq":3,"resumed":true,"running":${running}}}`;
    const ends = '{"id":1,"ok":true,"value":true}';
    const cases: {
      says: string;
      answers: Record<string, string>;
      asked: string[];
      busy: boolean;
    }[] = [
      {
        says: 'an agent works there, or a report waits',
        answers: { $version: version(true), $shutdown: ends },
        asked: ['$version'],
        busy: true,
      },
      {
        says: 'work began there after it was asked',
        answers: { $version: version(false) },
        asked: ['$version', '$shutdown'],
        busy: true,
      },
      {
        says: 'nothing runs there',
        answers: { $version: version(false), $shutdown: ends },
        asked: ['$version', '$shutdown'],
        busy: false,
      },
      {
        says: 'an agent works on one from before $version',
        answers: { $attach: attached(true), $shutdown: ends },
        asked: ['$version', '$attach'],
        busy: true,
      },
      {
        says: 'nothing runs on one from before $version',
        answers: { $attach: attached(false), $shutdown: ends },
        asked: ['$version', '$attach', '$shutdown'],
        busy: false,
      },
    ];
    for (const { says, answers, asked, busy } of cases)
      await t.test(says, async (t) => {
        const far = await farHost(t);
        const { remote, host, events } = await hub(t, far);
        // What the window shows of the host at each event of it.
        const shown = new Set<string | undefined>();
        events.push = () => shown.add(remote.hosts()[0]?.detail).size;
        const older = await olderHost(t, path.join(far.home, '.irori-host/data'), answers);
        if (busy) {
          await assert.rejects(remote.connect(host.id), /別のバージョン/);
          assert.equal(older.listening(), true);
        } else {
          assert.equal((await remote.connect(host.id)).state, 'connected');
          assert.ok(shown.has('vault host を入れ替えています'));
        }
        assert.deepEqual(older.asked, asked);
        assert.equal(far.logins.length, 1);
      });
  },
);
