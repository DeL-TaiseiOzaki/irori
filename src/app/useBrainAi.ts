import { useEffect, useState } from 'react';
import type { AgentEvent, AgentId } from '../domain/types';
import { appendConversationEvents, trimConversation, withRequests } from '../domain/conversation';
import { requestEnded } from '../domain/agent-log';
import { errorText } from './ErrorMessage';
import { hostEvents } from './host-events';

const host = window.irori;

/** What this view keeps of a conversation: its steps push no message out (ADR 117). */
const newest = (events: AgentEvent[]) => trimConversation(events, 120, undefined, 120).events;

export interface BrainAi {
  events: AgentEvent[];
  running: boolean;
  ready: boolean;
  error: string;
}

/**
 * A conversation as a page outside its column follows it: its events with the live
 * requests, and whether a run is in progress. Without a conversation id it follows the
 * owner's conversation on show, the one running first. Events stream in; a run's start
 * or end reads the conversation again.
 */
export function useBrainAi(scopeId: string, agent: AgentId, conversationId?: string): BrainAi {
  const [state, setState] = useState<BrainAi>({
    events: [],
    running: false,
    ready: false,
    error: '',
  });
  const [reread, setReread] = useState(0);
  useEffect(() => {
    let current = true;
    let shown = conversationId;
    let controlRevision = 0;
    // Streamed events join the state once per frame; a window without frames (hidden
    // or throttled) takes them within a moment, and on its return.
    let pending: AgentEvent[] = [];
    let frame: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      clearTimeout(timer);
      frame = timer = undefined;
      if (!pending.length) return;
      const batch = pending;
      pending = [];
      setState((previous) => ({
        ...previous,
        running: true,
        events: newest(appendConversationEvents(previous.events, batch)),
      }));
    };
    const schedule = () => {
      if (frame !== undefined || timer !== undefined) return;
      if (!document.hidden) frame = requestAnimationFrame(flush);
      timer = setTimeout(flush, 250);
    };
    const onVisible = () => {
      if (!document.hidden) flush();
    };
    document.addEventListener('visibilitychange', onVisible);
    void (async () => {
      while (current) {
        const before = controlRevision;
        const value = await host.agentConversation(scopeId, agent, conversationId);
        if (!current) return;
        // Request/run controls can race the host snapshot. Reread for them;
        // ordinary fragments must not restart a full-history read indefinitely.
        if (before !== controlRevision) continue;
        shown = value.id;
        // Events taken in while it was read land first and give way to it, as they did one by one.
        flush();
        setState({
          // The runs a rewind replaced are read in the column, not told of here (ADR 106).
          events: newest(withRequests(value).filter((event) => !event.redone)),
          running: !!value.activeRunId,
          ready: true,
          error: '',
        });
        return;
      }
    })().catch(
      (error) => current && setState((previous) => ({ ...previous, error: errorText(error) })),
    );
    const stop = hostEvents.onEvent((event) => {
      if (event.type !== 'agent') return;
      const incoming = event.event;
      if (incoming.scopeId !== scopeId) return;
      if (conversationId && incoming.conversationId !== conversationId) return;
      // A run of another conversation shows here only when it is the owner's on show.
      if (incoming.type === 'done' || incoming.role === 'user') {
        controlRevision++;
        // What arrived before it lands first, in the order it came.
        flush();
        setReread((value) => value + 1);
      } else if (!conversationId && shown && incoming.conversationId !== shown) return;
      else {
        if (incoming.type === 'permission' || incoming.type === 'question' || incoming.resolved)
          controlRevision++;
        pending.push(incoming);
        schedule();
      }
    });
    return () => {
      // Events taken in before the next read still land, as they did one by one.
      flush();
      current = false;
      stop();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [scopeId, agent, reread, conversationId]);
  return state;
}

/** The request a waiting run asks the person to answer, if any. */
export function openRequest(ai: BrainAi) {
  if (!ai.running) return undefined;
  for (let index = ai.events.length - 1; index >= 0; index--) {
    const event = ai.events[index];
    if (
      (event.type === 'permission' || event.type === 'question') &&
      !requestEnded(ai.events, index)
    )
      return event;
  }
  return undefined;
}
