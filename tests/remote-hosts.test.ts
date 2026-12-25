import './fixtures/own-git-config';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { DraftService } from '../src/host/drafts';
import { RemoteHosts } from '../src/host/remote-hosts';
import { decode, encode } from '../src/remote/wire';
import {
  remoteHostInput,
  remotePath,
  sentFileName,
  sshDestination,
} from '../src/domain/remote-hosts';
import { brainsCommandPreamble } from '../prompts';
import type {
  CloudConnection,
  Document,
  Entry,
  EntryMove,
  HostEvent,
  LayerFolderRename,
  NewEntry,
  Space,
} from '../src/domain/types';
import type { SchemaSettings } from '../src/domain/schema-settings';
import type { GitConflict, GitDiff, GitIdentity, GitStatus } from '../src/domain/git';
import type { NoteComment } from '../src/domain/comments';
import type { KnowledgeSearch } from '../src/domain/search';
import type { TrashedNote } from '../src/domain/note-operations';
import { broughtChunkBytes } from '../src/domain/connections';
import { copiedPiece, copiedTree, writeCopy } from '../src/host/copy-across';
import { sshTerminalArgs } from '../src/host/remote-payload';
import { AgentSetup } from '../src/host/agent-setup';
import { AgentPaths } from '../src/host/agent-paths';
import { YourAiService } from '../src/host/you';
import { posixOnly, farHost, hub, until } from './fixtures/remote-hosts';

test('bytes cross as base64 and come back as bytes', () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 255]);
  const frame = decode(encode({ id: 1, method: 'sendFile', args: ['a', Buffer.from(bytes)] }));
  assert.ok('args' in frame);
  assert.ok(frame.args[1] instanceof Uint8Array);
  assert.deepEqual([...(frame.args[1] as Uint8Array)], [...bytes]);
});

test('an SSH destination is one argument that cannot be read as an option', () => {
  for (const good of ['gpu1', 'me@gpu1.example.com', 'me@[::1]', 'box_2'])
    assert.equal(sshDestination.safeParse(good).success, true, good);
  for (const bad of ['-oProxyCommand=x', 'a b', 'a;b', '$(x)', '', 'a\nb', "a'b"])
    assert.equal(sshDestination.safeParse(bad).success, false, bad);
  assert.equal(remotePath.safeParse('/home/me/x y').success, true);
  assert.equal(remotePath.safeParse('relative').success, false);
  assert.equal(sentFileName.safeParse('../x').success, false);
  assert.equal(sentFileName.safeParse('note.md').success, true);
  assert.equal(
    remoteHostInput.safeParse({ name: 'a', destination: 'b', port: 70000 }).success,
    false,
  );
});

test('the irori agent is told where a vault on an SSH host is and how to reach it', () => {
  const text = brainsCommandPreamble([
    { name: 'Notes', agent: 'vault-notes', root: '/here/notes' },
    { name: 'Code', agent: 'vault-code', root: '/home/me/code', host: 'gpu1' },
  ]);
  assert.match(text, /- Notes: folder "\/here\/notes", vault agent "vault-notes"/);
  assert.match(
    text,
    /- Code: on the SSH host "gpu1", folder "\/home\/me\/code" there, vault agent "vault-code"/,
  );
  assert.match(text, /irori ls <vault>/);
  assert.match(text, /irori send <vault> <file>/);
  // Nothing about SSH hosts when none is handed.
  assert.doesNotMatch(
    brainsCommandPreamble([{ name: 'Notes', agent: 'vault-notes', root: '/here/notes' }]),
    /SSH host/,
  );
});

test(
  'reply paths in irori mode reach the vault that wrote the report on SSH',
  posixOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host, files, dataDir } = await hub(t, far);
    const vault = await remote.register(host.id, far.code, 'Code');
    const here = path.join(far.base, 'Here');
    await mkdir(path.join(here, 'notes'), { recursive: true });
    await writeFile(path.join(here, 'notes/train.md'), '# Local copy');
    await writeFile(path.join(here, 'notes/here.md'), '# Local only');
    const local = await files.register(here, 'Here');
    const you = new YourAiService(dataDir, far.base);
    const { id } = await you.load();
    const workspaces = new WorkspaceService(files);
    workspaces.elsewhere = (scopeId) => remote.has(scopeId);
    const both = await workspaces.save('Both', [local.scopeId, vault.scopeId]);
    const alone = await workspaces.save('Here', [local.scopeId]);
    const paths = new AgentPaths({ files, you, remote, workspaces: () => workspaces.list() });
    const locate = (path: string, from = vault.scopeId, workspaceId = both.id) =>
      paths.locate({ path, from, workspaceId });
    const file = 'notes/train.md';
    const absolute = path.join(vault.root, file);
    const there = [{ scopeId: vault.scopeId, path: file }];
    // The final reply can repeat an absolute path from a report. Inline code needs a root too.
    assert.deepEqual(await locate(absolute, id), there);
    assert.deepEqual(await locate('Code/notes/train.md', id), there);
    assert.ok((await paths.roots(both.id)).some((root) => root.scopeId === vault.scopeId));
    assert.deepEqual(await locate(file), there);
    assert.deepEqual(await locate('train.md'), there);
    assert.deepEqual(await locate(absolute), there);
    assert.deepEqual(await locate(file, local.scopeId), [{ scopeId: local.scopeId, path: file }]);
    assert.deepEqual(await locate('notes/here.md'), []);
    // A name copied without its vault cannot identify an SSH host.
    assert.deepEqual(await locate('train.md', id, alone.id), [
      { scopeId: local.scopeId, path: file },
    ]);
    await writeFile(path.join(vault.root, 'notes/there.md'), '# Only there');
    assert.deepEqual(await locate('notes/there.md', id), []);
    assert.deepEqual(await locate('notes/there.md', vault.scopeId), [
      { scopeId: vault.scopeId, path: 'notes/there.md' },
    ]);
    assert.deepEqual(await locate(absolute, id, alone.id), []);
    assert.deepEqual(await locate(file, vault.scopeId, alone.id), []);
    assert.deepEqual(await locate(absolute, id, 'missing'), []);
    assert.deepEqual(await locate('notes'), []);
    await symlink(here, path.join(vault.root, 'escape'));
    assert.deepEqual(await locate('escape/notes/train.md'), []);
    assert.deepEqual(await locate(path.join(here, file)), []);
  },
);

