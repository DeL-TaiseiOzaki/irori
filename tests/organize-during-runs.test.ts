// What moves or deletes a vault's files waits for the vault's agent, here for a vault on an
// SSH host (tests/fixtures/remote-hosts.ts stands this machine in for the host).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Entry } from '../src/domain/types';
import { farHost, hub, posixOnly, until } from './fixtures/remote-hosts';

test(
  "moving, renaming and deleting wait while the vault's agent runs, and adding and saving go on (protocol fixture)",
  posixOnly,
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
    // What only adds goes on, and so does a save.
    const added = await call<Entry>('createEntry', scopeId, 'Knowledge_Base', {
      kind: 'file',
      name: 'added.txt',
    });
    assert.equal(added.path, 'Knowledge_Base/added.txt');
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
