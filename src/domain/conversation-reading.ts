import type { AgentAccess, AgentEvent } from './types';
import type { ConversationSummary, QueuedMessage } from './conversation';

/**
 * What a column has read of one conversation, and what the person did there with its queue.
 * It names the conversation, and so does everyone who reads or changes it: what was read for
 * the conversation on show before is never taken for the one on show now.
 */
export interface Reading {
  of?: string;
  /** Read: until then nothing here says what the conversation holds. */
  ready: boolean;
  /** Why it could not be read. */
  error: string;
  events: AgentEvent[];
  /** Events kept in the conversation but not sent to the view, and lines that could not be read. */
  omitted: { earlier: number; damaged: number };
  /** The conversation's own queue: it waits for that conversation's run alone. */
  queued: QueuedMessage[];
  /** The access its last run used, as the host keeps it. */
  access?: AgentAccess;
  /** Its last run as the host keeps it: null before its first instruction, undefined while it is read. */
  run?: ConversationSummary | null;
  /**
   * One of the person's messages being edited, to go on from before it (ADR 017 D6), with the
   * draft it replaced in the composer.
   */
  editing?: { eventId: string; draft: string; preamble?: string };
  /** Its last run was stopped or failed, or none has run since irori started (ADR 020 D2). */
  held: boolean;
  /**
   * The person let a held queue go on, by a send or 送信を再開 (ADR 034): it does once no run is
   * under way, even when the stopped one is still ending.
   */
  resumed: boolean;
}

export type ReadingChange = Partial<Reading> | ((reading: Reading) => Partial<Reading>);

/** A conversation not read yet: its queue is held. */
export const unread: Reading = {
  ready: false,
  error: '',
  events: [],
  omitted: { earlier: 0, damaged: 0 },
  queued: [],
  held: true,
  resumed: false,
};
/** What has been read of the conversation `of`: nothing, while the reading is another's. */
export const readingOf = (reading: Reading, of: string) => (reading.of === of ? reading : unread);
/** The reading after a change to the conversation `of`; one while it is another's is dropped. */
export function changeReading(reading: Reading, of: string, change: ReadingChange): Reading {
  if (reading.of !== of) return reading;
  const next = { ...reading, ...(typeof change === 'function' ? change(reading) : change), of };
  // With nothing waiting there is nothing left to let go on.
  if (!next.queued.length) next.resumed = false;
  return next;
}

/**
 * Whether the queue goes on now, and why: the person `asked`, or it `follows` a run that
 * completed. Undefined while it waits.
 */
export function queueGoesOn(reading: Reading, running: boolean): 'asked' | 'follows' | undefined {
  if (!reading.ready || running || !reading.queued.length) return undefined;
  if (reading.resumed) return 'asked';
  return reading.held ? undefined : 'follows';
}
