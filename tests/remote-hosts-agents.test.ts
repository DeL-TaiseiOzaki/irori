// A vault's own agent run on its SSH host, and what the window shows when the host is lost
// (tests/fixtures/remote-hosts.ts stands this machine in for the host).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Conversation, ConversationSummary } from '../src/domain/conversation';
import type { RunFile } from '../src/domain/run-changes';
import type { HomeSessions } from '../src/domain/home';
import type { TaskSummary } from '../src/domain/task';
import { RemoteHosts } from '../src/host/remote-hosts';
import { AttachmentStore } from '../src/agents/attachments';
import { alive, farHostOnly, farHost, hub, until } from './fixtures/remote-hosts';

test(
  "a vault's own agent runs on its host: its conversations, events, requests and attached files are there (protocol fixture)",
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host, events, dataDir } = await hub(t, far);
    // The stand-in `claude` asks to write, as Claude Code asks before a Write.
    await writeFile(
      path.join(far.base, 'bin', 'claude'),
      `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/claude-your-ai.mjs')).href)}).then(m=>m.run());\n`,
      { mode: 0o700 },
    );
    const vault = await remote.register(host.id, far.code, 'Code', 'team');
    const of = (runId: string) =>
      events.flatMap((event) =>
        event.type === 'agent' && event.event.runId === runId ? [event.event] : [],
      );
    const finished = async (runId: string) => {
      await until(() => of(runId).some((event) => event.type === 'done'));
      return of(runId);
    };
    const id = await remote.agent<string>('createConversation', [vault.scopeId, 'antigravity']);
    assert.ok(remote.keeps(id));
    // A file attached on this device goes to the host first, under the same id.
    const store = new AttachmentStore(dataDir);
    const ref = await store.stage('brief.txt', new TextEncoder().encode('ibis-3\n'));
    await remote.attach(vault.scopeId, ref, new Uint8Array(await readFile(await store.path(ref))));
    const runId = await remote.agent<string>('start', [
      {
        scopeId: vault.scopeId,
        agent: 'antigravity',
        conversationId: id,
        prompt: 'run: echo made-by-its-own > own.txt',
        attachments: [ref],
      },
    ]);
    const ran = await finished(runId);
    assert.equal(ran.at(-1)?.outcome, 'completed', JSON.stringify(ran));
    // Its events reached the windows as a run of this vault's, in that conversation.
    assert.ok(ran.every((event) => event.scopeId === vault.scopeId && event.conversationId === id));
    assert.equal(
      (await readFile(path.join(far.code, 'own.txt'), 'utf8')).trim(),
      'made-by-its-own',
    );
    // The agent there was given the attached file where the host keeps it.
    const kept = path.join(far.home, '.irori-host/data/attachments', ref.id, 'brief.txt');
    assert.equal(await readFile(kept, 'utf8'), 'ibis-3\n');
    const requests = (await readFile(path.join(far.code, 'fixture-requests.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const prompt = requests.find((call) => call.type === 'prompt').message as string;
    assert.ok(prompt.includes(kept), prompt);
    // The conversation is kept on the host, and listed, read and renamed there.
    const rows = await remote.agent<ConversationSummary[]>('agentConversations', [vault.scopeId]);
    assert.deepEqual(
      rows.map((row) => row.id),
      [id],
    );
    const read = await remote.agent<Conversation>('agentConversation', [
      vault.scopeId,
      'antigravity',
      id,
    ]);
    assert.ok(read.events.some((event) => event.role === 'user'));
    // As the window asks: no conversation named, and the workspace open, which a
    // vault's conversations are not kept by. Its latest with that CLI is on show.
    const shown = await remote.agent<Conversation>('agentConversation', [
      vault.scopeId,
      'antigravity',
      undefined,
      randomUUID(),
    ]);
    assert.equal(shown.id, id);
    assert.deepEqual(
      (
        await remote.agent<ConversationSummary[]>('agentConversations', [
          vault.scopeId,
          randomUUID(),
        ])
      ).map((row) => row.id),
      [id],
    );
    await remote.agent('renameConversation', [id, 'Far work']);
    assert.equal(
      (await remote.agent<ConversationSummary[]>('agentConversations', [vault.scopeId]))[0].title,
      'Far work',
    );
    // It is kept on the host, as one file, and nothing of it on this device.
    assert.deepEqual(await readdir(path.join(dataDir, 'sessions')).catch(() => []), []);
    assert.deepEqual(await readdir(path.join(far.home, '.irori-host/data/sessions')), [
      `${id}.jsonl`,
    ]);
    // An instruction waits in the conversation's queue there until the window starts it.
    execFileSync('git', ['init', '-q'], { cwd: far.code });
    await remote.agent('queueAgentMessage', [
      {
        scopeId: vault.scopeId,
        agent: 'antigravity',
        conversationId: id,
        prompt: 'run: echo queued-there > queued.txt',
      },
    ]);
    const next = await remote.agent<string>('startNextQueued', [vault.scopeId, id, randomUUID()]);
    assert.equal((await finished(next)).at(-1)?.outcome, 'completed');
    assert.equal(
      (await readFile(path.join(far.code, 'queued.txt'), 'utf8')).trim(),
      'queued-there',
    );
    // What that run changed is taken back there.
    const stands = async () =>
      (await remote.agent<RunFile[]>('runFiles', [vault.scopeId, next])).find(
        (file) => file.path === 'queued.txt',
      )?.at;
    assert.equal(await stands(), 'after');
    await remote.agent('putRunFiles', [vault.scopeId, next, 'before']);
    assert.equal(await stands(), 'before');
    assert.ok(!(await readdir(far.code)).includes('queued.txt'));
    // Copied from a message, and gone on from before one, there.
    const message = (
      await remote.agent<Conversation>('agentConversation', [vault.scopeId, 'antigravity', id])
    ).events.find((event) => event.role === 'user' && event.runId === runId)!;
    const copy = await remote.agent<string>('forkConversation', [vault.scopeId, id, message.id!]);
    assert.ok(remote.keeps(copy));
    assert.equal(
      (await remote.agent<ConversationSummary[]>('agentConversations', [vault.scopeId])).length,
      2,
    );
    const again = await remote.agent<{ prompt: string }>('rewindConversation', [
      vault.scopeId,
      id,
      message.id!,
    ]);
    assert.equal(again.prompt, 'run: echo made-by-its-own > own.txt');
    // Stopped from here, its run there stops.
    const long = await remote.agent<string>('start', [
      {
        scopeId: vault.scopeId,
        agent: 'antigravity',
        conversationId: copy,
        prompt: 'run: sleep 32',
      },
    ]);
    await until(() => of(long).length > 0);
    await remote.agent('cancel', [vault.scopeId, copy]);
    assert.equal((await finished(long)).at(-1)?.outcome, 'cancelled');
    // What its run asks is answered on this device, and the answer reaches the run there.
    const asking = await remote.agent<string>('start', [
      {
        scopeId: vault.scopeId,
        agent: 'claude',
        // The phrase the stand-in answers with a Write, which it asks for first.
        prompt: 'irori: the irori agent handed you this task.',
      },
    ]);
    const request = await until(() => of(asking).find((event) => event.type === 'permission'));
    assert.ok(remote.asks(request.requestId));
    await remote.respond(request.requestId!, true);
    const answered = await finished(asking);
    assert.equal(answered.at(-1)?.outcome, 'completed', JSON.stringify(answered));
    assert.ok(answered.some((event) => event.resolved === request.requestId));
    assert.equal(remote.asks(request.requestId), false);
    assert.equal(
      await readFile(path.join(far.code, 'Knowledge_Base', 'from-your-ai.md'), 'utf8'),
      '# From your AI\n',
    );
    // Its tasks are listed from there, and a session is added to one and the task named
    // there. The copy is a session of the task of the conversation it was copied from.
    const working = await remote.agent<string>('start', [
      {
        scopeId: vault.scopeId,
        agent: 'antigravity',
        conversationId: copy,
        prompt: 'run: echo kept > "$IRORI_SESSION_WORK/kept.md"',
      },
    ]);
    assert.equal((await finished(working)).at(-1)?.outcome, 'completed');
    const task = async (from = remote) =>
      (await from.agent<TaskSummary[]>('agentTasks', [vault.scopeId])).find(
        (item) => item.id === id,
      );
    assert.deepEqual(
      (await task())?.sessions.map((session) => [session.id, session.owner]).sort(),
      [
        [copy, 'vault'],
        [id, 'vault'],
      ].sort(),
    );
    const beside = await remote.agent<string>('createTaskConversation', [
      vault.scopeId,
      'antigravity',
      id,
    ]);
    assert.ok(remote.keeps(beside));
    await remote.agent('renameTask', [vault.scopeId, id, 'Kept there']);
    assert.deepEqual([(await task())?.title, (await task())?.named], ['Kept there', true]);
    // The home's list has them from there too. In the trash there, one is in no other list.
    await remote.agent('trashConversation', [copy, true]);
    const home = await remote.agent<HomeSessions>('homeSessions', [vault.scopeId]);
    assert.deepEqual(
      home.sessions.filter((row) => row.trashed).map((row) => [row.id, row.scopeId]),
      [[copy, vault.scopeId]],
    );
    assert.ok(home.sessions.some((row) => row.id === id));
    assert.ok(home.tasks.some((item) => item.id === id));
    assert.deepEqual(
      (await task())?.sessions.map((session) => session.id),
      [id],
    );
    await remote.agent('trashConversation', [copy, false]);
    assert.equal((await task())?.sessions.length, 2);
    // Deleted there, the conversation is gone, and nothing here names it any more.
    await remote.agent('deleteConversation', [id]);
    assert.equal(remote.keeps(id), false);
    await assert.rejects(
      remote.agent('renameConversation', [id, 'gone']),
      /conversation was not found|会話が見つかりません/,
    );
    // After a restart this device has not seen the session: its task's row says whose it is.
    await remote.close();
    const later = new RemoteHosts({
      dataDir,
      launcher: () => far.launcher,
      payload: far.payload,
      language: () => 'en',
      sandboxDays: async () => ({ device: 'here', days: 7 }),
      localScopes: () => [],
      emit: () => {},
      ask: async () => true,
    });
    await later.init();
    t.after(() => later.close());
    assert.equal(later.keeps(copy), false);
    assert.equal((await task(later))?.title, 'Kept there');
    assert.ok(later.keeps(copy));
  },
);

test(
  "a vault agent's run its host lost is ended in the window once the host answers again (protocol fixture)",
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host, events } = await hub(t, far);
    const vault = await remote.register(host.id, far.code, 'Code', 'team');
    const runId = await remote.agent<string>('start', [
      {
        scopeId: vault.scopeId,
        agent: 'antigravity',
        prompt: 'run: echo $$ > run.pid; exec sleep 31',
      },
    ]);
    // What the run started outlives the vault host's sudden end: it is ended with the test.
    const run = Number(
      await until(async () =>
        /^\d+\n/.exec(await readFile(path.join(far.code, 'run.pid'), 'utf8').catch(() => '')),
      ),
    );
    t.after(async () => {
      if (await alive(run)) process.kill(run, 'SIGKILL');
    });
    // The vault host goes, and its run with it, as a restarted machine leaves them.
    // It had been there for a while: a host started a moment ago would be waited for.
    const pidFile = path.join(far.home, '.irori-host/data/host.pid');
    const old = new Date(Date.now() - 60_000);
    await utimes(pidFile, old, old);
    process.kill(Number(await readFile(pidFile, 'utf8')), 'SIGKILL');
    // This device comes back by itself for the run it shows, and closes it there.
    const of = () =>
      events.flatMap((event) =>
        event.type === 'agent' && event.event.runId === runId ? [event.event] : [],
      );
    const done = await until(() => of().find((event) => event.type === 'done'));
    assert.equal(done.outcome, 'failed');
    assert.equal(done.conversationId, of()[0].conversationId);
    assert.ok(of().some((event) => event.type === 'error' && /vault host/.test(event.text)));
    assert.equal(remote.hosts()[0].state, 'connected');
  },
);

