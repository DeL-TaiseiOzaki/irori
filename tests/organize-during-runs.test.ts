// What moves or deletes a vault's files waits for the vault's agent, here for a vault on an
// SSH host (tests/fixtures/remote-hosts.ts stands this machine in for the host), and for a
// folder being connected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CloudConnection, Document, Entry, Space } from '../src/domain/types';
import type { TrashedNote } from '../src/domain/note-operations';
import { createVaultHost } from '../src/remote/host';
import { farHost, hub, farHostOnly, posixOnly, until } from './fixtures/remote-hosts';

test(
  "moving, renaming and deleting wait while the vault's agent runs; adding, saving and restoring go on (protocol fixture)",
  farHostOnly,
  async (t) => {
    const far = await farHost(t);
    const { remote, host, events } = await hub(t, far);
    // A vault whose own files are Contents beside its Knowledge folder has all three layers.
    const write = async (rel: string, text: string) => {
      const file = path.join(far.code, rel);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, text);
    };
    await write(
      '.irori/scope.json',
      JSON.stringify({
        schemaVersion: 1,
        scopeId: randomUUID(),
        name: 'Code',
        contents: ['contents'],
        rootLayer: 'contents',
      }),
    );
    for (const layer of ['Knowledge_Base', 'src', '.agents'])
      for (const name of ['move.txt', 'delete.txt']) await write(`${layer}/${name}`, `${layer}\n`);
    await write('Knowledge_Base/move.md', '# Move\n');
    await write('Knowledge_Base/delete.md', '# Delete\n');
    await write('Knowledge_Base/back.md', '# Back\n');
    const { scopeId } = await remote.register(host.id, far.code, 'Code', 'team');
    const other = path.join(far.home, 'projects', 'Other');
    await mkdir(path.join(other, 'Knowledge_Base'), { recursive: true });
    await writeFile(path.join(other, 'Knowledge_Base', 'guest.txt'), 'guest\n');
    const second = await remote.register(host.id, other, 'Other', 'team');

    const call = <T>(method: Parameters<typeof remote.forward>[1], ...args: unknown[]) =>
      remote.forward<T>(scopeId, method, args);
    const ref = async (rel: string) => {
      const { hash } = await remote.read(scopeId, rel);
      return { scopeId, path: rel, hash };
    };
    const [moved, deleted] = [
      await ref('Knowledge_Base/move.md'),
      await ref('Knowledge_Base/delete.md'),
    ];
    await call('trashNote', await ref('Knowledge_Base/back.md'));
    const [trashed] = await call<TrashedNote[]>('trashedNotes', scopeId);
    const changes: [what: string, change: () => Promise<unknown>][] = [
      ...['Knowledge_Base', 'src', '.agents'].flatMap((layer): typeof changes => [
        [
          `a rename in ${layer}`,
          () => call('moveEntry', scopeId, `${layer}/move.txt`, `${layer}/moved.txt`),
        ],
        [`a deletion in ${layer}`, () => call('trashEntry', scopeId, `${layer}/delete.txt`)],
      ]),
      [
        "a note's move from its title",
        () => call('moveNote', moved, 'Knowledge_Base/moved.md', true),
      ],
      ["a note's deletion", () => call('trashNote', deleted)],
      [
        'a move into the vault from another',
        () =>
          remote.forward(second.scopeId, 'moveToVault', [
            second.scopeId,
            'Knowledge_Base/guest.txt',
            scopeId,
            'Knowledge_Base',
          ]),
      ],
    ];

    const runId = await remote.agent<string>('start', [
      { scopeId, agent: 'antigravity', prompt: 'run: touch running; exec sleep 32' },
    ]);
    const running = () => readFile(path.join(far.code, 'running')).catch(() => undefined);
    await until(running);
    for (const [what, change] of changes)
      await assert.rejects(change(), /Wait for runs|実行と接続の準備が終わってから/, what);
    // What only adds goes on, a deleted note's return too, and so does a save.
    const added = await call<Entry>('createEntry', scopeId, 'Knowledge_Base', {
      kind: 'file',
      name: 'added.txt',
    });
    assert.equal(added.path, 'Knowledge_Base/added.txt');
    await call('restoreNote', scopeId, trashed.id);
    assert.equal(await readFile(path.join(far.code, 'Knowledge_Base/back.md'), 'utf8'), '# Back\n');
    await call('save', { ...(await remote.read(scopeId, moved.path)), text: '# Move\n\nSaved.\n' });
    // The run went on through all of it.
    const ended = () =>
      events.some(
        (event) =>
          event.type === 'agent' && event.event.runId === runId && event.event.type === 'done',
      );
    assert.equal(ended(), false);

    const conversationId = events.flatMap((event) =>
      event.type === 'agent' && event.event.runId === runId ? [event.event.conversationId] : [],
    )[0];
    await remote.agent('cancel', [scopeId, conversationId]);
    await until(ended);
    moved.hash = (await ref(moved.path)).hash;
    for (const [what, change] of changes) await assert.doesNotReject(change(), what);
    for (const layer of ['Knowledge_Base', 'src', '.agents'])
      assert.equal(await readFile(path.join(far.code, layer, 'moved.txt'), 'utf8'), `${layer}\n`);
    assert.match(await readFile(path.join(far.code, 'Knowledge_Base/moved.md'), 'utf8'), /Saved/);
    assert.equal(
      await readFile(path.join(far.code, 'Knowledge_Base/guest.txt'), 'utf8'),
      'guest\n',
    );
  },
);

