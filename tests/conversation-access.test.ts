import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  agentAccessOptions,
  conversationAccess,
  defaultAgentAccess,
} from '../src/domain/agent-access';
import { environmentPreferences } from '../src/domain/environment';
import { SettingsService } from '../src/host/settings';

test('A conversation runs with the access chosen for it, else its last, else standard', () => {
  assert.equal(conversationAccess('claude'), 'default');
  assert.equal(conversationAccess('claude', undefined, 'full-access'), 'full-access');
  assert.equal(conversationAccess('claude', 'default', 'full-access'), 'default');
  assert.equal(conversationAccess('codex', 'full-access', 'default'), 'full-access');
  // The settings' choice is where a new conversation starts, and only there.
  assert.equal(conversationAccess('codex', undefined, undefined, 'full-access'), 'full-access');
  assert.equal(conversationAccess('codex', undefined, 'default', 'full-access'), 'default');
  assert.equal(conversationAccess('claude', 'default', undefined, 'full-access'), 'default');
  assert.equal(
    conversationAccess('antigravity', undefined, undefined, 'full-access'),
    'full-access',
  );
  assert.equal(defaultAgentAccess('antigravity', 'full-access'), 'full-access');
  assert.equal(defaultAgentAccess('antigravity'), 'default');
});

test('The device keeps the access new conversations start in, standard until changed', async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), 'irori access setting '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const settings = new SettingsService(base);
  assert.equal((await settings.read()).agentAccess, 'default');
  await settings.save({ agentAccess: 'full-access' });
  assert.equal((await new SettingsService(base).read()).agentAccess, 'full-access');
  // Other choices leave it as it is.
  await settings.save({ vaultAgent: true });
  assert.equal((await settings.read()).agentAccess, 'full-access');
  // It stays on this device: a saved environment does not carry it to another.
  assert.equal((environmentPreferences as readonly string[]).includes('agentAccess'), false);
});

test('the irori agent has full access alone, whatever a conversation saved or the settings give', () => {
  assert.deepEqual(agentAccessOptions('claude', true), ['full-access']);
  assert.deepEqual(agentAccessOptions('codex', true), ['full-access']);
  assert.deepEqual(agentAccessOptions('antigravity', true), ['full-access']);
  assert.equal(defaultAgentAccess('claude', 'default', true), 'full-access');
  assert.equal(conversationAccess('claude', undefined, 'default', 'default', true), 'full-access');
  assert.equal(conversationAccess('claude', 'default', undefined, 'default', true), 'full-access');
  // A vault agent's conversation keeps its own.
  assert.equal(conversationAccess('claude', undefined, 'default', 'full-access'), 'default');
});
