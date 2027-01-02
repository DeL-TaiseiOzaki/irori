import { z } from 'zod';
import { sourceRef } from './knowledge';
import { skillName } from './skills';
import { t } from './i18n';
import { attachmentLimit, attachmentRef } from './attachments';
import { accountChoice, accountId } from './providers';
import { isStep } from './log-step';
import {
  agentIds,
  agentAccessModes,
  type AgentAccess,
  type AgentEvent,
  type AgentId,
  type AgentSession,
  type StartRun,
} from './types';

/** A model name as a CLI takes it: never an option, never shell syntax. */
export const agentModel = z.string().regex(/^\w[\w./:@[\]-]{0,199}$/);
/** A thinking level as a CLI names it (`high`, `xhigh`): a plain word. */
export const agentEffort = z.string().regex(/^[A-Za-z0-9][\w-]{0,39}$/);
/** The CLI your AI runs on and the model and thinking level chosen for each CLI, kept on the device. */
export const yourAiChoice = z.object({
  agent: z.enum(agentIds),
  models: z.partialRecord(z.enum(agentIds), agentModel),
  efforts: z.partialRecord(z.enum(agentIds), agentEffort).optional(),
});
/** The longest instruction a person can send to an agent. */
export const promptLimit = 32000;
/** The most vaults one irori agent request hands over. */
export const handedVaultLimit = 50;
export const messageInput = z.object({
  prompt: z
    .string()
    .min(1)
    .max(promptLimit)
    .refine((value) => !!value.trim()),
  notePath: z.string().max(4096).optional(),
  access: z.enum(agentAccessModes).optional(),
  model: agentModel.optional(),
  /** How much the CLI thinks; its own default when absent. */
  effort: agentEffort.optional(),
  /**
   * The account of the CLI the instruction runs with (ADR 115): a further one of
   * this device, or the CLI's own. The one the conversation last ran with here when absent.
   */
  account: accountChoice.optional(),
  sources: z.array(sourceRef).max(20).optional(),
  skill: skillName.optional(),
  /** Tell the agent which lines of the note the person wrote or revised. */
  personLines: z.boolean().optional(),
  /** Brains handed to your AI; refused for a brain's own AI. */
  brains: z.array(z.uuid()).max(handedVaultLimit).optional(),
  /** The workspace an irori agent request was sent in; refused for a brain's own AI. */
  workspace: z.uuid().optional(),
  centerId: z.uuid().optional(),
  /** Files the person attached, kept in irori's data directory. */
  attachments: z.array(attachmentRef).max(attachmentLimit).optional(),
});
export const startInput = messageInput.extend({
  scopeId: z.uuid(),
  agent: z.enum(agentIds),
  /** The conversation to continue; its owner's latest one for this CLI when absent. */
  conversationId: z.uuid().optional(),
});
export const queuedMessage = messageInput.extend({
  id: z.uuid(),
  /** When it was accepted: the owner's queue runs oldest first, whatever the conversation. */
  queuedAt: z.iso.datetime(),
});
export type QueuedMessage = z.infer<typeof queuedMessage>;

/** A note or a reference a message was sent about (ADR 105). */
export const aboutFile = z.object({
  scopeId: z.string(),
  path: z.string().min(1).max(4096),
  kind: z.enum(['note', 'source']),
});
export type AboutFile = z.infer<typeof aboutFile>;
/** The note open and the references of a message, each file once. */
export function messageAbout(input: Pick<StartRun, 'scopeId' | 'notePath' | 'sources'>) {
  const about: AboutFile[] = input.notePath
    ? [{ scopeId: input.scopeId, path: input.notePath, kind: 'note' }]
    : [];
  for (const { scopeId, path } of input.sources ?? [])
    if (!about.some((file) => file.scopeId === scopeId && file.path === path))
      about.push({ scopeId, path, kind: 'source' });
  return about.length ? about : undefined;
}

/**
 * One conversation's metadata (ADR 017 D2), beside its `events.jsonl`. Keys a later
 * version adds, also inside an entry, are kept, not refused, so an older irori still
 * lists the conversation and rewrites the line whole.
 */
