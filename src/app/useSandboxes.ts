import type { ScopeRevisions } from '../domain/revisions';
import { scopeRevision } from '../domain/revisions';
import { sandboxesOf, type PlacedTask, type TaskPlace, type TaskSandbox } from '../domain/task';
import { useResource } from './useResource';

const host = window.irori;

/** A task's Sandbox with what it holds now. */
export type HeldSandbox = PlacedTask & Pick<TaskSandbox, 'files' | 'more'>;
/** What a session works in: its task's Sandbox and those of the tasks it handed over. */
export interface SessionSandboxes {
  own?: HeldSandbox;
  parts: HeldSandbox[];
}

/** An agent at work makes files no watcher reports: its Sandbox is read again this often. */
const readAgain = 5000;
/** The same for a place on an SSH host, which is asked over its connection. */
const askAgain = 15000;

/**
 * The Sandboxes of a conversation, out of the tasks of `places`: the place its own Sandbox
 * would be in first. That one failing to answer is an error; the others are left out.
 */
export function useSandboxes(
  conversationId: string | undefined,
  places: TaskPlace[],
  revisions: ScopeRevisions,
  far: boolean,
  /** Counted up after something was done to one, which is then read at once. */
  again = 0,
  /** The task it was opened in, while it has no instruction yet. */
  joined?: string,
  /** Its frame is mounted and another screen is over it. */
  unseen = false,
) {
  return useResource<SessionSandboxes>(
    async () => {
      const listed = await Promise.all(
        places.map(async (place, index) => ({
          ...place,
          tasks: await host.agentTasks(place.scopeId, place.workspaceId).catch((error) => {
            if (!index) throw error;
            return [];
          }),
        })),
      );
      const { own, parts } = sandboxesOf(conversationId!, listed, joined);
      const held = async (placed: PlacedTask): Promise<HeldSandbox> => ({
        ...placed,
        ...(await host.taskSandbox(placed.scopeId, placed.task.id, placed.workspaceId)),
      });
      const [mine, ...others] = await Promise.all([
        own && held(own),
        // One that went meanwhile is not shown.
        ...parts.map((part) => held(part).catch(() => undefined)),
      ]);
      return {
        ...(mine && { own: mine }),
        parts: others.filter((part) => part !== undefined),
      };
    },
    [conversationId, joined, JSON.stringify(places)],
    {
      enabled: !!conversationId,
      refresh: places.reduce((sum, { scopeId }) => sum + scopeRevision(revisions, scopeId), again),
      interval: far ? askAgain : readAgain,
      unseen,
    },
  );
}
