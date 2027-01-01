import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { YourAiService } from '../src/host/you';
import { removeSpace, type RemoveSpaceHost } from '../src/host/remove-space';

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori remove vault '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const workspaces = new WorkspaceService(files);
  const roots = { product: path.join(base, 'Product'), research: path.join(base, 'Research') };
  await mkdir(roots.product);
  await mkdir(roots.research);
  const product = await files.register(roots.product, 'Product', 'team');
  const research = await files.register(roots.research, 'Research', 'personal');
  const lab = await workspaces.save('Lab', [product.scopeId, research.scopeId]);
  await workspaces.saveGroups(lab.id, [
    {
      id: crypto.randomUUID(),
      name: 'Both',
      scopeIds: [product.scopeId, research.scopeId],
      open: true,
    },
  ]);
  const solo = await workspaces.save('Solo', [research.scopeId]);
  const events: string[] = [];
  const host = (over: Partial<RemoveSpaceHost> = {}): RemoveSpaceHost => ({
    files,
    workspaces,
    keep: async () => [path.join(base, 'device')],
    release: async (space) => {
      events.push(`release ${space.name}`);
      return async () => {
        events.push(`take up ${space.name}`);
      };
    },
    trash: async (folder) => {
      events.push(`trash ${path.basename(folder)}`);
    },
    ...over,
  });
  return { base, files, workspaces, roots, product, research, lab, solo, events, host };
}

test('removing a vault takes it off the device and every workspace, and keeps its folder', async (t) => {
  const { base, files, workspaces, roots, product, research, lab, solo, events, host } =
    await fixture(t);
  await removeSpace(host(), research.scopeId, false);
  assert.deepEqual(events, ['release Research']);
  assert.deepEqual(
    files.list().map((space) => space.scopeId),
    [product.scopeId],
  );
  assert.throws(() => files.get(research.scopeId), /vault が見つかりません/);
  const profiles = await workspaces.list();
  const labNow = profiles.find((item) => item.id === lab.id)!;
  assert.deepEqual(labNow.scopeIds, [product.scopeId]);
  // Its group keeps the vault that stays; a workspace left with none stays too.
  assert.deepEqual(
    labNow.groups?.map((group) => group.scopeIds),
    [[product.scopeId]],
  );
  assert.deepEqual(profiles.find((item) => item.id === solo.id)!.scopeIds, []);
  // The folder and its declaration stay, and a restart no longer lists it.
  await access(path.join(roots.research, '.irori', 'scope.json'));
  const stored = JSON.parse(await readFile(path.join(base, 'device', 'spaces.json'), 'utf8'));
  assert.deepEqual(
    stored.map((item: { scopeId: string }) => item.scopeId),
    [product.scopeId],
  );
  const again = new FileService(path.join(base, 'device'));
  await again.init();
  assert.deepEqual(
    again.list().map((space) => space.name),
    ['Product'],
  );
  // Registering the folder again brings the same vault back.
  const back = await files.register(roots.research, 'ignored', 'team');
  assert.equal(back.scopeId, research.scopeId);
  assert.equal(back.name, 'Research');
});

test('unsaved words of a vault taken off the list are there when its folder is added again', async (t) => {
  const { base, files, roots, research, host } = await fixture(t);
  await mkdir(path.join(roots.research, 'Knowledge_Base'));
  await writeFile(path.join(roots.research, 'Knowledge_Base', 'note.md'), '# Saved\n');
  const note = await files.read(research.scopeId, 'Knowledge_Base/note.md');
  await files.draft({ ...note, text: '# Not saved yet\n' });
  await removeSpace(host(), research.scopeId, false);
  // Added again after a restart, as well as before one.
  const again = new FileService(path.join(base, 'device'));
  await again.init();
  for (const service of [files, again]) {
    const back = await service.register(roots.research, 'ignored');
    const { text, draft } = await service.read(back.scopeId, note.path);
    assert.deepEqual([text, draft?.text], ['# Saved\n', '# Not saved yet\n']);
  }
});

test('with trash, the folder goes to the trash after irori lets go of it', async (t) => {
  const { files, research, events, host } = await fixture(t);
  await removeSpace(host(), research.scopeId, true);
  assert.deepEqual(events, ['release Research', 'trash Research']);
  assert.equal(
    files.list().some((space) => space.scopeId === research.scopeId),
    false,
  );
});

