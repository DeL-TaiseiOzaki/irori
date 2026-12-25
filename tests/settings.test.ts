import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { SettingsService } from '../src/host/settings';
import { hostArguments } from '../src/domain/host-requests';
import {
  lineSpacings,
  markdownFonts,
  nativeThemeSource,
  pageMargins,
  textSizes,
} from '../src/domain/types';
import {
  everyWindowItem,
  windowItemDefaults,
  windowItems,
  windowItemsShown,
} from '../src/domain/window-items';

const defaults = {
  theme: 'system',
  language: 'en',
  markdownFont: 'sans',
  pageMargins: 'standard',
  textSize: 'standard',
  lineSpacing: 'standard',
  editorAssistance: true,
  propertiesFolded: false,
  terminalShell: '',
  automaticUpdateChecks: true,
  hiddenFiles: true,
  vaultAgent: false,
  agentAccess: 'default',
  layouts: {},
  skillAudiences: {},
  vaultModels: {},
  lanes: {},
  yourAi: { agent: 'claude', models: {} },
  routineRuntimes: [],
  windowItems: {},
  setupDone: false,
  lastWorkspace: '',
  webTabs: [],
  columnOrder: [],
};

async function service() {
  const dir = await mkdtemp(path.join(tmpdir(), 'irori settings '));
  return { dir, settings: new SettingsService(dir) };
}

test('a device without a record starts with the default appearance and no layouts', async () => {
  const { settings } = await service();
  assert.deepEqual(await settings.read(), defaults);
});

test('a choice is written down and read back after a restart', async () => {
  const { dir, settings } = await service();
  await settings.save({ theme: 'dark' });
  await settings.save({ markdownFont: 'textbook' });
  assert.deepEqual(await new SettingsService(dir).read(), {
    ...defaults,
    theme: 'dark',
    markdownFont: 'textbook',
  });
  // The renderer is loaded from a file URL, so this file is the only durable copy.
  assert.match(await readFile(path.join(dir, 'device-settings.json'), 'utf8'), /"theme": "dark"/);
});

test('the interface language is English until chosen, and a choice survives a restart', async () => {
  const { dir, settings } = await service();
  assert.equal((await settings.read()).language, 'en');
  // Every save writes the whole record, so a device that chose nothing keeps the
  // language it was saved with; only a record without one reads as the new default.
  await writeFile(path.join(dir, 'device-settings.json'), '{"theme":"dark","language":"ja"}');
  assert.equal((await settings.read()).language, 'ja');
  await settings.save({ theme: 'light' });
  assert.equal((await new SettingsService(dir).read()).language, 'ja');
  await writeFile(path.join(dir, 'device-settings.json'), '{"theme":"dark"}');
  assert.equal((await settings.read()).language, 'en');
  await settings.save({ language: 'ja' });
  await settings.save({ theme: 'light' });
  const restarted = await new SettingsService(dir).read();
  assert.equal(restarted.language, 'ja');
  assert.equal(restarted.theme, 'light');
});

test('a layout keyed by several panel ids is kept', async () => {
  const { settings } = await service();
  const key = 'react-resizable-panels:irori-explorer-contents:my-contents:team-contents';
  await settings.save({ layouts: { [key]: '{"my-contents":40,"team-contents":60}' } });
  assert.equal((await settings.read()).layouts[key], '{"my-contents":40,"team-contents":60}');
});

test('layout records merge instead of replacing each other', async () => {
  const { settings } = await service();
  await settings.save({ layouts: { workspace: '{"explorer":30}' } });
  await settings.save({ layouts: { document: '{"terminal":25}' } });
  await settings.save({ markdownFont: 'mono' });
  await settings.save({ theme: 'light' });
  const stored = await settings.read();
  assert.deepEqual(stored.layouts, {
    workspace: '{"explorer":30}',
    document: '{"terminal":25}',
  });
  assert.equal(stored.theme, 'light');
  assert.equal(stored.markdownFont, 'mono');
});