export const conversationMeta = z.looseObject({
  schemaVersion: z.literal(1),
  id: z.uuid(),
  owner: z.looseObject({
    kind: z.enum(['vault', 'irori-agent']),
    id: z.uuid(),
    /** The owner's name when the conversation began. */
    name: z.string().max(200),
  }),
  agent: z.enum(agentIds),
  /**
   * The model its last run used, null for the CLI's default (before 0.3.44, the
   * last one named). The next run keeps it unless the person changes it.
   */
  model: agentModel.nullable(),
  /** The thinking level its last run used; absent for the CLI's default. */
  effort: agentEffort.optional(),
  /** The access its last run used; the next one keeps it unless the person changes it. */
  access: z.enum(agentAccessModes).optional(),
  /**
   * The further account of the CLI its last run used, per device: accounts are a
   * device's own (ADR 115). A device with no entry last ran it with the CLI's own.
   */
  accounts: z.record(z.uuid(), accountId).optional(),
  title: z.string().min(1).max(200),
  /** What its last run was asked, cut short: the board's second line after a restart. */
  request: z.string().max(400).optional(),
  /** Until the person or a routine names it, the CLI's own name may take its place (ADR 118). */
  titleSource: z.enum(['first-message', 'person', 'migration', 'routine']),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** The note selected when the conversation began, relative to the owner's root. */
  linkedNote: z.string().max(4096).nullable(),
  /** Files its messages were about and its runs changed, to find it by (ADR 105). */
  notes: z
    .array(z.looseObject({ scopeId: z.string(), path: z.string().max(4096) }))
    .max(200)
    .optional(),
  /** For the irori agent: the vaults its hand-offs reached. */
  vaults: z.array(z.uuid()).max(1000),
  /**
   * For the irori agent: the vaults the person chose for it on the home, which alone are
   * handed to it (ADR 113). Absent, every vault of its workspace is.
   */
  chosen: z.array(z.uuid()).max(handedVaultLimit).optional(),
  pinned: z.boolean(),
  archived: z.boolean(),
  /** When it was put in the trash, which keeps it for `trashDays` (ADR 113). */
  trashed: z.iso.datetime().optional(),
  forkedFrom: z.looseObject({ conversationId: z.uuid(), eventId: z.uuid() }).nullable(),
  /** A routine's agent step (ADR 016): the routine's run and the step's index. */
  routine: z.looseObject({ runId: z.uuid(), step: z.number().int().min(0) }).optional(),
  /**
   * For the irori agent: the workspace the conversation began in. Its history is
   * kept per workspace (ADR 017 D4); one begun in no workspace has none.
   */
  workspace: z.uuid().optional(),
  centerId: z.uuid().optional(),
  /** Work the irori agent handed to this vault from one of its conversations. */
  handedBy: z.looseObject({ conversationId: z.uuid() }).optional(),
  /**
   * The task whose Sandbox the conversation works in, when it joined one: the id of
   * the conversation that began the task. Absent, it works in a folder of its own,
   * which is its task's Sandbox once it is used (ADR 112).
   */
  task: z.uuid().optional(),
  /** The native session per device: a handle, its access mode and the checkout's digest. */
  native: z.record(
    z.uuid(),
    z.looseObject({
      handle: z.string().min(1).max(4096),
      access: z.enum(agentAccessModes),
      root: z.string().regex(/^[0-9a-f]{64}$/),
      /** The further account whose folder holds the session; the CLI's own when absent (ADR 115). */
      account: accountId.optional(),
      /** The digest of the shared Schema the session last heard in full (ADR 027). */
      shared: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
      /** The digest of irori's introduction the session last heard in full (ADR 039). */
      intro: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
      /**
       * The digest of the parts of its folder's Schema irori gave the session
       * because its CLI does not load them itself (ADR 058).
       */
      schema: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
      /**
       * The CLI compacted the session after its last request: what it heard may be
       * gone, so the next request gives everything whole again (ADR 058).
       */
      compacted: z.literal(true).optional(),
      /**
       * The session has not been shown to have heard the conversation before it: it
       * began with a CLI's own command, which goes alone, or the request that told it
       * never reached it. The next request tells it (ADR 017 D6, D7).
       */
      untold: z.literal(true).optional(),
      /**
       * The next turn goes on from this point of the session as a new branch of it,
       * after a rewind or into a copy (ADR 017 D6): Claude Code's entry, Codex's turn.
       */
      branch: z.looseObject({ at: z.string().min(1).max(400) }).optional(),
    }),
  ),
});
export type ConversationMeta = z.infer<typeof conversationMeta>;
export type ConversationOwner = ConversationMeta['owner'];
/** Whose conversation it is: the vault of that name, or without one the irori agent. */
export const conversationOwner = (id: string, vault?: string): ConversationOwner =>
  vault === undefined
    ? { kind: 'irori-agent', id, name: 'irori agent' }
    : { kind: 'vault', id, name: vault.slice(0, 200) };

