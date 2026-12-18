/**
 * A keyboard shortcut as this platform writes it: ⌘K and ⇧⌘M on a Mac, Ctrl+K and
 * Ctrl+Shift+M elsewhere. `key` is the key, after `Shift+` when Shift is held too.
 */
export function shortcut(key: string, mac = /Mac/i.test(navigator.platform)) {
  if (!mac) return `Ctrl+${key}`;
  const shift = key.startsWith('Shift+');
  return `${shift ? '⇧' : ''}⌘${shift ? key.slice('Shift+'.length) : key}`;
}
