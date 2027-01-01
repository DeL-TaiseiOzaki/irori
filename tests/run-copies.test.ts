import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RunWatch, copyLimit, madeSince, type WatchedFolder } from '../src/agents/run-changes';
import { RunCopies, runCopiesLimit } from '../src/agents/run-copies';
import { runChangeLimit } from '../src/domain/run-changes';
import { FileService } from '../src/host/files';

/** A vault in Git, and a run in it whose end keeps what it needs to be taken back. */
async function vault(t: TestContext) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'irori copies ')));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'vault');
  await fs.mkdir(root);
  const at = (name: string) => path.join(root, name);
  const write = async (name: string, text: string | Buffer) => {
    await fs.mkdir(path.dirname(at(name)), { recursive: true });
    await fs.writeFile(at(name), text);
  };
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], {
      cwd: root,
      stdio: 'pipe',
    });
  git('init', '-q');
  const commit = () => {
    git('add', '-A');
    git('commit', '-qm', 'x');
  };
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const { scopeId } = await files.register(root, 'Copies', 'personal');
  const copies = new RunCopies(files);
  const conversationId = randomUUID();
  /** A run starts, with its temporary folder and the vault's connected folders if it has any. */
  const start = async (scratch?: string, connected: WatchedFolder[] = []) => {
    // A run made what is no older than its start: the clock has to pass all that is there.
    const clock = path.join(base, 'clock');
    await fs.writeFile(clock, '');
    const { ctimeMs } = await fs.stat(clock);
    while (Date.now() <= ctimeMs) await new Promise((resolve) => setTimeout(resolve, 1));
    const watch = await RunWatch.open([{ dir: root, scopeId, prefix: '' }, ...connected], scratch);
    // A disk's clock may run some milliseconds behind: what the run makes comes after its start.
    const opened = Date.now();
    do await fs.writeFile(clock, '');
    while ((await fs.stat(clock)).ctimeMs <= opened);
    return watch;
  };
  const end = async (watch: RunWatch) => {
    const runId = randomUUID();
    const changes = await watch.changes();
    await copies.keep(runId, { scopeId, conversationId, roots: { [scopeId]: root } }, watch.copies);
    return { runId, changes };
  };
  const stands = async (runId: string) =>
    Object.fromEntries((await copies.list(scopeId, runId)).map((file) => [file.path, file.at]));
  /** Every file of the vault but Git's and irori's own. */
  const all = async () => {
    const found: Record<string, string> = {};
    for (const name of (await fs.readdir(root, { recursive: true })).sort()) {
      if (/^\.(git|irori)([\\/]|$)/.test(name)) continue;
      const info = await fs.lstat(at(name));
      if (info.isFile())
        found[name.split(path.sep).join('/')] =
          (await fs.readFile(at(name))).toString('latin1') + (info.mode & 0o100 ? ' x' : '');
    }
    return found;
  };
  return {
    base,
    root,
    at,
    write,
    git,
    commit,
    files,
    scopeId,
    copies,
    conversationId,
    start,
    end,
    stands,
    all,
  };
}

test('all a run changed goes back to how the run found it, and comes again, its commits and the folders it made left alone', async (t) => {
  const v = await vault(t);
  await v.write('edited.md', 'a\r\nb\nno newline at the end');
  await v.write('gone/script.sh', '#!/bin/sh\n');
  if (process.platform !== 'win32') await fs.chmod(v.at('gone/script.sh'), 0o755);
  await v.write('committed.md', 'old\n');
  await v.write('picture.png', Buffer.from([0, 200, 255, 1]));
  await v.write('large.txt', 'l'.repeat(2 * 1024 * 1024));
  v.commit();
  // Work the person had not committed is what the run found, not what the commit holds.
  await v.write('edited.md', 'a\r\nb\nmine, not committed');
  await v.write('untracked.md', 'mine\n');
  await v.write('picture-draft.png', Buffer.from([0, 7, 255]));
  await fs.rm(v.at('committed.md'));
  const found = await v.all();

  const watch = await v.start();
  await v.write('edited.md', 'rewritten\n');
  await v.write('untracked.md', 'rewritten\n');
  await v.write('picture.png', Buffer.from([0, 1]));
  await v.write('picture-draft.png', Buffer.from([0, 2]));
  await v.write('large.txt', 'short now\n');
  await v.write('committed.md', 'came back\n');
  await fs.rm(v.at('gone'), { recursive: true });
  await v.write('new/page.html', '<p>new</p>\n');
  // A run's own commit does not hide what it changed.
  v.commit();
  await v.write('after-commit.md', 'new\n');
  const left = await v.all();
  const git = () => [v.git('rev-parse', 'HEAD'), v.git('ls-files', '--stage')].map(String);
  const committed = git();
  const { runId, changes } = await v.end(watch);
  assert.equal(changes.length, 9);
  const names = Object.fromEntries(changes.map((change) => [change.path, 'after']));
  assert.deepEqual(await v.stands(runId), names);

  await v.copies.put(v.scopeId, runId, 'before');
  assert.deepEqual(await v.all(), found);
  assert.deepEqual(new Set(Object.values(await v.stands(runId))), new Set(['before']));
  assert.deepEqual(git(), committed);
  assert.deepEqual(await fs.readdir(v.at('new')), []);
  // Again changes nothing.
  await v.copies.put(v.scopeId, runId, 'before');
  assert.deepEqual(await v.all(), found);

  // The copies are on disk: irori started again since still finds the run by its id.
  const restarted = new RunCopies(v.files);
  assert.equal((await restarted.list(v.scopeId, runId)).length, 9);
  await restarted.put(v.scopeId, runId, 'after');
  assert.deepEqual(await v.all(), left);
  assert.deepEqual(await v.stands(runId), names);
  assert.deepEqual(git(), committed);
});

