import path from 'node:path';
import { SerialQueue } from './serial-queue';
import { readRecord, writeLocalJson, type RecordRead } from './local-json';
import type { DeviceSettings } from '../domain/types';
import {
  defaultDeviceSettings,
  deviceSettingsSchema,
  mergeDeviceSettings,
} from '../domain/settings';

export type SettingsWrite = 'merge' | 'restore' | 'resetPanels';

/** The saved preferences; one this version cannot read takes its default, the others stand. */
function readSettings(value: unknown): RecordRead<DeviceSettings> {
  const whole = deviceSettingsSchema.safeParse(value);
  if (whole.success) return { value: whole.data };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const unread = new Set(whole.error.issues.map((issue) => String(issue.path[0])));
  const parsed = deviceSettingsSchema.safeParse(
    Object.fromEntries(Object.entries(value).filter(([key]) => !unread.has(key))),
  );
  return parsed.success ? { value: parsed.data, dropped: [...unread] } : undefined;
}

/**
 * Device preferences that must survive a restart. The renderer is loaded from a
 * file URL, where browser storage is not kept between sessions, so anything the
 * reader chooses is written here instead.
 */
export class SettingsService {
  private queue = new SerialQueue();
  private file: string;
  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'device-settings.json');
  }
  /** Once every save asked for so far has ended. */
  idle() {
    return this.queue.idle();
  }
  async read(): Promise<DeviceSettings> {
    // A damaged file is set aside and what cannot be read becomes the defaults;
    // preferences are not worth refusing to start over. The person is told where
    // the old file was kept.
    return readRecord(this.file, defaultDeviceSettings(), readSettings);
  }
  async save(
    patch: Partial<DeviceSettings>,
    operation: SettingsWrite = 'merge',
  ): Promise<DeviceSettings> {
    return this.queue.run(async () => {
      const merged = mergeDeviceSettings(await this.read(), patch);
      // A saved map is the complete selection, including an empty one. Older
      // environments without that field have no opinion about this device.
      if (operation === 'restore' && patch.windowItems !== undefined)
        merged.windowItems = patch.windowItems;
      if (operation === 'resetPanels') merged.layouts = {};
      const next = deviceSettingsSchema.parse(merged);
      await writeLocalJson(this.file, next);
      return next;
    });
  }
}
