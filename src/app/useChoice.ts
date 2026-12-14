import { useSyncExternalStore } from 'react';
import { onDeviceSettingsChange } from './device-settings';

/** Read the optimistic device record, including restores and changes in other windows. */
export function useChoice<T>(
  read: () => T,
  save: (value: T) => Promise<unknown>,
  onError: (e: unknown) => void,
) {
  const value = useSyncExternalStore(onDeviceSettingsChange, read);
  function choose(next: T) {
    void save(next).catch(onError);
  }
  return [value, choose] as const;
}
