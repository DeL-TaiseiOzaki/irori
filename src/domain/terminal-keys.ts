/** A key that copies or pastes in the terminal instead of reaching the shell. */
export type TerminalClipboardKey = 'copy' | 'paste';

type Key = Pick<
  KeyboardEvent,
  'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'isComposing'
>;

/**
 * What a key does with the clipboard in the terminal on Windows and Linux, as their other
 * terminals have it: Ctrl+C copies the selection, and without one stays the shell's
 * interrupt; Ctrl+V pastes; Ctrl+Shift+C and Ctrl+Shift+V copy and paste. On macOS ⌘C and
 * ⌘V belong to the Edit menu already, and Ctrl keeps its meaning to the shell.
 */
export function terminalClipboardKey(
  event: Key,
  selection: boolean,
  mac: boolean,
): TerminalClipboardKey | undefined {
  if (mac || event.isComposing || !event.ctrlKey || event.altKey || event.metaKey) return;
  // The letter the layout types, or the key's place when the layout types no Latin letter.
  const letter = /^[a-z]$/i.test(event.key)
    ? event.key.toLowerCase()
    : event.code === 'KeyC'
      ? 'c'
      : event.code === 'KeyV'
        ? 'v'
        : '';
  if (letter === 'v') return 'paste';
  if (letter === 'c' && (selection || event.shiftKey)) return 'copy';
  return;
}