test('editor assistance survives restart and unrelated preference writes, with compatible defaults', async () => {
  const { dir, settings } = await service();
  await writeFile(path.join(dir, 'device-settings.json'), JSON.stringify({ theme: 'dark' }));
  assert.equal((await settings.read()).editorAssistance, true);
  await settings.save({ editorAssistance: false });
  await settings.save({ markdownFont: 'mono', layouts: { workspace: 'kept' } });
  const restarted = await new SettingsService(dir).read();
  assert.equal(restarted.editorAssistance, false);
  assert.equal(restarted.theme, 'dark');
  assert.equal(restarted.layouts.workspace, 'kept');
  await settings.save({ editorAssistance: true });
  assert.equal((await new SettingsService(dir).read()).editorAssistance, true);
});

test('hidden files are listed until the person turns them off, which survives a restart', async () => {
  const { dir, settings } = await service();
  // A record from before the choice existed keeps listing them, as irori always did.
  await writeFile(path.join(dir, 'device-settings.json'), JSON.stringify({ theme: 'dark' }));
  assert.equal((await settings.read()).hiddenFiles, true);
  await settings.save({ hiddenFiles: false });
  await settings.save({ theme: 'light' });
  assert.equal((await new SettingsService(dir).read()).hiddenFiles, false);
  const save = hostArguments.saveDeviceSettings;
  assert.equal(save.safeParse([{ hiddenFiles: false }]).success, true);
  assert.equal(save.safeParse([{ hiddenFiles: 'off' }]).success, false);
});

test('the local shell and automatic checks keep the old defaults and survive a restart', async () => {
  const { dir, settings } = await service();
  await writeFile(path.join(dir, 'device-settings.json'), JSON.stringify({ theme: 'dark' }));
  const before = await settings.read();
  assert.equal(before.terminalShell, '');
  assert.equal(before.automaticUpdateChecks, true);
  const saved = { terminalShell: '/opt/extra shells/zsh', automaticUpdateChecks: false };
  const save = hostArguments.saveDeviceSettings;
  assert.deepEqual(save.parse([saved]), [saved]);
  assert.equal(save.safeParse([{ terminalShell: 'x'.repeat(4097) }]).success, false);
  assert.equal(save.safeParse([{ terminalShell: 'sh\0arg' }]).success, false);
  assert.equal(save.safeParse([{ automaticUpdateChecks: 'false' }]).success, false);
  await settings.save(saved);
  await settings.save({ hiddenFiles: false });
  const after = await new SettingsService(dir).read();
  assert.equal(after.terminalShell, saved.terminalShell);
  assert.equal(after.automaticUpdateChecks, false);
  await settings.save({ terminalShell: '' });
  assert.equal((await settings.read()).terminalShell, '');
});

test('folded properties stay folded across a restart', async () => {
  const { dir, settings } = await service();
  assert.equal((await settings.read()).propertiesFolded, false);
  await settings.save({ propertiesFolded: true });
  await settings.save({ theme: 'dark' });
  assert.equal((await new SettingsService(dir).read()).propertiesFolded, true);
});

test('the vault agent is off until the person turns it on, and stays as chosen', async () => {
  const { dir, settings } = await service();
  await writeFile(path.join(dir, 'device-settings.json'), JSON.stringify({ theme: 'dark' }));
  assert.equal((await settings.read()).vaultAgent, false);
  await settings.save({ vaultAgent: true });
  await settings.save({ markdownFont: 'mono' });
  assert.equal((await new SettingsService(dir).read()).vaultAgent, true);
  await settings.save({ vaultAgent: false });
  assert.equal((await new SettingsService(dir).read()).vaultAgent, false);
  assert.equal(hostArguments.saveDeviceSettings.safeParse([{ vaultAgent: 'on' }]).success, false);
});

