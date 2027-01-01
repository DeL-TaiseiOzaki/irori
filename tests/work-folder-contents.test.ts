import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WorkFolders } from '../src/host/work-folders';
import { YourAiService } from '../src/host/you';
import { AgentPaths } from '../src/host/agent-paths';
import { connectedFixture, connectionName } from './fixtures/cloud';

/**
 * A vault whose contents holds a connected folder, as the owner's mtd vault does,
 * with legacy links to its agents' work folder as `contents/work` (ADR 045).
 */
async function vault(t: any) {
  const value = await connectedFixture(t, { writable: true });
  const { base, files, space, cloud } = value;
  const work = new WorkFolders(files);
  cloud.workFolder = (scopeId) => work.folder(scopeId);
  const you = new YourAiService(files.dataDir, base);
  await you.load();
  const paths = new AgentPaths({ files, you, workspaces: async () => [] });
  const listed = async (rel = 'contents') =>
    Object.fromEntries((await files.entries(space.scopeId, rel)).map((e) => [e.name, e]));
  return { ...value, work, paths, listed };
}

test('the agents’ work folder is not listed in Contents, and what is in it opens and saves as contents/work', async (t) => {
  const { base, files, space, cloud, work, paths, listed } = await vault(t);
  assert.equal((await listed()).work, undefined);
  const elsewhere = path.join(base, 'Documents', 'Lab work');
  await mkdir(elsewhere, { recursive: true });
  for (const [name, chosen] of [
    ['the default', null],
    // The default's files stay on disk after the change, and are not what shows.
    ['chosen elsewhere', elsewhere],
  ] as const) {
    if (chosen) await work.choose(space.scopeId, chosen);
    const folder = await work.prepare(space.scopeId);
    assert.equal(folder, chosen ?? path.join(space.root, 'contents', 'work'), name);
    // Neither the folder nor what is written in it adds an entry beside the connections.
    assert.equal((await listed()).work, undefined, name);
    assert.equal((await listed())[connectionName].blocked, undefined, name);
    // What an agent leaves there is read and changed in place.
    const task = chosen ? 'slides' : '20261016_intro';
    await mkdir(path.join(folder, task));
    await writeFile(path.join(folder, task, 'outline.md'), '# Outline\n');
    await writeFile(path.join(folder, task, `${task}紹介.pptx`), 'pptx');
    assert.ok((await listed('contents/work'))[task], name);
    const inside = await listed(`contents/work/${task}`);
    assert.equal(inside['outline.md'].blocked, undefined, name);
    assert.equal(inside['outline.md'].writable, true, name);
    const doc = await files.read(space.scopeId, `contents/work/${task}/outline.md`);
    assert.equal(doc.readOnly, false, name);
    await files.save({ ...doc, text: '# Outline\n\nEdited\n' });
    assert.match(await readFile(path.join(folder, task, 'outline.md'), 'utf8'), /Edited/, name);
    await cloud.createEntry(space.scopeId, 'contents/work', { kind: 'folder', name: 'next' });
    assert.ok((await readdir(folder)).includes('next'), name);
    // A link inside it leads nowhere.
    await symlink(path.join(space.root, '.irori'), path.join(folder, 'escape'));
    await assert.rejects(files.read(space.scopeId, 'contents/work/escape/scope.json'), name);
    // The path a reply gives opens, by its place on this device or by name.
    const target = { scopeId: space.scopeId, path: `contents/work/${task}/${task}紹介.pptx` };
    for (const asked of [
      { path: path.join(folder, task, `${task}紹介.pptx`) },
      { path: `${task}紹介.pptx`, from: space.scopeId },
      { path: `${task}/${task}紹介.pptx`, from: space.scopeId },
    ])
      assert.deepEqual(await paths.locate(asked), [target], `${name}: ${asked.path}`);
    if (chosen) continue;
    assert.deepEqual(await cloud.strays(space.scopeId), []);
    // The folder itself stays where irori keeps it.
    await assert.rejects(cloud.moveEntry(space.scopeId, 'contents/work', 'contents/work2'));
  }
  assert.equal((await listed('contents/work'))['20261016_intro'], undefined);
  assert.ok(
    (await paths.roots()).some(
      ({ root, prefix }) => root === elsewhere && prefix === 'contents/work',
    ),
  );
  // A folder chosen inside the vault already shows where it is.
  const inside = path.join(space.root, 'scratch');
  await mkdir(inside);
  await work.choose(space.scopeId, inside);
  assert.equal((await listed()).work.blocked, '登録されていないローカルデータです。');
});

test('a chosen folder inside a connection only hides its session area', async (t) => {
  const { space, target, work, listed } = await vault(t);
  const scratch = path.join(target, 'scratch');
  await mkdir(path.join(scratch, '.irori-sessions'), { recursive: true });
  await writeFile(path.join(scratch, 'notes.md'), '# Notes');
  const rel = `contents/${connectionName}/scratch`;
  assert.ok((await listed(rel))['.irori-sessions']);
  await work.choose(space.scopeId, scratch);
  assert.deepEqual(Object.keys(await listed(rel)), ['notes.md']);
});

test('a connection named work keeps its name; the work folder does not show over it', async (t) => {
  const { base, space, cloud, work, listed } = await vault(t);
  const chosen = path.join(base, 'Elsewhere');
  await mkdir(chosen);
  await work.choose(space.scopeId, chosen);
  const drive = path.join(base, 'Drive work');
  await mkdir(drive);
  await writeFile(path.join(drive, 'shared.md'), '# Shared\n');
  const connection = await cloud.addLocal({
    scopeId: space.scopeId,
    path: drive,
    contentsRoot: 'contents',
    name: 'work',
  });
  await cloud.connect(space.scopeId, connection.mountId);
  assert.equal((await listed()).work.connection, true);
  assert.deepEqual(Object.keys(await listed('contents/work')), ['shared.md']);
});
