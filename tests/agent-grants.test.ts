import assert from 'node:assert/strict';
import test from 'node:test';
import { agentAccessLabel, defaultAgentAccess } from '../src/domain/agent-access';
import { agentIds } from '../src/domain/types';
import {
  claudeManagedSettings,
  claudeRulePath,
  codexAccess,
  shownRequest,
} from '../src/agents/service';
import { viewDetails } from '../src/agents/conversations';

test('every conversation starts in standard access, and labels say what it means', () => {
  for (const agent of agentIds) assert.equal(defaultAgentAccess(agent), 'default');
  assert.match(agentAccessLabel('codex'), /必要時に承認|asks when needed/);
  assert.match(agentAccessLabel('antigravity'), /編集|edits/);
});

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