test('a folder that cannot go to the trash leaves the vault registered and taken up again', async (t) => {
  const { files, workspaces, research, lab, events, host } = await fixture(t);
  await assert.rejects(
    removeSpace(
      host({
        trash: async () => {
          throw Error('no trash here');
        },
      }),
      research.scopeId,
      true,
    ),
    /no trash here/,
  );
  assert.deepEqual(events, ['release Research', 'take up Research']);
  assert.equal(files.get(research.scopeId).name, 'Research');
  assert.ok(
    (await workspaces.list())
      .find((item) => item.id === lab.id)!
      .scopeIds.includes(research.scopeId),
  );
});

test('a folder holding another vault or irori’s own folders does not go to the trash', async (t) => {
  const { base, files, product, roots, events, host } = await fixture(t);
  const inner = path.join(roots.product, 'Knowledge_Base', 'Inner');
  await mkdir(inner, { recursive: true });
  await files.register(inner, 'Inner', 'personal');
  await assert.rejects(removeSpace(host(), product.scopeId, true), /Inner/);
  // irori's data, or the irori agent's folder, inside a vault: named as it is, or through a link.
  await mkdir(path.join(roots.research, 'you'));
  await symlink(base, path.join(base, 'link'), 'junction');
  for (const folder of ['Research', path.join('link', 'Research')])
    await assert.rejects(
      removeSpace(
        host({ keep: async () => [path.join(base, folder, 'you')] }),
        files.list()[1].scopeId,
        true,
      ),
      /you/,
    );
  assert.deepEqual(events, []);
  assert.equal(files.list().length, 3);
  // Without the trash, the vault still leaves; its folder stays.
  await removeSpace(host(), product.scopeId, false);
  assert.deepEqual(
    files.list().map((space) => space.name),
    ['Research', 'Inner'],
  );
});

test('a vault around the folder a workspace chose for the irori agent does not go to the trash', async (t) => {
  const { base, files, lab, events, host } = await fixture(t);
  const agent = path.join(base, 'Outer', 'Agent');
  await mkdir(agent, { recursive: true });
  const you = new YourAiService(files.dataDir, path.join(base, 'home'));
  const { path: chosen } = await you.choose(
    lab.id,
    agent,
    files.list().map((space) => space.root),
  );
  const outer = await files.register(path.dirname(agent), 'Outer', 'personal');
  const keep = () => you.allFolders();
  await assert.rejects(removeSpace(host({ keep }), outer.scopeId, true), (error: Error) =>
    error.message.includes(chosen),
  );
  assert.deepEqual(events, []);
  assert.equal(files.get(outer.scopeId).name, 'Outer');
  // Once the workspace has the default folder again, nothing holds it.
  await you.choose(lab.id, null, []);
  await removeSpace(host({ keep }), outer.scopeId, true);
  assert.deepEqual(events, ['release Outer', 'trash Outer']);
});

test('a workspace that adding the vault made goes with it, while still only that', async (t) => {
  const { files, workspaces, research, product, host } = await fixture(t);
  const made = (name: string, ids = [research.scopeId]) =>
    workspaces.save(name, ids, undefined, true);
  await made('Research');
  const renamed = await made('Research 2');
  await workspaces.save('My notes', renamed.scopeIds, renamed.id);
  const grown = await made('Research 3');
  await workspaces.save('Research 3', [research.scopeId, product.scopeId], grown.id);
  const grouped = await made('Research 4');
  await workspaces.saveGroups(grouped.id, []);
  assert.deepEqual((await workspaces.list()).find((item) => item.name === 'My notes')!.made, {
    scopeId: research.scopeId,
    name: 'Research 2',
  });
  await removeSpace(host(), research.scopeId, false);
  // Those the person chose, renamed or added to stay, without it.
  assert.deepEqual(
    (await workspaces.list()).map((item) => [item.name, item.scopeIds]),
    [
      ['Lab', [product.scopeId]],
      ['Solo', []],
      ['My notes', []],
      ['Research 3', [product.scopeId]],
    ],
  );
  assert.equal(files.list().length, 1);
});