test(
  'a vault on a host is installed for, registered, read and searched from this device',
  posixOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host, events, dataDir } = await hub(t, far);
    assert.equal(remote.hosts()[0].state, 'offline');
    const connected = await remote.connect(host.id);
    assert.equal(connected.state, 'connected');
    assert.equal(connected.about?.home, far.home);
    // Installed and started in the login that found nothing there: one sign-in, not four.
    assert.equal(far.logins.length, 1);
    // What was sent is under one folder of the far home, readable by its user alone.
    assert.deepEqual((await readdir(path.join(far.home, '.irori-host'))).sort(), [
      'bin',
      'data',
      'node',
    ]);
    const folders = await remote.folders(host.id, path.join(far.home, 'projects'));
    assert.deepEqual(
      folders.folders.map((folder) => folder.name),
      ['Code'],
    );
    assert.equal(folders.parent, far.home);
    const vault = await remote.register(host.id, far.code, 'Code', 'team');
    assert.equal(vault.host.name, 'box');
    assert.equal(vault.root, far.code);
    assert.ok(remote.has(vault.scopeId));
    assert.ok(events.some((event) => event.type === 'vaults'));
    // The folder now says it is a vault, as one registered on this device would.
    assert.equal((await remote.folders(host.id, path.dirname(far.code))).folders[0].vault, true);
    // Shown itself, it says what it declares, for the form to show in place of its fields.
    const itself = await remote.folders(host.id, far.code);
    assert.equal(itself.vault?.space.name, 'Code');
    assert.equal(itself.vault?.space.scopeId, vault.scopeId);
    assert.equal(folders.vault, undefined);
    const entries = await remote.entries(vault.scopeId, '');
    assert.ok(entries.some((entry) => entry.path === 'notes' && entry.directory));
    assert.match((await remote.read(vault.scopeId, 'notes/train.md')).text, /zebrafinch-42/);
    assert.equal(
      (await remote.search(vault.scopeId, 'zebrafinch')).hits[0]?.path,
      'notes/train.md',
    );
    const searches = await Promise.all(
      ['zebrafinch', 'finch-42'].map((query, i) =>
        remote.forward<KnowledgeSearch>(vault.scopeId, 'search', [vault.scopeId, query, i + 1]),
      ),
    );
    assert.deepEqual(
      searches.map((result) => result.hits[0]?.path),
      ['notes/train.md', 'notes/train.md'],
    );
    // A change made there reaches this device as the vault's own event.
    const before = events.length;
    await writeFile(path.join(far.code, 'notes', 'new.md'), 'made there\n');
    await until(() =>
      events
        .slice(before)
        .some((event) => event.type === 'files' && event.scopeId === vault.scopeId),
    );
    // A path outside the vault is refused there, as it is here.
    await assert.rejects(remote.read(vault.scopeId, '../../outside.md'));
    // This device remembers the vault without the host: it is listed after a restart.
    const again = new RemoteHosts({
      dataDir,
      launcher: () => far.launcher,
      payload: far.payload,
      language: () => 'en',
      localScopes: () => [],
      emit: () => {},
      ask: async () => false,
    });
    await again.init();
    assert.deepEqual(
      again.list().map((item) => [item.name, item.host.name]),
      [['Code', 'box']],
    );
    assert.equal(again.hosts()[0].state, 'offline');
    // A workspace holds it beside vaults of this device, and its drafts are kept here.
    const files = new FileService(dataDir);
    await files.init();
    const workspaces = new WorkspaceService(files);
    await assert.rejects(workspaces.save('Mixed', [vault.scopeId]));
    workspaces.elsewhere = (scopeId) => remote.has(scopeId);
    assert.deepEqual((await workspaces.save('Mixed', [vault.scopeId])).scopeIds, [vault.scopeId]);
    const drafts = new DraftService(files);
    drafts.elsewhere = (scopeId) =>
      remote.has(scopeId) ? `ssh:${host.id}:${vault.root}` : undefined;
    const key = { scopeId: vault.scopeId, kind: 'composer', agent: 'antigravity' } as const;
    const written = await drafts.write(key, { text: 'ask later' }, null);
    assert.equal((await drafts.read(key))?.revision, written.revision);
    // Off this device's list: the folder there stays as it is.
    await remote.unregister(vault.scopeId);
    assert.equal(remote.has(vault.scopeId), false);
    assert.match(await readFile(path.join(far.code, 'notes', 'train.md'), 'utf8'), /zebrafinch/);
    await assert.rejects(remote.removeHost('00000000-0000-4000-8000-000000000000'));
    await remote.removeHost(host.id);
    assert.deepEqual(remote.hosts(), []);
  },
);

test(
  'a vault on a host connects another folder of that host to its Contents',
  posixOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host, events } = await hub(t, far);
    await remote.connect(host.id);
    // A Container: its own files are Contents, as the owner's vault on a GPU host is.
    const vault = await remote.register(host.id, far.code, 'Code', 'team', ['contents']);
    const data = path.join(far.home, 'data', 'papers');
    await mkdir(data, { recursive: true });
    await writeFile(path.join(data, 'paper.md'), '# Paper\n\nKept beside the vault.\n');
    const [contentsRoot] = vault.contents;
    const call = <T>(method: Parameters<typeof remote.forward>[1], ...args: unknown[]) =>
      remote.forward<T>(vault.scopeId, method, args);
    const listed = () => call<CloudConnection[]>('cloudConnections', vault.scopeId);
    assert.deepEqual(await listed(), []);
    // The path is the host's: the vault host checks it there and links it into Contents.
    const added = await call<CloudConnection>('addLocalFolder', {
      scopeId: vault.scopeId,
      path: data,
      contentsRoot,
      name: 'papers',
      access: 'read-only',
    });
    await call('connectCloud', vault.scopeId, added.mountId);
    const [connected] = await listed();
    assert.equal(connected.name, 'papers');
    assert.equal(connected.state, 'mounted');
    assert.ok(events.some((event) => event.type === 'files' && event.scopeId === vault.scopeId));
    const at = `${contentsRoot}/papers`;
    const inside = await remote.entries(vault.scopeId, at);
    assert.deepEqual(
      inside.map((entry) => entry.path),
      [`${at}/paper.md`],
    );
    assert.match((await remote.read(vault.scopeId, `${at}/paper.md`)).text, /beside the vault/);
    // A second folder of the host joins the first; Contents holds both.
    const runs = path.join(far.home, 'data', 'runs');
    await mkdir(runs);
    const second = await call<CloudConnection>('addLocalFolder', {
      scopeId: vault.scopeId,
      path: runs,
      contentsRoot,
      name: 'runs',
    });
    await call('connectCloud', vault.scopeId, second.mountId);
    assert.deepEqual(
      (await listed()).map((item) => [item.name, item.state]),
      [
        ['papers', 'mounted'],
        ['runs', 'mounted'],
      ],
    );
    // A new vault host links them again by itself: the one that linked them ends once idle.
    const pid = await readFile(path.join(far.home, '.irori-host/data/host.pid'), 'utf8');
    process.kill(Number(pid), 'SIGTERM');
    await until(async () => (await remote.connect(host.id)).state === 'connected', 30000);
    // Until both are listed as linked: a list the cut connection could not give is not that.
    await until(async () => {
      const items = await listed().catch(() => []);
      return items.length === 2 && items.every((item) => item.state === 'mounted');
    });
    assert.match((await remote.read(vault.scopeId, `${at}/paper.md`)).text, /beside the vault/);
    // Taken out again: the link goes, the folder on the host stays.
    await call('disconnectCloud', vault.scopeId, added.mountId);
    await call('removeCloud', vault.scopeId, added.mountId);
    assert.deepEqual(
      (await listed()).map((item) => item.name),
      ['runs'],
    );
    await assert.rejects(remote.read(vault.scopeId, `${at}/paper.md`));
    assert.match(await readFile(path.join(data, 'paper.md'), 'utf8'), /beside the vault/);
    // Off the list, the vault's folder keeps no link to the host's other folders.
    await remote.unregister(vault.scopeId);
    const contents = path.join(far.code, contentsRoot);
    assert.deepEqual(await readdir(contents).catch(() => []), []);
  },
);