test('a file changed since the run is never written over or removed, either way', async (t) => {
  const v = await vault(t);
  for (const name of ['mine.md', 'taken.md', 'gone.md', 'typed.md']) await v.write(name, 'was\n');
  v.commit();
  const watch = await v.start();
  for (const name of ['mine.md', 'taken.md', 'typed.md', 'made.md', 'made-mine.md'])
    await v.write(name, 'by the run\n');
  await fs.rm(v.at('gone.md'));
  const { runId } = await v.end(watch);
  await v.write('mine.md', 'by the run\nand mine\n');
  await v.write('made-mine.md', 'mine now\n');
  await v.write('gone.md', 'a new one of mine\n');
  // Words typed into the note that its file does not hold yet.
  const typed = await v.files.read(v.scopeId, 'typed.md');
  await v.files.draft({ ...typed, text: 'by the run\ntyping' });
  assert.deepEqual(await v.stands(runId), {
    'gone.md': 'changed',
    'made-mine.md': 'changed',
    'made.md': 'after',
    'mine.md': 'changed',
    'taken.md': 'after',
    'typed.md': 'changed',
  });
  await v.copies.put(v.scopeId, runId, 'before');
  assert.deepEqual(await v.all(), {
    '.gitignore': '/contents/\n',
    'gone.md': 'a new one of mine\n',
    'made-mine.md': 'mine now\n',
    'mine.md': 'by the run\nand mine\n',
    'taken.md': 'was\n',
    'typed.md': 'by the run\n',
  });
  // The same holds for the way there again.
  await v.write('taken.md', 'mine after all\n');
  await v.write('made.md', 'mine too\n');
  await v.copies.put(v.scopeId, runId, 'after');
  assert.equal((await v.all())['taken.md'], 'mine after all\n');
  assert.equal((await v.all())['made.md'], 'mine too\n');
});

test('words written into a file while it is being taken back stay', async (t) => {
  // Between the looks irori takes at the file: once it was seen to be as the run left it,
  // and once its earlier content was read, right before that is written.
  for (const moment of ['after the look', 'before the write']) {
    const v = await vault(t);
    await v.write('note.md', 'was\n');
    await v.write('other.md', 'was too\n');
    v.commit();
    const watch = await v.start();
    for (const name of ['made.md', 'note.md', 'other.md']) await v.write(name, 'by the run\n');
    const { runId } = await v.end(watch);
    const mine = (name: string) => v.write(name, `by the run\nmine, ${moment}\n`);
    const { readDraft } = v.files;
    const { readFile } = fs;
    const mocks = [
      t.mock.method(v.files, 'readDraft', async (file: Parameters<typeof readDraft>[0]) => {
        const draft = await readDraft.call(v.files, file);
        if (moment === 'after the look' && file.path !== 'other.md') await mine(file.path);
        return draft;
      }),
      t.mock.method(fs, 'readFile', async (...args: Parameters<typeof readFile>) => {
        const found = await readFile(...args);
        const kept = String(args[0]).startsWith(v.copies.root) && String(found) === 'was\n';
        if (moment === 'before the write' && kept) await mine('note.md');
        return found;
      }),
    ];
    await v.copies.put(v.scopeId, runId, 'before');
    mocks.forEach((mock) => mock.mock.restore());
    const after = await v.all();
    assert.equal(after['note.md'], `by the run\nmine, ${moment}\n`, moment);
    assert.equal(after['other.md'], 'was too\n', moment);
    if (moment === 'after the look')
      assert.equal(after['made.md'], `by the run\nmine, ${moment}\n`, moment);
  }
});

