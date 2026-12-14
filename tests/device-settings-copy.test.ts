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
let record: DeviceSettings = defaultDeviceSettings();
const writes: Write[] = [];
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
      }),
  },
};
const settings = await import('../src/app/device-settings');
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** The oldest write still waiting that carries this choice. */
function writeOf(key: keyof DeviceSettings) {
  const index = writes.findIndex((write) => key in write.patch);
  assert.ok(index >= 0, `no write of ${key} is waiting`);
  return writes.splice(index, 1)[0];
}
// A copy that loses a choice would leave a test waiting on a write; each fails instead.
const limit = { timeout: 2000 };

test('a choice is read at once, before its write is done', limit, async () => {
  await settings.loadDeviceSettings();
  const folded = settings.choosePropertiesFolded(true);
  assert.equal(settings.currentPropertiesFolded(), true);
  writeOf('propertiesFolded').finish();
  await folded;
  assert.equal(settings.currentPropertiesFolded(), true);
});

test("an earlier write's answer does not take back a later choice", limit, async () => {
  const guide = settings.chooseSetupDone(true);
  const folded = settings.choosePropertiesFolded(false);
  // The first write is done before the second: its answer knows nothing of the fold.
  writeOf('setupDone').finish();
  await guide;
  assert.equal(settings.currentPropertiesFolded(), false);
  assert.equal(settings.currentSetupDone(), true);
  writeOf('propertiesFolded').finish();
  await folded;
  assert.equal(settings.currentPropertiesFolded(), false);
  assert.equal(record.propertiesFolded, false);
});

test('a refused choice is undone, and a choice made meanwhile is kept', limit, async () => {
  const refused = settings.chooseVaultAgent(!settings.currentVaultAgent());
  const before = !settings.currentVaultAgent();
  const kept = settings.choosePropertiesFolded(true);
  writeOf('vaultAgent').refuse();
  await assert.rejects(refused, /refused/);
  assert.equal(settings.currentVaultAgent(), before);
  assert.equal(settings.currentPropertiesFolded(), true);
  writeOf('propertiesFolded').finish();
  await kept;
});

test(
  "a pane's size holds while it waits to be written and after another choice is answered",
  limit,
  async () => {
    settings.layoutStorage.setItem('stage', '[30,70]');
    assert.equal(settings.layoutStorage.getItem('stage'), '[30,70]');
    const folded = settings.choosePropertiesFolded(false);
    writeOf('propertiesFolded').finish();
    await folded;
    assert.equal(settings.layoutStorage.getItem('stage'), '[30,70]');
    // The size is written once the drag settles, and kept as the record keeps it.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const write = writeOf('layouts');
    assert.deepEqual(write.patch, { layouts: { stage: '[30,70]' } });
    write.finish();
    await settle();
    assert.equal(settings.layoutStorage.getItem('stage'), '[30,70]');
    assert.equal(record.layouts.stage, '[30,70]');
  },
);

test('the host merges a patch as the window shows it', () => {
  const base = defaultDeviceSettings();
  const merged = mergeDeviceSettings(
    { ...base, layouts: { a: '1' }, windowItems: { model: true } },
    { layouts: { b: '2' }, windowItems: { access: false }, theme: undefined },
  );
  assert.deepEqual(merged.layouts, { a: '1', b: '2' });
  assert.deepEqual(merged.windowItems, { model: true, access: false });
  assert.equal(merged.theme, base.theme);
});

test(
  'a stale acknowledgement cannot overwrite another window and each write carries just the changed switch',
  limit,
  async () => {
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
      const write = writeOf('windowItems');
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
