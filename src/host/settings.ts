import path from 'node:path';
import { SerialQueue } from './serial-queue';
import { readLocalJson, writeLocalJson } from './local-json';
import type { DeviceSettings } from '../domain/types';
import {
  defaultDeviceSettings,
  deviceSettingsSchema,
  mergeDeviceSettings,
} from '../domain/settings';

export type SettingsWrite = 'merge' | 'restore' | 'resetPanels';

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
  async read(): Promise<DeviceSettings> {
    const stored = await readLocalJson(this.file, {});
    const parsed = deviceSettingsSchema.safeParse(stored);
    // A damaged file becomes the defaults; preferences are not worth an error.
    return parsed.success ? parsed.data : defaultDeviceSettings();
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