test('a file whose state before the run is not known has no copy and stays', async (t) => {
  const v = await vault(t);
  await v.write('note.md', 'was\n');
  await v.write('saved.md', 'was\n');
  await v.write('.gitignore', 'private/\n*.log\n');
  await v.write('private/diary.md', 'mine\n');
  await v.write('private/edited.md', 'mine\n');
  await v.write('named.log', 'mine\n');
  v.commit();
  await v.write('big-draft.bin', Buffer.alloc(700 * 1024, 1));
  const watch = await v.start();
  await v.write('note.md', 'by the run\n');
  // The person saved this one in irori while the run also wrote it.
  await v.write('saved.md', 'both\n');
  watch.foreign(v.at('saved.md'));
  watch.name({ path: v.at('saved.md') });
  // Git lists these for the first time, and they were there all along.
  await v.write('.gitignore', '*.log\n');
  await v.write('private/edited.md', 'by the run\n');
  await v.write('named.log', 'by the run\n');
  watch.name({ path: v.at('named.log'), kind: 'added' });
  await v.write('big-draft.bin', Buffer.alloc(700 * 1024, 2));
  await v.write('too-big.bin', Buffer.alloc(copyLimit + 1, 3));
  const { runId, changes } = await v.end(watch);
  const before = await v.all();
  assert.deepEqual(await v.stands(runId), { '.gitignore': 'after', 'note.md': 'after' });
  assert.deepEqual(
    changes.map((change) => change.path),
    [
      '.gitignore',
      'big-draft.bin',
      'named.log',
      'note.md',
      'private/diary.md',
      'private/edited.md',
      'saved.md',
      'too-big.bin',
    ],
  );
  await v.copies.put(v.scopeId, runId, 'before');
  assert.deepEqual(await v.all(), {
    ...before,
    '.gitignore': 'private/\n*.log\n',
    'note.md': 'was\n',
  });
});

test('a new file is removed when the run made it or its content goes back to its old name, not when it was there before', async (t) => {
  const v = await vault(t);
  await v.write('.gitignore', 'private/\n*.env\n');
  await v.write('private/diary.md', 'mine, never committed\n');
  await v.write('private/draft.md', 'mine too\n');
  await v.write('secret.env', 'KEY=mine\n');
  await v.write('old name.md', 'the words\n');
  v.commit();
  const watch = await v.start();
  // A rule that is added brings nothing to light that was there before.
  await v.write('.gitignore', 'private/\n*.env\ntmp/\n');
  await v.write('made.md', 'new\n');
  await fs.rename(v.at('old name.md'), v.at('new name.md'));
  await fs.rename(v.at('private/diary.md'), v.at('diary.md'));
  // Moved and then written: still the file that was there.
  await fs.rename(v.at('private/draft.md'), v.at('draft.md'));
  await fs.appendFile(v.at('draft.md'), 'and the run\n');
  // Written anew under a name Git ignores, and added all the same.
  await fs.rm(v.at('secret.env'));
  await v.write('secret.env', 'KEY=the run\n');
  v.git('add', '-f', 'secret.env');
  const { runId, changes } = await v.end(watch);
  assert.deepEqual(
    changes.map((change) => `${change.kind} ${change.path}`),
    [
      'modified .gitignore',
      'added diary.md',
      'added draft.md',
      'added made.md',
      'added new name.md',
      'deleted old name.md',
      'added secret.env',
    ],
  );
  assert.deepEqual(await v.stands(runId), {
    '.gitignore': 'after',
    'made.md': 'after',
    'new name.md': 'after',
    'old name.md': 'after',
  });
  await v.copies.put(v.scopeId, runId, 'before');
  assert.deepEqual(await v.all(), {
    '.gitignore': 'private/\n*.env\n',
    'diary.md': 'mine, never committed\n',
    'draft.md': 'mine too\nand the run\n',
    'old name.md': 'the words\n',
    'secret.env': 'KEY=the run\n',
  });
});