test(
  'nothing of a vault is moved, renamed, deleted or restored while a folder is being connected there',
  posixOnly,
  async (t) => {
    const base = await mkdtemp(path.join(tmpdir(), 'irori organize connecting '));
    // The host by itself, in this process and with no login: these guards are its own.
    const host = await createVaultHost({
      dataDir: path.join(base, 'host'),
      emit: () => {},
      ask: async () => false,
    });
    t.after(async () => {
      await host.close();
      await rm(base, { recursive: true, force: true, maxRetries: 5 });
    });
    const call = <T>(method: string, ...args: unknown[]) => host.call(method, args) as Promise<T>;
    const vault = async (name: string, files: string[]) => {
      for (const file of files) {
        await mkdir(path.dirname(path.join(base, name, file)), { recursive: true });
        await writeFile(path.join(base, name, file), '# Page\n');
      }
      return (await call<Space>('registerVault', path.join(base, name), name, null, null)).scopeId;
    };
    const kept = 'Knowledge_Base/kept.md';
    const id = await vault('KB', [kept, 'Knowledge_Base/gone.md', '.agents/skills/draft/SKILL.md']);
    const other = await vault('Other', ['Knowledge_Base/guest.md']);
    const papers = path.join(base, 'papers');
    await mkdir(papers);
    await call('trashNote', await call<Document>('read', id, 'Knowledge_Base/gone.md'));
    const [deleted] = await call<TrashedNote[]>('trashedNotes', id);
    const note = await call<Document>('read', id, kept);
    const names = async () =>
      (
        await Promise.all(
          ['KB', 'Other'].map((name) => readdir(path.join(base, name), { recursive: true })),
        )
      )
        .flat()
        .filter((name) => name.endsWith('.md'))
        .sort();
    const before = await names();

    const cases: [says: string, method: string, ...args: unknown[]][] = [
      ['a rename in Knowledge', 'moveEntry', id, kept, 'Knowledge_Base/renamed.md'],
      ['a rename in the Schema', 'moveEntry', id, '.agents/skills/draft', '.agents/skills/final'],
      ["a layer's folder", 'saveVaultSettings', id, { folders: { contents: 'materials' } }],
      ["a note's move from its title", 'moveNote', note, 'Knowledge_Base/moved.md', true],
      ['a move into another vault', 'moveToVault', id, kept, other, 'Knowledge_Base'],
      [
        'a move from another vault',
        'moveToVault',
        other,
        'Knowledge_Base/guest.md',
        id,
        'Knowledge_Base',
      ],
      ['a deletion in Knowledge', 'trashEntry', id, kept],
      ['a deletion in the Schema', 'trashEntry', id, '.agents/skills/draft'],
      ["a note's deletion", 'trashNote', note],
      ['a restored note', 'restoreNote', id, deleted.id],
    ];
    // Asked in the turn that starts the connection, so it is being set up for all of them.
    const connecting = call<CloudConnection>('addLocalFolder', {
      scopeId: id,
      path: papers,
      contentsRoot: 'contents',
      name: 'papers',
    });
    const asked = await Promise.allSettled(
      cases.map(([, method, ...args]) => call(method, ...args)),
    );
    await connecting;
    for (const [at, [says]] of cases.entries()) {
      const result = asked[at];
      assert.match(
        result.status === 'rejected' ? String(result.reason) : 'done',
        /接続の準備が終わってから/,
        says,
      );
    }
    assert.deepEqual(await names(), before);
    // Connected, the folder holds them no more, and the note is still there to be restored.
    await call('restoreNote', id, deleted.id);
    await call('moveEntry', id, kept, 'Knowledge_Base/renamed.md');
    assert.deepEqual((await readdir(path.join(base, 'KB', 'Knowledge_Base'))).sort(), [
      'gone.md',
      'renamed.md',
    ]);
  },
);
