import { useRef } from 'react';
import type { ListedTask } from '../domain/task';
import { scopeRevision, type ScopeRevisions } from '../domain/revisions';
import { useResource } from './useResource';

const host = window.irori;
const none: ListedTask[] = [];

/** Whose tasks are listed: a vault's, or with a workspace the irori agent's there. */
export interface TaskOwner {
  scopeId: string;
  workspaceId?: string;
}

/**
 * The tasks of every owner (ADR 112). Only those of an owner whose files changed are read
 * again; a change of its tasks counts as one. An owner that cannot be read, as a vault whose
 * SSH host is away, has none here: its own screen says why.
 */
export function useListedTasks(owners: readonly TaskOwner[], revisions: ScopeRevisions) {
  const kept = useRef(new Map<string, { revision: number; tasks: ListedTask[] }>());
  const latest = useRef(revisions);
  latest.current = revisions;
  const read = useResource(
    async () => {
      const lists = owners.map(async ({ scopeId, workspaceId }) => {
        const revision = scopeRevision(latest.current, scopeId);
        const owner = `${scopeId}@${workspaceId ?? ''}`;
        const known = kept.current.get(owner);
        if (known?.revision === revision) return known.tasks;
        const tasks = await host.agentTasks(scopeId, workspaceId).then(
          (all) => all.map((task) => ({ ...task, scopeId, workspaceId })),
          () => none,
        );
        kept.current.set(owner, { revision, tasks });
        return tasks;
      });
      return (await Promise.all(lists)).flat();
    },
    [owners],
    { refresh: owners.reduce((sum, { scopeId }) => sum + scopeRevision(revisions, scopeId), 0) },
  );
  return read.data ?? none;
}
