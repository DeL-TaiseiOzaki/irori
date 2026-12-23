/**
 * Puts text on the system's clipboard at a press of a button. The window grants
 * no page the asynchronous clipboard, so this answers the copy command itself.
 */
export function copyText(text: string) {
  const answer = (event: ClipboardEvent) => {
    event.clipboardData?.setData('text/plain', text);
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  document.addEventListener('copy', answer, { capture: true, once: true });
  try {
    return document.execCommand('copy');
  } finally {
    document.removeEventListener('copy', answer, { capture: true });
  }
}
