import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readPairingFragment } from '../src/domain/remote-envelope';
import { pairDevice } from '../src/remote-control/protocol';
import type { AgentEvent, Question } from '../src/domain/types';
import { setLanguage } from '../src/domain/i18n';
import { RemoteSession, type SessionState } from '../mobile/src/core/session';
import { readPairingLink } from '../mobile/src/core/link';
import { transcript } from '../mobile/src/core/transcript';
import { answersOf, choose, chooseOther, emptyDraft } from '../mobile/src/core/answers';
import { fixture, freePort } from './fixtures/remote-control-desktop';

// The mobile app's own logic (mobile/src/core) against the desktop's real remote
// control listener: what the app shows and sends is what the desktop serves.

setLanguage('en');

async function until(check: () => boolean, what: string) {
  for (let n = 0; n < 400 && !check(); n++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(check(), `waited for ${what}`);
}

async function pairedSession(lab: Awaited<ReturnType<typeof fixture>>) {
  const { url } = lab.service.pair();
  const link = readPairingLink(url);
  assert.ok(link, url);
  assert.equal(link.base, lab.base);
  const credential = await pairDevice(link.base, link.pairing, 'Pixel fixture');
  const session = new RemoteSession({
    base: link.base,
    credential,
    language: 'ja',
    retry: [20, 40],
    now: lab.clock.get,
  });
  return session;
}

test('a pairing link is read from what the QR code carries, and nothing else', () => {
  const secret = 'A'.repeat(43);
  const id = 'pairing-id-0123456789';
  const fragment = `#p=${id}.${secret}`;
  for (const [text, base] of [
    [`http://100.101.102.103:47213/${fragment}`, 'http://100.101.102.103:47213'],
    [`  http://desk.tailnet.ts.net:47213${fragment}\n`, 'http://desk.tailnet.ts.net:47213'],
    [`http://[fd7a:115c:a1e0::1]:47213/${fragment}`, 'http://[fd7a:115c:a1e0::1]:47213'],
    [`HTTP://192.168.1.5/${fragment}`.replace('HTTP', 'http'), 'http://192.168.1.5'],
  ] as const) {
    const link = readPairingLink(text);
    assert.equal(link?.base, base, text);
    assert.equal(link?.pairing.pairingId, id);
    assert.equal(link?.pairing.secret.length, 32);
  }
  for (const text of [
    `ftp://100.101.102.103:47213/${fragment}`,
    `http://user@100.101.102.103:47213/${fragment}`,
    `http://100.101.102.103:70000/${fragment}`,
    `http://100.101.102.103:47213/other${fragment}`,
    `http://100.101.102.103:47213/#p=${id}.short`,
    `http://100.101.102.103:47213/`,
    'not a link',
  ])
    assert.equal(readPairingLink(text), undefined, text);
});

test('a session follows the desktop, opens a conversation and answers its request', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const session = await pairedSession(lab);
  t.after(() => session.close());
  const states: SessionState[] = [];
  session.subscribe(() => states.push(session.getSnapshot()));
  assert.equal(session.getSnapshot().connection, 'connecting');
  session.start();
  await until(() => !!session.getSnapshot().hello, 'hello');
  const hello = session.getSnapshot();
  assert.equal(hello.connection, 'connected');
  // The app speaks the desktop's language once it has said hello.
  assert.equal(hello.language, 'en');
  assert.equal(session.vaultName(lab.vault), 'Fixture vault');
  assert.equal(session.agentName('codex'), 'Codex');

  const rows = await session.loadRows(lab.vault);
  assert.deepEqual(
    rows.map((row) => row.id),
    [lab.conversationId],
  );
  assert.equal(session.conversationTitle(lab.vault, lab.conversationId), 'A conversation');

  // A request reaches the home screen's activity, and the open conversation.
  const runId = randomUUID();
  const requestId = randomUUID();
  const question: AgentEvent = {
    runId,
    scopeId: lab.vault,
    conversationId: lab.conversationId,
    agent: 'codex',
    type: 'question',
    text: 'Which?',
    requestId,
    questions: [{ id: 'q', title: 'Which?', options: [{ label: 'A' }, { label: 'B' }] }],
  };
  lab.service.onAgentEvent(question);
  await until(() => session.getSnapshot().activity.requests.length === 1, 'the request');
  assert.deepEqual(session.getSnapshot().activity.runs, [
    { runId, scopeId: lab.vault, conversationId: lab.conversationId, agent: 'codex' },
  ]);

  await session.open(lab.vault, lab.conversationId);
  const open = session.getSnapshot().conversation!;
  assert.equal(open.loading, false);
  // The snapshot keeps the desktop's window: its latest events, and how many are left.
  assert.equal(open.events.length, 300);
  assert.equal(open.earlier, 7 + 20);
  assert.equal(open.title, 'A conversation');

  // Events that follow join the open conversation; its reply grows in place.
  const reply = { runId, conversationId: lab.conversationId, scopeId: lab.vault };
  lab.service.onAgentEvent({ ...reply, id: 'reply', type: 'text', text: 'Hel' });
  lab.service.onAgentEvent({ ...reply, id: 'reply', type: 'text', text: 'lo' });
  lab.service.onAgentEvent({ ...question, requestId: randomUUID(), text: 'And?' });
  await until(
    () => session.getSnapshot().conversation!.events.at(-1)?.text === 'And?',
    'the second request',
  );
  const live = session.getSnapshot().conversation!;
  assert.equal(live.events.at(-2)?.text, 'Hello');
  assert.equal(live.running, true);
  assert.equal(live.requests.length, 1);

  await session.respond(live.requests[0].requestId!, true, { q: 'A' });
  assert.equal(lab.calls.respond.length, 1);
  assert.equal(session.getSnapshot().conversation!.requests.length, 0);

  // The end of the run stops it and takes its requests off every list.
  lab.service.onAgentEvent({ ...reply, type: 'done', text: '', outcome: 'completed' });
  await until(() => !session.getSnapshot().conversation!.running, 'the end of the run');
  assert.deepEqual(session.getSnapshot().activity, { runs: [], requests: [] });

  session.leave(lab.conversationId);
  assert.equal(session.getSnapshot().conversation, undefined);
  // Every change was a new state, so a screen reading it sees each one.
  assert.ok(new Set(states).size === states.length);
});

