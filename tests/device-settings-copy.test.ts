import assert from 'node:assert/strict';
import test from 'node:test';
import type { DeviceSettings, HostEvent } from '../src/domain/types';
import { defaultDeviceSettings, mergeDeviceSettings } from '../src/domain/settings';

// The window's copy of the device record (src/app/device-settings.ts) against a stand-in
// host whose writes finish only when the test lets them, as a slow disk would.
type Write = {
  patch: Partial<DeviceSettings>;
  finish: () => void;
  refuse: () => void;
};
let record: DeviceSettings;
let writes: Write[] = [];
let written = () => {};
let receive: (event: HostEvent) => void;
(globalThis as unknown as { window: unknown }).window = {
  irori: {
    deviceSettings: async () => record,
    onEvent(callback: typeof receive) {
      receive = callback;
      return () => {};
    },
    saveDeviceSettings: (patch: Partial<DeviceSettings>) =>
      new Promise<DeviceSettings>((resolve, reject) => {
        writes.push({
          patch,
          finish: () => resolve((record = mergeDeviceSettings(record, patch))),
          refuse: () => reject(new Error('refused')),
        });
        written();
      }),
  },
};
// What the page's stylesheet reads of the choices.
const dataset: Record<string, string> = {};
(globalThis as unknown as { document: unknown }).document = { documentElement: { dataset } };
let opened = 0;
/** A window just opened on a device that saved only `saved`: the module keeps one copy for each. */
async function open(saved: Partial<DeviceSettings> = {}) {
  record = { ...defaultDeviceSettings(), ...saved };
  writes = [];
  const settings = (await import(
    `../src/app/device-settings.ts?window=${++opened}`
  )) as typeof import('../src/app/device-settings');
  await settings.loadDeviceSettings();
  return settings;
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** The oldest write still waiting that carries this choice, once there is one. */
async function writeOf(key: keyof DeviceSettings) {
  for (;;) {
    const index = writes.findIndex((write) => key in write.patch);
    if (index >= 0) return writes.splice(index, 1)[0];
    await new Promise<void>((resolve) => (written = resolve));
  }
}
// A copy that loses a choice would leave a test waiting on a write; each fails instead.
const limit = { timeout: 2000 };

test(
  "a choice is read at once, and an earlier write's answer does not take it back",
  limit,
  async () => {
    const settings = await open();
    const guide = settings.chooseSetupDone(true);
    const folded = settings.choosePropertiesFolded(true);
    assert.equal(settings.currentSetupDone(), true);
    assert.equal(settings.currentPropertiesFolded(), true);
    // The first write is done before the second: its answer knows nothing of the fold.
    (await writeOf('setupDone')).finish();
    await guide;
    assert.equal(record.propertiesFolded, false);
    assert.equal(settings.currentPropertiesFolded(), true);
    assert.equal(settings.currentSetupDone(), true);
    (await writeOf('propertiesFolded')).finish();
    await folded;
    assert.equal(settings.currentPropertiesFolded(), true);
    assert.equal(record.propertiesFolded, true);
  },
);

test('a refused choice is undone, and a choice made meanwhile is kept', limit, async () => {
  const settings = await open();
  const refused = settings.chooseVaultAgent(true);
  const kept = settings.choosePropertiesFolded(true);
  assert.equal(settings.currentVaultAgent(), true);
  (await writeOf('vaultAgent')).refuse();
  await assert.rejects(refused, /refused/);
  assert.equal(settings.currentVaultAgent(), false);
  assert.equal(settings.currentPropertiesFolded(), true);
  (await writeOf('propertiesFolded')).finish();
  await kept;
});

test('a setting chosen twice stays at the later choice, whichever is refused', limit, async () => {
  const settings = await open({ theme: 'hearth' });
  let heard: string | undefined;
  const stop = settings.onDeviceSettingsChange(() => (heard = settings.currentTheme()));
  /** Both what the window's controls were last told and what its stylesheet reads. */
  const shows = (theme: string, when: string) =>
    assert.deepEqual([heard, dataset.theme], [theme, theme], when);
  try {
    let earlier = settings.chooseTheme('dark');
    let later = settings.chooseTheme('light');
    shows('light', 'chosen');
    (await writeOf('theme')).refuse();
    await assert.rejects(earlier, /refused/);
    shows('light', 'the earlier refused');
    (await writeOf('theme')).refuse();
    await assert.rejects(later, /refused/);
    shows('hearth', 'both refused');

    earlier = settings.chooseTheme('dark');
    later = settings.chooseTheme('light');
    const slow = await writeOf('theme');
    (await writeOf('theme')).finish();
    await later;
    slow.refuse();
    await assert.rejects(earlier, /refused/);
    shows('light', 'the later saved, then the earlier refused');
  } finally {
    stop();
  }
});

test(
  "a pane's size holds while it waits to be written and after another choice is answered",
  limit,
  async () => {
    const settings = await open();
    settings.layoutStorage.setItem('stage', '[30,70]');
    assert.equal(settings.layoutStorage.getItem('stage'), '[30,70]');
    const folded = settings.choosePropertiesFolded(true);
    (await writeOf('propertiesFolded')).finish();
    await folded;
    assert.equal(settings.layoutStorage.getItem('stage'), '[30,70]');
    // The size is written once the drag settles, and kept as the record keeps it.
    const write = await writeOf('layouts');
    assert.deepEqual(write.patch, { layouts: { stage: '[30,70]' } });
    write.finish();
    await settle();
    assert.equal(settings.layoutStorage.getItem('stage'), '[30,70]');
    assert.equal(record.layouts.stage, '[30,70]');
  },
);

test('the host merges a patch as the window shows it', () => {
  const lab = { lanes: ['a', 'b'], focus: 'a' };
  const kept = { layouts: { a: '1' }, windowItems: { model: true }, lanes: { w1: lab } };
  const chosen = {
    ...defaultDeviceSettings(),
    ...kept,
    skillAudiences: { 'kb-1': { role: 'editor', project: 'thesis' } },
  };
  // What is kept under a key of its own changes that key and leaves the others.
  for (const [patch, merged] of [
    [{ layouts: { b: '2' } }, { layouts: { a: '1', b: '2' } }],
    [{ windowItems: { access: false } }, { windowItems: { model: true, access: false } }],
    [
      { lanes: { w2: { lanes: ['c'], focus: 'c' } } },
      { lanes: { w1: lab, w2: { lanes: ['c'], focus: 'c' } } },
    ],
    [
      { skillAudiences: { 'kb-2': { role: '研究者' } } },
      { skillAudiences: { ...chosen.skillAudiences, 'kb-2': { role: '研究者' } } },
    ],
    // One vault's choice is replaced whole: the role left out is no longer chosen.
    [
      { skillAudiences: { 'kb-1': { project: 'thesis' } } },
      { skillAudiences: { 'kb-1': { project: 'thesis' } } },
    ],
    // A value left undefined stays as it was.
    [{ theme: undefined, layouts: undefined }, {}],
  ] as [Partial<DeviceSettings>, Partial<DeviceSettings>][])
    assert.deepEqual(
      mergeDeviceSettings(chosen, patch),
      { ...chosen, ...merged },
      Object.keys(patch).join(),
    );
});

test(
  'a stale acknowledgement cannot overwrite another window and each write carries just the changed switch',
  limit,
  async () => {
    const settings = await open();
    const unwatch = settings.watchDeviceSettings();
    let notified = false;
    const stop = settings.onDeviceSettingsChange(() => {
      notified = settings.currentWindowItems().version && settings.currentWindowItems().branch;
    });
    try {
      const broadcast = (item: DeviceSettings['windowItems']) =>
        receive({ type: 'deviceSettings', settings: { ...record, windowItems: item } });
      broadcast({ version: false, branch: false });
      const saving = settings.chooseWindowItems({ branch: true });
      const write = await writeOf('windowItems');
      assert.deepEqual(write.patch, { windowItems: { branch: true } });
      broadcast({ version: true, branch: false });
      assert.equal(notified, true);
      assert.equal(settings.currentWindowItems().version, true);
      assert.equal(settings.currentWindowItems().branch, true);
      broadcast({ version: true, branch: true });
      write.finish();
      await saving;
      assert.equal(settings.currentWindowItems().version, true);
      assert.equal(settings.currentWindowItems().branch, true);
    } finally {
      stop();
      unwatch();
    }
  },
);
