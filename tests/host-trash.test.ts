// The trash of the person's account on an SSH host (ADR 084), where the vault host puts
// what the window deletes there.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  rmdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { trashOnHost } from '../src/remote/trash';

const linuxOnly = {
  skip:
    process.platform === 'win32' && 'the trash of a Linux file manager; no vault host runs here',
};

/** A folder to delete from, and the home trash of this test alone. */
async function place(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori host trash '));
  const previous = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = path.join(base, 'data');
  t.after(async () => {
    if (previous === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous;
    await rm(base, { recursive: true, force: true });
  });
  return { base, trash: path.join(base, 'data', 'Trash') };
}

/** What a trash holds: each kept entry's name, with where its record says it was. */
async function held(trash: string) {
  const found: Record<string, string> = {};
  for (const info of (await readdir(path.join(trash, 'info'))).sort())
    found[info.replace(/\.trashinfo$/, '')] = decodeURIComponent(
      /^Path=(.*)$/m.exec(await readFile(path.join(trash, 'info', info), 'utf8'))![1],
    );
  return found;
}

test(
  'entries of one name deleted on a host are all kept in its trash, each with where it was',
  linuxOnly,
  async (t) => {
    const { base, trash } = await place(t);
    // One left in the trash without its record, as another program may leave it.
    await mkdir(path.join(trash, 'files'), { recursive: true });
    await writeFile(path.join(trash, 'files', 'note.md'), 'left there');
    const folders = ['a', 'b', 'c'];
    for (const folder of folders) {
      await mkdir(path.join(base, folder));
      await writeFile(path.join(base, folder, 'note.md'), `of ${folder}`);
    }
    await trashOnHost(path.join(base, 'a', 'note.md'));
    // Two at once take two names.
    await Promise.all(['b', 'c'].map((folder) => trashOnHost(path.join(base, folder, 'note.md'))));
    for (const folder of folders) assert.deepEqual(await readdir(path.join(base, folder)), []);
    const records = await held(trash);
    assert.deepEqual(Object.keys(records), ['note.2.md', 'note.3.md', 'note.4.md']);
    for (const [name, was] of Object.entries(records))
      assert.equal(
        await readFile(path.join(trash, 'files', name), 'utf8'),
        `of ${path.basename(path.dirname(was))}`,
        name,
      );
    assert.deepEqual(
      Object.values(records).sort(),
      folders.map((folder) => path.join(base, folder, 'note.md')),
    );
    assert.equal(await readFile(path.join(trash, 'files', 'note.md'), 'utf8'), 'left there');
  },
);

test(
  "what a host's trash cannot take stays where it is, and the trash records nothing",
  linuxOnly,
  async (t) => {
    const { base, trash } = await place(t);
    // A folder that holds the trash itself cannot be moved into it.
    const folder = path.join(base, 'data');
    await mkdir(folder);
    await writeFile(path.join(folder, 'kept.md'), 'kept');
    await assert.rejects(trashOnHost(folder), { code: 'EINVAL' });
    assert.equal(await readFile(path.join(folder, 'kept.md'), 'utf8'), 'kept');
    assert.deepEqual(await held(trash), {});
    assert.deepEqual(await readdir(path.join(trash, 'files')), []);
  },
);

test(
  "an entry on another disk of the host goes to the trash at that disk's top, which names it from there",
  linuxOnly,
  async (t) => {
    const { base, trash } = await place(t);
    // Linux's memory disk stands in for the other one.
    const top = '/dev/shm';
    const other = await access(top, constants.W_OK).then(
      async () => {
        const [here, there, above] = await Promise.all(
          [base, top, path.dirname(top)].map((at) => stat(at)),
        );
        return there.dev !== here.dev && there.dev !== above.dev;
      },
      () => false,
    );
    if (!other) return t.skip('no second file system on this computer');
    const folder = await mkdtemp(path.join(top, 'irori other disk '));
    const name = `${path.basename(folder)}.md`;
    const there = path.join(top, `.Trash-${process.getuid!()}`);
    t.after(async () => {
      await rm(folder, { recursive: true, force: true });
      await rm(path.join(there, 'files', name), { force: true });
      await rm(path.join(there, 'info', `${name}.trashinfo`), { force: true });
      // The person's own, if they have one there, is not empty and stays.
      for (const part of ['files', 'info', '.'])
        await rmdir(path.join(there, part)).catch(() => {});
    });
    await writeFile(path.join(folder, name), 'on the other disk');
    await trashOnHost(path.join(folder, name));
    assert.deepEqual(await readdir(folder), []);
    assert.equal(await readFile(path.join(there, 'files', name), 'utf8'), 'on the other disk');
    assert.equal((await held(there))[name], `${path.basename(folder)}/${name}`);
    assert.deepEqual(await held(trash), {});
  },
);
