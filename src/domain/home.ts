import type { ConversationSummary } from './conversation';
import { mostPressing, type RunState } from './run-state';
import type { TaskSummary } from './task';

/**
 * The home's list of sessions (ADR 113 decisions 4 and 5): every conversation of every
 * workspace, grouped by task, in the list itself, the archive or the trash.
 */

/** The days the trash keeps a conversation before it is deleted for good. */
export const trashDays = 30;

/** A conversation as the home lists it. */
export interface HomeSession extends ConversationSummary {
  /** Whose it is: a vault, or the irori agent. */
  scopeId: string;
  irori?: true;
  /** The irori agent's: the workspace it is kept in. */
  workspace?: string;
  /**
   * The vaults it is about: a vault agent's own; the irori agent's chosen ones and its
   * work center, or else those its work reached.
   */
  vaults: string[];
  /** Its run waits for an answer from the person. */
  waiting?: true;
  /** When it was put in the trash. */
  trashed?: string;
}
/** A task with the place it is in: a vault, or the irori agent's place in a workspace. */
export interface HomeTask extends TaskSummary {
  scopeId: string;
  workspace?: string;
}
export interface HomeSessions {
  sessions: HomeSession[];
  tasks: HomeTask[];
}

/** Where a session or a task is listed. */
export const homePlaces = ['list', 'archive', 'trash'] as const;
export type HomePlace = (typeof homePlaces)[number];

/** A session in a row, and whether another session of the row handed it its work. */
export interface HomeLine {
  session: HomeSession;
  state: RunState;
  handed?: true;
}
/** A row of the home: a task with its sessions, or a session of no task with what it handed on. */
export interface HomeRow {
  id: string;
  task?: HomeTask;
  title: string;
  /** Newest first, each followed by the sessions it handed work to. */
  lines: HomeLine[];
  /** The state that needs the person most, of all its sessions. */
  state: RunState;
  vaults: string[];
  pinned: boolean;
  updatedAt: string;
}

const newestFirst = (a: { updatedAt: string }, b: { updatedAt: string }) =>
  b.updatedAt.localeCompare(a.updatedAt);

/**
 * The rows of each place, pinned ones first and then the newest. A task is in the archive
 * or the trash once every session of it is: until then a session put there is a row of
 * its own there, and the task stays in the list with the others. A sub-session is where
 * the session that handed it its work is, unless it was put away by itself.
 */
export function homeRows(
  { sessions, tasks }: HomeSessions,
  stateOf: (session: HomeSession) => RunState,
): Record<HomePlace, HomeRow[]> {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  // Only the irori agent hands work on, so what it handed hands nothing further.
  const parentOf = (session: HomeSession) => {
    const parent = session.handedBy ? byId.get(session.handedBy) : undefined;
    return parent?.irori ? parent : undefined;
  };
  const putIn = (session: HomeSession): HomePlace =>
    session.trashed ? 'trash' : session.archived ? 'archive' : 'list';
  const placeOf = (session: HomeSession): HomePlace => {
    const own = putIn(session);
    const parent = parentOf(session);
    return own === 'list' && parent ? putIn(parent) : own;
  };
  const taskOf = (session: HomeSession) => {
    const own = taskById.get(session.task ?? session.id);
    // The work folder of a handed task is a part of the task that handed it.
    return (own?.partOf && taskById.get(own.partOf)) || own;
  };

  const handed = new Map<string, HomeSession[]>();
  const first: HomeSession[] = [];
  for (const session of [...sessions].sort(newestFirst)) {
    const parent = parentOf(session);
    if (parent && placeOf(parent) === placeOf(session))
      handed.set(parent.id, [...(handed.get(parent.id) ?? []), session]);
    else first.push(session);
  }
  const groups = new Map<string, { task?: HomeTask; sessions: HomeSession[] }>();
  for (const session of first) {
    const task = taskOf(session);
    const key = task?.id ?? session.id;
    groups.set(key, { task, sessions: [...(groups.get(key)?.sessions ?? []), session] });
  }

  const rows: Record<HomePlace, HomeRow[]> = { list: [], archive: [], trash: [] };
  const add = (place: HomePlace, members: HomeSession[], task?: HomeTask) => {
    const lines = members.flatMap((session): HomeLine[] => [
      { session, state: stateOf(session) },
      ...(handed.get(session.id) ?? []).map((sub) => ({
        session: sub,
        state: stateOf(sub),
        handed: true as const,
      })),
    ]);
    rows[place].push({
      id: task?.id ?? members[0].id,
      ...(task && { task }),
      title: task?.title ?? members[0].title,
      lines,
      state: mostPressing(lines.map((line) => line.state)),
      vaults: [...new Set(lines.flatMap((line) => line.session.vaults))],
      pinned: lines.some((line) => line.session.pinned),
      updatedAt: lines.map((line) => line.session.updatedAt).reduce((a, b) => (a > b ? a : b)),
    });
  };
  for (const { task, sessions: members } of groups.values()) {
    const inPlace = (place: HomePlace) => members.filter((session) => placeOf(session) === place);
    const listed = inPlace('list');
    if (listed.length) add('list', listed, task);
    for (const place of ['archive', 'trash'] as const) {
      const put = inPlace(place);
      if (task && put.length === members.length) add(place, put, task);
      else for (const session of put) add(place, [session]);
    }
  }
  for (const place of homePlaces)
    rows[place].sort((a, b) => Number(b.pinned) - Number(a.pinned) || newestFirst(a, b));
  return rows;
}

/**
 * Whether a row can go on as one more session of a task: it is one session of no task, with
 * nothing handed on, and its work is where the task's Sandbox is. What only the host knows,
 * as of a folder that went meanwhile, it still refuses.
 */
export function canJoin(row: HomeRow, task: HomeTask) {
  if (row.task || row.lines.length > 1 || task.hosted) return false;
  const { scopeId, centerId, workspace, handedBy } = row.lines[0].session;
  if (handedBy) return false;
  // The irori agent's work is where its center is: a vault of this computer keeps the task
  // itself, one on an SSH host or none at all leaves it in the workspace's place.
  return centerId === task.scopeId
    ? !task.centerId
    : scopeId === task.scopeId && workspace === task.workspace && centerId === task.centerId;
}

/** The session a row opens: one that waits for an answer, or else the newest. */
export const sessionToOpen = ({ lines }: Pick<HomeRow, 'lines'>) =>
  (lines.find((line) => line.state === 'waiting') ?? lines[0]).session;
