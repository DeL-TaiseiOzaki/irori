import type { AgentEvent } from './types';

/** The calls that start a CLI's own sub-agent, by the names irori gives each CLI's steps. */
const subAgentCall = /^(?:Task|Agent|invoke_subagent)(?!\w)/;

/** Whether a tool event starts a sub-agent or says how one went, by its words. */
export const isSubAgentCall = (text: string) => subAgentCall.test(text);

/**
 * Whether an event is a step of the work, which a conversation leaves to its details, or
 * one it shows (ADR 117). A call that starts a sub-agent is shown, as that sub-agent's row.
 * Kept apart from conversation.ts, which declares its records with zod.
 */
export const isStep = ({
  type,
  text,
  parent,
  delegate,
}: Pick<AgentEvent, 'type' | 'text' | 'parent' | 'delegate'>) =>
  type === 'tool' && (!!parent || !!delegate || !isSubAgentCall(text));