/** A disk that does not tell when a file was made, as some network shares do not. */
function noBirthTimes(t: TestContext) {
  const { lstat } = fs;
  return t.mock.method(fs, 'lstat', async (file: string) =>
    Object.assign(await lstat(file), { birthtimeMs: 0 }),
  );
}

test('a file a rule of Git hid before the run is never removed, though the run took the rule away and wrote it', async (t) => {
  noBirthTimes(t);
  for (const [name, rules] of Object.entries({
    'the rule went': '*.log\n',
    'a rule that takes the file back in came': 'private/*\n*.log\n!private/diary.md\n',
  })) {
    const v = await vault(t);
    await v.write('.gitignore', 'private/*\n*.log\n');
    await v.write('private/diary.md', 'mine, never committed\n');
    v.commit();
    const watch = await v.start();
    await v.write('.gitignore', rules);
    await v.write('private/diary.md', 'mine, never committed\nand the run\n');
    const { runId, changes } = await v.end(watch);
    assert.deepEqual(
      changes.map((change) => change.path),
      ['.gitignore', 'private/diary.md'],
      name,
    );
    assert.deepEqual(await v.stands(runId), { '.gitignore': 'after' }, name);
    await v.copies.put(v.scopeId, runId, 'before');
    assert.equal((await v.all())['private/diary.md'], 'mine, never committed\nand the run\n', name);
  }
});

test("of a run's temporary folder only what the run made there goes, and what an earlier one left stays wherever it was moved", async (t) => {
  for (const tells of [true, false]) {
    const v = await vault(t);
    const name = `a disk that ${tells ? 'tells' : 'does not tell'} when a file was made`;
    const mock = tells ? undefined : noBirthTimes(t);
    const work = 'contents/work/.irori-sessions/one';
    await v.write('.gitignore', '/contents/\nprivate/\n');
    for (const file of ['kept.md', 'draft.md', 'written.md'])
      await v.write(`${work}/${file}`, `${file} of an earlier run\n`);
    await v.write('private/diary.md', 'mine\n');
    v.commit();
    const watch = await v.start(v.at(work));
    await fs.rename(v.at(`${work}/kept.md`), v.at('kept.md'));
    // Written on and then moved: still the file that was there.
    await fs.appendFile(v.at(`${work}/draft.md`), 'and of this one\n');
    await fs.rename(v.at(`${work}/draft.md`), v.at('draft.md'));
    await fs.appendFile(v.at(`${work}/written.md`), 'and of this one\n');
    await fs.rename(v.at('private/diary.md'), v.at(`${work}/diary.md`));
    await v.write(`${work}/chart.html`, '<p>new</p>\n');
    await v.write('made.md', 'new\n');
    const { runId, changes } = await v.end(watch);
    assert.deepEqual(
      changes.map((change) => change.path),
      [
        `${work}/chart.html`,
        `${work}/diary.md`,
        `${work}/written.md`,
        'draft.md',
        'kept.md',
        'made.md',
      ],
      name,
    );
    assert.deepEqual(
      await v.stands(runId),
      { [`${work}/chart.html`]: 'after', 'made.md': 'after' },
      name,
    );
    await v.copies.put(v.scopeId, runId, 'before');
    assert.deepEqual(
      await v.all(),
      {
        '.gitignore': '/contents/\nprivate/\n',
        [`${work}/diary.md`]: 'mine\n',
        [`${work}/written.md`]: 'written.md of an earlier run\nand of this one\n',
        'draft.md': 'draft.md of an earlier run\nand of this one\n',
        'kept.md': 'kept.md of an earlier run\n',
      },
      name,
    );
    mock?.mock.restore();
  }
});