test('new conversations start in standard access until the person chooses full access', async () => {
  const { dir, settings } = await service();
  // A record from before the choice existed keeps the standard access.
  await writeFile(path.join(dir, 'device-settings.json'), JSON.stringify({ vaultAgent: true }));
  assert.equal((await settings.read()).agentAccess, 'default');
  await settings.save({ agentAccess: 'full-access' });
  assert.equal((await new SettingsService(dir).read()).agentAccess, 'full-access');
  assert.equal(
    hostArguments.saveDeviceSettings.safeParse([{ agentAccess: 'everything' }]).success,
    false,
  );
});

test('the window leaves its optional controls out until the person shows them', async () => {
  // A developer's tools are off the window. How a conversation runs (its access, its
  // model) and the skill of a request are set from the column.
  assert.deepEqual(windowItemsShown(), windowItemDefaults);
  assert.deepEqual(
    windowItems.filter((item) => windowItemDefaults[item]),
    ['access', 'model', 'skill', 'sessions'],
  );
  // An item never chosen follows its default, whatever else was chosen.
  assert.deepEqual(windowItemsShown({ branch: true, skill: false }), {
    ...windowItemDefaults,
    branch: true,
    skill: false,
  });
  assert.deepEqual(
    Object.values(everyWindowItem(true)),
    windowItems.map(() => true),
  );
});

test('each window item is kept as chosen, beside the others and across a restart', async () => {
  const { dir, settings } = await service();
  // A record from before the items existed holds no choice: every item at its default.
  await writeFile(path.join(dir, 'device-settings.json'), JSON.stringify({ theme: 'dark' }));
  assert.deepEqual((await settings.read()).windowItems, {});
  await settings.save({ windowItems: { branch: true } });
  await settings.save({ windowItems: { model: true, skill: false } });
  await settings.save({ theme: 'light' });
  const kept = await new SettingsService(dir).read();
  // Only what was chosen is written, so a default that changes later still reaches the rest.
  assert.deepEqual(kept.windowItems, { branch: true, model: true, skill: false });
  assert.deepEqual(windowItemsShown(kept.windowItems), {
    ...windowItemDefaults,
    branch: true,
    model: true,
    skill: false,
  });
  await settings.save({ windowItems: { branch: false } });
  assert.equal((await new SettingsService(dir).read()).windowItems.branch, false);
  const save = hostArguments.saveDeviceSettings;
  for (const item of windowItems)
    assert.equal(save.safeParse([{ windowItems: { [item]: true } }]).success, true);
  assert.equal(save.safeParse([{ windowItems: { branch: 'on' } }]).success, false);
  // The request keeps the choices; an item this version does not know is dropped, not refused.
  assert.deepEqual(save.parse([{ windowItems: { branch: true, terminal: true, minimap: true } }]), [
    { windowItems: { branch: true } },
  ]);
});

test('retired and unknown window items leave the other device settings intact', async () => {
  const { dir, settings } = await service();
  await writeFile(
    path.join(dir, 'device-settings.json'),
    JSON.stringify({ theme: 'dark', windowItems: { branch: true, terminal: true, minimap: true } }),
  );
  const read = await settings.read();
  assert.equal(read.theme, 'dark');
  assert.deepEqual(read.windowItems, { branch: true });
});

test('side margins stay as chosen, and a record without them keeps the reading column', async () => {
  const { dir, settings } = await service();
  await writeFile(path.join(dir, 'device-settings.json'), JSON.stringify({ theme: 'dark' }));
  assert.equal((await settings.read()).pageMargins, 'standard');
  await settings.save({ pageMargins: 'minimal' });
  await settings.save({ markdownFont: 'mono' });
  assert.equal((await new SettingsService(dir).read()).pageMargins, 'minimal');
  const save = hostArguments.saveDeviceSettings;
  for (const margins of pageMargins)
    assert.equal(save.safeParse([{ pageMargins: margins }]).success, true);
  assert.equal(save.safeParse([{ pageMargins: 'none' }]).success, false);
});