test('a session sends to a new conversation, queues behind a run and stops it', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const session = await pairedSession(lab);
  t.after(() => session.close());
  session.start();
  await until(() => !!session.getSnapshot().hello, 'hello');
  await session.loadRows(lab.vault);

  const started = await session.send({ scopeId: lab.vault, agent: 'codex', prompt: 'Begin' });
  assert.equal(started.queued, false);
  assert.match(lab.calls.created[0], new RegExp(`^codex:${started.conversationId}$`));
  // The vault's list is read again for the new conversation.
  assert.equal(session.getSnapshot().rows[lab.vault], undefined);

  lab.state.running = true;
  await session.open(lab.vault, lab.conversationId);
  assert.equal(session.getSnapshot().conversation!.running, true);
  const queued = await session.send({
    scopeId: lab.vault,
    conversationId: lab.conversationId,
    prompt: 'Next',
  });
  assert.equal(queued.queued, true);
  assert.equal(lab.calls.queue.length, 1);

  await session.cancel(lab.vault, lab.conversationId);
  assert.deepEqual(lab.calls.cancel, [lab.conversationId]);
});

test('a session waits while remote control is off, and ends when the device is removed', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const session = await pairedSession(lab);
  t.after(() => session.close());
  session.start();
  await until(() => session.getSnapshot().connection === 'connected', 'the connection');

  await lab.service.configure({ enabled: false });
  await until(() => session.getSnapshot().connection !== 'connected', 'turning off');
  assert.equal(session.getSnapshot().unpaired, false);
  await lab.enable();
  await until(() => session.getSnapshot().connection === 'connected', 'turning on again');

  // Removed on the desktop: the stream says so, or the next call is refused first.
  await lab.service.revoke(session.client.credential.deviceId);
  await until(() => session.getSnapshot().unpaired, 'the removal');
  assert.equal(session.getSnapshot().connection, 'off');
});

test('a session whose key the desktop no longer knows ends as unpaired', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const { url } = lab.service.pair();
  const credential = await pairDevice(lab.base, readPairingFragment(new URL(url).hash)!, 'Old');
  await lab.service.revoke(credential.deviceId);
  const session = new RemoteSession({
    base: lab.base,
    credential,
    language: 'en',
    retry: [20, 40],
    now: lab.clock.get,
  });
  t.after(() => session.close());
  session.start();
  await until(() => session.getSnapshot().unpaired, 'the refusal');
  await assert.rejects(session.refresh());
});

test('a session says why it cannot connect: the clocks differ, or the computer is unreachable', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const { url } = lab.service.pair();
  const credential = await pairDevice(lab.base, readPairingFragment(new URL(url).hash)!, 'Skewed');
  const skewed = new RemoteSession({
    base: lab.base,
    credential,
    language: 'en',
    retry: [20, 40],
    now: () => lab.clock.get() + 10 * 60_000,
  });
  t.after(() => skewed.close());
  skewed.start();
  await until(() => !!skewed.getSnapshot().problem, 'the problem');
  // The stream's refusal says only "invalid"; the hello call explains it.
  assert.equal(skewed.getSnapshot().problem?.code, 'CLOCK');
  assert.match(skewed.getSnapshot().problem?.message ?? '', /clock/i);
  assert.equal(skewed.getSnapshot().connection, 'connecting');
  assert.equal(skewed.getSnapshot().unpaired, false);

  const away = new RemoteSession({
    base: `http://127.0.0.1:${await freePort()}`,
    credential,
    language: 'en',
    retry: [20, 40],
    now: lab.clock.get,
  });
  t.after(() => away.close());
  away.start();
  await until(() => !!away.getSnapshot().problem, 'the unreachable computer');
  assert.deepEqual(away.getSnapshot().problem, { code: 'NETWORK' });
});