test('a vault on a host changes its Contents from the window', posixOnly, async (t) => {
  const far = await farHost(t);
  const { remote, host } = await hub(t, far);
  await remote.connect(host.id);
  // A Container, whose own files are Contents, with a folder of the host connected.
  const vault = await remote.register(host.id, far.code, 'Code', 'team', ['contents']);
  const data = path.join(far.home, 'data');
  await mkdir(data);
  await writeFile(path.join(data, 'labels.csv'), 'a,b\n');
  const [contentsRoot] = vault.contents;
  const call = <T>(method: Parameters<typeof remote.forward>[1], ...args: unknown[]) =>
    remote.forward<T>(vault.scopeId, method, args);
  const added = await call<CloudConnection>('addLocalFolder', {
    scopeId: vault.scopeId,
    path: data,
    contentsRoot,
    name: 'data',
  });
  await call('connectCloud', vault.scopeId, added.mountId);
  const linked = `${contentsRoot}/data`;

  // New folders, files and notes, among the vault's own files and in the connected folder.
  const folder = await call<Entry>('createEntry', vault.scopeId, '', {
    kind: 'folder',
    name: 'drafts',
  });
  assert.equal(folder.path, 'drafts');
  const dotfile = await call<Entry>('createEntry', vault.scopeId, '', {
    kind: 'file',
    name: '.env.example',
  });
  assert.equal(dotfile.layer, 'schema');
  assert.equal(await readFile(path.join(far.code, '.env.example'), 'utf8'), '');
  await assert.rejects(call('createEntry', vault.scopeId, '', { kind: 'file', name: '.git' }));
  await call('createEntry', vault.scopeId, 'drafts', { kind: 'file', name: 'empty.txt' });
  assert.equal(await readFile(path.join(far.code, 'drafts', 'empty.txt'), 'utf8'), '');
  const note = await call<Document>('createCloudNote', vault.scopeId, linked, 'Findings');
  assert.equal(note.path, `${linked}/Findings.md`);
  assert.equal(note.readOnly, false);
  assert.match(await readFile(path.join(data, 'Findings.md'), 'utf8'), /# Findings/);
  // A file brought in from the person's device arrives piece by piece under a free name.
  const size = broughtChunkBytes + 5;
  const whole = Buffer.alloc(size, 7);
  const brought = await call<Entry>('createEntry', vault.scopeId, linked, {
    kind: 'file',
    name: 'labels.csv',
    bytes: new Uint8Array(whole.subarray(0, broughtChunkBytes)),
    size,
  });
  assert.equal(brought.name, 'labels 2.csv');
  assert.ok(brought.upload);
  await call('appendEntry', brought.upload, new Uint8Array(whole.subarray(broughtChunkBytes)));
  assert.equal((await readFile(path.join(data, 'labels 2.csv'))).length, size);

  // A file of Contents opens editable and is saved there.
  const own = await remote.read(vault.scopeId, 'notes/train.md');
  assert.equal(own.readOnly, false);
  const saved = await call<Document>('save', {
    ...own,
    text: `${own.text}Edited from the window.\n`,
  });
  assert.match(saved.text, /Edited from the window/);
  assert.match(await readFile(path.join(far.code, 'notes', 'train.md'), 'utf8'), /Edited/);
  // Renamed, moved and copied, as in a vault of this device.
  await call('moveEntry', vault.scopeId, 'notes/train.md', 'drafts/train.md');
  assert.match(await readFile(path.join(far.code, 'drafts', 'train.md'), 'utf8'), /zebrafinch/);
  const copied = await call<Entry>('copyEntry', vault.scopeId, 'drafts', vault.scopeId, linked);
  assert.equal(copied.path, `${linked}/drafts`);
  assert.match(await readFile(path.join(data, 'drafts', 'train.md'), 'utf8'), /zebrafinch/);
  await call('moveEntry', vault.scopeId, `${linked}/Findings.md`, `${linked}/Results.md`);
  assert.deepEqual((await readdir(data)).sort(), [
    'Results.md',
    'drafts',
    'labels 2.csv',
    'labels.csv',
  ]);

  // Deleted to the trash of the person's account on the host, where its tools restore it.
  await call('trashEntry', vault.scopeId, `${linked}/labels.csv`);
  const trash = path.join(far.home, '.local', 'share', 'Trash');
  assert.deepEqual(await readdir(path.join(trash, 'files')), ['labels.csv']);
  assert.match(
    await readFile(path.join(trash, 'info', 'labels.csv.trashinfo'), 'utf8'),
    new RegExp(`^\\[Trash Info\\]\\nPath=${encodeURI(path.join(data, 'labels.csv'))}\\n`),
  );
  await call('trashEntry', vault.scopeId, 'drafts/empty.txt');
  assert.deepEqual((await readdir(path.join(trash, 'files'))).sort(), ['empty.txt', 'labels.csv']);

  // A copy to another place reads its tree and its files' pieces from the host.
  const out = await remote.copySource(vault.scopeId, 'drafts');
  assert.deepEqual(out.tree, {
    name: 'drafts',
    directory: true,
    entries: [{ name: 'train.md', directory: false, size: saved.text.length }],
  });
  assert.match(Buffer.from(await out.piece('train.md', 0, 64)).toString(), /^# Training/);
  await assert.rejects(out.piece('../AGENTS.md', 0, 8), /Not a path inside the copy/);
  // One file is its own tree, read whole by pieces of itself: how it opens in an app here.
  const one = await remote.copySource(vault.scopeId, 'drafts/train.md');
  assert.deepEqual(one.tree, { name: 'train.md', directory: false, size: saved.text.length });
  assert.equal(Buffer.from(await one.piece('', 0, saved.text.length)).toString(), saved.text);
  // Files of this device cross to the host as a copy, and come back.
  const here = path.join(far.base, 'here');
  await mkdir(path.join(here, 'inner'), { recursive: true });
  await writeFile(path.join(here, 'inner', 'big.bin'), whole);
  const into = {
    create: (directory: string, entry: NewEntry) =>
      call<Entry>('createEntry', vault.scopeId, directory, entry),
    append: (upload: string, bytes: Uint8Array) => call<void>('appendEntry', upload, bytes),
    discard: (upload: string) => call<void>('discardEntry', upload),
  };
  const sent = await writeCopy(
    {
      tree: await copiedTree(here, 'here'),
      piece: (inner, offset, length) => copiedPiece(here, inner, offset, length),
    },
    into,
    linked,
  );
  assert.equal(sent.path, `${linked}/here`);
  assert.equal(sent.upload, undefined);
  assert.ok(whole.equals(await readFile(path.join(data, 'here', 'inner', 'big.bin'))));
});

test(
  'a vault on a host edits its knowledge from the window as one here does',
  posixOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host } = await hub(t, far);
    await remote.connect(host.id);
    const vault = await remote.register(host.id, far.code, 'Code', 'team');
    const call = <T>(method: Parameters<typeof remote.forward>[1], ...args: unknown[]) =>
      remote.forward<T>(vault.scopeId, method, args);
    const at = (rel: string) => readFile(path.join(far.code, rel), 'utf8');
    // A new note is written there and opens to be edited.
    // As the window sends it: no note type, left out at the end.
    const plan = await call<Document>('createNote', vault.scopeId, 'Plan', 'notes', undefined);
    assert.equal(plan.path, 'notes/Plan.md');
    assert.ok(!plan.readOnly);
    const saved = await call<Document>('save', {
      ...plan,
      text: '# Plan\n\nRead [the training note](train.md) first.\n',
    });
    assert.match(await at('notes/Plan.md'), /the training note/);
    // As the window sends it: no draft waits, and it names those it kept before.
    const more = { ...saved, text: `${saved.text}\nThen the runs.\n` };
    await call('draft', more, undefined, []);
    assert.equal((await remote.read(vault.scopeId, more.path)).draft?.text, more.text);
    const kept = [{ text: more.text, baseHash: more.hash }];
    const again = await call<Document>('save', more, undefined, kept);
    assert.match(await at('notes/Plan.md'), /Then the runs/);
    assert.equal(again.draft, undefined);
    // A note moved into a folder carries the links into it, rewritten there.
    await call('createEntry', vault.scopeId, 'notes', { kind: 'folder', name: 'runs' });
    const moved = await call<EntryMove>(
      'moveEntry',
      vault.scopeId,
      'notes/train.md',
      'notes/runs/train.md',
    );
    assert.equal(moved.entry.path, 'notes/runs/train.md');
    assert.equal(moved.links?.notes, 1);
    assert.match(await at('notes/Plan.md'), /\(runs\/train\.md\)/);
    // A note renamed with moveNote, as the editor's title does.
    const plan2 = await remote.read(vault.scopeId, 'notes/Plan.md');
    const renamed = await call<Document>(
      'moveNote',
      { scopeId: vault.scopeId, path: plan2.path, hash: plan2.hash },
      'notes/Roadmap.md',
      true,
    );
    assert.equal(renamed.path, 'notes/Roadmap.md');
    assert.ok(saved.hash);
    // Comments are kept there with the note.
    const comments = await call<NoteComment[]>(
      'addNoteComment',
      vault.scopeId,
      'notes/Roadmap.md',
      {
        body: 'Check the seed.',
      },
    );
    assert.equal(comments.length, 1);
    assert.deepEqual(
      await call('removeNoteComment', vault.scopeId, 'notes/Roadmap.md', comments[0].id),
      [],
    );
    // Today's note, where the vault says it goes.
    const settings = { schemaVersion: 1, daily: { path: 'notes/daily/{{date}}.md' } };
    const saveNotes = () =>
      call('saveVaultSettings', vault.scopeId, { notes: { fields: settings, expected: null } });
    await saveNotes();
    assert.deepEqual(JSON.parse(await at('.irori/notes.json')), settings);
    const declared = await call<{ hash: string }>('notesDeclaration', vault.scopeId);
    assert.match(declared.hash, /^[a-f0-9]{64}$/);
    await assert.rejects(saveNotes());
    const today = await call<Document>('dailyNote', vault.scopeId);
    assert.match(today.path, /^notes\/daily\/\d{4}-\d{2}-\d{2}\.md$/);
    await at(today.path);
    // A deleted note goes to irori's deleted notes there and comes back.
    await call('trashEntry', vault.scopeId, 'notes/Roadmap.md');
    await assert.rejects(at('notes/Roadmap.md'));
    const trashed = await call<TrashedNote[]>('trashedNotes', vault.scopeId);
    assert.equal(trashed.length, 1);
    const restored = await call<Document>('restoreNote', vault.scopeId, trashed[0].id);
    assert.equal(restored.path, 'notes/Roadmap.md');
    // Another file of knowledge goes to the host's trash.
    await writeFile(path.join(far.code, 'notes', 'scratch.txt'), 'scratch\n');
    await call('trashEntry', vault.scopeId, 'notes/scratch.txt');
    assert.deepEqual(await readdir(path.join(far.home, '.local', 'share', 'Trash', 'files')), [
      'scratch.txt',
    ]);
    // A copy from Contents into knowledge, within the host.
    await mkdir(path.join(far.code, 'contents'), { recursive: true });
    const copied = await call<Entry>(
      'copyEntry',
      vault.scopeId,
      'notes/runs/train.md',
      vault.scopeId,
      'notes',
    );
    assert.equal(copied.path, 'notes/train.md');
    // Into another vault of the same host, with what a move would break counted first.
    const other = path.join(far.home, 'projects', 'Other');
    await mkdir(path.join(other, 'notes'), { recursive: true });
    const second = await remote.register(host.id, other, 'Other', 'team');
    // The roadmap's link to it is the one a move would break.
    assert.deepEqual(await call('vaultMoveLinks', vault.scopeId, 'notes/runs/train.md'), {
      links: 1,
      incomplete: false,
    });
    const across = await call<{ entry: Entry }>(
      'moveToVault',
      vault.scopeId,
      'notes/runs/train.md',
      second.scopeId,
      'notes',
    );
    assert.equal(across.entry.path, 'notes/train.md');
    assert.match(await readFile(path.join(other, 'notes', 'train.md'), 'utf8'), /zebrafinch-42/);
    // The indexes are made again there.
    await call('updateIndexes', vault.scopeId);
  },
);

