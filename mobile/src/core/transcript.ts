import { eventTarget, type AgentEvent } from './shared';

/*
 * A conversation's events as the lines the app shows, the way the desktop's
 * window and the phone page show them: messages, one step per tool call with
 * its result joined in, requests, errors and the end of each run. Everything
 * an agent wrote stays text.
 */

export type TranscriptPart = { code: boolean; text: string };

export type TranscriptItem =
  | { kind: 'user'; key: string; text: string }
  | { kind: 'agent'; key: string; parts: TranscriptPart[] }
  | {
      kind: 'tool';
      key: string;
      verb: string;
      target: string;
      details?: string;
      result?: string;
    }
  | { kind: 'request'; key: string; question: boolean; text: string }
  | { kind: 'status'; key: string; text: string }
  | { kind: 'error'; key: string; text: string }
  | { kind: 'done'; key: string; outcome: 'completed' | 'cancelled' | 'failed' };

/** Text with fenced code blocks kept apart. */
export function textParts(text: string): TranscriptPart[] {
  return text
    .split(/^```[^\n]*\n?/m)
    .map((part, index) =>
      index % 2 ? { code: true, text: part.replace(/\n$/, '') } : { code: false, text: part },
    )
    .filter((part) => part.code || part.text.trim());
}

export function transcript(events: AgentEvent[]): TranscriptItem[] {
  const items: TranscriptItem[] = [];
  const calls = new Map<string, Extract<TranscriptItem, { kind: 'tool' }>>();
  const keys = new Set<string>();
  const keyOf = (event: AgentEvent, index: number) => {
    let key = event.id ?? `${event.runId}:${index}`;
    while (keys.has(key)) key += '+';
    keys.add(key);
    return key;
  };
  events.forEach((event, index) => {
    if (event.resolved) return;
    if (event.role === 'user') {
      items.push({ kind: 'user', key: keyOf(event, index), text: event.text });
      return;
    }
    switch (event.type) {
      case 'text': {
        const parts = textParts(event.text);
        if (parts.length) items.push({ kind: 'agent', key: keyOf(event, index), parts });
        return;
      }
      case 'tool': {
        const call = event.call && `${event.runId}:${event.call}`;
        const step = call ? calls.get(call) : undefined;
        // A result reported apart joins its call's step; a CLI's other reports
        // on the call show nothing of their own.
        if (step) {
          if (event.result && event.details) step.result = event.details;
          return;
        }
        const item: Extract<TranscriptItem, { kind: 'tool' }> = {
          kind: 'tool',
          key: keyOf(event, index),
          verb: event.text,
          target: eventTarget(event.details),
          ...(event.details && { details: event.details }),
        };
        items.push(item);
        if (call && !event.result) calls.set(call, item);
        return;
      }
      case 'permission':
      case 'question':
        items.push({
          kind: 'request',
          key: keyOf(event, index),
          question: event.type === 'question',
          text: event.text,
        });
        return;
      case 'error':
        items.push({ kind: 'error', key: keyOf(event, index), text: event.text });
        return;
      case 'done':
        items.push({
          kind: 'done',
          key: keyOf(event, index),
          outcome:
            event.outcome === 'completed' || event.outcome === 'cancelled'
              ? event.outcome
              : 'failed',
        });
        return;
      default:
        if (event.text.trim())
          items.push({ kind: 'status', key: keyOf(event, index), text: event.text });
    }
  });
  return items;
}
