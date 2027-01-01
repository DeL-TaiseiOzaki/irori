import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  AgentService,
  claudeManagedSettings,
  claudeRulePath,
  codexAccess,
  shownRequest,
} from '../src/agents/service';
import { viewDetails } from '../src/agents/conversations';
import { FileService } from '../src/host/files';
import { YourAiService } from '../src/host/you';
import type { AgentAccess, StartRun } from '../src/domain/types';
import { claudeUser } from './fixtures/claude-user';

test('read-only folders are spelled as Claude Code permission rules expect', () => {
  assert.equal(claudeRulePath('/Users/me/Drive', 'darwin'), '//Users/me/Drive');
  assert.equal(claudeRulePath('C:\\Users\\me\\Drive', 'win32'), '//c/Users/me/Drive');
});

test("an administrator's managed settings are read where Claude Code reads them", () => {
  // As the Claude Code binary names its managed settings folder on each system.
  assert.equal(
    claudeManagedSettings('win32'),
    'C:\\Program Files\\ClaudeCode\\managed-settings.json',
  );
  assert.equal(
    claudeManagedSettings('darwin'),
    '/Library/Application Support/ClaudeCode/managed-settings.json',
  );
  assert.equal(claudeManagedSettings('linux'), '/etc/claude-code/managed-settings.json');
});

test('a request too long to show says that part of it is not shown', () => {
  assert.equal(shownRequest('short'), 'short');
  const shown = shownRequest('x'.repeat(viewDetails * 2));
  assert.equal(shown.length, viewDetails);
  assert.match(shown, /表示されていません|not shown/);
});

test('what a Codex access request asks for reads as text, with nothing it grants left out', () => {
  assert.deepEqual(
    codexAccess({
      fileSystem: { read: ['/srv/a', '/srv/b'], write: ['/srv/notes'] },
      network: { enabled: true },
    }),
    ['書き込み: /srv/notes', '読み取り: /srv/a', '読み取り: /srv/b', 'ネットワーク'],
  );
  assert.deepEqual(codexAccess({ fileSystem: null, network: { enabled: false } }), []);
  assert.deepEqual(codexAccess(undefined), []);
  // What irori cannot name yet is shown as it came: allowing the request grants it too.
  assert.deepEqual(codexAccess({ macos: { automations: ['Finder'] }, network: { proxy: 'x' } }), [
    'macos: {"automations":["Finder"]}',
    'network: {"proxy":"x"}',
  ]);
});

test(
  'Claude Code is told to edit nothing in a read-only connected folder, in any access, beside the rules its own settings deny',
  { skip: process.platform === 'win32' && 'POSIX executable fixture', timeout: 30000 },
  async (t) => {
    claudeUser(t, 1000);
    const base = await mkdtemp(path.join(tmpdir(), 'irori read-only Claude '));
    const previous = process.env.PATH;
    t.after(async () => {
      process.env.PATH = previous;
      await rm(base, { recursive: true, force: true });
    });
    const [bin, home, root, kept, open] = ['bin', 'home', 'KB', 'Kept', 'Open'].map((name) =>
      path.join(base, name),
    );
    for (const folder of [bin, home, root, kept, open]) await mkdir(folder);
    const started = path.join(base, 'arguments.json');
    await writeFile(
      path.join(bin, 'claude'),
      `#!/usr/bin/env node
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.type === 'control_request')
    send({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response: {} } });
  if (message.type !== 'user') return;
  require('node:fs').writeFileSync(${JSON.stringify(started)}, JSON.stringify(process.argv.slice(2)));
  send({ type: 'system', subtype: 'init', session_id: 'fixture-session' });
  send({ type: 'result', subtype: 'success', result: 'Done', is_error: false, session_id: 'fixture-session', duration_ms: 1, duration_api_ms: 0, num_turns: 1, total_cost_usd: 0, usage: {}, modelUsage: {}, permission_denials: [] });
});
`,
      { mode: 0o700 },
    );
    process.env.PATH = bin + path.delimiter + previous;
    const files = new FileService(path.join(base, 'device'));
    await files.init();
    const { scopeId } = await files.register(root, 'KB', 'personal');
    files.cloud = {
      resolve: async () => open,
      rootEntries: async () => undefined,
      localFolders: (_scopeId, writable) =>
        writable === true ? [open] : writable === false ? [kept] : [open, kept],
      linkedPaths: (_scopeId, writable) =>
        writable === false ? ['contents/Kept'] : ['contents/Kept', 'contents/Open'],
      linkedFolders: () => [
        { path: 'contents/Kept', target: kept },
        { path: 'contents/Open', target: open },
      ],
    };
    const you = new YourAiService(files.dataDir, home);
    const irori = await you.create();
    // Each Schema folder denies something of its own.
    const own = { allow: ['Bash(ls:*)'], deny: ['Read(./private/**)'] };
    for (const folder of [root, irori.root]) {
      await mkdir(path.join(folder, '.claude'), { recursive: true });
      await writeFile(
        path.join(folder, '.claude', 'settings.json'),
        JSON.stringify({ permissions: own }),
      );
    }
    let ended!: (outcome?: string) => void;
    const service = new AgentService(
      files,
      (event) => {
        if (event.type === 'done') ended(event.outcome);
      },
      undefined,
      undefined,
      you,
    );
    t.after(() => service.cancel());
    /** The settings a run gives Claude Code, and whose files it reads beside them. */
    const given = async (input: Pick<StartRun, 'scopeId' | 'access' | 'brains'>) => {
      const done = new Promise<string | undefined>((resolve) => (ended = resolve));
      await service.startAccepted({ agent: 'claude', prompt: 'Fixture only', ...input });
      assert.equal(await done, 'completed');
      const args: string[] = JSON.parse(await readFile(started, 'utf8'));
      const sources = args.find((arg) => arg.startsWith('--setting-sources='));
      return {
        permissions: JSON.parse(args[args.indexOf('--settings') + 1]).permissions,
        sources: sources?.split('=')[1],
      };
    };
    const refused = `Edit(${claudeRulePath(kept)}/**)`;
    for (const access of ['default', 'full-access'] satisfies AgentAccess[])
      // Claude Code reads the vault's own settings itself, and adds these to them.
      assert.deepEqual(
        await given({ scopeId, access }),
        { permissions: { deny: [refused] }, sources: 'user,project,local' },
        access,
      );
    // The irori agent works outside its folder, so irori gives it that folder's settings.
    assert.deepEqual(await given({ scopeId: irori.id, brains: [scopeId] }), {
      permissions: { allow: own.allow, deny: [...own.deny, refused] },
      sources: 'user',
    });
  },
);
