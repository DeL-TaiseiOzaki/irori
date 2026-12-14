import { useState } from 'react';

/**
 * One device-wide choice, applied at once and undone if the device record refuses it.
 * The setter takes a value the record already holds, such as one read again.
 */
export function useChoice<T>(
  read: () => T,
  save: (value: T) => Promise<unknown>,
  onError: (e: unknown) => void,
) {
  const [value, setValue] = useState<T>(read);
  function choose(next: T) {
    setValue(next);
    void save(next).catch((error) => {
      // The record has already removed the refused write and kept later choices.
      setValue(read());
      onError(error);
    });
  }
  return [value, choose, setValue] as const;
}
