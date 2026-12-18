import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import {
  entryName,
  onDamagedRecord,
  readableEntries,
  readRecord,
  type DamagedRecord,
} from '../src/host/local-json';
import { damagedRecordText } from '../src/host/damaged-records';
import { SettingsService } from '../src/host/settings';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { RemoteHosts } from '../src/host/remote-hosts';
import { RemoteControlService, type RemoteControlHost } from '../src/host/remote-control';
import { YourAiService } from '../src/host/you';
import { defaultDeviceSettings } from '../src/domain/settings';
import { setLanguage } from '../src/domain/i18n';

async function folder(t: { after: (fn: () => unknown) => void }) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori damaged '));
  t.after(() => rm(base, { recursive: true, force: true }));
  return base;
}
/** The damaged records reported while `run` runs. */
async function reported<T>(run: () => Promise<T>) {
  const records: DamagedRecord[] = [];
  const stop = onDamagedRecord((record) => records.push(record));
  try {
    return { value: await run(), records };
  } finally {
    stop();
  }
}
const backups = async (dir: string) =>
  (await readdir(dir)).filter((name) => name.includes('.damaged-')).sort();

test('a record that is not JSON is set aside with its bytes and the fallback stands in', async (t) => {
  const dir = await folder(t);
  const file = path.join(dir, 'record.json');
  await writeFile(file, '{"cut": "off');
  const parse = (value: unknown) => ({ value });
  const { value, records } = await reported(() => readRecord(file, 'fallback', parse));
  assert.equal(value, 'fallback');
  assert.equal(records.length, 1);
  assert.equal(records[0].file, file);
  const [backup] = await backups(dir);
  assert.match(backup, /^record\.damaged-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.json$/);
  assert.equal(records[0].backup, path.join(dir, backup));
  assert.equal(await readFile(path.join(dir, backup), 'utf8'), '{"cut": "off');
  // Nothing is left to overwrite: the next read is a first read, and no second copy is made.
  assert.deepEqual(await readdir(dir), [backup]);
  assert.deepEqual((await reported(() => readRecord(file, 'again', parse))).records, []);
  // A second damaged file the same second never replaces the first copy.
  await writeFile(file, '');
  await readRecord(file, 'fallback', parse);
  assert.equal((await backups(dir)).length, 2);
});

test('a list keeps the entries it can read, names those it cannot and keeps the original', async (t) => {
  const dir = await folder(t);
  const file = path.join(dir, 'list.json');
  const original = JSON.stringify([{ name: 'kept' }, { name: 'x'.repeat(200) }, 7]);
  await writeFile(file, original);
  const entry = z.object({ name: z.string().max(20) });
  const reads = await reported(() =>
    Promise.all([
      readRecord(file, [], (value) => readableEntries(value, entry, entryName)),
      readRecord(file, [], (value) => readableEntries(value, entry, entryName)),
    ]),
  );
  // Two reads at once set it aside once, and both see what was kept.
  assert.deepEqual(reads.value, [[{ name: 'kept' }], [{ name: 'kept' }]]);
  assert.equal(reads.records.length, 1);
  assert.deepEqual(reads.records[0].dropped, [`「${'x'.repeat(60)}」`, '3 番目']);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), [{ name: 'kept' }]);
  const [backup] = await backups(dir);
  assert.equal(await readFile(path.join(dir, backup), 'utf8'), original);
});

test('damaged device settings start irori with the defaults and are kept beside the new file', async (t) => {
  const dir = await folder(t);
  const file = path.join(dir, 'device-settings.json');
  await writeFile(file, '');
  const settings = new SettingsService(dir);
  const { value, records } = await reported(() => settings.read());
  assert.deepEqual(value, defaultDeviceSettings());
  assert.equal(records.length, 1);
  await settings.save({ theme: 'dark' });
  assert.equal((await new SettingsService(dir).read()).theme, 'dark');
  const [backup] = await backups(dir);
  assert.equal(await readFile(path.join(dir, backup), 'utf8'), '');
  // A value this version refuses takes its default and the others stand; the file as it
  // was is set aside rather than lost on the next save.
  await writeFile(file, JSON.stringify({ theme: 'plaid', language: 'ja' }));
  const partly = await reported(() => settings.read());
  assert.equal(partly.value.theme, 'system');
  assert.equal(partly.value.language, 'ja');
  assert.deepEqual(partly.records[0].dropped, ['theme']);
  assert.equal((await backups(dir)).length, 2);
  assert.equal((await new SettingsService(dir).read()).language, 'ja');
});

