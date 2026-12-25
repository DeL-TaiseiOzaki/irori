import { useSyncExternalStore } from 'react';

/**
 * One of the person's messages being edited, to go on from before it (ADR 017 D6). It is its
 * conversation's, for as long as the window is open: the column's own draft waits beside it, and
 * neither that nor what the device keeps of it ever holds the old instruction.
 */
export interface MessageEdit {
  text: string;
  /** The message it replaces, until the send has set that one aside. */
  eventId?: string;
  /** What irori says before the words of a handed task. */
  preamble?: string;
}

const edits = new Map<string, MessageEdit>();
const listeners = new Set<() => void>();
function watch(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const messageEdit = (conversationId = '') => edits.get(conversationId);
/** Begins or changes the edit of a conversation; without one, ends it. */
export function setMessageEdit(conversationId: string, edit?: MessageEdit) {
  if (edit) edits.set(conversationId, edit);
  else edits.delete(conversationId);
  for (const listener of listeners) listener();
}
export const useMessageEdit = (conversationId?: string) =>
  useSyncExternalStore(watch, () => messageEdit(conversationId));
