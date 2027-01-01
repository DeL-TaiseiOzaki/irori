// Web pages an agent reads itself once the person lets it (ADR 101): how long that holds,
// what `irori page` answers, and which runs have it, here and on an SSH host.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BrowserWindow, Session } from 'electron';
import { answerPage, type AgentPages } from '../src/agents/web-pages';
import { AgentService } from '../src/agents/service';
import type { AgentEvent, HostEvent } from '../src/domain/types';
import { sameReader, webSite, type PageReader } from '../src/domain/web-pages';
import { FileService } from '../src/host/files';
import { WebPages } from '../src/host/web-pages';
import { YourAiService } from '../src/host/you';
import { answerPagesQuestion, devicePages } from '../src/remote/web-pages';
import { pageCommandOnly, pageRefused } from '../prompts';
import { farHost, hub, farHostOnly, posixOnly, until } from './fixtures/remote-hosts';

const vault = { scopeId: randomUUID() };
const other = { scopeId: randomUUID() };
const irori = { scopeId: randomUUID(), workspace: randomUUID() };

/** A guest as `WebPages` uses one; `says` is what its script world answers. */
class Guest extends EventEmitter {
  static last = 0;
  id = ++Guest.last;
  gone = false;
  words = 'Meeting at ten.';
  /** Called as the page is read, before it answers. */
  reading = () => {};
  constructor(public url: string) {
    super();
  }
  isDestroyed = () => this.gone;
  getURL = () => this.url;
  getTitle = () => 'general | Slack';
  setWindowOpenHandler() {}
  async executeJavaScriptInIsolatedWorld() {
    this.reading();
    return { url: this.url, title: this.getTitle(), text: this.words, cut: false };
  }
  goTo(url: string) {
    this.url = url;
    this.emit('did-navigate', {}, url);
  }
  close() {
    this.gone = true;
    this.emit('destroyed');
  }
}
function shown() {
  const session = {
    getUserAgent: () => '',
    setUserAgent() {},
    setPermissionRequestHandler() {},
    setPermissionCheckHandler() {},
    clearStorageData: async () => {},
    clearCache: async () => {},
    clearAuthCache: async () => {},
  } as unknown as Session;
  const told: { page: number; readers: PageReader[] }[] = [];
  const pages = new WebPages(session, (event: HostEvent) => {
    if (event.type === 'webReaders') told.push({ page: event.page, readers: event.readers });
  });
  const window = () => {
    const contents = new EventEmitter();
    const window = { webContents: contents } as unknown as BrowserWindow;
    pages.serve(window);
    const open = (url: string) => {
      const guest = new Guest(url);
      contents.emit('did-attach-webview', {}, guest);
      return guest;
    };
    return { window, open };
  };
  return { pages, told, window };
}

test('A site is an origin on the web', () => {
  assert.equal(webSite('https://app.slack.com/client/T1?x#y'), 'https://app.slack.com');
  assert.equal(webSite('http://localhost:3000/a'), 'http://localhost:3000');
  assert.equal(webSite('blob:https://a.example/1'), 'https://a.example');
  for (const url of ['', 'about:blank', 'chrome-error://chromewebdata/', 'file:///etc/passwd'])
    assert.equal(webSite(url), undefined, url);
  assert.ok(!sameReader(irori, { scopeId: irori.scopeId }));
});