test('files of a connected folder, and of a vault inside the vault, are left', async (t) => {
  const v = await vault(t);
  const connected = path.join(v.base, 'drive');
  await v.write('note.md', 'was\n');
  for (const dir of [connected, v.at('inner')]) {
    await fs.mkdir(dir);
    for (const name of ['edited.md', 'gone.md']) await fs.writeFile(path.join(dir, name), 'was\n');
  }
  v.commit();
  // The connected folder is a repository of its own, so what its files held is known too.
  v.git('init', '-q', connected);
  v.git('-C', connected, 'add', '-A');
  v.git('-C', connected, 'commit', '-qm', 'x');
  const { scopeId } = v;
  const watch = await v.start(undefined, [{ dir: connected, scopeId, prefix: 'contents/drive' }]);
  await v.write('note.md', 'by the run\n');
  for (const dir of [connected, v.at('inner')]) {
    await fs.writeFile(path.join(dir, 'edited.md'), 'by the run\n');
    await fs.rm(path.join(dir, 'gone.md'));
  }
  const { runId, changes } = await v.end(watch);
  assert.deepEqual(
    changes.map((change) => change.path),
    [
      'contents/drive/edited.md',
      'contents/drive/gone.md',
      'inner/edited.md',
      'inner/gone.md',
      'note.md',
    ],
  );
  // The folder inside becomes a vault of its own after the run.
  await v.files.register(v.at('inner'), 'Inner', 'personal');
  assert.deepEqual(await v.stands(runId), {
    'inner/edited.md': 'changed',
    'inner/gone.md': 'changed',
    'note.md': 'after',
  });
  await v.copies.put(scopeId, runId, 'before');
  const after = await v.all();
  assert.equal(after['note.md'], 'was\n');
  assert.equal(after['inner/edited.md'], 'by the run\n');
  for (const name of ['inner/gone.md', 'contents/drive/gone.md']) assert.ok(!(name in after), name);
  assert.equal(await fs.readFile(path.join(connected, 'edited.md'), 'utf8'), 'by the run\n');
  assert.ok(!(await fs.readdir(connected)).includes('gone.md'));
});

test('a link, a submodule or a Git LFS file the run replaced is listed and left', async (t) => {
  const v = await vault(t);
  // As Git LFS does: the commit holds a pointer to the content, not the content.
  const pointer =
    "printf 'version https://git-lfs.github.com/spec/v1\\noid ' && git hash-object --stdin";
  v.git('config', 'filter.lfs.clean', pointer);
  await v.write('.gitattributes', '*.bin filter=lfs\n');
  await v.write('large.bin', 'the content\n');
  await v.write('note.md', 'was\n');
  v.commit();
  assert.match(String(v.git('show', 'HEAD:large.bin')), /^version https:\/\/git-lfs/);
  await v.write('sub/kept.md', 'of the submodule\n');
  const sub = (...args: string[]) => v.git('-C', v.at('sub'), ...args);
  sub('init', '-q');
  sub('add', '-A');
  sub('commit', '-qm', 'x');
  v.git('-c', 'advice.addEmbeddedRepo=false', 'add', 'sub');
  try {
    await fs.symlink('note.md', v.at('link.md'));
    v.commit();
    // One not committed yet, too.
    await fs.symlink('note.md', v.at('new link.md'));
  } catch {
    return t.skip('This system makes no links');
  }
  const watch = await v.start();
  await fs.rm(v.at('sub'), { recursive: true });
  for (const name of ['link.md', 'new link.md']) await fs.rm(v.at(name));
  for (const name of ['large.bin', 'link.md', 'new link.md', 'note.md', 'sub']) {
    await v.write(name, 'by the run\n');
    watch.name({ path: v.at(name) });
  }
  const { runId, changes } = await v.end(watch);
  assert.deepEqual(
    changes.map((change) => change.path),
    ['large.bin', 'link.md', 'new link.md', 'note.md', 'sub'],
  );
  assert.deepEqual(await v.stands(runId), { 'note.md': 'after' });
  const left = await v.all();
  await v.copies.put(v.scopeId, runId, 'before');
  assert.deepEqual(await v.all(), { ...left, 'note.md': 'was\n' });
});

test('a file is made since a time by when it was made, not by when it was moved', () => {
  const at = 1000;
  assert.equal(madeSince({ ctimeMs: 1200, birthtimeMs: 1100, mtimeMs: 1100 }, at), true);
  assert.equal(madeSince({ ctimeMs: 1200, birthtimeMs: 900, mtimeMs: 1100 }, at), false);
  // A disk that does not tell when a file was made: the time of its content tells.
  assert.equal(madeSince({ ctimeMs: 1200, birthtimeMs: 0, mtimeMs: 1100 }, at), true);
  assert.equal(madeSince({ ctimeMs: 1200, birthtimeMs: 0, mtimeMs: 900 }, at), false);
  assert.equal(madeSince({ ctimeMs: 900, birthtimeMs: 900, mtimeMs: 900 }, at), false);
  assert.equal(madeSince(undefined, at), false);
});

