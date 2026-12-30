// The irori agent's hand-offs to the agent of a vault on an SSH host
// (tests/fixtures/remote-hosts.ts stands this machine in for the host).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { YourAiService } from '../src/host/you';
import { RemoteHosts } from '../src/host/remote-hosts';
import { AgentService } from '../src/agents/service';
import type { AgentEvent } from '../src/domain/types';
import { handedTask } from '../src/remote/protocol';
import { posixOnly, farHost, hub, until } from './fixtures/remote-hosts';

async function handing(t: TestContext) {
  const far = await farHost(t);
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
  ) => {
    // As an external tool's job starts it: the turn waits for its hand-offs' reports,
    // where a person's turn hands each as a sub-session and ends (ADR 114).
    const runId = await service.startAccepted(
      {
        scopeId: id,
        agent: 'antigravity',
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
  const log = async (folder: string) =>
    (await readFile(path.join(folder, 'fixture-requests.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  return { ...made, far, vault, notes, id, root, service, events, run, log };
}

test(
  'a remote center syncs the CLI work and keeps incoming files separate across turns',
  posixOnly,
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
  'the irori agent hands a task to the agent of a vault on a host, which works there (protocol fixture)',
  posixOnly,
  async (t) => {
    const { far, vault, root, run, log } = await handing(t);
    const { done, mine } = await run(
      'Hand over.\nrun: irori call vault-code "run: pwd && echo made-there > made.txt"',
    );
    await done;
    assert.equal(mine().at(-1)?.outcome, 'completed', JSON.stringify(mine()));
    // The irori agent was told the vault is on the host, not at a path here.
    const prompt = (await log(root)).find((call) => call.type === 'prompt').message as string;
    assert.match(prompt, /- Code \(.*\): on the SSH host "box", folder ".*Code" there/);
    // The vault's agent ran in the vault, on the far side, on the handed task.
    const handed = (await log(far.code)).find((call) => call.type === 'prompt').message as string;
    assert.match(handed, /irori: the irori agent handed you this task\./);
    assert.equal((await readFile(path.join(far.code, 'made.txt'), 'utf8')).trim(), 'made-there');
    const command = (await log(root)).find((call) => call.type === 'command');
    assert.equal(command.code, 0, command.stderr);
    assert.match(
      command.stdout,
      new RegExp(`${far.code.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
    );
    // The irori agent's log follows it as a task of that vault.
    const started = mine().find((event) => event.delegate?.state === 'started');
    assert.equal(started?.delegate?.scopeId, vault.scopeId);
    assert.ok(mine().some((event) => event.delegate?.state === 'reported'));
    // The hand-off is one conversation of the vault, kept on the host.
    const kept = await readdir(path.join(far.home, '.irori-host/data/sessions'));
    assert.equal(kept.length, 1);
  },
);

test(
  'a model the irori agent chose for a hand-off reaches the agent of a vault on a host (protocol fixture)',
  posixOnly,
  async (t) => {
    const { far, run, log } = await handing(t);
    const { done, mine } = await run(
      'run: irori call --model claude-sonnet-5-5 vault-code "Tidy the notes."',
    );
    await done;
    assert.equal(mine().at(-1)?.outcome, 'completed', JSON.stringify(mine()));
    const { args } = (await log(far.code)).find((call) => call.type === 'prompt');
    assert.equal(args[args.indexOf('--model') + 1], 'claude-sonnet-5-5');
    // That it was chosen goes too, so it stands over the vault's own definition's there.
    const task = { scopeId: randomUUID(), agent: 'codex', access: 'full-access', task: 'x' };
    assert.equal(handedTask.parse({ ...task, model: 'gpt-x', chosen: true }).chosen, true);
  },
);

test(
  'one call hands tasks at once to a vault here and a vault on a host (protocol fixture)',
  posixOnly,
  async (t) => {
    const { far, root, run, log } = await handing(t);
    // Each marks that it began, then waits for the other's mark (ADR 094).
    const task = (mine: string, other: string) =>
      `'run: cd "${far.base}"; touch ${mine}-began; i=0; while [ ! -f ${other}-began ] && [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done; [ -f ${other}-began ] && echo ${mine}-saw-${other}'`;
    const { done, mine } = await run(
      `run: irori call Notes ${task('notes', 'code')} vault-code ${task('code', 'notes')}`,
    );
    await done;
    assert.equal(mine().at(-1)?.outcome, 'completed', JSON.stringify(mine()));
    const command = (await log(root)).find((call) => call.type === 'command');
    assert.equal(command.code, 0, command.stderr);
    assert.equal(
      command.stdout,
      'irori: the report of Notes\nnotes-saw-code\n\nirori: the report of Code\ncode-saw-notes\n',
    );
  },
);

test(
  'the irori agent reads a vault on a host on demand and sends it a file (protocol fixture)',
  posixOnly,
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
  'a hand-off goes on while the connection is cut, and its report is collected after it returns (protocol fixture)',
  posixOnly,
  async (t) => {
    const { far, run, remote, host } = await handing(t);
    const { done, mine } = await run(
      'Hand over.\nrun: irori call vault-code "run: touch began && sleep 2 && echo survived > survived.txt && echo finished-there"',
    );
    // The agent there has begun, and has two seconds of work left.
    const { existsSync } = await import('node:fs');
    await until(() => existsSync(path.join(far.code, 'began')));
    // The connection drops: the login is killed, as a lost network would end it.
    for (const login of far.logins) login.kill('SIGKILL');
    await until(() => remote.hosts()[0].state !== 'connected');
    await done;
    assert.equal(mine().at(-1)?.outcome, 'completed', JSON.stringify(mine()));
    const reported = mine().find((event) => event.delegate?.state === 'reported');
    assert.match(reported?.text ?? '', /finished-there/);
    assert.equal((await readFile(path.join(far.code, 'survived.txt'), 'utf8')).trim(), 'survived');
    assert.equal(remote.hosts().find((item) => item.id === host.id)?.state, 'connected');
  },
);

test(
  'a report waits on the host for the device that handed the task, however long it is away (protocol fixture)',
  posixOnly,
  async (t) => {
    const { far, run, remote } = await handing(t);
    const alive = async () => {
      const pid = await readFile(path.join(far.home, '.irori-host/data/host.pid'), 'utf8').catch(
        () => '',
      );
      try {
        return !!pid && process.kill(Number(pid), 0);
      } catch {
        return false;
      }
    };
    const { done, mine } = await run(
      'Hand over.\nrun: irori call vault-code "run: touch began && sleep 1 && echo late-report"',
    );
    const { existsSync } = await import('node:fs');
    await until(() => existsSync(path.join(far.code, 'began')));
    // The host cannot be reached for well over the time a vault host stays idle
    // (1.5 s here); the run ends meanwhile, with nobody attached to hear it.
    far.network.down = true;
    for (const login of far.logins) login.kill('SIGKILL');
    await new Promise((resolve) => setTimeout(resolve, 5000));
    assert.equal(await alive(), true, 'the vault host stays while a report waits');
    far.network.down = false;
    await done;
    assert.equal(mine().at(-1)?.outcome, 'completed', JSON.stringify(mine()));
    assert.match(
      mine().find((event) => event.delegate?.state === 'reported')?.text ?? '',
      /late-report/,
    );
    // Collected, with nothing running and no device attached, it ends by itself.
    remote.close();
    const gone = await until(async () => !(await alive()), 15000).then(
      () => true,
      () => false,
    );
    assert.equal(gone || !(await alive()), true);
  },
);

test(
  'stopping the irori agent stops its hand-off on the host (protocol fixture)',
  posixOnly,
  async (t) => {
    const { far, service, run, id } = await handing(t);
    const { done, mine } = await run(
      'Hand over.\nrun: irori call vault-code "run: sleep 30 && echo late > late.txt"',
    );
    await until(() => mine().some((event) => event.delegate?.state === 'working'));
    await service.cancel(id);
    await done;
    assert.equal(mine().at(-1)?.outcome, 'cancelled');
    // The run there ended with it: nothing is left working, and the file never comes.
    const vaultHost = (
      await readFile(path.join(far.home, '.irori-host/data/host.pid'), 'utf8')
    ).trim();
    const { execFileSync } = await import('node:child_process');
    await until(() => {
      const left = execFileSync('sh', ['-c', 'pgrep -f "[s]leep 30" || true'], {
        encoding: 'utf8',
      });
      return !left.trim();
    });
    assert.ok(vaultHost);
    await assert.rejects(readFile(path.join(far.code, 'late.txt')));
  },
);

test(
  'a person’s turn hands a vault on a host its task as a sub-session: the report comes in a turn of its own, and it stops with its conversation (protocol fixture)',
  posixOnly,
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
    const again = await run(
      'run: irori call vault-code "run: sleep 30 && echo late > late.txt"',
      { conversationId },
      true,
    );
    await again.done;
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
    const { execFileSync } = await import('node:child_process');
    await until(() => {
      const left = execFileSync('sh', ['-c', 'pgrep -f "[s]leep 30" || true'], {
        encoding: 'utf8',
      });
      return !left.trim();
    });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal(reports().length, 1, 'no turn started by itself');
    await assert.rejects(readFile(path.join(far.code, 'late.txt')));
  },
);

test(
  'a hand-off on a host asks nothing but what its agent asks the person, which is answered on this device (protocol fixture)',
  posixOnly,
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
  'a vault host of another version gives way once nothing runs on it, and not before (protocol fixture)',
  posixOnly,
  async (t) => {
    const { far, remote, host, vault, run, dataDir } = await handing(t);
    const pidFile = path.join(far.home, '.irori-host/data/host.pid');
    const first = (await readFile(pidFile, 'utf8')).trim();
    // The same device after an update: its vault host is another file, so another version.
    const newer = Buffer.from(
      `// a later build\nrequire(${JSON.stringify(path.resolve('src/remote/vault-host.ts'))});\n`,
    );
    const updated = () =>
      new RemoteHosts({
        dataDir,
        launcher: () => far.launcher,
        payload: {
          ...far.payload,
          bundle: async () => ({
            version: createHash('sha256').update(newer).digest('hex').slice(0, 16),
            bytes: newer,
          }),
        },
        language: () => 'en',
        localScopes: () => [],
        emit: () => {},
        ask: async () => true,
      });
    // While an agent works there, the running vault host stays and the newer one waits.
    const { done, mine } = await run(
      'Hand over.\nrun: irori call vault-code "run: until [ -f go ]; do sleep 0.2; done; echo kept"',
    );
    await until(() => mine().some((event) => event.delegate?.state === 'working'));
    const early = updated();
    await early.init();
    t.after(() => early.close());
    await assert.rejects(early.connect(host.id), /別のバージョン/);
    assert.equal((await readFile(pidFile, 'utf8')).trim(), first);
    // The agent there is let finish only now, however long the attempt took.
    await writeFile(path.join(far.code, 'go'), '');
    // The refused attempt took the device's place; the hand-off's report is still collected.
    await done;
    assert.match(mine().find((event) => event.delegate?.state === 'reported')?.text ?? '', /kept/);
    // With nothing running, the older one ends and the newer one serves the same vaults.
    remote.close();
    const later = updated();
    await later.init();
    t.after(() => later.close());
    const before = far.logins.length;
    assert.equal((await later.connect(host.id)).state, 'connected');
    // The newer bundle was sent and the older vault host gave way within one login.
    assert.equal(far.logins.length - before, 1);
    assert.notEqual((await readFile(pidFile, 'utf8')).trim(), first);
    assert.match((await later.read(vault.scopeId, 'notes/train.md')).text, /zebrafinch-42/);
    assert.equal((await readdir(path.join(far.home, '.irori-host/bin'))).length, 2);
  },
);
