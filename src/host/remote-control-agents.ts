import { t } from '../domain/i18n';
import type { AgentService } from '../agents/service';
import type { Conversation, ConversationRow } from '../domain/conversation';
import type { RemoteControlHost } from './remote-control';
import type { RemoteHosts } from './remote-hosts';

/** How long a phone waits for a host to be connected; it gives up on a call after 30 seconds. */
const reachWait = 20_000;

/**
 * The agents a phone reaches (ADR 110): the irori agent's and the vaults' of this computer
 * through its AgentService, and those of a vault on an SSH host on that host, as the window's
 * own operations go (ADR 061).
 */
export function remoteControlAgents(
  agents: AgentService,
  remote: RemoteHosts,
  /** Refuses a start on this computer while its files are being changed. */
  canStart: () => void,
  wait = reachWait,
): Pick<
  RemoteControlHost,
  | 'reach'
  | 'conversations'
  | 'conversation'
  | 'createConversation'
  | 'start'
  | 'queue'
  | 'startNextQueued'
  | 'respond'
  | 'cancel'
> {
  const far = (scopeId: string) => remote.has(scopeId);
  return {
    reach: async (scopeId) => {
      if (!far(scopeId) || remote.connected(scopeId)) return;
      const name = remote.where(scopeId)!.name;
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              Error(
                t(
                  `SSH ホスト「${name}」に接続しています。少し待ってから、もう一度試してください。`,
                  `Connecting to the SSH host "${name}". Try again in a moment.`,
                ),
              ),
            ),
          wait,
        );
      });
      // Nobody may be at the computer to answer `ssh`: a login that asks is theirs to start there.
      const reached = remote.reach(scopeId).catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error);
        throw Error(
          t(
            `SSH ホスト「${name}」に接続できません。パスワードなどの入力が必要な場合は、パソコンの irori で接続してください。\n${reason}`,
            `The SSH host "${name}" could not be reached. If it asks for a password or a code, connect to it in irori on the computer.\n${reason}`,
          ),
        );
      });
      // The connection goes on after the phone stopped waiting for it.
      reached.catch(() => {});
      await Promise.race([reached, late]).finally(() => clearTimeout(timer));
    },
    conversations: (scopeId, workspaceId) =>
      far(scopeId)
        ? remote.agent<ConversationRow[]>('agentConversations', [scopeId])
        : agents.conversationList(scopeId, workspaceId),
    conversation: (scopeId, agent, id, workspaceId) =>
      far(scopeId)
        ? remote.agent<Conversation>('agentConversation', [scopeId, agent, id])
        : agents.conversation(scopeId, agent, id, workspaceId),
    createConversation: (scopeId, agent, workspaceId) =>
      far(scopeId)
        ? remote.agent<string>('createConversation', [scopeId, agent])
        : agents.createConversation(scopeId, agent, workspaceId),
    start: async (input) => {
      if (far(input.scopeId)) return remote.agent<string>('start', [input]);
      canStart();
      return agents.startAccepted(input);
    },
    queue: (input) =>
      far(input.scopeId) ? remote.agent('queueAgentMessage', [input]) : agents.queueMessage(input),
    startNextQueued: (scopeId, conversationId, workspaceId) =>
      far(scopeId)
        ? remote.agent<string | null>('startNextQueued', [scopeId, conversationId])
        : agents.startNextQueued(scopeId, conversationId, canStart, workspaceId),
    // What a run on a host asks is answered there, whoever started it.
    respond: (requestId, allow, answers) =>
      remote.asks(requestId)
        ? remote.respond(requestId, allow, answers)
        : agents.respond(requestId, allow, answers),
    cancel: async (scopeId, conversationId) => {
      if (far(scopeId)) await remote.agent('cancel', [scopeId, conversationId]);
      else await agents.cancel(scopeId, conversationId);
    },
  };
}
