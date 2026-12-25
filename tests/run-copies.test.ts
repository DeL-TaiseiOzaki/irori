import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RunWatch, copyLimit, madeSince } from '../src/agents/run-changes';
import { RunCopies, runCopiesLimit } from '../src/agents/run-copies';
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
  const start = () => RunWatch.open([{ dir: root, scopeId, prefix: '' }]);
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

test('all a run changed goes back to how the run found it, and comes again', async (t) => {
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
  const { runId, changes } = await v.end(watch);
  assert.equal(changes.length, 9);
  const names = Object.fromEntries(changes.map((change) => [change.path, 'after']));
  assert.deepEqual(await v.stands(runId), names);

  await v.copies.put(v.scopeId, runId, 'before');
  assert.deepEqual(await v.all(), found);
  assert.deepEqual(new Set(Object.values(await v.stands(runId))), new Set(['before']));
  // Again changes nothing.
  await v.copies.put(v.scopeId, runId, 'before');
  assert.deepEqual(await v.all(), found);

  await v.copies.put(v.scopeId, runId, 'after');
  assert.deepEqual(await v.all(), left);
  assert.deepEqual(await v.stands(runId), names);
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
  // Files are no older than the run only once a moment passed.
  await new Promise((resolve) => setTimeout(resolve, 20));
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

test('a file the run only moved from where Git ignores it is not one it made', async (t) => {
  const v = await vault(t);
  await v.write('.gitignore', 'private/\n*.env\n');
  await v.write('private/diary.md', 'mine, never committed\n');
  await v.write('private/draft.md', 'mine too\n');
  await v.write('secret.env', 'KEY=mine\n');
  await v.write('note.md', 'was\n');
  v.commit();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const watch = await v.start();
  await v.write('note.md', 'by the run\n');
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
    ['added diary.md', 'added draft.md', 'modified note.md', 'added secret.env'],
  );
  assert.deepEqual(await v.stands(runId), { 'note.md': 'after' });
  await v.copies.put(v.scopeId, runId, 'before');
  const all = await v.all();
  assert.equal(all['diary.md'], 'mine, never committed\n');
  assert.equal(all['draft.md'], 'mine too\nand the run\n');
  assert.equal(all['secret.env'], 'KEY=the run\n');
  assert.equal(all['note.md'], 'was\n');
});

test('a file the run renamed goes back to its name', async (t) => {
  const v = await vault(t);
  await v.write('old name.md', 'the words\n');
  v.commit();
  const found = await v.all();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const watch = await v.start();
  await fs.rename(v.at('old name.md'), v.at('new name.md'));
  const { runId } = await v.end(watch);
  assert.deepEqual(await v.stands(runId), { 'new name.md': 'after', 'old name.md': 'after' });
  await v.copies.put(v.scopeId, runId, 'before');
  assert.deepEqual(await v.all(), found);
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

test('a rule added to .gitignore keeps nothing from being taken back', async (t) => {
  const v = await vault(t);
  await v.write('.gitignore', '*.log\n');
  v.commit();
  const watch = await v.start();
  await v.write('.gitignore', '*.log\ntmp/\n');
  await v.write('made.md', 'new\n');
  const { runId } = await v.end(watch);
  assert.deepEqual(await v.stands(runId), { '.gitignore': 'after', 'made.md': 'after' });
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
