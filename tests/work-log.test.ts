import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  appendFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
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
  loggedName,
  loggedRequest,
  logsFolder,
} from '../src/agents/work-log';
import {
  loggedFileLimit,
  loggedRequestLimit,
  type RunLogEntry,
  type WorkLogEntry,
} from '../src/domain/work-log';

async function folder(t: TestContext) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'irori work log ')));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
const run = (extra: Partial<RunLogEntry> = {}): RunLogEntry => ({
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

test('a task’s log is one Markdown file of entries, added to and never rewritten', async (t) => {
  const root = await folder(t);
  const log = new WorkLog(path.join(root, 'logs'));
  const task = randomUUID();
  // Nothing is made until there is something to say.
  assert.deepEqual(await log.read(task), { entries: [], damaged: 0 });
  await assert.rejects(stat(log.usual), { code: 'ENOENT' });
  const vault = randomUUID();
  const first = run({
    changes: [{ scopeId: vault, vault: 'KB', path: 'contents/suppliers.md', kind: 'added' }],
    sandbox: ['draft.md', 'data/prices.csv'],
  });
  const second = run({ origin: 'hand-off', outcome: 'failed', more: { sandbox: 3 } });
  // Headed with what its conversation is called, as the file is made and not again.
  await log.append(task, first, 'Suppliers *2* #');
  await log.append(task.toUpperCase(), second, 'Named since');
  await log.append(task, { type: 'deleted', at: '2027-01-08T00:00:00.000Z', files: ['draft.md'] });
  const file = path.join(log.usual, task + '.md');
  const text = await readFile(file, 'utf8');
  // A person reads an entry as it is.
  assert.ok(
    text.startsWith(
      [
        '# Suppliers \\*2\\* \\#',
        '',
        '## 2027-01-01T00:00:00.000Z · run',
        '',
        `- Session: Suppliers · \`${first.session.id}\``,
        '- Agent: codex',
        `- Owner: vault · KB · \`${first.session.owner.id}\``,
        '- Outcome: completed',
        `- Run: \`${first.runId}\``,
        '',
        '### Request',
        '',
        '> Compare the three suppliers',
        '',
        '### Changed',
        '',
        `- KB · \`${vault}\``,
        '  - added `contents/suppliers.md`',
        '',
        '### Sandbox',
        '',
        '- `draft.md`',
        '- `data/prices.csv`',
        '',
        '---',
        '',
        '## 2027-01-01T00:00:00.000Z · run',
      ].join('\n'),
    ),
  );
  const last = ['## 2027-01-08T00:00:00.000Z · deleted', '', '### Files', '', '- `draft.md`'];
  assert.ok(text.endsWith(['', ...last, '', '---', ''].join('\n')));
  assert.ok(!text.includes('Named since'));
  // A log begun with no name known has no title, whatever its sessions are called, and
  // a title is one line.
  const bare = randomUUID();
  await log.append(bare, run());
  await log.append(bare, run(), 'Late');
  const untitled = await readFile(path.join(log.usual, bare + '.md'), 'utf8');
  assert.ok(untitled.startsWith('\n## ') && !untitled.includes('Late'));
  assert.equal((await log.read(bare)).entries.length, 2);
  assert.throws(() => log.append(randomUUID(), run(), 'Two\n## lines'));
  const { entries, damaged } = await new WorkLog(log.usual).read(task);
  assert.equal(damaged, 0);
  assert.deepEqual(entries.slice(0, 2), [first, second]);
  assert.equal(entries[2].type, 'deleted');
  // Another task's log is another file.
  assert.deepEqual(await log.read(randomUUID()), { entries: [], damaged: 0 });
  // What a person writes after an entry's end is theirs, as the title is: a rule of
  // their own too.
  await appendFile(file, '\nChecked by hand.\n- `not-a-file.md`\n\n---\n');
  assert.deepEqual(await log.read(task), { entries, damaged: 0 });
  // An entry that cannot be read is passed over, and the rest is still there: one of a
  // kind irori does not write, and ones cut short as they were written, wherever the
  // cut fell. An entry without its end is not taken for a whole one.
  await appendFile(file, '\n## My own notes\n\nKept for later.\n');
  const whole = text.slice(text.indexOf('\n## '), text.indexOf('\n---\n'));
  const removed = ['', ...last, ''].join('\n');
  for (const cut of [
    whole,
    whole.slice(0, whole.indexOf('### Request')),
    whole.slice(0, whole.indexOf('- Agent')),
    removed,
    removed.slice(0, removed.indexOf('### Files')),
    '\n## 2027-01-09T00:00:00.000Z · run\n\n- Session: Cut sho',
  ])
    await appendFile(file, cut);
  await log.append(task, run({ at: '2027-01-10T00:00:00.000Z', request: 'After the damage' }));
  const after = await log.read(task);
  assert.equal(after.damaged, 7);
  assert.equal(after.entries.length, 4);
  assert.equal((after.entries[3] as RunLogEntry).request, 'After the damage');
  // Only what an entry may hold is written, and only under an id.
  assert.throws(() => log.append(task, { ...run(), outcome: 'done' } as never));
  const named = run();
  assert.throws(() =>
    log.append(task, { ...named, session: { ...named.session, title: 'Two\nlines' } }),
  );
  // An id is an id: nothing shaped like the form stands where one goes.
  assert.throws(() =>
    log.append(task, run({ changes: [{ scopeId: 'x` · `y', path: 'a.md', kind: 'added' }] })),
  );
  assert.throws(() =>
    log.append(task, {
      ...named,
      session: { ...named.session, owner: { ...named.session.owner, id: 'x` · `y' } },
    }),
  );
  assert.throws(() => log.append('../x', run()));
  assert.throws(() => log.read('../x'));
  assert.equal((await log.read(task)).entries.length, 4);
});

test('what an entry holds is read back as it was, whatever marks it has', async (t) => {
  const root = await folder(t);
  const log = new WorkLog(path.join(root, 'logs'));
  const task = randomUUID();
  const base = run();
  const vault = randomUUID();
  const other = randomUUID();
  const written: WorkLogEntry[] = [
    // A request that looks like the log's own form, line by line.
    run({
      request: [
        '## 2027-01-01T00:00:00.000Z · run',
        '',
        '- Session: Not this one · `x`',
        '### Sandbox',
        '- `not-a-file.md`',
        '- and 9 more',
        '> quoted already',
        '>',
        '  indented, then a fence:',
        '```',
        'code `with` ticks',
      ].join('\n'),
      requestLength: 4321,
    }),
    // Names with the marks Markdown reads, and ones shaped like what follows a name.
    run({
      session: {
        ...base.session,
        title: 'Fix *this* _now_ · `id` \\ [link](x) <b> a|b ~~c~~ &amp; C:\\*temp \u2028 end #',
        model: 'gpt-5.1[1m]',
        owner: { kind: 'irori-agent', id: randomUUID(), name: ' · `x` · ' },
        workspace: randomUUID(),
      },
      origin: 'report',
      outcome: 'cancelled',
    }),
    run({ session: { ...base.session, title: '', owner: { ...base.session.owner, name: '' } } }),
    // Paths with ticks and spaces, and the vaults they are in, named or not.
    run({
      changes: [
        { scopeId: vault, vault: 'KB', path: 'a`b.md', kind: 'added' },
        { scopeId: vault, vault: 'KB', path: '``', kind: 'modified' },
        { scopeId: other, path: ' lead.md', kind: 'deleted' },
        { scopeId: vault, vault: '', path: 'trail ', kind: 'added' },
        { scopeId: vault, vault: 'and 3 more', path: ' both ', kind: 'added' },
      ],
      sandbox: ['`', 'a · `b`', '  ', '- and 2 more', 'dir/‘quoted’ 名前.md', 'a\u2028b\u2029.md'],
      more: { changes: 12, sandbox: 7 },
    }),
    // Nothing named, and only a count.
    run({ request: '' }),
    run({ more: { changes: 2 } }),
    { type: 'deleted', at: '2027-01-08T00:00:00.000Z', files: ['a`.md'], more: 5 },
    {
      type: 'deleted',
      at: '2027-01-09T00:00:00.000Z',
      files: ['b.md', 'c/d.md'],
      session: randomUUID(),
    },
    {
      type: 'destination',
      at: '2027-01-10T00:00:00.000Z',
      session: randomUUID(),
      file: 'a `b`.md',
      to: { scopeId: vault, vault: 'K · `B`', path: 'contents/a.md' },
    },
    {
      type: 'taken-out',
      at: '2027-01-11T00:00:00.000Z',
      by: 'person',
      file: ' lead.md',
      to: { scopeId: other, path: 'contents/' },
    },
    {
      type: 'taken-out',
      at: '2027-01-12T00:00:00.000Z',
      by: 'agent',
      to: { scopeId: vault, vault: '', path: 'b.md' },
    },
    { type: 'closed', at: '2027-01-13T00:00:00.000Z' },
    {
      type: 'summary',
      at: '2027-01-14T00:00:00.000Z',
      session: randomUUID(),
      text: 'Done.\n\n## 2027-01-01T00:00:00.000Z · run\n---\n> quoted\n- a\n### Files',
    },
  ];
  for (const entry of written) await log.append(task, entry);
  assert.deepEqual(await log.read(task), { entries: written, damaged: 0 });
  // A viewer shows them as they are: a name's marks are escaped, a path is a code span
  // that its own ticks do not end, and files of one vault that follow each other are
  // listed under it once.
  const file = path.join(log.usual, task + '.md');
  const text = await readFile(file, 'utf8');
  assert.ok(
    text.includes(
      '- Session: Fix \\*this\\* \\_now\\_ · \\`id\\` \\\\ \\[link\\](x) \\<b\\> a\\|b \\~\\~c\\~\\~ \\&amp; C:\\\\\\*temp \u2028 end \\# · `' +
        base.session.id,
    ),
  );
  assert.ok(text.includes(`- KB · \`${vault}\`\n  - added \`\`a\`b.md\`\`\n  - modified`));
  assert.ok(text.includes('\n- `` ` ``\n'));
  // A file saved with another system's line ends reads the same.
  await writeFile(file, (await readFile(file, 'utf8')).replaceAll('\n', '\r\n'));
  assert.deepEqual(await log.read(task), { entries: written, damaged: 0 });
  // A line break inside a request is one line end in the file, and a character that
  // would break a path's line is shown as unreadable.
  const next = randomUUID();
  await log.append(next, run({ request: 'one\r\ntwo\rthree', sandbox: ['a\nb.md'] }));
  const [kept] = (await log.read(next)).entries;
  assert.ok(kept.type === 'run');
  assert.deepEqual([kept.request, kept.sandbox], ['one\ntwo\nthree', ['a\ufffdb.md']]);
});

test(
  'a link where a log goes is refused',
  { skip: process.platform === 'win32' && 'Windows makes a link to a file only with a privilege' },
  async (t) => {
    const root = await folder(t);
    const log = new WorkLog(path.join(root, 'logs'));
    const task = randomUUID();
    await mkdir(log.usual);
    const elsewhere = path.join(root, 'elsewhere.txt');
    await writeFile(elsewhere, 'mine\n');
    await symlink(elsewhere, path.join(log.usual, task + '.md'));
    await assert.rejects(log.append(task, run()), /regular file/);
    assert.equal(await readFile(elsewhere, 'utf8'), 'mine\n');
    // Nor is what it leads to read as a log.
    const theirs = '\n## 2027-01-08T00:00:00.000Z · deleted\n\n### Files\n\n---\n';
    await writeFile(elsewhere, theirs);
    await assert.rejects(log.read(task), /regular file/);
    assert.equal(await readFile(elsewhere, 'utf8'), theirs);
  },
);

test('a long request is kept to its beginning, with its length', () => {
  assert.deepEqual(loggedRequest('  Compare them \n'), { request: 'Compare them' });
  const long = '語'.repeat(loggedRequestLimit + 5);
  const kept = loggedRequest(long);
  assert.equal([...kept.request].length, loggedRequestLimit);
  assert.equal(kept.requestLength, loggedRequestLimit + 5);
});

test('an entry takes a request and a name with characters outside the basic plane', async (t) => {
  const root = await folder(t);
  const log = new WorkLog(path.join(root, 'logs'));
  const task = randomUUID();
  // One such character where the cut falls, and one before it: an entry counts each as two.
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
  const { entries, damaged } = await log.read(task);
  assert.deepEqual([entries.length, damaged], [3, 0]);
  assert.equal(loggedName('😀'.repeat(150)), '😀'.repeat(100));
});

test('the logs go along to a folder the person chooses, and back into what is there', async (t) => {
  const root = await folder(t);
  const setting = path.join(root, 'work-log.json');
  const log = new WorkLog(path.join(root, 'logs'), setting);
  const [first, second] = [randomUUID(), randomUUID()];
  await log.append(first, run({ request: 'one' }), 'First');
  await log.append(second, { type: 'closed', at: '2027-01-01T00:00:00.000Z' });
  // A file of the person's own in the folder is not irori's to take along.
  await writeFile(path.join(log.usual, 'notes.md'), 'mine');
  const chosen = path.join(root, 'Elsewhere', 'irori logs');
  await log.move(chosen);
  assert.equal(await log.folder(), chosen);
  assert.deepEqual(await readdir(log.usual), ['notes.md']);
  assert.match(await readFile(path.join(chosen, `${first}.md`), 'utf8'), /^# First\n/);
  // After a restart too, and a new entry goes there.
  const again = new WorkLog(log.usual, setting);
  await again.append(first, run({ request: 'two' }));
  assert.equal((await again.read(first)).entries.length, 2);
  // A log left behind in the old folder is joined, and nothing is written twice.
  await log.append(second, { type: 'closed', at: '2027-01-02T00:00:00.000Z' });
  await cp(path.join(chosen, `${second}.md`), path.join(log.usual, `${second}.md`));
  await again.move();
  assert.equal(await again.folder(), log.usual);
  assert.equal((await again.read(first)).entries.length, 2);
  assert.equal((await again.read(second)).entries.length, 2);
  assert.deepEqual(await readdir(chosen), []);
  // Another name of the folder they are in takes nothing away.
  const alias = path.join(root, 'alias');
  await symlink(log.usual, alias, 'junction');
  await again.move(alias);
  assert.equal((await again.read(first)).entries.length, 2);
  assert.ok((await readdir(log.usual)).includes(`${first}.md`));
  // A device that only keeps what it sends on has no such choice.
  await assert.rejects(new WorkLog(log.usual).move(chosen), /one place/);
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
