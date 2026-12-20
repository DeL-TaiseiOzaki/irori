import { useEffect, useState, type ClipboardEvent } from 'react';
import { promptLimit } from '../domain/conversation';
import { t } from '../domain/i18n';

const limit = promptLimit.toLocaleString('en-US');

/** A native maxLength silently inserts a prefix. Reject the whole paste before that happens. */
export function usePromptPaste(text: string, owner?: string) {
  const [rejected, setRejected] = useState(false);
  useEffect(() => setRejected(false), [text, owner]);
  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const field = event.currentTarget;
    if (event.defaultPrevented || field.readOnly) return;
    const pasted = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    const remaining = field.value.length - (field.selectionEnd - field.selectionStart);
    const tooLong = remaining + pasted.length > promptLimit;
    if (tooLong) event.preventDefault();
    setRejected(tooLong);
  }
  const warning = rejected
    ? t(
        `指示は ${limit} 文字までです。上限を超えるため貼り付けませんでした。`,
        `Nothing was pasted. Keep the instruction within ${limit} characters.`,
      )
    : '';
  return { onPaste, warning };
}
