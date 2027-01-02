import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { SettingsService } from '../src/host/settings';
import { hostArguments } from '../src/domain/host-requests';
import { defaultDeviceSettings } from '../src/domain/settings';
import { nativeThemeSource, type DeviceSettings } from '../src/domain/types';
import { windowItemDefaults, windowItems, windowItemsShown } from '../src/domain/window-items';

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
  webBookmarks: [],
  columnOrder: [],
};

async function service(t: TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), 'irori settings '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'device-settings.json');
  return { dir, file, settings: new SettingsService(dir) };
}

test('a device without a record starts with the defaults, and a record from before a setting reads it as its default', async (t) => {
  const { file, settings } = await service(t);
  assert.deepEqual(await settings.read(), defaults);
  await writeFile(file, '{"theme":"dark"}');
  assert.deepEqual(await settings.read(), { ...defaults, theme: 'dark' });
});

test('every setting chosen on this device is still chosen after a restart, whatever was chosen since', async (t) => {
  const { dir, settings } = await service(t);
  const chosen: DeviceSettings = {
    theme: 'hearth',
    language: 'ja',
    markdownFont: 'textbook',
    pageMargins: 'minimal',
    textSize: 'larger',
    lineSpacing: 'relaxed',
    editorAssistance: false,
    propertiesFolded: true,
    terminalShell: '/opt/extra shells/zsh',
    automaticUpdateChecks: false,
    hiddenFiles: false,
    vaultAgent: true,
    agentAccess: 'full-access',
    // The pane library's key names every panel of the group, which makes it long.
    layouts: {
      'react-resizable-panels:irori-explorer-contents:my-contents:team-contents':
        '{"my-contents":40,"team-contents":60}',
    },
    skillAudiences: { 'kb-1': { role: '研究者', project: 'thesis' } },
    vaultModels: {
      '0f7d5a3c-2b1e-4c9a-8d6f-1a2b3c4d5e6f:codex': { fixed: { model: 'gpt-x', effort: 'high' } },
    },
    lanes: { lab: { lanes: ['a', 'b'], focus: 'a' } },
    yourAi: { agent: 'antigravity', models: { antigravity: 'anthropic/claude-x' } },
    routineRuntimes: ['javascript', 'python'],
    // Only what was chosen is written, so a default that changes later still reaches the rest.
    windowItems: { branch: true, skill: false },
    setupDone: true,
    lastWorkspace: 'lab',
    webTabs: [{ url: 'https://a.example/', title: 'A' }],
    webBookmarks: [{ url: 'https://app.slack.com/client/T1/C1', name: 'Lab Slack' }],
    columnOrder: ['main', '2', 'files'],
  };
  assert.deepEqual(
    Object.keys(chosen).sort(),
    Object.keys(defaultDeviceSettings()).sort(),
    'a new setting needs a row here',
  );
  for (const [key, value] of Object.entries(chosen)) {
    assert.notDeepEqual(value, defaults[key as keyof typeof defaults], `${key} is not its default`);
    // As the window sends it: one setting, through the check of every request.
    const [patch] = hostArguments.saveDeviceSettings.parse([{ [key]: value }]);
    await settings.save(patch as Partial<DeviceSettings>);
  }
  assert.deepEqual(await new SettingsService(dir).read(), chosen);

  // Turned back off or emptied, a choice is as much a choice.
  const back = {
    editorAssistance: true,
    vaultAgent: false,
    terminalShell: '',
    routineRuntimes: [],
  };
  await settings.save({ ...back, windowItems: { branch: false } });
  assert.deepEqual(await new SettingsService(dir).read(), {
    ...chosen,
    ...back,
    windowItems: { branch: false, skill: false },
  });
});

test('the window shows access, model, skill, sessions and the Sandbox until the person chooses, item by item', () => {
  // A developer's tools are off the window. How a conversation runs (its access, its
  // model) and the skill of a request are set from the column.
  assert.deepEqual(windowItemsShown(), windowItemDefaults);
  assert.deepEqual(
    windowItems.filter((item) => windowItemDefaults[item]),
    ['access', 'model', 'skill', 'sessions', 'sandbox'],
  );
  // An item never chosen follows its default, whatever else was chosen.
  assert.deepEqual(windowItemsShown({ branch: true, skill: false }), {
    ...windowItemDefaults,
    branch: true,
    skill: false,
  });
});

