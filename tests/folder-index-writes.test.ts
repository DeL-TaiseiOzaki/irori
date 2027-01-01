import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BundleService } from '../src/host/bundle';
import { FileService, hash } from '../src/host/files';
import { SearchService, searchLimits } from '../src/host/search';

// What an update of the folder indexes may not write over (ADR 028); what it writes is in
// folder-index.test.ts.

async function fixture(t: TestContext, pages: Record<string, string>) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori index writes '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const root = path.join(base, 'KB');
  const write = async (relative: string, text: string) => {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), text);
  };
  for (const [relative, text] of Object.entries(pages)) await write(relative, text);
  const { scopeId } = await files.register(root, '索引', 'personal');
  /** Every file of the vault with its text; a link counts by what it leads to. */
  const everything = async () => {
    const found: Record<string, string> = {};
    for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
      const file = path.join(entry.parentPath, entry.name);
      if (entry.isDirectory()) continue;
      found[path.relative(root, file)] = await readFile(file, 'utf8').catch(() => 'no file');
    }
    return found;
  };
  return { base, files, root, scopeId, write, everything };
}

const page = (title: string) => `---\ntype: concept\ntitle: ${title}\n---\n`;

test('No folder index is written while part of the knowledge folder could not be read', async (t) => {
  const { files, scopeId, write, everything } = await fixture(t, {
    '.property/property.json': JSON.stringify({
      schemaVersion: 1,
      properties: {},
      types: { concept: {} },
    }),
    'Knowledge_Base/index.md': '---\nokf_version: "0.2"\n---\n',
    'Knowledge_Base/about.md': page('About'),
    'Knowledge_Base/wiki/a.md': page('A'),
    'Knowledge_Base/wiki/topics/b.md': page('B'),
  });
  const update = (limits = searchLimits) =>
    new BundleService(files, new SearchService(files, limits)).update(scopeId);
  assert.equal((await update()).written.length, 3);
  // From here on an update has something to write, and would drop what it did not meet.
  await write('Knowledge_Base/about.md', page('About it'));
  const before = await everything();
  const entries = files.entries.bind(files);
  const topics = 'Knowledge_Base/wiki/topics';
  for (const [name, stand, limits] of [
    [
      'a folder that cannot be listed',
      (async (id, folder, ...rest) => {
        if (folder === topics) throw Error('EIO');
        return entries(id, folder, ...rest);
      }) as typeof entries,
      searchLimits,
    ],
    [
      'a folder listed in part',
      (async (id, folder, ...rest) => {
        const all = await entries(id, folder, ...rest);
        return folder === 'Knowledge_Base/wiki' ? [{ ...all[0], more: 1 }] : all;
      }) as typeof entries,
      searchLimits,
    ],
    ['more pages than one walk reads', entries, { ...searchLimits, files: 2 }],
    ['more entries than one walk lists', entries, { ...searchLimits, entries: 4 }],
  ] as const) {
    files.entries = stand;
    await assert.rejects(update(limits), /最後まで読めなかった/, name);
    assert.deepEqual(await everything(), before, name);
  }
  files.entries = entries;
  assert.deepEqual((await update()).written, ['Knowledge_Base/index.md']);
});

test('A generated file replaces only the bytes it was made from, and only in Knowledge itself', async (t) => {
  const { base, files, root, scopeId, write, everything } = await fixture(t, {
    'AGENTS.md': 'schema\n',
    'Knowledge_Base/index.md': 'as read\n',
    'Knowledge_Base/real/index.md': 'real\n',
    'contents/index.md': 'material\n',
    'Knowledge_Base/.hidden/index.md': 'hidden\n',
  });
  const outside = path.join(base, 'outside.md');
  await writeFile(outside, 'outside\n');
  await symlink(outside, path.join(root, 'Knowledge_Base', 'linked.md'));
  await symlink(path.join(root, 'Knowledge_Base/real'), path.join(root, 'Knowledge_Base/alias'));
  // Another vault inside this one: its files are its own.
  await write('Knowledge_Base/team/Knowledge_Base/index.md', 'inner\n');
  await files.register(path.join(root, 'Knowledge_Base/team'), '入れ子', 'team');
  const read = hash('as read\n');
  await write('Knowledge_Base/index.md', 'changed since\n');

  const before = await everything();
  for (const [name, relative, expected] of [
    ['a file changed since it was read', 'Knowledge_Base/index.md', read],
    ['a file made since none was there', 'Knowledge_Base/index.md', null],
    ['a file gone since it was read', 'Knowledge_Base/gone.md', read],
    ['a link to a file', 'Knowledge_Base/linked.md', hash('outside\n')],
    ['a file through a linked folder', 'Knowledge_Base/alias/index.md', hash('real\n')],
    ['a new file through a linked folder', 'Knowledge_Base/alias/new.md', null],
    ['a file of the Schema', 'AGENTS.md', hash('schema\n')],
    ['a file of Contents', 'contents/index.md', hash('material\n')],
    ['a hidden folder', 'Knowledge_Base/.hidden/index.md', hash('hidden\n')],
    ['a file of a vault inside', 'Knowledge_Base/team/Knowledge_Base/index.md', hash('inner\n')],
    ['a file out of the vault', '../outside.md', hash('outside\n')],
  ] as const) {
    await assert.rejects(files.writeGenerated(scopeId, relative, 'generated\n', expected), name);
    assert.deepEqual(await everything(), before, name);
    assert.equal(await readFile(outside, 'utf8'), 'outside\n', name);
  }
  await files.writeGenerated(
    scopeId,
    'Knowledge_Base/index.md',
    'generated\n',
    hash('changed since\n'),
  );
  await files.writeGenerated(scopeId, 'Knowledge_Base/new/index.md', 'generated\n', null);
  assert.deepEqual(await everything(), {
    ...before,
    'Knowledge_Base/index.md': 'generated\n',
    'Knowledge_Base/new/index.md': 'generated\n',
  });
});
