import type { AgentService } from '../agents/service';
import type { Space, WorkspaceProfile } from '../domain/types';
import { externalJobPrompt, externalJobTitle } from '../../prompts/external-job';
import type { ExternalAccessHost } from './external-access';

/** The same native-agent start boundary as the window, with server-owned scope/access. */
export function externalAgentHost(options: {
  agents: Pick<AgentService, 'createConversation' | 'startAccepted' | 'cancelRun'>;
  workspaces(): Promise<WorkspaceProfile[]>;
  vaults(): Space[];
  canStart(): void;
  inWorkspace<T>(id: string, request: () => Promise<T>): Promise<T>;
}): ExternalAccessHost {
  const localVaults = () => options.vaults().filter((space) => !space.host);
  return {
    catalog: async () => {
      const vaults = localVaults();
      const local = new Set(vaults.map((space) => space.scopeId));
      return {
        workspaces: (await options.workspaces()).map((workspace) => ({
          id: workspace.id,
          name: workspace.name,
          scopeIds: workspace.scopeIds.filter((id) => local.has(id)),
        })),
        vaults: vaults.map(({ scopeId, name }) => ({ scopeId, name })),
      };
    },
    start: (job, connection, bindConversation) =>
      options.inWorkspace(connection.workspaceId, async () => {
        const workspace = (await options.workspaces()).find(
          (item) => item.id === connection.workspaceId,
        );
        const vault = localVaults().find((item) => item.scopeId === job.scopeId);
        if (
          !workspace?.scopeIds.includes(job.scopeId) ||
          !vault ||
          !connection.scopeIds.includes(job.scopeId)
        )
          throw Error('This external connection can no longer address that vault.');
        options.canStart();
        const conversationId = options.agents.createConversation(job.scopeId, connection.agent);
        await bindConversation(conversationId);
        options.canStart();
        const runId = await options.agents.startAccepted(
          {
            scopeId: job.scopeId,
            agent: connection.agent,
            access: connection.access,
            conversationId,
            prompt: externalJobPrompt(connection.label, job.id, job.task),
          },
          undefined,
          externalJobTitle(connection.label, job.id),
          true,
        );
        return { conversationId, runId };
      }),
    cancel: (runId) => options.agents.cancelRun(runId),
  };
}