/** One row of an owner's history list. */
export interface ConversationSummary {
  centerId?: string;
  id: string;
  agent: AgentId;
  /** The model its last run used; null for the CLI's default. */
  model: string | null;
  /** The thinking level its last run used; absent for the CLI's default. */
  effort?: string;
  /** The further account its last run took on this device; absent for the CLI's own (ADR 115). */
  account?: string;
  title: string;
  /** What its last run was asked, cut short. */
  request?: string;
  createdAt: string;
  updatedAt: string;
  linkedNote: string | null;
  /** Files of its owner its messages were about or its runs changed. */
  notes?: string[];
  pinned: boolean;
  archived: boolean;
  /** The vaults the person chose for it on the home; every one of its workspace when absent. */
  chosen?: string[];
  /** A routine's agent step or the irori agent's hand-off. */
  origin?: 'routine' | 'hand-off';
  /** For a hand-off: the irori agent's conversation that handed it (ADR 069). */
  handedBy?: string;
  /** The task it joined, when its work folder is another conversation's (ADR 112). */
  task?: string;
  running: boolean;
  /**
   * How many sub-sessions of it work or have a report on its way (ADR 114): with one, the
   * session is not at rest though no turn of its own runs.
   */
  subSessionsAtWork?: number;
  /** Identifies a live run to a window opened after its first event. */
  activeRunId?: string;
  /** Vaults handed to the irori agent's current run, independent of queued and earlier turns. */
  activeVaultIds?: string[];
  queued: number;
  /** Its last run failed, with what that run last said went wrong (ADR 106). */
  failed?: { error?: string };
  /** The person closed it on the session board, and nothing has brought it back (ADR 106). */
  closed?: true;
  /** A routine's step that failed here has since succeeded: nothing is left to do (ADR 106). */
  settled?: true;
}
/** A conversation whose metadata could not be read: it can only be deleted. */
export interface DamagedConversation {
  id: string;
  damaged: string;
}
export type ConversationRow = ConversationSummary | DamagedConversation;
export const isDamaged = (row: ConversationRow): row is DamagedConversation => 'damaged' in row;

/**
 * A vault agent at work as a sub-session of one of the irori agent's sessions
 * (ADR 114): the task it was handed, by the id its `delegate` events carry, its
 * vault, and how far it is. One that ended stays until the session's agent has
 * been given its report.
 */
export interface SubSession {
  task: string;
  scopeId: string;
  /** The first line of what it was handed. */
  label: string;
  state: 'working' | 'waiting' | 'reported' | 'failed' | 'stopped';
  /**
   * What it asks the person while it waits: answered in the session it belongs to, or
   * in its own conversation, whichever the person has on show.
   */
  requests?: AgentEvent[];
}

export interface Conversation {
  /** The conversation on show; absent when its owner has none for this CLI yet. */
  id?: string;
  /** Absent for a conversation that has not begun (no instruction yet). */
  summary?: ConversationSummary;
  events: AgentEvent[];
  queued: QueuedMessage[];
  /** Instructions waiting across all the owner's conversations, this one included. */
  pending: number;
  /** Earlier events the conversation shows, kept in it but not sent to the view. */
  earlier: number;
  /** Steps of its work kept in it but not sent; absent from a host before ADR 117. */
  earlierSteps?: number;
  /** Lines of `events.jsonl` that could not be read. */
  damaged: number;
  activeRunId?: string;
  /** Permissions and questions the active run is waiting on now. */
  requests?: AgentEvent[];
  /** The irori agent's sub-sessions at work for this conversation, or ended and not yet reported. */
  subSessions?: SubSession[];
  /** A hook runs in the background (ADR 058), which goes on past the run it began in. */
  hooksRunning?: true;
  /** This device's native session for the conversation. */
  session: AgentSession;
  /**
   * The access its last run used (from a version before 0.2.57, this device's
   * native session's); absent before its first run.
   */
  access?: AgentAccess;
  /** The further account its last run used on this device; absent for the CLI's own (ADR 115). */
  account?: string;
}

/** Whether an instruction waits that the person was not shown where they act. */
export const hasUnseen = (waiting: readonly QueuedMessage[], shown: readonly QueuedMessage[]) =>
  !waiting.every((item) => shown.some((seen) => seen.id === item.id));
/**
 * Refuses to let a queue go on while one does: a send to a held queue, 送信を再開 and
 * 今すぐ送る all run what waits, oldest first (ADR 034), and another window or a phone may
 * have added to it.
 */