test('text size and line spacing stay as chosen, and a record without them reads as before', async () => {
  const { dir, settings } = await service();
  await writeFile(path.join(dir, 'device-settings.json'), JSON.stringify({ pageMargins: 'small' }));
  assert.equal((await settings.read()).textSize, 'standard');
  assert.equal((await settings.read()).lineSpacing, 'standard');
  await settings.save({ textSize: 'larger' });
  await settings.save({ lineSpacing: 'relaxed' });
  const kept = await new SettingsService(dir).read();
  assert.deepEqual(
    [kept.textSize, kept.lineSpacing, kept.pageMargins],
    ['larger', 'relaxed', 'small'],
  );
  const save = hostArguments.saveDeviceSettings;
  for (const textSize of textSizes) assert.equal(save.safeParse([{ textSize }]).success, true);
  for (const lineSpacing of lineSpacings)
    assert.equal(save.safeParse([{ lineSpacing }]).success, true);
  assert.equal(save.safeParse([{ textSize: '24px' }]).success, false);
  assert.equal(save.safeParse([{ lineSpacing: 3 }]).success, false);
});

test("the reader's role and project are kept per KB on the device, not in the KB", async () => {
  const { dir, settings } = await service();
  await settings.save({ skillAudiences: { 'kb-1': { role: 'editor', project: 'thesis' } } });
  await settings.save({ skillAudiences: { 'kb-2': { role: '研究者' } } });
  await settings.save({ skillAudiences: { 'kb-1': { project: 'thesis' } } });
  assert.deepEqual((await new SettingsService(dir).read()).skillAudiences, {
    'kb-1': { project: 'thesis' },
    'kb-2': { role: '研究者' },
  });
});

test('the CLI and models your AI runs on are kept on the device', async () => {
  const { dir, settings } = await service();
  await settings.save({
    yourAi: { agent: 'antigravity', models: { antigravity: 'anthropic/claude-x' } },
  });
  await settings.save({ theme: 'dark' });
  assert.deepEqual((await new SettingsService(dir).read()).yourAi, {
    agent: 'antigravity',
    models: { antigravity: 'anthropic/claude-x' },
  });
  const save = hostArguments.saveDeviceSettings;
  assert.equal(save.safeParse([{ yourAi: { agent: 'codex', models: {} } }]).success, true);
  assert.equal(save.safeParse([{ yourAi: { agent: 'gpt', models: {} } }]).success, false);
  // A model is passed to a CLI as an argument: never an option or shell syntax.
  for (const model of ['--yolo', 'a b', 'a;rm', '$(x)', ''])
    assert.equal(
      save.safeParse([{ yourAi: { agent: 'codex', models: { codex: model } } }]).success,
      false,
      model,
    );
});

test('a CLI choice this version does not know does not cost it its other settings', async () => {
  const { dir, settings } = await service();
  await writeFile(
    path.join(dir, 'device-settings.json'),
    JSON.stringify({ theme: 'dark', yourAi: { agent: 'other', models: { other: 'model-x' } } }),
  );
  const read = await settings.read();
  assert.equal(read.theme, 'dark');
  assert.deepEqual(read.yourAi, { agent: 'claude', models: {} });
});

test('the runtimes routines may use are added by the person and kept on the device', async () => {
  const { dir, settings } = await service();
  await settings.save({ routineRuntimes: ['javascript'] });
  await settings.save({ theme: 'dark' });
  assert.deepEqual((await new SettingsService(dir).read()).routineRuntimes, ['javascript']);
  await settings.save({ routineRuntimes: [] });
  assert.deepEqual((await settings.read()).routineRuntimes, []);
  const save = hostArguments.saveDeviceSettings;
  for (const runtimes of [['javascript'], ['python'], ['javascript', 'python']])
    assert.equal(save.safeParse([{ routineRuntimes: runtimes }]).success, true, String(runtimes));
  for (const runtimes of [['node'], ['javascript', 'javascript'], ['python', 'python']])
    assert.equal(save.safeParse([{ routineRuntimes: runtimes }]).success, false, String(runtimes));
});