test('the message names the file, what irori did and where the original is', () => {
  setLanguage('ja');
  try {
    const dir = path.join(tmpdir(), 'irori-data');
    const text = damagedRecordText(
      {
        file: path.join(dir, 'spaces.json'),
        backup: path.join(dir, 'spaces.damaged-2026-12-18T10-00-00.json'),
      },
      dir,
    );
    assert.match(text, /vault の一覧（spaces\.json）を読めません/);
    assert.match(text, /spaces\.damaged-2026-12-18T10-00-00\.json として同じフォルダに残して/);
    assert.match(text, /KBフォルダを開く/);
    assert.doesNotMatch(text, new RegExp(dir.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')));
    const nested = damagedRecordText(
      {
        file: path.join(dir, 'remote-control', 'state.json'),
        backup: path.join(dir, 'remote-control', 'state.damaged-x.json'),
        dropped: ['「Phone」'],
      },
      dir,
    );
    assert.match(
      nested,
      /リモート操作の設定（remote-control\/state\.json）のうち 「Phone」 を読めなかった/,
    );
    // A record kept where it is says how to fix it.
    assert.match(
      damagedRecordText({ file: path.join(dir, 'your-ai.json') }, dir),
      /your-ai\.json）を読めません。\nこのファイルを直すか別の場所へ移して/,
    );
  } finally {
    setLanguage('en');
  }
});

test('a damaged vault list starts irori without vaults and is kept beside the new list', async (t) => {
  const base = await folder(t);
  const data = path.join(base, 'device');
  await mkdir(data);
  await writeFile(path.join(data, 'spaces.json'), '[{"root": "/somewhere", "scop');
  const files = new FileService(data);
  const { records } = await reported(() => files.init());
  assert.deepEqual(files.list(), []);
  assert.equal(records.length, 1);
  const [backup] = await backups(data);
  assert.equal(await readFile(path.join(data, backup), 'utf8'), '[{"root": "/somewhere", "scop');
  // A vault added now writes a new list; the old one stays where it was kept.
  const root = path.join(base, 'notes');
  await mkdir(root);
  await files.register(root, 'Notes');
  assert.equal(JSON.parse(await readFile(path.join(data, 'spaces.json'), 'utf8')).length, 1);
  assert.deepEqual(await backups(data), [backup]);
});

test('a draft that cannot be read is set aside and the note opens as saved', async (t) => {
  const base = await folder(t);
  const data = path.join(base, 'device');
  const files = new FileService(data);
  await files.init();
  const root = path.join(base, 'vault');
  await mkdir(path.join(root, 'Knowledge_Base'), { recursive: true });
  await writeFile(path.join(root, 'Knowledge_Base', 'note.md'), '# Saved\n');
  const space = await files.register(root, 'Vault');
  const doc = await files.read(space.scopeId, 'Knowledge_Base/note.md');
  await files.draft({ ...doc, text: '# Draft\n' });
  const [draft] = (await readdir(data)).filter((name) => name.startsWith('draft-'));
  await writeFile(path.join(data, draft), '{"text": "# Dra');
  const { value, records } = await reported(() =>
    files.read(space.scopeId, 'Knowledge_Base/note.md'),
  );
  assert.equal(value.text, '# Saved\n');
  assert.equal(value.draft, undefined);
  assert.equal(records.length, 1);
  assert.match(records[0].what ?? '', /Knowledge_Base\/note\.md/);
  assert.equal(
    await readFile(records[0].backup!, 'utf8'),
    '{"text": "# Dra',
    'the damaged draft is kept beside where it was',
  );
});

test('one workspace that cannot be read leaves the others on the start screen, in place', async (t) => {
  const base = await folder(t);
  const files = new FileService(base);
  await files.init();
  const workspaces = new WorkspaceService(files);
  const alpha = await workspaces.save('Alpha', []);
  await workspaces.save('Beta', []);
  await workspaces.save('Gamma', []);
  // Editing a workspace keeps its place in the list.
  await workspaces.save('Alpha (renamed)', [], alpha.id);
  assert.deepEqual(
    (await workspaces.list()).map((item) => item.name),
    ['Alpha (renamed)', 'Beta', 'Gamma'],
  );
  const file = path.join(base, 'workspaces.json');
  const all = JSON.parse(await readFile(file, 'utf8'));
  all.splice(1, 0, { id: 'not-a-uuid', name: 'Broken', scopeIds: [] });
  await writeFile(file, JSON.stringify(all));
  const { value, records } = await reported(() => workspaces.list());
  assert.deepEqual(
    value.map((item) => item.name),
    ['Alpha (renamed)', 'Beta', 'Gamma'],
  );
  assert.deepEqual(records[0].dropped, ['「Broken」']);
  assert.ok(await workspaces.save('Delta', []));
  assert.equal((await workspaces.list()).length, 4);
  const [backup] = await backups(base);
  assert.equal(JSON.parse(await readFile(path.join(base, backup), 'utf8')).length, 4);
});

test('an SSH host that cannot be read is left out and the others keep their vaults', async (t) => {
  const dataDir = await folder(t);
  const keep = {
    id: randomUUID(),
    name: 'box',
    destination: 'me@box',
    vaults: [
      { schemaVersion: 1, scopeId: randomUUID(), name: 'Far', root: '/srv/far', contents: [] },
    ],
  };
  await writeFile(
    path.join(dataDir, 'remote-hosts.json'),
    JSON.stringify([keep, { ...keep, id: randomUUID(), name: 'n'.repeat(61) }]),
  );
  const remote = new RemoteHosts({
    dataDir,
    launcher: () => {
      throw Error('not in this test');
    },
    payload: {} as never,
    language: () => 'en',
    localScopes: () => [],
    emit: () => {},
    ask: async () => false,
  });
  const { records } = await reported(() => remote.init());
  assert.deepEqual(
    remote.hosts().map((host) => host.name),
    ['box'],
  );
  assert.equal(remote.list()[0].name, 'Far');
  assert.equal(records[0].dropped?.length, 1);
  assert.equal(
    JSON.parse(await readFile(records[0].backup ?? '', 'utf8')).length,
    2,
    'the file is kept with the host that could not be read',
  );
});

test('remote control keeps its paired devices past an unknown field and says when it could not', async (t) => {
  const root = await folder(t);
  const data = path.join(root, 'device');
  const file = path.join(data, 'remote-control', 'state.json');
  await mkdir(path.dirname(file), { recursive: true });
  const device = {
    id: randomUUID(),
    name: 'Phone',
    key: 'A'.repeat(43),
    pairedAt: '2026-12-01T00:00:00.000Z',
    nickname: 'from a later version',
  };
  await writeFile(
    file,
    JSON.stringify({ version: 1, enabled: false, port: 48000, devices: [device], later: true }),
  );
  const options = { assets: root, addresses: () => [] };
  const host = {} as RemoteControlHost;
  const service = new RemoteControlService(data, host, options);
  await service.init();
  const status = service.status();
  assert.equal(status.port, 48000);
  assert.deepEqual(
    status.devices.map((item) => item.name),
    ['Phone'],
  );
  assert.equal(status.notice, undefined);

  await writeFile(file, '{"version": 1, "enabled": fal');
  const damaged = new RemoteControlService(data, host, options);
  const { records } = await reported(() => damaged.init());
  assert.equal(records.length, 1);
  assert.match(damaged.status().notice ?? '', /remote-control\/state\.json/);
  const [backup] = await backups(path.dirname(file));
  assert.equal(
    await readFile(path.join(path.dirname(file), backup), 'utf8'),
    '{"version": 1, "enabled": fal',
  );
});

test('a damaged record of the irori agent is named and never replaced', async (t) => {
  const dir = await folder(t);
  const file = path.join(dir, 'your-ai.json');
  await writeFile(file, '{}');
  const you = new YourAiService(dir, dir);
  await assert.rejects(you.load(), /your-ai\.json/);
  assert.equal(await readFile(file, 'utf8'), '{}');
});
