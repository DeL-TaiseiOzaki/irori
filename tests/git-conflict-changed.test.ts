import './fixtures/own-git-config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { GitService } from '../src/git/service';

const identity = ['user.name=Git fixture', 'user.email=fixture@example.invalid'];
function git(root: string, ...args: string[]) {
  return execFileSync('git', [...identity.flatMap((value) => ['-c', value]), ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

test('a resolution of a conflict whose file changed after it was read is refused, and the file and the conflict are left as they are', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori git conflict '));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const service = new GitService(files);
  t.after(async () => {
    await service.close();
    await rm(base, { recursive: true, force: true });
  });
  const root = path.join(base, 'KB');
  const note = path.join(root, 'note.md');
  await mkdir(root);
  git(root, 'init', '-b', 'main');
  const { scopeId } = await files.register(root, 'Personal', 'personal');
  const commit = async (text: string) => {
    await writeFile(note, text);
    git(root, 'add', '.');
    git(root, 'commit', '-m', text);
  };
  await commit('Original\n');
  git(root, 'checkout', '-b', 'other');
  await commit('Theirs\n');
  git(root, 'checkout', 'main');
  await commit('Ours\n');
  assert.throws(() => git(root, 'merge', 'other'));

  const read = await service.conflict(scopeId, 'note.md');
  await writeFile(note, 'Written by another program\n');
  await assert.rejects(service.resolve(scopeId, 'note.md', 'Merged\n', read.version), /確認後/);
  assert.equal(await readFile(note, 'utf8'), 'Written by another program\n');
  assert.equal(git(root, 'status', '--porcelain', '--', 'note.md'), 'UU note.md');

  // Read again, what is on disk is what the person resolves.
  const again = await service.conflict(scopeId, 'note.md');
  assert.equal(again.working, 'Written by another program\n');
  await service.resolve(scopeId, 'note.md', 'Merged\n', again.version);
  assert.equal(await readFile(note, 'utf8'), 'Merged\n');
});