test('a file Git was told not to look at is listed and has no copy', async (t) => {
  const v = await vault(t);
  await v.write('settings.json', '{"committed":true}\n');
  await v.write('note.md', 'was\n');
  v.commit();
  v.git('update-index', '--skip-worktree', 'settings.json');
  await v.write('settings.json', '{"local":"mine"}\n');
  const watch = await v.start();
  await v.write('settings.json', '{"local":"the run"}\n');
  watch.name({ path: v.at('settings.json') });
  await v.write('note.md', 'by the run\n');
  const { runId, changes } = await v.end(watch);
  assert.deepEqual(
    changes.map((change) => change.path),
    ['note.md', 'settings.json'],
  );
  assert.deepEqual(await v.stands(runId), { 'note.md': 'after' });
  await v.copies.put(v.scopeId, runId, 'before');
  assert.equal((await v.all())['settings.json'], '{"local":"the run"}\n');
});

test('whether a file may run goes back with its content', async (t) => {
  if (process.platform === 'win32') return t.skip('No such bit here');
  const v = await vault(t);
  await v.write('tool.sh', '#!/bin/sh\n');
  await v.write('plain.sh', '#!/bin/sh\n');
  await fs.chmod(v.at('plain.sh'), 0o755);
  v.commit();
  const found = await v.all();
  const watch = await v.start();
  await v.write('tool.sh', '#!/bin/sh\necho run\n');
  await fs.chmod(v.at('tool.sh'), 0o755);
  await v.write('plain.sh', '#!/bin/sh\necho run\n');
  await fs.chmod(v.at('plain.sh'), 0o644);
  const { runId } = await v.end(watch);
  const left = await v.all();
  await v.copies.put(v.scopeId, runId, 'before');
  assert.deepEqual(await v.all(), found);
  await v.copies.put(v.scopeId, runId, 'after');
  assert.deepEqual(await v.all(), left);
});

test('a file whose leave to run the person changed after a run is not removed or written over as the run is taken back', async (t) => {
  if (process.platform === 'win32') return t.skip('No such bit here');
  const v = await vault(t);
  for (const name of ['edited.sh', 'gone.sh']) await v.write(name, '#!/bin/sh\n');
  v.commit();
  const watch = await v.start();
  for (const name of ['edited.sh', 'made.sh', 'left.sh']) {
    await v.write(name, '#!/bin/sh\nrm -r build\n');
    await fs.chmod(v.at(name), 0o755);
  }
  await fs.rm(v.at('gone.sh'));
  const { runId } = await v.end(watch);
  // The person takes away the leave to run, and leaves the words as they are.
  for (const name of ['edited.sh', 'made.sh']) await fs.chmod(v.at(name), 0o644);
  assert.deepEqual(await v.stands(runId), {
    'edited.sh': 'changed',
    'gone.sh': 'after',
    'left.sh': 'after',
    'made.sh': 'changed',
  });
  await v.copies.put(v.scopeId, runId, 'before');
  const theirs = '#!/bin/sh\nrm -r build\n';
  assert.deepEqual(await v.all(), {
    '.gitignore': '/contents/\n',
    'edited.sh': theirs,
    'gone.sh': '#!/bin/sh\n',
    'made.sh': theirs,
  });
  // The same holds for the way there again: the one that came back may run now.
  await fs.chmod(v.at('gone.sh'), 0o755);
  await v.copies.put(v.scopeId, runId, 'after');
  assert.equal((await v.all())['gone.sh'], '#!/bin/sh\n x');
});

test('on a disk that does not keep whether a file may run, a run is taken back and comes again', async (t) => {
  if (process.platform === 'win32') return t.skip('No such bit to set here');
  const v = await vault(t);
  // What Git sets for itself on such a disk, where every file looks as if it may run.
  v.git('config', 'core.filemode', 'false');
  for (const name of ['edited.sh', 'gone.sh']) {
    await v.write(name, '#!/bin/sh\n');
    await fs.chmod(v.at(name), 0o755);
  }
  v.commit();
  const found = await v.all();
  const watch = await v.start();
  await v.write('edited.sh', '#!/bin/sh\necho run\n');
  await fs.rm(v.at('gone.sh'));
  const { runId } = await v.end(watch);
  const left = await v.all();
  const { chmod } = fs;
  t.mock.method(fs, 'chmod', async () => {});
  await v.copies.put(v.scopeId, runId, 'before');
  await chmod(v.at('gone.sh'), 0o755);
  assert.deepEqual(await v.all(), found);
  assert.deepEqual(await v.stands(runId), { 'edited.sh': 'before', 'gone.sh': 'before' });
  await v.copies.put(v.scopeId, runId, 'after');
  assert.deepEqual(await v.all(), left);
});