test('a damaged or hostile record becomes the defaults rather than an error', async () => {
  const { dir, settings } = await service();
  await writeFile(path.join(dir, 'device-settings.json'), '{"theme":"neon","layouts":42}');
  assert.deepEqual(await settings.read(), defaults);
  await settings.save({ theme: 'dark' });
  assert.equal((await settings.read()).theme, 'dark');
});

test('the request validator bounds what a renderer may store', () => {
  const save = hostArguments.saveDeviceSettings;
  assert.equal(save.safeParse([{ theme: 'dark' }]).success, true);
  assert.equal(save.safeParse([{ editorAssistance: false }]).success, true);
  assert.equal(save.safeParse([{ editorAssistance: 'false' }]).success, false);
  for (const markdownFont of markdownFonts)
    assert.equal(save.safeParse([{ markdownFont }]).success, true);
  assert.equal(save.safeParse([{ layouts: { workspace: '{"explorer":30}' } }]).success, true);
  assert.equal(save.safeParse([{ theme: 'neon' }]).success, false);
  assert.equal(save.safeParse([{ language: 'en' }]).success, true);
  assert.equal(save.safeParse([{ language: 'fr' }]).success, false);
  assert.equal(save.safeParse([{ markdownFont: 'comic' }]).success, false);
  assert.equal(save.safeParse([{ layouts: { workspace: 'x'.repeat(5000) } }]).success, false);
  // The key the pane library writes for the three-pane workspace is 67 characters.
  const workspaceKey = 'react-resizable-panels:irori-workspace:explorer:workspace:assistant';
  assert.equal(save.safeParse([{ layouts: { [workspaceKey]: '{}' } }]).success, true);
  assert.equal(save.safeParse([{ layouts: { ['k'.repeat(161)]: '{}' } }]).success, false);
  assert.equal(save.safeParse([{ skillAudiences: { kb: { role: 'editor' } } }]).success, true);
  assert.equal(save.safeParse([{ skillAudiences: { kb: {} } }]).success, true);
  assert.equal(save.safeParse([{ skillAudiences: { kb: { role: 'a b' } } }]).success, false);
  assert.equal(save.safeParse([{ skillAudiences: { kb: { project: '../x' } } }]).success, false);
});

test('the hearth theme is a choice of its own, and its window frame is dark', async () => {
  const { dir, settings } = await service();
  await settings.save({ theme: 'hearth' });
  assert.equal((await new SettingsService(dir).read()).theme, 'hearth');
  assert.equal(hostArguments.saveDeviceSettings.safeParse([{ theme: 'hearth' }]).success, true);
  assert.equal(nativeThemeSource('hearth'), 'dark');
  assert.equal(nativeThemeSource('system'), 'system');
  assert.equal(nativeThemeSource('light'), 'light');
});

test('restore replaces a saved set of window choices, preserves an absent one and leaves device-only layouts alone', async () => {
  const { settings } = await service();
  const lanes = { lab: { lanes: ['a', 'b'], focus: 'a' } };
  await settings.save({
    windowItems: { version: true },
    layouts: { dock: 'size' },
    lanes,
    automaticUpdateChecks: false,
  });
  assert.deepEqual((await settings.save({ theme: 'dark' }, 'restore')).windowItems, {
    version: true,
  });
  const restored = await settings.save({ windowItems: {} }, 'restore');
  assert.deepEqual(restored.windowItems, {});
  assert.equal(windowItemsShown(restored.windowItems).version, false);
  assert.deepEqual(restored.layouts, { dock: 'size' });
  const reset = await settings.save({}, 'resetPanels');
  assert.deepEqual(reset.layouts, {});
  assert.deepEqual(reset.lanes, lanes);
  assert.equal(reset.automaticUpdateChecks, false);
  assert.equal(reset.theme, 'dark');
});
