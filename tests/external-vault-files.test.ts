import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ExternalAccessService } from '../src/host/external-access';
import { externalVaultFiles } from '../src/host/external-vault-files';
import { FileService, draftFile, hash } from '../src/host/files';
import { SearchService } from '../src/host/search';
import { CloudService } from '../src/cloud/service';
import type { Space } from '../src/domain/types';
import type {
  ExternalConnectionInput,
  ExternalDesktopConnectionFile,
} from '../src/domain/external-access';

async function fixture(t: TestContext) {
  const work = path.resolve(
    process.env.IRORI_TEST_WORK_ROOT ?? 'contents/work/external-vault-files',
  );
  await mkdir(work, { recursive: true });
  const root = await mkdtemp(path.join(work, 'files-'));
  const files = new FileService(path.join(root, 'device'));
  await files.init();
  const vaults: Space[] = [];
  for (const name of ['Research', 'Container', 'Private']) {
    const directory = path.join(root, name);
    await mkdir(path.join(directory, 'Knowledge_Base'), { recursive: true });
    const vault = await files.register(
      directory,
      name,
      'personal',
      name === 'Container' ? ['contents'] : undefined,
    );
    await writeFile(path.join(directory, 'AGENTS.md'), '# Visible schema marker\n');
    await writeFile(path.join(directory, 'Knowledge_Base/Plan.md'), `# ${name} needle\n`);
    await writeFile(path.join(directory, '.env'), 'private hidden marker');
    vaults.push(vault);
  }
  const workspaceId = randomUUID();
  let scopeIds = vaults.map((vault) => vault.scopeId);
  let catalogObserver: (() => void) | undefined;
  const search = new SearchService(files);
  const storage = externalVaultFiles({ files, search });
  const service = new ExternalAccessService(
    files.dataDir,
    {
      catalog: async () => {
        catalogObserver?.();
        return {
          workspaces: [{ id: workspaceId, name: 'Second brains', scopeIds }],
          vaults: files.list().map(({ scopeId, name }) => ({ scopeId, name })),
        };
      },
      files: storage,
      start: async () => {
        throw Error('A file operation must not start a provider.');
      },
      cancel: async () => {},
    },
    { connectionsDir: path.join(root, 'clients') },
  );
  await service.init();
  t.after(async () => {
    await service.close();
    await rm(root, { recursive: true, force: true });
  });
  let count = 0;
  const create = async (fileAccess?: ExternalConnectionInput['fileAccess']) => {
    const connection = await service.createConnection({
      name: `fixture-${++count}`,
      label: 'Personal storage fixture',
      workspaceId,
      scopeIds: vaults.slice(0, 2).map((vault) => vault.scopeId),
      agent: 'codex',
      access: 'default',
      allowJobs: false,
      ...(fileAccess === undefined ? {} : { fileAccess }),
    });
    const descriptor = JSON.parse(
      await readFile(connection.connectionPath, 'utf8'),
    ) as ExternalDesktopConnectionFile;
    return { connection, descriptor };
  };
  const call = async (descriptor: ExternalDesktopConnectionFile, route: string, body?: unknown) => {
    const response = await fetch(descriptor.address + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        authorization: `Bearer ${descriptor.token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as any };
  };
  return {
    root,
    files,
    vaults,
    service,
    storage,
    search,
    create,
    call,
    observeCatalog: (observer?: () => void) => {
      catalogObserver = observer;
    },
    removeFromWorkspace: (id: string) => {
      scopeIds = scopeIds.filter((scopeId) => scopeId !== id);
    },
  };
}

test(
  'the window and independent external searches do not supersede one another',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    const { descriptor } = await f.create('read');
    const scopeId = f.vaults[0].scopeId;
    const entered = [deferred(), deferred(), deferred()];
    const release = deferred();
    const entries = f.files.entries.bind(f.files);
    let waiting = 0;
    f.files.entries = async (id, relative) => {
      if (id === scopeId && relative === '' && waiting < entered.length) {
        entered[waiting++].resolve();
        await release.promise;
      }
      return entries(id, relative);
    };
    let first: ReturnType<typeof f.call> | undefined;
    let second: ReturnType<typeof f.call> | undefined;
    const windowSearch = f.search.search(scopeId, 'needle');
    // Keep an immediately attached handler even when broken generation sharing
    // cancels the window before the HTTP searches have both reached their gates.
    void windowSearch.catch(() => {});
    try {
      await entered[0].promise;
      first = f.call(descriptor, '/v1/files/search', { scopeId, query: 'Research' });
      await entered[1].promise;
      second = f.call(descriptor, '/v1/files/search', { scopeId, query: '#' });
      await entered[2].promise;
      release.resolve();
      const [ui, one, two] = await Promise.all([windowSearch, first, second]);
      assert.equal(ui.query, 'needle');
      assert.equal(ui.hits.length, 1);
      assert.equal(one.status, 200);
      assert.equal(one.body.search.query, 'Research');
      assert.equal(one.body.search.hits.length, 1);
      assert.equal(two.status, 200);
      assert.equal(two.body.search.query, '#');
      assert.equal(two.body.search.hits.length, 1);
    } finally {
      release.resolve();
      f.files.entries = entries;
      await Promise.allSettled(
        [windowSearch, first, second].filter((value) => value !== undefined),
      );
    }
  },
);

test('storage grants discover layers without silently expanding old metadata-only connections', async (t) => {
  const f = await fixture(t);
  const { descriptor } = await f.create();
  const info = await f.call(descriptor, '/v1/info');
  assert.equal(info.body.info.connection.fileAccess, 'none');
  assert.ok(info.body.info.capabilities.includes('files.write'));
  assert.deepEqual(
    info.body.info.vaults,
    f.vaults.slice(0, 2).map(({ scopeId, name }) => ({ scopeId, name })),
  );
  const detailed = await f.call(descriptor, '/v1/vaults');
  assert.equal(detailed.status, 200);
  assert.equal(detailed.body.vaults.length, 2);
  assert.deepEqual(detailed.body.vaults[0].layers, ['Knowledge_Base', 'contents']);
  assert.equal(detailed.body.vaults[0].knowledgeRoot, 'Knowledge_Base');
  assert.deepEqual(detailed.body.vaults[1].layers, ['contents']);
  assert.deepEqual(detailed.body.vaults[1].contentRoots, ['.', 'contents']);
  assert.equal('knowledgeRoot' in detailed.body.vaults[1], false);
  assert.equal(JSON.stringify(detailed).includes(f.root), false);
  assert.equal(
    (
      await f.call(descriptor, '/v1/files/read', {
        scopeId: f.vaults[0].scopeId,
        path: 'Knowledge_Base/Plan.md',
      })
    ).status,
    403,
  );

  // Old records have no fileAccess field. Recovery continues to deny file operations.
  await f.service.close();
  await f.service.init();
  const refreshed = JSON.parse(await readFile(f.service.connections()[0].connectionPath, 'utf8'));
  assert.equal((await f.call(refreshed, '/v1/info')).body.info.connection.fileAccess, 'none');
  assert.equal(
    (await f.call(refreshed, '/v1/files/list', { scopeId: f.vaults[0].scopeId })).status,
    403,
  );
});

test('file reads are scoped saved text; listing is bounded and search accurately names the Knowledge layer', async (t) => {
  const f = await fixture(t);
  const { descriptor } = await f.create('read');
  const scopeId = f.vaults[0].scopeId;
  const target = { scopeId, path: 'Knowledge_Base/Plan.md' };
  const doc = await f.files.read(scopeId, target.path);
  await f.files.draft({ ...doc, text: 'unsaved-person-only marker' });
  const read = await f.call(descriptor, '/v1/files/read', target);
  assert.equal(read.status, 200);
  assert.equal(read.body.document.text, doc.text);
  assert.equal(read.body.document.hasDraft, true);
  assert.equal(read.body.document.readOnly, true);
  assert.equal(JSON.stringify(read).includes('unsaved-person-only'), false);
  const listed = await f.call(descriptor, '/v1/files/list', { scopeId, limit: 1 });
  assert.equal(listed.body.entries.length, 1);
  assert.equal(listed.body.nextOffset, 1);
  const page = await f.call(descriptor, '/v1/files/list', { scopeId, limit: 1, offset: 1 });
  assert.notEqual(page.body.entries[0].path, listed.body.entries[0].path);
  const all = await f.call(descriptor, '/v1/files/list', { scopeId });
  assert.ok(
    all.body.entries.every(
      (entry: { path: string; writable: boolean }) =>
        !entry.path.startsWith('.') && !entry.writable,
    ),
  );
  const schema = await f.call(descriptor, '/v1/files/read', { scopeId, path: 'AGENTS.md' });
  assert.equal(schema.body.document.layer, 'schema');
  assert.equal(schema.body.document.readOnly, true);
  const searched = await f.call(descriptor, '/v1/files/search', { scopeId, query: 'needle' });
  assert.equal(searched.body.search.layer, 'Knowledge_Base');
  assert.equal(searched.body.search.hits[0].path, target.path);
  const empty = await f.call(descriptor, '/v1/files/search', {
    scopeId: f.vaults[1].scopeId,
    query: 'needle',
  });
  assert.deepEqual(empty.body.search.hits, []);
  assert.equal(empty.body.search.incomplete, false);
  const contents = await f.call(descriptor, '/v1/files/read', {
    scopeId: f.vaults[1].scopeId,
    path: target.path,
  });
  assert.equal(contents.body.document.layer, 'contents');
  assert.equal(contents.body.document.readOnly, true);
  assert.equal(
    (
      await f.call(descriptor, '/v1/files/read', {
        scopeId: f.vaults[2].scopeId,
        path: target.path,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await f.call(descriptor, '/v1/files/write', {
        ...target,
        text: 'denied',
        expectedHash: doc.hash,
      })
    ).status,
    403,
  );
  f.removeFromWorkspace(scopeId);
  assert.equal((await f.call(descriptor, '/v1/files/read', target)).status, 403);
});

test('a search cut off at the limit the tool gave says it is incomplete, and a whole one does not', async (t) => {
  const f = await fixture(t);
  const { descriptor } = await f.create('read');
  const scopeId = f.vaults[0].scopeId;
  // Three lines in all, in two notes: one of them in the fixture's own.
  await writeFile(path.join(f.vaults[0].root, 'Knowledge_Base/More.md'), 'needle\nneedle again\n');
  for (const [limit, hits, incomplete] of [
    [1, 1, true],
    [2, 2, true],
    [3, 3, false],
    [4, 3, false],
    [undefined, 3, false],
  ]) {
    const { status, body } = await f.call(descriptor, '/v1/files/search', {
      scopeId,
      query: 'needle',
      limit,
    });
    assert.equal(status, 200);
    assert.deepEqual(
      [body.search.hits.length, body.search.incomplete],
      [hits, incomplete],
      `${limit}`,
    );
  }
});

test('Knowledge writes compare saved versions, preserve unsaved drafts and create exclusively', async (t) => {
  const f = await fixture(t);
  const { descriptor } = await f.create('read-write');
  const target = { scopeId: f.vaults[0].scopeId, path: 'Knowledge_Base/Plan.md' };
  const doc = await f.files.read(target.scopeId, target.path);
  const wrong = await f.call(descriptor, '/v1/files/write', {
    ...target,
    text: 'wrong',
    expectedHash: '0'.repeat(64),
  });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.body.error.code, 'CONFLICT');
  assert.equal((await f.files.read(target.scopeId, target.path)).draft, undefined);
  await f.files.draft({ ...doc, text: '' });
  const draftBefore = await readFile(
    draftFile(f.files.dataDir, target.scopeId, target.path),
    'utf8',
  );
  const refused = await f.call(descriptor, '/v1/files/write', {
    ...target,
    text: 'external update',
    expectedHash: doc.hash,
  });
  assert.equal(refused.body.error.code, 'DRAFT_CONFLICT');
  assert.equal(
    await readFile(draftFile(f.files.dataDir, target.scopeId, target.path), 'utf8'),
    draftBefore,
  );
  assert.equal((await f.files.read(target.scopeId, target.path)).text, doc.text);
  await rm(draftFile(f.files.dataDir, target.scopeId, target.path));
  const writes = await Promise.all(
    ['first update', 'second update'].map((text) =>
      f.call(descriptor, '/v1/files/write', { ...target, text, expectedHash: doc.hash }),
    ),
  );
  assert.deepEqual(writes.map((result) => result.status).sort(), [200, 409]);
  const updated = writes.find((result) => result.status === 200)!.body.document;
  assert.equal(updated.hash, hash(updated.text));
  assert.equal(updated.readOnly, false);
  const create = {
    scopeId: target.scopeId,
    path: 'Knowledge_Base/new/note.md',
    text: '新しいノート\n',
    expectedHash: null,
  };
  assert.equal((await f.call(descriptor, '/v1/files/write', create)).status, 200);
  assert.equal((await f.call(descriptor, '/v1/files/write', create)).body.error.code, 'CONFLICT');
  assert.equal(
    (await f.call(descriptor, '/v1/files/write', { ...create, path: 'AGENTS.md' })).status,
    403,
  );
  assert.equal(
    (await f.call(descriptor, '/v1/files/write', { ...create, scopeId: f.vaults[1].scopeId }))
      .status,
    403,
  );
  await f.service.revokeConnection(f.service.connections()[0].id);
  assert.equal((await f.call(descriptor, '/v1/files/read', target)).status, 401);
});

test('a tool that may write writes Markdown notes only, whatever else Knowledge holds', async (t) => {
  const f = await fixture(t);
  const { descriptor } = await f.create('read-write');
  const { scopeId, root } = f.vaults[0];
  const write = (file: string, expectedHash: string | null) =>
    f.call(descriptor, '/v1/files/write', { scopeId, path: file, text: 'new', expectedHash });
  for (const name of ['settings.json', 'run.sh', 'Plan.md.txt', 'page.html', 'no-extension']) {
    const file = `Knowledge_Base/${name}`;
    const made = await write(file, null);
    assert.deepEqual([made.status, made.body.error?.code], [403, 'FORBIDDEN'], `a new ${name}`);
    await assert.rejects(readFile(path.join(root, file)), { code: 'ENOENT' }, name);
    // Nor over one that is there, with the version the tool read.
    await writeFile(path.join(root, file), 'as it was');
    const replaced = await write(file, hash('as it was'));
    assert.deepEqual([replaced.status, replaced.body.error?.code], [403, 'FORBIDDEN'], name);
    assert.equal(await readFile(path.join(root, file), 'utf8'), 'as it was', name);
  }
});

test('file access refuses hidden paths, aliases, invalid input and unbounded or binary text', async (t) => {
  const f = await fixture(t);
  const { descriptor } = await f.create('read-write');
  const scopeId = f.vaults[0].scopeId;
  for (const value of [
    '.env',
    '.irori/scope.json',
    '../Private/AGENTS.md',
    'Knowledge_Base/../.env',
    'node_modules/a.md',
    '/absolute.md',
    'C:/secret.md',
  ]) {
    const reply = await f.call(descriptor, '/v1/files/read', { scopeId, path: value });
    assert.equal(reply.status, 400, value);
    assert.equal(JSON.stringify(reply).includes(f.root), false);
  }
  if (process.platform !== 'win32') {
    await symlink('.env', path.join(f.vaults[0].root, 'alias.txt'));
    await symlink(f.vaults[2].root, path.join(f.vaults[0].root, 'alias-directory'));
    assert.equal(
      (await f.call(descriptor, '/v1/files/read', { scopeId, path: 'alias.txt' })).status,
      403,
    );
    assert.equal(
      (await f.call(descriptor, '/v1/files/list', { scopeId, path: 'alias-directory' })).status,
      403,
    );
  }
  await writeFile(path.join(f.vaults[0].root, 'large.txt'), 'a'.repeat(128 * 1024 + 1));
  await writeFile(path.join(f.vaults[0].root, 'binary.txt'), Buffer.from([255, 0, 12]));
  assert.equal(
    (await f.call(descriptor, '/v1/files/read', { scopeId, path: 'large.txt' })).body.error.code,
    'FILE_TOO_LARGE',
  );
  assert.equal(
    (await f.call(descriptor, '/v1/files/read', { scopeId, path: 'binary.txt' })).body.error.code,
    'UNSUPPORTED_FILE',
  );
  assert.equal(
    (await f.call(descriptor, '/v1/files/read', { scopeId, path: 'view.pdf' })).body.error.code,
    'UNSUPPORTED_FILE',
  );
  assert.equal((await f.call(descriptor, '/v1/files/list', { scopeId, limit: 201 })).status, 400);
  assert.equal(
    (await f.call(descriptor, '/v1/files/read', { scopeId, path: 'AGENTS.md', arbitrary: true }))
      .status,
    400,
  );
  assert.equal(
    (
      await f.call(descriptor, '/v1/files/write', {
        scopeId,
        path: 'Knowledge_Base/too-large.md',
        text: '界'.repeat(50000),
        expectedHash: null,
      })
    ).body.error.code,
    'FILE_TOO_LARGE',
  );
});

test('a serialized write rechecks authorization after it has been admitted', async (t) => {
  const f = await fixture(t);
  const target = { scopeId: f.vaults[0].scopeId, path: 'Knowledge_Base/Plan.md' };
  const doc = await f.files.read(target.scopeId, target.path);
  let checks = 0;
  await assert.rejects(
    f.files.writeExternalNote(
      target.scopeId,
      target.path,
      'must not commit',
      doc.hash,
      async () => {
        if (++checks > 1) throw Error('Revoked after preparation');
      },
    ),
    /Revoked after preparation/,
  );
  assert.equal((await f.files.read(target.scopeId, target.path)).text, doc.text);
  assert.equal((await f.files.read(target.scopeId, target.path)).draft, undefined);
});

test("a tool's write is refused, and changes nothing, while the vault waits for something else", async (t) => {
  const f = await fixture(t);
  const { scopeId, root } = f.vaults[0];
  const knowledge = path.join(root, 'Knowledge_Base');
  const doc = await f.files.read(scopeId, 'Knowledge_Base/Plan.md');
  // The unsaved text the person has in another note stays theirs too.
  await f.files.draft({ scopeId, path: 'Knowledge_Base/Draft.md', text: 'unsaved', hash: '' });
  const draft = draftFile(f.files.dataDir, scopeId, 'Knowledge_Base/Draft.md');
  const asked: string[] = [];
  let holding = true;
  // What the desktop hands in: a change waits for Git, a connection change and a routine.
  const storage = externalVaultFiles({
    files: f.files,
    search: f.search,
    change: async (id, operation) => {
      asked.push(id);
      if (holding) throw Error('Git 操作の完了後に保存・登録してください。');
      return operation();
    },
  });
  const plan = { scopeId, path: doc.path, text: 'replaced', expectedHash: doc.hash };
  const inputs = [plan, { ...plan, path: 'Knowledge_Base/new/note.md', expectedHash: null }];
  for (const input of inputs)
    await assert.rejects(
      storage.write(input, async () => {}),
      { name: 'ExternalAccessError' },
      input.path,
    );
  assert.deepEqual(asked, [scopeId, scopeId]);
  assert.deepEqual(await readdir(knowledge), ['Plan.md']);
  assert.equal(await readFile(path.join(knowledge, 'Plan.md'), 'utf8'), doc.text);
  assert.match(await readFile(draft, 'utf8'), /unsaved/);
  // Once nothing holds it, the same writes go through.
  holding = false;
  for (const input of inputs)
    assert.equal((await storage.write(input, async () => {})).text, 'replaced', input.path);
});

test(
  "a tool's write follows no link: not through a linked folder, nor over a linked note",
  { skip: process.platform === 'win32' && 'needs symbolic links' },
  async (t) => {
    const f = await fixture(t);
    const { descriptor } = await f.create('read-write');
    const { scopeId, root } = f.vaults[0];
    const knowledge = path.join(root, 'Knowledge_Base');
    // A folder outside every vault, and one of the vault itself, each reached by a link.
    const outside = path.join(f.root, 'Outside');
    const inside = path.join(knowledge, 'inside');
    const text = '# Linked note\n';
    for (const folder of [outside, inside]) {
      await mkdir(folder);
      await writeFile(path.join(folder, 'note.md'), text);
    }
    await symlink(outside, path.join(knowledge, 'out'));
    await symlink(inside, path.join(knowledge, 'in'));
    await symlink(path.join(outside, 'note.md'), path.join(knowledge, 'out.md'));
    await symlink(path.join(inside, 'note.md'), path.join(knowledge, 'in.md'));
    // A link to a note that is not there: a new note would be made at its end.
    await symlink(path.join(outside, 'made.md'), path.join(knowledge, 'made.md'));
    for (const [note, expectedHash] of [
      ['out/note.md', hash(text)],
      ['in/note.md', hash(text)],
      ['out.md', hash(text)],
      ['in.md', hash(text)],
      ['out/new.md', null],
      ['in/new.md', null],
      ['out/deep/new.md', null],
      ['made.md', null],
    ] as const) {
      const reply = await f.call(descriptor, '/v1/files/write', {
        scopeId,
        path: `Knowledge_Base/${note}`,
        text: 'written through a link',
        expectedHash,
      });
      assert.ok([403, 409].includes(reply.status), `${note}: ${reply.status}`);
    }
    for (const folder of [outside, inside]) {
      assert.deepEqual(await readdir(folder), ['note.md'], folder);
      assert.equal(await readFile(path.join(folder, 'note.md'), 'utf8'), text, folder);
    }
  },
);

test('verified connected Contents are readable while disconnected and aliased targets stay unavailable', async (t) => {
  const f = await fixture(t);
  const cloud = new CloudService(f.files);
  f.files.cloud = cloud;
  t.after(() => cloud.close());
  const target = path.join(f.root, 'Synced folder');
  await mkdir(target);
  await writeFile(path.join(target, 'note.md'), '# Connected storage needle\n');
  const scopeId = f.vaults[0].scopeId;
  const connection = await cloud.addLocal({
    scopeId,
    contentsRoot: 'contents',
    name: 'Synced',
    path: target,
    access: 'read-write',
  });
  await cloud.connect(scopeId, connection.mountId);
  const { descriptor } = await f.create('read-write');
  const listed = await f.call(descriptor, '/v1/files/list', { scopeId, path: 'contents' });
  assert.equal(listed.status, 200);
  assert.equal(listed.body.entries[0].path, 'contents/Synced');
  const read = await f.call(descriptor, '/v1/files/read', {
    scopeId,
    path: 'contents/Synced/note.md',
  });
  assert.equal(read.status, 200);
  assert.equal(read.body.document.text, '# Connected storage needle\n');
  assert.equal(read.body.document.layer, 'contents');
  assert.equal(read.body.document.readOnly, true);
  assert.equal(JSON.stringify(read).includes(target), false);
  assert.equal(
    (
      await f.call(descriptor, '/v1/files/write', {
        scopeId,
        path: 'contents/Synced/note.md',
        text: 'not permitted',
        expectedHash: read.body.document.hash,
      })
    ).status,
    403,
  );
  if (process.platform !== 'win32') {
    await symlink(path.join(f.vaults[0].root, '.env'), path.join(target, 'alias.txt'));
    assert.equal(
      (await f.call(descriptor, '/v1/files/read', { scopeId, path: 'contents/Synced/alias.txt' }))
        .status,
      403,
    );
  }
  await cloud.disconnect(scopeId, connection.mountId);
  assert.equal(
    (await f.call(descriptor, '/v1/files/read', { scopeId, path: 'contents/Synced/note.md' }))
      .status,
    403,
  );
});

test('a vault inside another is neither read nor written through the outer one', async (t) => {
  const f = await fixture(t);
  const { scopeId, root } = f.vaults[0];
  const { descriptor } = await f.create('read-write');
  // One beside the outer vault's layers, and one inside its Knowledge, where notes can be written.
  for (const nested of ['Nested', 'Knowledge_Base/Nested']) {
    const folder = path.join(root, nested);
    const note = path.join(folder, 'note.md');
    await mkdir(folder);
    await f.files.register(folder, `${nested} vault`);
    await writeFile(note, '# Nested note\n');
    const target = { scopeId, path: `${nested}/note.md` };
    assert.equal((await f.call(descriptor, '/v1/files/read', target)).status, 403, nested);
    for (const input of [
      { ...target, text: 'replaced', expectedHash: hash('# Nested note\n') },
      { ...target, path: `${nested}/new.md`, text: 'created', expectedHash: null },
    ])
      assert.equal(
        (await f.call(descriptor, '/v1/files/write', input)).status,
        403,
        `write ${input.path}`,
      );
    assert.equal(await readFile(note, 'utf8'), '# Nested note\n');
    await assert.rejects(readFile(path.join(folder, 'new.md')), { code: 'ENOENT' });
  }
});

test('the unsaved text of a note that is gone is not replaced by a new note', async (t) => {
  const f = await fixture(t);
  const { scopeId, root } = f.vaults[0];
  const { descriptor } = await f.create('read-write');
  const draftOnly = 'Knowledge_Base/draft-only.md';
  await f.files.draft({
    scopeId,
    path: draftOnly,
    text: 'kept unsaved text',
    hash: '0'.repeat(64),
  });
  const reply = await f.call(descriptor, '/v1/files/write', {
    scopeId,
    path: draftOnly,
    text: 'external replacement',
    expectedHash: null,
  });
  assert.equal(reply.body.error.code, 'DRAFT_CONFLICT');
  assert.equal(
    JSON.parse(await readFile(draftFile(f.files.dataDir, scopeId, draftOnly), 'utf8')).text,
    'kept unsaved text',
  );
  await assert.rejects(readFile(path.join(root, draftOnly)), { code: 'ENOENT' });
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((ready) => {
    resolve = ready;
  });
  return { promise, resolve };
}

test(
  'revocation drains an admitted file write and refuses writes queued behind it',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    const { connection, descriptor } = await f.create('read-write');
    const scopeId = f.vaults[0].scopeId;
    const entered = deferred();
    const release = deferred();
    const write = f.storage.write;
    let writeCalls = 0;
    f.storage.write = async (input, authorize) => {
      if (++writeCalls === 1) {
        entered.resolve();
        await release.promise;
      }
      return write(input, authorize);
    };
    const firstInput = {
      scopeId,
      path: 'Knowledge_Base/admitted.md',
      text: 'admitted before revoke',
      expectedHash: null,
    };
    const queuedInput = {
      scopeId,
      path: 'Knowledge_Base/queued.md',
      text: 'must not commit',
      expectedHash: null,
    };
    const first = f.call(descriptor, '/v1/files/write', firstInput);
    let revoked = false;
    let revocation: Promise<void> | undefined;
    let queued: ReturnType<typeof f.call> | undefined;
    try {
      await entered.promise;
      revocation = f.service.revokeConnection(connection.id).then(() => {
        revoked = true;
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(revoked, false, 'Revocation must wait for the admitted filesystem operation.');
      const admittedToCatalog = deferred();
      f.observeCatalog(() => admittedToCatalog.resolve());
      queued = f.call(descriptor, '/v1/files/write', queuedInput);
      await admittedToCatalog.promise;
      f.observeCatalog();
      // Flush the authenticated request's promise continuations so it joins the
      // write queue behind revocation while the first operation is still held.
      await new Promise<void>((resolve) => setImmediate(resolve));
      release.resolve();
      await revocation;
      assert.equal(revoked, true);
      await first;
      assert.equal((await queued).status, 401);
      assert.equal(writeCalls, 1);
      assert.equal(
        await readFile(path.join(f.vaults[0].root, firstInput.path), 'utf8'),
        firstInput.text,
      );
      await assert.rejects(readFile(path.join(f.vaults[0].root, queuedInput.path)), {
        code: 'ENOENT',
      });
      assert.equal((await f.call(descriptor, '/v1/files/write', queuedInput)).status, 401);
    } finally {
      f.observeCatalog();
      release.resolve();
      await Promise.allSettled([first, revocation, queued].filter((value) => value !== undefined));
    }
  },
);

test(
  'close and re-init wait for a held file write and never carry it into the new service generation',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    const { connection, descriptor } = await f.create('read-write');
    const entered = deferred();
    const release = deferred();
    const write = f.storage.write;
    f.storage.write = async (input, authorize) => {
      entered.resolve();
      await release.promise;
      return write(input, authorize);
    };
    const input = {
      scopeId: f.vaults[0].scopeId,
      path: 'Knowledge_Base/old-generation.md',
      text: 'must not appear',
      expectedHash: null,
    };
    // Closing the service deliberately destroys this socket.
    const sent = f.call(descriptor, '/v1/files/write', input).catch(() => undefined);
    let closed = false;
    let initialized = false;
    let closing: Promise<void> | undefined;
    let initializing: Promise<void> | undefined;
    try {
      await entered.promise;
      closing = f.service.close().then(() => {
        closed = true;
      });
      initializing = f.service.init().then(() => {
        initialized = true;
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(closed, false, 'Shutdown must drain the active write.');
      assert.equal(
        initialized,
        false,
        'The next generation must await shutdown and its write queue.',
      );
      release.resolve();
      await closing;
      await initializing;
      await sent;
      assert.equal(closed, true);
      assert.equal(initialized, true);
      await assert.rejects(readFile(path.join(f.vaults[0].root, input.path)), { code: 'ENOENT' });
      f.storage.write = write;
      const refreshed = JSON.parse(
        await readFile(connection.connectionPath, 'utf8'),
      ) as ExternalDesktopConnectionFile;
      assert.equal((await f.call(refreshed, '/v1/info')).status, 200);
      assert.equal(
        (
          await f.call(refreshed, '/v1/files/write', {
            ...input,
            path: 'Knowledge_Base/new-generation.md',
            text: 'fresh admitted write',
          })
        ).status,
        200,
      );
    } finally {
      release.resolve();
      await Promise.allSettled(
        [sent, closing, initializing].filter((value) => value !== undefined),
      );
    }
  },
);