test('a window item, CLI or column this version does not know leaves the other device settings intact', async (t) => {
  const { dir, file, settings } = await service(t);
  const items = { branch: true, terminal: true, minimap: true };
  for (const [unknown, read] of [
    [{ windowItems: items }, { windowItems: { branch: true } }],
    [{ yourAi: { agent: 'other', models: { other: 'model-x' } } }, {}],
    [{ columnOrder: ['main', '../x'] }, {}],
  ]) {
    await writeFile(file, JSON.stringify({ theme: 'dark', ...unknown }));
    assert.deepEqual(await settings.read(), { ...defaults, theme: 'dark', ...read });
    // The record of another version is no damaged one: it is not set aside.
    assert.deepEqual(await readdir(dir), [path.basename(file)], JSON.stringify(unknown));
  }
  // A window of another version may ask for such an item too: it is dropped, not refused.
  assert.deepEqual(hostArguments.saveDeviceSettings.parse([{ windowItems: items }]), [
    { windowItems: { branch: true } },
  ]);
});

test('the request validator bounds what a renderer may store', () => {
  const accepts = (patch: object) => hostArguments.saveDeviceSettings.safeParse([patch]).success;
  const codex = (model: string) => ({ yourAi: { agent: 'codex', models: { codex: model } } });
  for (const patch of [
    { terminalShell: 'x'.repeat(4096) },
    { layouts: { ['k'.repeat(160)]: 'x'.repeat(4096) } },
    { skillAudiences: { kb: {} } },
  ])
    assert.equal(accepts(patch), true, JSON.stringify(patch).slice(0, 100));
  for (const patch of [
    { theme: 'neon' },
    { language: 'fr' },
    { markdownFont: 'comic' },
    { pageMargins: 'none' },
    { textSize: '24px' },
    { lineSpacing: 3 },
    { agentAccess: 'everything' },
    { editorAssistance: 'false' },
    { automaticUpdateChecks: 'false' },
    { hiddenFiles: 'off' },
    { vaultAgent: 'on' },
    { windowItems: { branch: 'on' } },
    { terminalShell: 'x'.repeat(4097) },
    { terminalShell: 'sh\0arg' },
    { layouts: { workspace: 'x'.repeat(4097) } },
    { layouts: { ['k'.repeat(161)]: '{}' } },
    { skillAudiences: { kb: { role: 'a b' } } },
    { skillAudiences: { kb: { project: '../x' } } },
    { routineRuntimes: ['node'] },
    { routineRuntimes: ['javascript', 'javascript'] },
    { columnOrder: ['<b>'] },
    { columnOrder: ['0'] },
    { lanes: { lab: { lanes: ['a', 'b', 'c', 'd'], focus: 'a' } } },
    { lanes: { lab: { lanes: ['a'], focus: 'a', side: 'b' } } },
    { yourAi: { agent: 'gpt', models: {} } },
    // A model is passed to a CLI as an argument: never an option or shell syntax.
    ...['--yolo', 'a b', 'a;rm', '$(x)', ''].map(codex),
  ])
    assert.equal(accepts(patch), false, JSON.stringify(patch).slice(0, 100));
});

test('the system draws its menus dark beside the hearth theme, and as chosen beside the others', () => {
  assert.equal(nativeThemeSource('hearth'), 'dark');
  for (const theme of ['system', 'light', 'dark'] as const)
    assert.equal(nativeThemeSource(theme), theme);
});

test('restoring an environment replaces the window choices it holds and keeps what is this device’s, and Reset sizes clears the panel sizes alone', async (t) => {
  const { settings } = await service(t);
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
  assert.deepEqual(restored.layouts, { dock: 'size' });
  const reset = await settings.save({}, 'resetPanels');
  assert.deepEqual(reset.layouts, {});
  assert.deepEqual(reset.lanes, lanes);
  assert.equal(reset.automaticUpdateChecks, false);
  assert.equal(reset.theme, 'dark');
});