test(
  'a vault on a host changes its Schema and settings from the window as one here does',
  posixOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host } = await hub(t, far);
    await remote.connect(host.id);
    const vault = await remote.register(host.id, far.code, 'Code', 'team');
    const call = <T>(method: Parameters<typeof remote.forward>[1], ...args: unknown[]) =>
      remote.forward<T>(vault.scopeId, method, args);
    const at = (rel: string) => readFile(path.join(far.code, rel), 'utf8');
    // The Schema's instructions open to be edited and save there.
    const schema = await remote.read(vault.scopeId, 'AGENTS.md');
    assert.ok(!schema.readOnly);
    await call('save', { ...schema, text: '# Code vault\n\nKeep the zebrafinch seed.\n' });
    assert.match(await at('AGENTS.md'), /zebrafinch seed/);
    // A rule written from the Schema settings, and listed there.
    await call('writeSchemaFile', vault.scopeId, '.claude/rules/seeds.md', 'Fix the seed.\n', null);
    assert.equal(await at('.claude/rules/seeds.md'), 'Fix the seed.\n');
    const listed = await call<SchemaSettings>('schemaSettings', vault.scopeId);
    assert.deepEqual(listed.rules, ['.claude/rules/seeds.md']);
    // A skill renamed from the settings.
    await mkdir(path.join(far.code, '.agents', 'skills', 'check'), { recursive: true });
    await writeFile(
      path.join(far.code, '.agents', 'skills', 'check', 'SKILL.md'),
      '---\nname: check\ndescription: Checks the seed.\n---\n\nCheck it.\n',
    );
    await call('moveSkill', vault.scopeId, 'check', 'verify');
    assert.match(await at('.agents/skills/verify/SKILL.md'), /Check it/);
    // A file of the Schema renamed in the explorer, then deleted to the host's trash.
    const renamed = await call<EntryMove>(
      'moveEntry',
      vault.scopeId,
      '.claude/rules/seeds.md',
      '.claude/rules/seed.md',
    );
    assert.equal(renamed.entry.path, '.claude/rules/seed.md');
    await call('trashEntry', vault.scopeId, '.claude/rules/seed.md');
    await assert.rejects(at('.claude/rules/seed.md'));
    assert.deepEqual(await readdir(path.join(far.home, '.local', 'share', 'Trash', 'files')), [
      'seed.md',
    ]);

    // The vault's own settings change there, and this device's record of it follows.
    await call('saveVaultSettings', vault.scopeId, {
      name: 'Code lab',
      category: 'research',
      labels: { Knowledge_Base: 'Notes' },
    });
    const updated = await remote.reload(vault.scopeId);
    assert.equal(updated.name, 'Code lab');
    assert.equal(updated.category, 'research');
    assert.deepEqual(updated.labels, { Knowledge_Base: 'Notes' });
    assert.equal(updated.host?.id, host.id);
    assert.equal(remote.list().find((item) => item.scopeId === vault.scopeId)?.name, 'Code lab');
    // An icon kept in the vault there, and read back as the window shows it.
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    const drawn = await call<{ space: Space }>('saveVaultSettings', vault.scopeId, {
      icon: new Uint8Array(png),
    });
    const kept = drawn.space.appearance?.icon;
    const icon = kept?.kind === 'image' ? kept.path : '';
    assert.match(icon, /^\.irori\/icon-[0-9a-f]{12}\.png$/);
    assert.ok(png.equals(await readFile(path.join(far.code, icon))));
    const shown = await call<string>(
      'readImage',
      vault.scopeId,
      '.irori/scope.json',
      icon.slice('.irori/'.length),
    );
    assert.match(shown, /^data:image\/png;base64,/);
    // The Contents folder renamed there, its files with it.
    await mkdir(path.join(far.code, 'contents'), { recursive: true });
    await writeFile(path.join(far.code, 'contents', 'labels.csv'), 'a,b\n');
    const moved = await call<{ space: Space; renamed: LayerFolderRename[] }>(
      'saveVaultSettings',
      vault.scopeId,
      { folders: { contents: 'materials' } },
    );
    assert.equal(moved.renamed[0].previous, 'contents');
    assert.deepEqual(moved.space.contents, ['materials']);
    assert.equal(await at('materials/labels.csv'), 'a,b\n');
    assert.deepEqual((await remote.reload(vault.scopeId)).contents, ['materials']);
  },
);