test('pausing and starting again quickly keeps a single stream', async (t) => {
  const lab = await fixture(t);
  await lab.enable();
  const { url } = lab.service.pair();
  const credential = await pairDevice(lab.base, readPairingFragment(new URL(url).hash)!, 'Phone');
  let streams = 0;
  // Counts the event streams open at once, as the desktop would see them.
  const counting: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    if (!String(input).endsWith('/v1/events') || !response.body) return response;
    streams++;
    let ended = false;
    const end = () => {
      if (!ended) streams--;
      ended = true;
    };
    init?.signal?.addEventListener('abort', end);
    return new Response(response.body.pipeThrough(new TransformStream({ flush: end })), response);
  };
  const session = new RemoteSession({
    base: lab.base,
    credential,
    language: 'en',
    fetch: counting,
    retry: [20, 40],
    now: lab.clock.get,
  });
  t.after(() => session.close());
  session.start();
  await until(() => session.getSnapshot().connection === 'connected', 'the connection');
  // The app goes to the background and back, as a phone does in quick succession.
  for (let n = 0; n < 4; n++) {
    session.pause();
    session.reconnect();
  }
  await until(() => session.getSnapshot().connection === 'connected', 'the connection again');
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(streams, 1);
});

test('a transcript joins tool results to their calls and keeps text as text', () => {
  const events: AgentEvent[] = [
    { runId: 'r', role: 'user', type: 'text', text: 'Do it' },
    { runId: 'r', id: 'a', type: 'text', text: 'Before\n```ts\nconst x = 1;\n```\nAfter' },
    {
      runId: 'r',
      type: 'tool',
      text: 'Read',
      call: 'c1',
      details: JSON.stringify({ input: { file_path: 'notes/a.md' } }),
    },
    { runId: 'r', type: 'tool', text: 'Read', call: 'c1', details: 'progress' },
    { runId: 'r', type: 'tool', text: 'Read', call: 'c1', result: true, details: 'contents' },
    { runId: 'r', type: 'tool', text: 'Bash', call: 'c2', result: true, details: 'orphan' },
    { runId: 'r', type: 'permission', text: 'Allow?', requestId: 'p' },
    { runId: 'r', type: 'status', text: '', resolved: 'p' },
    { runId: 'r', type: 'status', text: '   ' },
    { runId: 'r', type: 'error', text: 'Broke' },
    { runId: 'r', id: 'a', type: 'text', text: '' },
    { runId: 'r', type: 'done', text: '', outcome: 'cancelled' },
    { runId: 'r', type: 'done', text: '', outcome: 'failed' },
  ];
  const items = transcript(events);
  assert.deepEqual(
    items.map((item) => item.kind),
    ['user', 'agent', 'tool', 'tool', 'request', 'error', 'done', 'done'],
  );
  const agent = items[1] as Extract<(typeof items)[number], { kind: 'agent' }>;
  assert.deepEqual(agent.parts, [
    { code: false, text: 'Before\n' },
    { code: true, text: 'const x = 1;' },
    { code: false, text: 'After' },
  ]);
  const read = items[2] as Extract<(typeof items)[number], { kind: 'tool' }>;
  assert.equal(read.target, 'notes/a.md');
  assert.equal(read.result, 'contents');
  assert.equal((items[3] as typeof read).details, 'orphan');
  assert.deepEqual(
    items.slice(-2).map((item) => (item as { outcome: string }).outcome),
    ['cancelled', 'failed'],
  );
  // Keys stay unique for a list even when two events share an id.
  assert.equal(new Set(items.map((item) => item.key)).size, items.length);
});

test('answers follow the desktop form: options, other words and lines', () => {
  const questions: Question[] = [
    { id: 'one', title: 'One', options: [{ label: 'A' }, { label: 'B' }], other: true },
    { id: 'many', title: 'Many', options: [{ label: 'A' }, { label: 'B' }], multiple: true },
    { id: 'free', title: 'Free', multiple: true, multiline: true },
    { id: 'words', title: 'Words' },
  ];
  let one = choose(questions[0], emptyDraft(), 'A');
  one = choose(questions[0], one, 'B');
  let many = choose(questions[1], emptyDraft(), 'A');
  many = choose(questions[1], many, 'B');
  many = choose(questions[1], many, 'A');
  const answers = answersOf(questions, [
    one,
    many,
    { ...emptyDraft(), own: 'first\nsecond\n' },
    { ...emptyDraft(), own: '  mine  ' },
  ]);
  assert.deepEqual(answers, { one: 'B', many: ['B'], free: ['first', 'second'], words: 'mine' });
  const other = chooseOther(questions[0], one);
  assert.deepEqual(answersOf(questions.slice(0, 1), [{ ...other, own: 'C' }]), { one: 'C' });
});