export function refuseUnseen(waiting: readonly QueuedMessage[], shown: readonly QueuedMessage[]) {
  if (!hasUnseen(waiting, shown)) return;
  throw Error(
    t(
      '送信待ちの指示が変わりました。確認してから、もう一度送ってください。',
      'The pending instructions have changed. Check them, then send again.',
    ),
  );
}

/** Why a message is not done again while instructions wait: they follow what it would set aside. */
export const notWhileQueued = () =>
  t('送信待ちがあるときは編集できません', 'Not while instructions are queued');

/** The CLIs whose turn takes words sent while it works, at its next step (ADR 056). */
export const steeringAgents: readonly AgentId[] = ['claude', 'codex'];
/** The mark on words irori was handing to a run when it stopped (`AgentEvent.unconfirmed`). */
export const mayNotHaveArrived = () => t('届いたか不明', 'May not have arrived');
/** What became of a queued instruction sent now (ADR 056). */
export interface SentNow {
  /** The conversation's queue afterwards. */
  queued: QueuedMessage[];
  /** The run that has the instruction; null when none could start. */
  runId: string | null;
  /** The run in progress took it and goes on; otherwise it stopped and this one started. */
  steered: boolean;
}

const graphemes =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : undefined;
/** The first line of the first instruction, cut at 50 characters (ADR 017 D5). */
export function conversationTitle(prompt: string) {
  const line =
    prompt
      .split('\n')
      .map((value) => value.trim())
      .find(Boolean) ?? '';
  const characters = graphemes
    ? Array.from(graphemes.segment(line), (part) => part.segment)
    : Array.from(line);
  return characters.slice(0, 50).join('') || '…';
}
/** A title the person typed: one line, 1 to 200 characters. */
export const conversationName = z
  .string()
  .transform((value) => value.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1).max(200));

/** The last index whose item matches, or -1. */
export function lastIndex<T>(items: T[], match: (item: T) => boolean) {
  for (let index = items.length - 1; index >= 0; index--) if (match(items[index])) return index;
  return -1;
}

/**
 * The saved history with the live requests in it, so a waiting run can be answered
 * from any view that opens it. A request is saved once it ends; one an earlier version
 * saved as it was asked is replaced, found by its id.
 */
export function withRequests(conversation: Conversation) {
  let events = conversation.events;
  for (const request of conversation.requests ?? []) {
    const index = lastIndex(events, (event) => !!event.id && event.id === request.id);
    events =
      index < 0
        ? [...events, request]
        : [...events.slice(0, index), request, ...events.slice(index + 1)];
  }
  return events;
}

export { appendConversationEvent, appendConversationEvents, mergeHeldEvents } from './event-merge';

/** The events a conversation shows that a column keeps once it grows; older ones are counted. */
export const viewWindow = 400;
/** The steps a column keeps for the conversation's details, which it does not show (ADR 117). */
export const stepWindow = 1000;
/** The most of the newest reply a column keeps; a longer one keeps its end. */
export const viewTextLimit = 200000;

/**
 * Keeps the newest events a conversation shows, the newest of its steps and the end of the
 * newest reply. Steps are counted apart, so that however many they are, they push no
 * message out. A list within the limits is returned as it is, so nothing re-renders for
 * a trim that did nothing.
 */
export function trimConversation(
  events: AgentEvent[],
  limit = viewWindow,
  textLimit = viewTextLimit,
  stepLimit = stepWindow,
): { events: AgentEvent[]; dropped: number; droppedSteps: number } {
  const steps = events.reduce((count, event) => count + (isStep(event) ? 1 : 0), 0);
  const dropped = Math.max(0, events.length - steps - limit);
  let droppedSteps = 0;
  let next = events;
  if (dropped || steps > stepLimit) {
    // What came before the last shown event to go leaves with it.
    let start = 0;
    for (let left = dropped; left > 0; start++)
      if (isStep(events[start])) droppedSteps++;
      else left--;
    const excess = Math.max(droppedSteps, steps - stepLimit);
    next = events.slice(start).filter((event) => {
      if (droppedSteps >= excess || !isStep(event)) return true;
      droppedSteps++;
      return false;
    });
  }
  const last = next.at(-1);
  if (last && last.text.length > textLimit)
    next = [...next.slice(0, -1), { ...last, text: last.text.slice(-textLimit) }];
  return { events: next, dropped, droppedSteps };
}

/**
 * What identifies an event in a view while the window slides: its id, which a
 * streamed reply keeps across its fragments. A record without one is named by
 * its place, which an older record alone lacks.
 */
export function eventKey(event: AgentEvent, index: number) {
  return event.id ? `${event.runId}:${event.id}` : `${event.runId}-${index}`;
}