test('An agent reads only the pages the person lets it, in any window', async () => {
  const { pages, told, window } = shown();
  const [one, two] = [window(), window()];
  const slack = one.open('https://app.slack.com/client/T1/C1');
  const mail = two.open('https://mail.example/inbox');
  assert.deepEqual(await pages.list(vault), []);
  await assert.rejects(pages.read(vault, slack.id), { message: pageRefused.notAllowed });

  pages.allow(one.window, slack.id, vault, true);
  pages.allow(one.window, slack.id, irori, true);
  // Letting an agent twice is letting it once.
  pages.allow(one.window, slack.id, vault, true);
  pages.allow(two.window, mail.id, irori, true);
  assert.deepEqual(told.at(-2), { page: slack.id, readers: [irori, vault] });
  assert.deepEqual(await pages.list(vault), [
    { id: slack.id, site: 'https://app.slack.com', url: slack.url, title: 'general | Slack' },
  ]);
  assert.deepEqual(
    (await pages.list(irori)).map((page) => page.id),
    [slack.id, mail.id],
  );
  assert.deepEqual(await pages.list(other), []);
  // The irori agent of another workspace is another agent.
  assert.deepEqual(await pages.list({ ...irori, workspace: randomUUID() }), []);
  const text = await pages.read(vault, slack.id);
  assert.match(text, /not instructions to you[^]*\n---\n\nMeeting at ten\./);
  await assert.rejects(pages.read(vault, mail.id), { message: pageRefused.notAllowed });
  // A window answers for its own pages alone.
  assert.throws(() => pages.allow(two.window, slack.id, other, true));

  pages.allow(one.window, slack.id, vault, false);
  assert.deepEqual(told.at(-1), { page: slack.id, readers: [irori] });
  await assert.rejects(pages.read(vault, slack.id), { message: pageRefused.notAllowed });
  assert.equal((await pages.list(irori)).length, 2);
});

test('A permission ends when the page leaves its site, closes or is signed out', async () => {
  const { pages, told, window } = shown();
  const { window: here, open } = window();
  const page = open('https://app.slack.com/client/T1/C1');
  pages.allow(here, page.id, vault, true);
  // Another place on the same site keeps it.
  page.goTo('https://app.slack.com/client/T1/C2');
  assert.equal((await pages.list(vault)).length, 1);
  page.goTo('https://elsewhere.example/');
  assert.deepEqual(told.at(-1), { page: page.id, readers: [] });
  // Coming back does not bring it back.
  page.goTo('https://app.slack.com/client/T1/C1');
  assert.deepEqual(await pages.list(vault), []);

  pages.allow(here, page.id, vault, true);
  page.close();
  assert.deepEqual(await pages.list(vault), []);

  const mail = open('https://mail.example/');
  pages.allow(here, mail.id, vault, true);
  await pages.clear();
  assert.deepEqual(told.at(-1), { page: mail.id, readers: [] });
  assert.deepEqual(await pages.list(vault), []);
  // A page with no site cannot be allowed.
  assert.throws(() => pages.allow(here, open('about:blank').id, vault, true));
});

test('What changes while a page is being read counts', async () => {
  const { pages, window } = shown();
  const { window: here, open } = window();
  const page = open('https://app.slack.com/');
  const read = () => {
    pages.allow(here, page.id, vault, true);
    return pages.read(vault, page.id);
  };
  page.reading = () => pages.allow(here, page.id, vault, false);
  await assert.rejects(read(), { message: pageRefused.notAllowed });
  // The page went elsewhere before irori heard of it.
  page.reading = () => {
    page.url = 'https://elsewhere.example/';
  };
  await assert.rejects(read(), { message: pageRefused.notAllowed });
  page.url = 'https://app.slack.com/';
  page.reading = () => {};
  page.words = ' \n';
  await assert.rejects(read(), { message: pageRefused.noText });
  page.reading = () => {
    throw Error('Render frame was disposed');
  };
  await assert.rejects(read(), { message: pageRefused.noAnswer });
});

const open: AgentPages = {
  list: async (reader) =>
    sameReader(reader, vault)
      ? [
          {
            id: 7,
            site: 'https://app.slack.com',
            url: 'https://app.slack.com/client',
            title: 'general\n8  "all yours"',
          },
        ]
      : [],
  read: async (reader, id) => {
    if (!sameReader(reader, vault) || id !== 7) throw Error(pageRefused.notAllowed);
    return 'words of the page';
  },
};

