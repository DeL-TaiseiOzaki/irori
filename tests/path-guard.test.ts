import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ancestorWithin, resolveWithin, safeRelativeParts } from '../src/host/path-guard';

test(
  'a path asked for inside a folder never leads out of it: not by `..`, a backslash, a drive or a NUL, nor through a link',
  { skip: process.platform === 'win32' && 'its link is a POSIX one: runs on Linux and macOS' },
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori path guard '));
    t.after(() => rm(base, { recursive: true, force: true }));
    const root = path.join(base, 'root');
    const outside = path.join(base, 'outside');
    await mkdir(root);
    await mkdir(outside);
    await writeFile(path.join(outside, 'secret.txt'), 'secret');
    await symlink(outside, path.join(root, 'escape'));

    assert.throws(() => safeRelativeParts('..\\..\\Windows\\System32\\cmd.exe'));
    assert.throws(() => safeRelativeParts('C:/Windows/win.ini'));
    assert.throws(() => safeRelativeParts('a/\0b'));
    assert.throws(() => safeRelativeParts('../x'));
    await assert.rejects(resolveWithin(root, 'escape/secret.txt'));
    assert.equal(await ancestorWithin(root, path.join(root, 'escape', 'new-dir')), false);
  },
);