test(
  'a vault on a host commits and syncs from the window, with the Git of its host',
  posixOnly,
  async (t) => {
    const far = await farHost(t);
    // Git on the far side: no author yet, nothing from the system, a branch named main.
    const global = path.join(far.base, 'far gitconfig');
    await writeFile(global, '[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n');
    const previous = {
      global: process.env.GIT_CONFIG_GLOBAL,
      system: process.env.GIT_CONFIG_NOSYSTEM,
    };
    process.env.GIT_CONFIG_GLOBAL = global;
    process.env.GIT_CONFIG_NOSYSTEM = '1';
    t.after(() => {
      for (const [key, value] of [
        ['GIT_CONFIG_GLOBAL', previous.global],
        ['GIT_CONFIG_NOSYSTEM', previous.system],
      ] as const)
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    });
    // Another clone, where someone else works, signs as itself.
    const git = (cwd: string, ...args: string[]) => {
      const done = spawnSync(
        'git',
        ['-c', 'user.name=Elsewhere', '-c', 'user.email=elsewhere@example.invalid', ...args],
        { cwd, encoding: 'utf8' },
      );
      assert.equal(done.status, 0, done.stderr);
      return done.stdout.trim();
    };
    const { remote, host, events } = await hub(t, far);
    await remote.connect(host.id);
    const vault = await remote.register(host.id, far.code, 'Code', 'team');
    const call = <T = GitStatus>(
      method: Parameters<typeof remote.forward>[1],
      ...args: unknown[]
    ) => remote.forward<T>(vault.scopeId, method, args);

    // An ordinary folder there starts Git from the window.
    let status = await call('gitStatus', vault.scopeId);
    assert.equal(status.available, false);
    assert.ok(status.initializable);
    status = await call('gitInit', vault.scopeId);
    assert.equal(status.available, true);
    assert.equal(status.branch, 'main');
    // Its commits carry the author Git there names; with none, one is set there.
    assert.deepEqual(await call<GitIdentity>('gitIdentity', vault.scopeId), {
      name: '',
      email: '',
    });
    const author = { name: 'Far Person', email: 'far@example.invalid' };
    assert.deepEqual(await call<GitIdentity>('saveHostGitAuthor', vault.scopeId, author), author);
    assert.match(await readFile(global, 'utf8'), /name = Far Person/);
    assert.deepEqual(await call<GitIdentity>('gitIdentity', vault.scopeId), author);
    // Staged and committed there, as the window does it.
    status = await call(
      'gitStageMany',
      vault.scopeId,
      status.changes.filter((change) => !change.blocked).map((change) => change.path),
      true,
      status.version,
    );
    status = await call('gitCommit', vault.scopeId, 'First notes', status.version);
    assert.ok(status.head);
    assert.equal(
      git(far.code, 'log', '-1', '--format=%an <%ae> %s'),
      'Far Person <far@example.invalid> First notes',
    );
    assert.deepEqual(status.changes, []);
    assert.ok(events.some((event) => event.type === 'files' && event.scopeId === vault.scopeId));

    // Pushed to its remote, with the host's own access to it.
    const bare = path.join(far.base, 'code.git');
    git(far.base, 'init', '-q', '--bare', bare);
    git(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    git(far.code, 'remote', 'add', 'origin', bare);
    git(far.code, 'config', 'branch.main.remote', 'origin');
    git(far.code, 'config', 'branch.main.merge', 'refs/heads/main');
    status = await call('gitStatus', vault.scopeId);
    assert.ok(status.remote);
    status = await call('gitSync', vault.scopeId, 'push', status.version);
    assert.equal(git(bare, 'log', '-1', '--format=%s', 'main'), 'First notes');
    assert.equal(status.ahead, 0);

    // Fetched and pulled: what was pushed elsewhere arrives in the files there.
    const elsewhere = path.join(far.base, 'elsewhere');
    git(far.base, 'clone', '-q', bare, elsewhere);
    const train = (rel: string) => path.join(rel, 'notes', 'train.md');
    await writeFile(
      train(elsewhere),
      '# Training\n\nThe run uses the zebrafinch-42 seed.\nTwo epochs.\n',
    );
    git(elsewhere, 'commit', '-qam', 'Two epochs');
    git(elsewhere, 'push', '-q', 'origin', 'main');
    status = await call('gitSync', vault.scopeId, 'fetch', status.version);
    assert.equal(status.behind, 1);
    status = await call('gitSync', vault.scopeId, 'pull', status.version);
    assert.equal(status.behind, 0);
    assert.match(await readFile(train(far.code), 'utf8'), /Two epochs/);

    // What is not committed is discarded there: a change is undone by the host's Git and
    // a new file goes to the trash of the person's account on the host (ADR 107).
    const pulled = await readFile(train(far.code), 'utf8');
    await writeFile(train(far.code), 'Not wanted\n');
    await writeFile(path.join(path.dirname(train(far.code)), 'unwanted.md'), 'New there\n');
    status = await call('gitStatus', vault.scopeId);
    status = await call('gitDiscard', vault.scopeId, 'notes/train.md', status.version);
    assert.equal(await readFile(train(far.code), 'utf8'), pulled);
    const farTrash = path.join(far.home, '.local', 'share', 'Trash', 'files');
    assert.equal(await readFile(path.join(farTrash, 'train.md'), 'utf8'), 'Not wanted\n');
    status = await call('gitDiscard', vault.scopeId, 'notes/unwanted.md', status.version);
    assert.ok(!status.changes.some((change) => change.path === 'notes/unwanted.md'));
    assert.ok((await readdir(farTrash)).includes('unwanted.md'));

    // Both sides change one line. A push is refused in words; merging stops at the
    // conflict, which is resolved, committed and pushed from the window.
    await writeFile(
      train(elsewhere),
      '# Training\n\nThe run uses the zebrafinch-42 seed.\nThree epochs.\n',
    );
    git(elsewhere, 'commit', '-qam', 'Three epochs');
    git(elsewhere, 'push', '-q', 'origin', 'main');
    const note = await remote.read(vault.scopeId, 'notes/train.md');
    await call('save', {
      ...note,
      text: '# Training\n\nThe run uses the zebrafinch-42 seed.\nFour epochs.\n',
    });
    // A file is staged from its diff, as the window shows it.
    const diff = await call<GitDiff>('gitDiff', vault.scopeId, 'notes/train.md', false);
    assert.match(diff.patch, /\+Four epochs/);
    status = await call('gitStage', vault.scopeId, 'notes/train.md', true, diff.version);
    status = await call('gitCommit', vault.scopeId, 'Four epochs', status.version);
    await assert.rejects(call('gitSync', vault.scopeId, 'push', status.version), /rejected/);
    status = await call('gitStatus', vault.scopeId);
    status = await call('gitSync', vault.scopeId, 'fetch', status.version);
    assert.equal(status.ahead, 1);
    assert.equal(status.behind, 1);
    await call('gitSync', vault.scopeId, 'merge', status.version).catch(() => undefined);
    status = await call('gitStatus', vault.scopeId);
    assert.equal(status.operation, 'merge');
    assert.deepEqual(
      status.changes.filter((change) => change.conflict).map((change) => change.path),
      ['notes/train.md'],
    );
    const conflict = await call<GitConflict>('gitConflict', vault.scopeId, 'notes/train.md');
    assert.match(conflict.ours ?? '', /Four epochs/);
    assert.match(conflict.theirs ?? '', /Three epochs/);
    status = await call(
      'gitResolve',
      vault.scopeId,
      'notes/train.md',
      '# Training\n\nThe run uses the zebrafinch-42 seed.\nThree or four epochs.\n',
      conflict.version,
    );
    status = await call('gitCommit', vault.scopeId, 'Merge the epochs', status.version);
    assert.equal(status.operation, 'none');
    status = await call('gitSync', vault.scopeId, 'push', status.version);
    assert.equal(git(bare, 'log', '-1', '--format=%s', 'main'), 'Merge the epochs');
    // The lines the person wrote went with the commits, as from a vault here.
    assert.notEqual(git(bare, 'for-each-ref', 'refs/notes/ai'), '');

    // A declaration pulled there is taken in, and this device's record follows.
    git(elsewhere, 'pull', '-q', '--no-rebase', 'origin', 'main');
    const declaration = path.join(elsewhere, '.irori', 'scope.json');
    const declared = JSON.parse(await readFile(declaration, 'utf8'));
    await writeFile(declaration, JSON.stringify({ ...declared, name: 'Code lab' }, null, 2) + '\n');
    git(elsewhere, 'commit', '-qam', 'Rename the vault');
    git(elsewhere, 'push', '-q', 'origin', 'main');
    status = await call('gitSync', vault.scopeId, 'fetch', status.version);
    status = await call('gitSync', vault.scopeId, 'pull', status.version);
    events.length = 0;
    assert.equal((await remote.reload(vault.scopeId)).name, 'Code lab');
    assert.ok(events.some((event) => event.type === 'vaults'));

    // A submodule is added there, by the host's rules for where one may come from.
    await assert.rejects(
      call('gitSubmoduleAdd', vault.scopeId, { url: bare, path: 'notes/lib' }),
      /GitHub/,
    );
  },
);

test('a vault is registered in one place only', posixOnly, async (t) => {
  const far = await farHost(t);
  const { remote, host, files } = await hub(t, far);
  // The same vault on this device: a copy of the folder, with the same identity.
  const first = await remote.register(host.id, far.code, 'Code', 'team');
  await remote.unregister(first.scopeId);
  const here = path.join(far.base, 'Code here');
  await cp(far.code, here, { recursive: true });
  const local = await files.register(here, 'Code', 'team');
  assert.equal(local.scopeId, first.scopeId);
  await assert.rejects(remote.register(host.id, far.code, 'Code', 'team'), /1 か所だけ/);
  assert.equal(remote.has(first.scopeId), false);
  // Nothing was left registered on the host by the refused attempt.
  assert.deepEqual(
    JSON.parse(await readFile(path.join(far.home, '.irori-host/data/spaces.json'), 'utf8')),
    [],
  );
  await files.unregister(local.scopeId);
  assert.equal((await remote.register(host.id, far.code, 'Code', 'team')).scopeId, first.scopeId);
});

test(
  'the irori agent finds, adds, creates and clones vaults on an SSH host with --host',
  posixOnly,
  async (t) => {
    const far = await farHost(t);
    // Git on the far side signs commits as a fixture and clones octo/kb from a folder.
    const seed = path.join(far.base, 'seed');
    const bare = path.join(far.base, 'kb.git');
    const global = path.join(far.base, 'gitconfig');
    await writeFile(
      global,
      `[user]\n\tname = Git fixture\n\temail = fixture@example.invalid\n[commit]\n\tgpgsign = false\n` +
        `[init]\n\tdefaultBranch = main\n[url "${bare}"]\n\tinsteadOf = https://github.com/octo/kb.git\n`,
    );
    const previous = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = global;
    t.after(() => {
      if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = previous;
    });
    const git = (cwd: string, ...args: string[]) =>
      spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout;
    await mkdir(seed);
    git(seed, 'init', '-q');
    await writeFile(path.join(seed, 'README.md'), '# KB\n');
    git(seed, 'add', '.');
    git(seed, 'commit', '-qm', 'seed');
    git(seed, 'checkout', '-q', '-b', 'drafts');
    await writeFile(path.join(seed, 'draft.md'), '# Draft\n');
    git(seed, 'add', '.');
    git(seed, 'commit', '-qm', 'draft');
    git(seed, 'checkout', '-q', 'main');
    git(far.base, 'clone', '-q', '--bare', seed, bare);

    const { remote, files, dataDir } = await hub(t, far);
    const workspaces = new WorkspaceService(files);
    workspaces.elsewhere = (scopeId) => remote.has(scopeId);
    const work = await workspaces.save('Work', []);
    const context = { workspaceId: work.id };
    const setup = new AgentSetup({
      files,
      git: {} as never,
      workspaces,
      cloud: { connections: async () => [] } as never,
      defaultParent: async () => path.join(dataDir, 'vaults'),
      remote,
    });

    // The hosts, and the folders of one, to find what to add.
    assert.match(await setup.run(['hosts'], far.base), /- box: box, offline; no vaults yet/);
    const listed = await setup.run(['hosts', 'box', 'projects'], far.base);
    assert.match(
      listed,
      new RegExp(
        `Folders in ${JSON.stringify(path.join(far.home, 'projects')).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
      ),
    );
    assert.match(listed, /^- Code$/m);
    await assert.rejects(
      setup.run(['hosts', 'nowhere'], far.base),
      /No SSH host is named "nowhere"/,
    );
    await assert.rejects(
      setup.run(['add', 'projects/Code', '--host', 'nowhere'], far.base),
      /SSH ホスト/,
    );

    // An existing folder there, from the host's home; adding it again only joins.
    const added = await setup.run(['add', '~/projects/Code', '--host', 'box'], far.base, context);
    assert.match(added, /^Registered the vault "Code" at ".*" on the SSH host "box"\./);
    assert.match(added, /Added it to this workspace/);
    const code = remote.list().find((vault) => vault.name === 'Code')!;
    assert.equal(code.root, far.code);
    assert.match(
      await setup.run(['add', far.code, '--host', 'box'], far.base, context),
      /^Already a vault "Code"[\s\S]*already in this workspace/,
    );

    // A new vault there: a Git repository on main with its first commit, in the host's home.
    const created = await setup.run(
      ['create', 'Lab', '--host', 'box', '--layers', 'schema,contents'],
      far.base,
      context,
    );
    assert.match(created, /^Registered the vault "Lab" at ".*" on the SSH host "box"\./);
    const lab = remote.list().find((vault) => vault.name === 'Lab')!;
    assert.equal(lab.root, path.join(far.home, 'Lab'));
    assert.deepEqual(lab.layers, ['contents']);
    assert.match(git(lab.root, 'log', '--format=%s'), /Lab/);
    assert.equal(git(lab.root, 'branch', '--show-current').trim(), 'main');
    await assert.rejects(
      setup.run(['create', 'Lab', '--host', 'box'], far.base, context),
      /already exists|同じ名前/,
    );

    // A clone there of the branch --branch names, into a folder under the home named by --parent.
    const cloned = await setup.run(
      [
        'clone',
        'octo/kb',
        '--host',
        'box',
        '--parent',
        'projects',
        '--name',
        'Team KB',
        '--branch',
        'drafts',
      ],
      far.base,
      context,
    );
    assert.match(
      cloned,
      /^Registered the vault "Team KB" at ".*" on the SSH host "box" \(GitHub octo\/kb\)\./,
    );
    const kb = remote.list().find((vault) => vault.name === 'Team KB')!;
    assert.equal(kb.root, path.join(far.home, 'projects', 'kb'));
    assert.equal(await readFile(path.join(kb.root, 'README.md'), 'utf8'), '# KB\n');
    assert.equal(await readFile(path.join(kb.root, 'draft.md'), 'utf8'), '# Draft\n');
    assert.equal(git(kb.root, 'branch', '--show-current').trim(), 'drafts');

    // All three are in the workspace, and the list and hosts name them with their host.
    assert.deepEqual((await workspaces.list())[0].scopeIds, [
      code.scopeId,
      lab.scopeId,
      kb.scopeId,
    ]);
    const list = await setup.run(['list'], far.base, context);
    assert.match(
      list,
      /Vaults on SSH hosts:\n- Code: folder ".*" on the SSH host "box", in this workspace/,
    );
    assert.match(list, /- Work: Code, Lab, Team KB/);
    assert.match(
      await setup.run(['hosts'], far.base),
      /- box: box, connected; vaults Code, Lab, Team KB/,
    );

    // A vault there is named in workspace and remove as one here is.
    assert.match(
      await setup.run(['workspace', 'Remote', 'Lab'], far.base, context),
      /Made the workspace "Remote" holds Lab|"Remote" holds Lab/,
    );
    await assert.rejects(setup.run(['remove', 'Lab', '--trash'], far.base), /Leave out --trash/);
    await assert.rejects(setup.run(['set', 'Lab', '--name', 'X'], far.base), /on an SSH host/);
    assert.match(
      await setup.run(['remove', 'Lab'], far.base, context),
      /^Took the vault "Lab" off this computer's list[\s\S]*on the SSH host "box" is as it was/,
    );
    assert.equal(remote.has(lab.scopeId), false);
    assert.ok(!(await workspaces.list()).some((item) => item.scopeIds.includes(lab.scopeId)));
    assert.equal(git(lab.root, 'branch', '--show-current').trim(), 'main');

    // Another host, added by its destination once.
    assert.match(
      await setup.run(['hosts', '--add', 'me@other', '--name', 'Other'], far.base),
      /^Added the SSH host "Other" for me@other\./,
    );
    assert.match(await setup.run(['hosts', '--add', 'me@other'], far.base), /already/);
    assert.deepEqual(
      remote.hosts().map((item) => item.name),
      ['box', 'Other'],
    );

    // A vault agent cannot make vaults, here or there.
    await assert.rejects(
      setup.run(['create', 'Other', '--host', 'box'], far.base, { vault: code.scopeId }),
      /irori agent's/,
    );
  },
);

// What `ssh` asks while it signs in, answered here (ADR 061, amended): the system's
// own `ssh` against a server of this test's that asks for a password and a
// verification code, as a host with two-step sign-in does. The commands of a login
// run in a shell of this machine with another home folder, as in `farHost`.
const haveSsh = spawnSync('ssh', ['-V']).status === 0;
const asksOnly = {
  skip:
    (process.platform === 'win32' && 'the stand-in for an SSH host is a POSIX shell') ||
    (!haveSsh && 'no ssh on this computer'),
  timeout: 120000,
};
async function asking(t: TestContext, asks: { prompt: string; answer: string }[]) {
  const { sshServer } = await import('./fixtures/ssh-server');
  const { SshAskpass } = await import('../src/host/ssh-askpass');
  const { sshLauncher } = await import('../src/host/remote-payload');
  const far = await farHost(t);
  const server = await sshServer({ asks, home: far.home });
  const dataDir = path.join(far.base, 'device');
  await mkdir(dataDir, { recursive: true });
  // This test's own configuration: the person's known hosts are neither read nor written.
  const config = path.join(far.base, 'ssh_config');
  await writeFile(
    config,
    `Host *\n  UserKnownHostsFile "${path.join(far.base, 'known_hosts')}"\n  GlobalKnownHostsFile /dev/null\n  StrictHostKeyChecking ask\n  IdentitiesOnly yes\n  IdentityFile /dev/null\n  PreferredAuthentications keyboard-interactive\n`,
  );
  const askpass = new SshAskpass({ dataDir, runtime: process.execPath });
  await askpass.init();
  const events: HostEvent[] = [];
  const hosts = (logins: boolean) =>
    new RemoteHosts({
      dataDir,
      launcher: (host, session) => sshLauncher(host, session, ['-F', config]),
      ...(logins && { logins: askpass }),
      payload: far.payload,
      language: () => 'en',
      localScopes: () => [],
      emit: (event) => events.push(event),
      ask: async () => true,
    });
  const remote = hosts(true);
  await remote.init();
  // In this order: a login still asking is ended by its hosts, before what it talks to goes.
  t.after(async () => {
    remote.close();
    await askpass.close();
    await server.close();
  });
  const host = await remote.saveHost({
    name: 'asks',
    destination: 'tester@127.0.0.1',
    port: server.port,
  });
  /** The next question `ssh` asks, once it shows. */
  const question = () => until(() => remote.hosts()[0].asking);
  return { far, server, remote, host, hosts, question, events };
}

test(
  "a host's key, a password and a verification code are asked here and answered once: one login",
  asksOnly,
  async (t) => {
    const { server, remote, host, question, far } = await asking(t, [
      { prompt: 'Password: ', answer: 'correct horse' },
      { prompt: 'Verification code: ', answer: '424242' },
    ]);
    const connecting = remote.connect(host.id);
    // A host never seen: ssh's own question, with the fingerprint, to say yes or no to.
    const key = await question();
    assert.equal(key.kind, 'confirm');
    assert.match(key.text, /fingerprint is:? SHA256:/);
    assert.match(key.text, /\(yes\/no\/\[fingerprint\]\)\?$/);
    assert.equal(remote.hosts()[0].state, 'connecting');
    remote.answer(host.id, key.id, 'yes');
    // A wrong password: ssh asks again in the same words, and the question says so.
    const first = await question();
    assert.deepEqual(
      [first.kind, first.text, first.again],
      ['secret', '(tester@127.0.0.1) Password:', undefined],
    );
    remote.answer(host.id, first.id, 'wrong');
    const second = await until(async () => {
      const next = remote.hosts()[0].asking;
      return next && next.id !== first.id && next;
    });
    assert.deepEqual([second.text, second.again], ['(tester@127.0.0.1) Password:', true]);
    remote.answer(host.id, second.id, 'correct horse');
    const code = await until(async () => {
      const next = remote.hosts()[0].asking;
      return next && next.id !== second.id && next;
    });
    assert.equal(code.text, '(tester@127.0.0.1) Verification code:');
    // An answer that is no longer waited for is refused, not kept for the next question.
    assert.throws(() => remote.answer(host.id, second.id, 'late'), /終わっています/);
    remote.answer(host.id, code.id, '424242');
    const connected = await connecting;
    assert.equal(connected.state, 'connected');
    assert.equal(connected.asking, undefined);
    assert.equal(connected.about?.home, far.home);
    // Everything was installed and started within the one login that asked.
    assert.equal(server.state.logins, 1);
    assert.equal(server.state.connections, 1);
    assert.deepEqual((await readdir(path.join(far.home, '.irori-host'))).sort(), [
      'bin',
      'data',
      'node',
    ]);
    assert.equal((await remote.folders(host.id, far.home)).path, far.home);
  },
);

test(
  'no answer ends the login, and nothing asks again until the person connects',
  asksOnly,
  async (t) => {
    const { server, remote, host, question, hosts } = await asking(t, [
      { prompt: 'Password: ', answer: 'correct horse' },
    ]);
    const { LoginCancelled } = await import('../src/host/remote-link');
    const connecting = remote.connect(host.id);
    connecting.catch(() => {});
    remote.answer(host.id, (await question()).id, 'yes');
    remote.answer(host.id, (await question()).id, null);
    await assert.rejects(connecting, LoginCancelled);
    assert.equal(remote.hosts()[0].state, 'error');
    assert.equal(remote.hosts()[0].asking, undefined);
    assert.equal(server.state.logins, 0);
    // What a window reads by itself is told why, and starts no login that would ask again.
    const seen = server.state.connections;
    await assert.rejects(remote.folders(host.id), LoginCancelled);
    assert.equal(server.state.connections, seen);
    // The person connecting is asked again; the host's key is known by now.
    const again = remote.connect(host.id);
    const password = await question();
    assert.equal(password.text, '(tester@127.0.0.1) Password:');
    remote.answer(host.id, password.id, 'correct horse');
    assert.equal((await again).state, 'connected');
    assert.equal(server.state.logins, 1);
    // Where nobody can be asked, a host that asks is not signed in to, and nothing waits.
    const silent = hosts(false);
    await silent.init();
    await assert.rejects(silent.connect(host.id), /Permission denied/);
    assert.equal(silent.hosts()[0].asking, undefined);
  },
);

// A real SSH host, when one is named: `IRORI_TEST_SSH=<destination> npm test` after
// `npm run build`. It must be a disposable Linux machine that `ssh <destination>`
// reaches without a prompt. The test leaves irori's own files (~/.irori-host) there
// and removes the one folder it makes.
const sshTarget = process.env.IRORI_TEST_SSH;

test(
  'the terminal of a vault on a host is ssh -t into its folder there, in the login shell',
  posixOnly,
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori terminal '));
    t.after(() => rm(base, { recursive: true, force: true }));
    // A folder a shell would misread: spaces, quotes, a dollar, a backslash, another script.
    const folder = path.join(base, `it's "a" $HOME \\ 研究`);
    await mkdir(folder);
    const args = sshTerminalArgs({ destination: 'box', port: 2222 }, folder);
    assert.deepEqual(args.slice(0, -2), [
      '-t',
      '-o',
      'ServerAliveInterval=15',
      '-o',
      'ServerAliveCountMax=4',
      '-p',
      '2222',
      '--',
    ]);
    assert.equal(args.at(-2), 'box');
    assert.equal(sshTerminalArgs({ destination: 'box' }, folder).includes('-p'), false);
    // sshd hands the command to the person's login shell, whichever it is; the shell
    // then started is theirs, as a login.
    const shell = path.join(base, 'their-shell');
    await writeFile(shell, '#!/bin/sh\nprintf "%s|%s" "$(pwd)" "$*"\n', { mode: 0o700 });
    let tried = 0;
    for (const login of ['sh', 'bash', 'zsh', 'fish', 'dash']) {
      const found = spawnSync('sh', ['-c', `command -v ${login}`], {
        encoding: 'utf8',
      }).stdout.trim();
      if (!found) continue;
      tried++;
      const ran = spawnSync(found, ['-c', args.at(-1)!], {
        encoding: 'utf8',
        env: { ...process.env, SHELL: shell },
      });
      assert.equal(ran.stdout, `${folder}|-l`, `${login}: ${ran.stderr}`);
    }
    assert.ok(tried > 0);
    // A folder that is gone is said so, and the terminal ends.
    const gone = spawnSync(
      'sh',
      ['-c', sshTerminalArgs({ destination: 'box' }, path.join(base, 'gone')).at(-1)!],
      {
        encoding: 'utf8',
        env: { ...process.env, SHELL: shell },
      },
    );
    assert.notEqual(gone.status, 0);
    assert.equal(gone.stdout, '');
  },
);

test(
  'over real ssh, the vault host is installed with the official Node, serves a vault and outlives the connection',
  {
    skip: !sshTarget && 'set IRORI_TEST_SSH to the ssh destination of a disposable Linux host',
    timeout: 900000,
  },
  async (t) => {
    const { execFileSync } = await import('node:child_process');
    const { randomUUID } = await import('node:crypto');
    const { sshLauncher, shippedPayload } = await import('../src/host/remote-payload');
    const far = (script: string) =>
      execFileSync('ssh', ['-T', '-o', 'BatchMode=yes', '--', sshTarget!, script], {
        encoding: 'utf8',
      });
    const base = await mkdtemp(path.join(tmpdir(), 'irori ssh '));
    const folder = `irori-ssh-test-${randomUUID().slice(0, 8)}`;
    const home = far('printf %s "$HOME"');
    far(`mkdir -p ~/${folder}/notes && printf '# Far\\n\\nlapwing-9\\n' > ~/${folder}/notes/a.md`);
    t.after(async () => {
      far(`rm -rf ~/${folder}`);
      await rm(base, { recursive: true, force: true });
    });
    const progress: string[] = [];
    const remote = new RemoteHosts({
      dataDir: path.join(base, 'device'),
      launcher: sshLauncher,
      payload: shippedPayload({
        dataDir: path.join(base, 'device'),
        bundle: path.resolve('dist-host/vault-host.cjs'),
        packaged: false,
      }),
      language: () => 'en',
      localScopes: () => [],
      emit: (event) => {
        if (event.type !== 'hosts') return;
        const detail = remote.hosts()[0]?.detail;
        if (detail && progress.at(-1) !== detail) progress.push(detail);
      },
      ask: async () => true,
    });
    await remote.init();
    const host = await remote.saveHost({ name: 'far', destination: sshTarget! });
    const connected = await remote.connect(host.id);
    assert.equal(connected.state, 'connected', progress.join(' | '));
    assert.equal(connected.about?.home, home);
    assert.equal(connected.about?.platform, 'linux');
    const vault = await remote.register(host.id, `${home}/${folder}`, 'Far', 'team');
    assert.match((await remote.read(vault.scopeId, 'notes/a.md')).text, /lapwing-9/);
    assert.equal((await remote.search(vault.scopeId, 'lapwing')).hits[0]?.path, 'notes/a.md');
    const conversation = randomUUID();
    const sent = await remote.send(
      vault.scopeId,
      'from here.txt',
      new TextEncoder().encode('hi\n'),
      conversation,
    );
    assert.equal(sent, `contents/work/.irori-sessions/${conversation}/incoming/from here.txt`);
    assert.equal(far(`cat ~/${folder}/'${sent}'`), 'hi\n');
    // The connection ends; the vault host does not, and the next connection finds it.
    const pid = far('cat ~/.irori-host/data/host.pid').trim();
    remote.close();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(far(`kill -0 ${pid} && echo alive`).trim(), 'alive');
    const again = new RemoteHosts({
      dataDir: path.join(base, 'device'),
      launcher: sshLauncher,
      payload: shippedPayload({
        dataDir: path.join(base, 'device'),
        bundle: path.resolve('dist-host/vault-host.cjs'),
        packaged: false,
      }),
      language: () => 'en',
      localScopes: () => [],
      emit: () => {},
      ask: async () => true,
    });
    await again.init();
    t.after(() => again.close());
    assert.equal((await again.connect(host.id)).state, 'connected');
    assert.equal(far('cat ~/.irori-host/data/host.pid').trim(), pid);
    assert.match((await again.read(vault.scopeId, 'notes/a.md')).text, /lapwing-9/);
    await again.unregister(vault.scopeId);
    console.log(`  steps shown while connecting: ${progress.join(' | ')}`);
  },
);