test('copies do not outlast their time, and a half-written one goes', async (t) => {
  const v = await vault(t);
  await v.write('a.md', 'was\n');
  v.commit();
  const run = async (text: string) => {
    const watch = await v.start();
    await v.write('a.md', text);
    return (await v.end(watch)).runId;
  };
  const [old, recent] = [await run('one\n'), await run('two\n')];
  const folder = path.join(v.copies.root, v.conversationId);
  // A stop between a run's contents and its list leaves this.
  const half = path.join(folder, randomUUID());
  await fs.mkdir(half);
  await fs.writeFile(path.join(half, 'a'.repeat(64)), 'was\n');
  const long = new Date(Date.now() - runCopiesLimit.age - 60_000);
  await fs.utimes(path.join(folder, old, 'run.json'), long, long);
  await v.copies.prune();
  assert.deepEqual((await fs.readdir(folder)).sort(), [recent, path.basename(half)].sort());
  await fs.utimes(half, long, long);
  await v.copies.prune();
  assert.deepEqual(await fs.readdir(folder), [recent]);
  assert.deepEqual(await v.stands(old), {});
  assert.deepEqual(await v.stands(recent), { 'a.md': 'after' });
  // A conversation's folder goes whole, whatever is in it.
  await fs.mkdir(half);
  await v.copies.removeConversation(v.conversationId);
  assert.deepEqual(await fs.readdir(v.copies.root), []);
});

test('of a conversation the newest runs are kept, as many and as large as the limits allow, the newest one whatever its size', async (t) => {
  const v = await vault(t);
  const kilobyte = 1024;
  const limits = { ...runCopiesLimit };
  t.after(() => Object.assign(runCopiesLimit, limits));
  const names = new Map<string, string>();
  let minutes = -60;
  /** Keeps a run that found a file of so many kilobytes; each is a minute newer than the last. */
  const keep = async (name: string, size: number) => {
    const runId = randomUUID();
    names.set(runId, name);
    await v.copies.keep(
      runId,
      { scopeId: v.scopeId, conversationId: v.conversationId, roots: { [v.scopeId]: v.root } },
      [
        {
          scopeId: v.scopeId,
          path: 'a.md',
          before: { bytes: Buffer.alloc(size * kilobyte, name) },
        },
      ],
    );
    const at = new Date(Date.now() + minutes++ * 60_000);
    await fs.utimes(path.join(v.copies.root, v.conversationId, runId, 'run.json'), at, at);
  };
  const kept = async () =>
    (await fs.readdir(path.join(v.copies.root, v.conversationId)))
      .map((runId) => names.get(runId))
      .sort();
  runCopiesLimit.runs = 3;
  for (const name of ['1', '2', '3', '4']) await keep(name, 10);
  assert.deepEqual(await kept(), ['2', '3', '4']);
  // Room for two runs of ten kilobytes with their lists, and not for a third.
  runCopiesLimit.bytes = 25 * kilobyte;
  await keep('5', 10);
  assert.deepEqual(await kept(), ['4', '5']);
  await keep('6', 100);
  assert.deepEqual(await kept(), ['6']);
  await keep('7', 10);
  assert.deepEqual(await kept(), ['7']);
});

test('a run is taken back up to 200 changed files, and of its files as many as 64 MiB hold', async (t) => {
  const v = await vault(t);
  // Thirteen of the largest size would be 65 MiB.
  const large = Array.from({ length: 13 }, (_, at) => `large ${at + 10}.bin`);
  for (const name of large) await v.write(name, Buffer.alloc(copyLimit, 1));
  v.commit();
  const heavy = await v.start();
  for (const name of large) await fs.rm(v.at(name));
  assert.equal((await heavy.changes()).length, 13);
  assert.equal(heavy.copies.length, 12);
  v.commit();

  const [most, more] = [await v.start(), await v.start()];
  for (let at = 0; at < runChangeLimit; at++) await v.write(`${at}.md`, 'new\n');
  assert.equal((await most.changes()).length, 200);
  assert.equal(most.copies.length, 200);
  await v.write('one more.md', 'new\n');
  assert.equal((await more.changes()).length, 200);
  assert.deepEqual(more.copies, []);
});