test(
  'a hook that outlasts its run on the host is shown to the window there, stopped from here, and gone with the host (protocol fixture)',
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host, events } = await hub(t, far);
    const vault = await remote.register(host.id, far.code, 'Code', 'team');
    const pidOf = async () =>
      Number(await readFile(path.join(far.code, 'hook.pid'), 'utf8').catch(() => ''));
    await mkdir(path.join(far.code, '.claude'), { recursive: true });
    const command = 'echo $$ > hook.pid; exec sleep 31';
    await writeFile(
      path.join(far.code, '.claude', 'settings.json'),
      JSON.stringify({
        hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', async: true, command }] }] },
      }),
    );
    const id = await remote.agent<string>('createConversation', [vault.scopeId, 'antigravity']);
    const ask = async () => {
      const runId = await remote.agent<string>('start', [
        { scopeId: vault.scopeId, agent: 'antigravity', conversationId: id, prompt: 'hello' },
      ]);
      await until(() =>
        events.some(
          (event) =>
            event.type === 'agent' && event.event.runId === runId && event.event.type === 'done',
        ),
      );
    };
    const told = () =>
      events.flatMap((event) =>
        event.type === 'hooks' ? [[event.scopeId, event.conversationId, event.running]] : [],
      );
    const began = [vault.scopeId, id, true];
    const over = [vault.scopeId, id, false];
    await ask();
    assert.deepEqual(told(), [began]);
    const read = await remote.agent<Conversation>('agentConversation', [
      vault.scopeId,
      'antigravity',
      id,
    ]);
    assert.equal(read.hooksRunning, true);
    await remote.agent('cancel', [vault.scopeId, id]);
    await until(() => told().length === 2);
    assert.deepEqual(told(), [began, over]);
    assert.equal(await alive(await pidOf()), false);
    // The vault host goes with a hook at work: this device comes back by itself and says so.
    await ask();
    const hook = await pidOf();
    t.after(async () => {
      if (await alive(hook)) process.kill(hook, 'SIGKILL');
    });
    const pidFile = path.join(far.home, '.irori-host/data/host.pid');
    const old = new Date(Date.now() - 60_000);
    await utimes(pidFile, old, old);
    process.kill(Number(await readFile(pidFile, 'utf8')), 'SIGKILL');
    await until(() => told().length === 4);
    assert.deepEqual(told(), [began, over, began, over]);
  },
);