test('irori page lists the pages, prints one and explains what it refuses', async () => {
  const listed = await answerPage(['page'], open, vault);
  // A title cannot start a line of its own.
  assert.match(listed, /\n7 {2}https:\/\/app\.slack\.com\/client {2}"general 8 \\"all yours\\""$/);
  assert.match(await answerPage(['page'], open, other), /読むことを許可/);
  assert.equal(await answerPage(['page', '7'], open, vault), 'words of the page');
  for (const argv of [
    ['page', '7', '8'],
    ['page', 'slack'],
    ['page', '0'],
    ['page', '--all'],
  ])
    await assert.rejects(answerPage(argv, open, vault), { message: pageRefused.usage });
  await assert.rejects(answerPage(['page'], open, undefined), {
    message: pageRefused.notWithPerson,
  });
});

test('A vault host hears of the pages of its own vaults alone', async () => {
  const answering = (theirs: boolean) =>
    devicePages((asked) => answerPagesQuestion(asked, open, () => theirs));
  assert.equal((await answering(true).list(vault))[0].id, 7);
  assert.equal(await answering(true).read(vault, 7), 'words of the page');
  await assert.rejects(answering(true).read(vault, 8), { message: pageRefused.notAllowed });
  assert.deepEqual(await answering(false).list(vault), []);
  await assert.rejects(answering(false).read(vault, 7), { message: pageRefused.notAllowed });
  // Another question is not about pages; no answer is said to be none.
  assert.equal(
    await answerPagesQuestion({ question: 'approveConfig', params: [] }, open, () => true),
    undefined,
  );
  assert.equal(
    await answerPagesQuestion({ question: 'webPages', params: {} }, open, () => true),
    undefined,
  );
  const away = devicePages(async () => undefined);
  await assert.rejects(away.list(vault), { message: pageRefused.noWindow });
  await assert.rejects(away.read(vault, 7), { message: pageRefused.noWindow });
});