test('nothing is read or written through a link', async (t) => {
  const v = await vault(t);
  const outside = path.join(v.base, 'outside');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'a.md'), 'by the run\n');
  await v.write('notes/a.md', 'was\n');
  await v.write('other/b.md', 'was\n');
  await v.write('c.md', 'was\n');
  v.commit();
  const watch = await v.start();
  await v.write('notes/a.md', 'by the run\n');
  await v.write('c.md', 'by the run\n');
  try {
    await fs.symlink(outside, v.at('link.md'));
  } catch {
    return t.skip('This system makes no links');
  }
  await fs.rm(v.at('other'), { recursive: true });
  await fs.symlink(outside, v.at('other'));
  const { runId } = await v.end(watch);
  // What was a file or a folder at the run's end is a link to the same words now.
  await fs.rm(v.at('notes'), { recursive: true });
  await fs.symlink(outside, v.at('notes'));
  await fs.rm(v.at('c.md'));
  await fs.symlink(path.join(outside, 'a.md'), v.at('c.md'));
  assert.deepEqual(await v.stands(runId), { 'c.md': 'changed', 'notes/a.md': 'changed' });
  await v.copies.put(v.scopeId, runId, 'before');
  assert.deepEqual(await fs.readdir(outside), ['a.md']);
  assert.equal(await fs.readFile(path.join(outside, 'a.md'), 'utf8'), 'by the run\n');
});

test('a checkout that ends lines its own way gets them back so', async (t) => {
  const v = await vault(t);
  v.git('config', 'core.autocrlf', 'true');
  await v.write('note.md', 'a\r\nb\r\n');
  await v.write('same.md', 'a\r\n');
  v.commit();
  const watch = await v.start();
  await v.write('note.md', 'a\r\nB\r\n');
  watch.name({ path: v.at('same.md') });
  const { runId, changes } = await v.end(watch);
  assert.deepEqual(
    changes.map((change) => [change.path, change.added, change.removed]),
    [['note.md', 1, 1]],
  );
  await v.copies.put(v.scopeId, runId, 'before');
  assert.equal(await fs.readFile(v.at('note.md'), 'utf8'), 'a\r\nb\r\n');
});

test('a file that cannot be written is named, and the rest still go back', async (t) => {
  const v = await vault(t);
  for (const name of ['locked.md', 'free.md']) await v.write(name, 'was\n');
  v.commit();
  const watch = await v.start();
  for (const name of ['locked.md', 'free.md']) await v.write(name, 'by the run\n');
  const { runId } = await v.end(watch);
  await fs.chmod(v.at('locked.md'), 0o444);
  await assert.rejects(v.copies.put(v.scopeId, runId, 'before'), /locked\.md/);
  await fs.chmod(v.at('locked.md'), 0o644);
  assert.deepEqual(await v.stands(runId), { 'free.md': 'before', 'locked.md': 'after' });
});

test('a damaged copy is never put in a file', async (t) => {
  const v = await vault(t);
  for (const name of ['damaged.md', 'gone.md', 'whole.md']) await v.write(name, `was ${name}\n`);
  v.commit();
  const watch = await v.start();
  for (const name of ['damaged.md', 'whole.md']) await v.write(name, 'by the run\n');
  await fs.rm(v.at('gone.md'));
  const { runId } = await v.end(watch);
  const folder = path.join(v.copies.root, v.conversationId, runId);
  for (const name of await fs.readdir(folder)) {
    const text = await fs.readFile(path.join(folder, name), 'utf8');
    if (/^was (damaged|gone)/.test(text))
      await fs.writeFile(path.join(folder, name), text.replace('was', 'wax'));
  }
  await assert.rejects(v.copies.put(v.scopeId, runId, 'before'), (error: Error) => {
    assert.match(error.message, /damaged\.md/);
    assert.match(error.message, /gone\.md/);
    assert.doesNotMatch(error.message, /whole\.md/);
    return true;
  });
  const after = await v.all();
  assert.equal(after['damaged.md'], 'by the run\n');
  assert.equal(after['whole.md'], 'was whole.md\n');
  assert.ok(!('gone.md' in after));
});

test('the copies are of their own vault, and go with the conversation', async (t) => {
  const v = await vault(t);
  await v.write('a.md', 'was\n');
  v.commit();
  const watch = await v.start();
  await v.write('a.md', 'by the run\n');
  const { runId } = await v.end(watch);
  assert.deepEqual(await v.copies.list(randomUUID(), runId), []);
  await assert.rejects(v.copies.put(randomUUID(), runId, 'before'));
  await v.copies.removeConversation(randomUUID());
  assert.deepEqual(await v.stands(runId), { 'a.md': 'after' });
  await v.copies.removeConversation(v.conversationId);
  assert.deepEqual(await v.stands(runId), {});
  await assert.rejects(v.copies.put(v.scopeId, runId, 'before'));
  assert.equal(await fs.readFile(v.at('a.md'), 'utf8'), 'by the run\n');
});
