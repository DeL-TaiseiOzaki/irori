import { useSyncExternalStore } from 'react';
import { currentHiddenFiles, onHiddenFilesChange } from './device-settings';

/** Whether the file lists show hidden files; re-renders when the settings change it. */
export function useHiddenFiles() {
  return useSyncExternalStore(onHiddenFilesChange, currentHiddenFiles);
}