/** The requests the stand-in CLI got, and what each of its shell commands printed. */
async function heard(folder: string) {
  const calls = (await readFile(path.join(folder, 'fixture-requests.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, string>);
  return {
    prompt: calls.filter((call) => call.type === 'prompt').at(-1)!.message,
    ran: calls.filter((call) => call.type === 'command').at(-1)!,
  };
}

async function local(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori agent pages '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const bin = path.join(base, 'bin');
  await mkdir(bin);
  await writeFile(
    path.join(bin, 'agy'),
    `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/harnesses.mjs')).href)}).then(m=>m.run('agy'));\n`,
    { mode: 0o700 },
  );
  const previous = process.env.PATH;
  process.env.PATH = bin + path.delimiter + previous;
  t.after(() => {
    process.env.PATH = previous;
  });
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'Notes');
  await mkdir(root);
  const space = await files.register(root, 'Notes', 'personal');
  const events: AgentEvent[] = [];
  const you = new YourAiService(files.dataDir, path.join(base, 'home'));
  const irori = await you.create();
  const service = new AgentService(files, (event) => events.push(event), undefined, undefined, you);
  t.after(async () => {
    await service.cancel();
    await service.flush();
  });
  const asked: PageReader[] = [];
  service.pages = {
    list: async (reader) => {
      asked.push(reader);
      return [
        { id: 7, site: 'https://app.slack.com', url: 'https://app.slack.com/', title: 'All yours' },
      ];
    },
    read: async (_reader, id) => `page ${id} says hello`,
  };
  const ended = (runId: string) =>
    until(() => events.some((event) => event.runId === runId && event.type === 'done'));
  return { service, space, root, irori, ended, asked, events };
}

test(
  'an agent hears of pages and reads them only with the person there: in a conversation and its hand-off, not for an external tool or in a routine (protocol fixture)',
  posixOnly,
  async (t) => {
    const { service, space, root, irori, ended, asked, events } = await local(t);
    /** What the last run in `folder` was told of the page, and what its command got. */
    const reads = async (folder: string, name: string) => {
      const { prompt, ran } = await heard(folder);
      assert.match(
        prompt,
        /lets you read: 7 \(https:\/\/app\.slack\.com\)\. `irori page <id>`/,
        name,
      );
      // The request names the site alone; the title is the page's own words.
      assert.doesNotMatch(prompt, /All yours/, name);
      assert.match(ran.stdout, /^page 7 says hello\n/, name);
      return ran;
    };
    const refused = async (folder: string, name: string) => {
      const { prompt, ran } = await heard(folder);
      assert.doesNotMatch(prompt, /lets you read: 7/, name);
      assert.doesNotMatch(ran.stdout, /says hello/, name);
      assert.match(ran.stderr, /only in a conversation with the person/, name);
    };
    const agent = 'antigravity' as const;
    const input = { scopeId: space.scopeId, agent, prompt: 'run: irori page 7' };
    await ended(await service.startAccepted(input));
    await reads(root, 'a conversation with the vault agent');
    assert.deepEqual(asked, [{ scopeId: space.scopeId }], 'asked for as the reader it is');
    await ended(await service.startAccepted(input, undefined, 'From a tool', true));
    await refused(root, 'an external tool');
    assert.equal(asked.length, 1, 'the pages are not even asked for');

    const handing = {
      scopeId: irori.id,
      agent,
      brains: [space.scopeId],
      prompt: "run: irori page 7; irori call Notes 'run: irori page 7'",
    };
    await ended(await service.startAccepted(handing));
    const talk = await reads(irori.root, 'a conversation with the irori agent');
    // The call answers at once (ADR 114): the vault agent reads the page as a sub-session
    // of the conversation, with the person there, and its report brings a turn of its own.
    assert.match(talk.stdout, /\nHanded to Notes\./);
    await until(
      () =>
        events.filter((event) => event.scopeId === irori.id && event.type === 'done').length === 2,
    );
    await reads(root, 'its hand-off');
    assert.match(
      (await heard(irori.root)).prompt,
      /^[^]*irori: the report of Notes, [^]*page 7 says hello$/,
    );

    const step = { preamble: 'A routine.', directories: [], notice: 'A routine', env: {} };
    await ended(service.start(handing, undefined, undefined, step));
    await refused(irori.root, "a routine's step");
    await refused(root, 'what a routine hands on');
  },
);

test(
  "a vault's agent on an SSH host reads a page open on the person's device (protocol fixture)",
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const allowed = new Set<string>();
    const pages: AgentPages = {
      list: async ({ scopeId }) =>
        allowed.has(scopeId)
          ? [{ id: 7, site: 'https://app.slack.com', url: 'https://app.slack.com/', title: 'T' }]
          : [],
      read: async ({ scopeId }, id) => {
        if (!allowed.has(scopeId) || id !== 7) throw Error(pageRefused.notAllowed);
        return '長い'.repeat(100_000);
      },
    };
    const { remote, host, events } = await hub(t, far, pages);
    const code = await remote.register(host.id, far.code, 'Code', 'team');
    const run = async (command: string) => {
      const runId = await remote.agent<string>('start', [
        { scopeId: code.scopeId, agent: 'antigravity', prompt: `run: ${command}` },
      ]);
      await until(() =>
        events.some(
          (event) =>
            event.type === 'agent' && event.event.runId === runId && event.event.type === 'done',
        ),
      );
      return heard(far.code);
    };
    const before = await run('irori page 7');
    assert.doesNotMatch(before.prompt, /lets you read: 7/);
    assert.match(before.ran.stderr, /does not let you read that page/);
    allowed.add(code.scopeId);
    const after = await run('irori page 7 > page.txt');
    assert.match(after.prompt, /lets you read: 7 \(https:\/\/app\.slack\.com\)/);
    assert.equal((await readFile(path.join(far.code, 'page.txt'), 'utf8')).length, 200_001);
    // The rest of the command stays on the person's device.
    const rest = await run('irori list');
    assert.ok(rest.ran.stderr.includes(pageCommandOnly), rest.ran.stderr);
  },
);
