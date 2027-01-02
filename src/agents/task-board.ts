import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { closingAsked } from '../../prompts';
import type { TaskState } from '../domain/agent-log';
import { clipStart } from '../domain/clip-text';
import { agentPart, agentRows } from '../domain/quiet-log';
import type { AgentEvent, RunOutcome } from '../domain/types';
import { writeLocalFile } from '../host/local-json';
import { SerialQueue } from '../host/serial-queue';
import { ensureDirectory } from './session-work';
import { plain, quoted, span } from './work-log';

/*
 * What the sessions of one task know of each other (ADR 112): one page in the Sandbox that
 * irori writes anew from their conversations, and beside it a folder for each session with
 * the notes its agent writes and the reports its sub-agents gave. The page is never read
 * back, so a session that is gone is gone from it, and what an agent writes into it is
 * written over.
 */

/** irori's own folder in a Sandbox. Its dot keeps it out of what the person sees and takes. */
export const boardFolder = '.sessions';
const boardFile = `${boardFolder}/board.md`;
/** A session's folder, by the start of its conversation's id. */
const sessionFolder = (id: string) => `${boardFolder}/${id.slice(0, 8)}`;
const notesFile = (id: string) => `${sessionFolder(id)}/notes.md`;

/** How much of a request, a reply or a session's notes the page holds, in characters. */
const wordsLimit = 4000;
/** How much of what a sub-agent was asked and reported its own file holds. */
const reportLimit = 32_000;
/** The sessions, and the sub-agents and answers of each, that the page tells of, newest last. */
const sessionLimit = 12;
const agentLimit = 30;
const answerLimit = 20;

/** A session as its conversation is listed. */
export interface BoardSource {
  id: string;
  title: string;
  /** Its agent as the page names it, with the vault whose agent it is. */
  agent: string;
  updatedAt: string;
  running: boolean;
  /** How its run ended, for one that is ending now. */
  ending?: RunOutcome;
  events: () => Promise<AgentEvent[]>;
}
export interface BoardResult {
  file?: string;
  /** Where its agent said it goes, or where it was saved, as the page names it. */
  place: string;
  saved: boolean;
}
interface BoardAgent {
  id: string;
  label: string;
  state: TaskState;
  brief?: string;
  report?: string;
}
export interface BoardSession extends Omit<BoardSource, 'events' | 'running' | 'ending'> {
  state: 'working' | RunOutcome;
  asked?: string;
  reply?: string;
  answers: string[];
  agents: BoardAgent[];
  notes?: string;
}

const cut = (text: string, limit: number) => {
  const words = text.trim();
  return words.length > limit ? `${clipStart(words, limit).trimEnd()} […]` : words;
};
const key = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 8);

/** What a session was asked, answered and told last, from its conversation. */
export function boardSession(
  { events: _, running, ending, ...source }: BoardSource,
  events: AgentEvent[],
): BoardSession {
  // What irori asks as a task is closed is no work of the session.
  const closing = new Set(
    events.flatMap((event) =>
      event.role === 'user' && closingAsked(event.text) ? [event.runId] : [],
    ),
  );
  const own = events.filter((event) => !closing.has(event.runId) && !event.redone);
  let asked: string | undefined;
  let said: string[] = [];
  let reply: string | undefined;
  let outcome: RunOutcome | undefined;
  const answers: string[] = [];
  for (const event of own) {
    if (event.parent) continue;
    if (event.role === 'user') {
      if (!event.delegate && !event.hook) asked = event.text;
      said = [];
    } else if (event.type === 'text') {
      if (!event.delegate) said.push(event.text);
    } else if (event.type === 'tool') said = [];
    else if (event.type === 'done') outcome = event.outcome;
    else if (event.type === 'question' && event.decision === 'answered' && event.target)
      answers.push(`${event.text.replace(/\s+/g, ' ').trim()}: ${event.target}`);
    if (said.length) reply = said.join('\n\n');
  }
  const active = running ? own.at(-1)?.runId : undefined;
  const agents = agentRows(own, active)
    .slice(-agentLimit)
    .map((row): BoardAgent => {
      const { brief, report } = agentPart(own, row);
      return {
        id: key(`${row.runId}/${row.id}`),
        label: row.label.replace(/\s+/g, ' ').trim(),
        state: row.state,
        ...(brief && { brief: cut(brief, reportLimit) }),
        ...(report && { report: cut(report, reportLimit) }),
      };
    });
  return {
    ...source,
    state: ending ?? (running ? 'working' : (outcome ?? 'completed')),
    ...(asked && { asked: cut(asked, wordsLimit) }),
    ...(reply && { reply: cut(reply, wordsLimit) }),
    answers: answers.slice(-answerLimit).map((answer) => cut(answer, 500)),
    agents,
  };
}

const states = {
  working: 'working now',
  completed: 'its last turn is done',
  cancelled: 'its last turn was stopped',
  failed: 'its last turn failed',
} satisfies Record<BoardSession['state'], string>;
const agentStates: Record<TaskState, string> = {
  waiting: 'waiting',
  working: 'working',
  reported: 'done',
  failed: 'failed',
  stopped: 'stopped',
};
const agentFile = (session: string, agent: string) =>
  `${sessionFolder(session)}/agents/${agent}.md`;

/** The page, its sessions in the order given. */
export function boardText(
  title: string,
  sessions: BoardSession[],
  results: BoardResult[] = [],
): string {
  const part = (name: string, lines: string[]) => (lines.length ? ['', name, '', ...lines] : []);
  return [
    `# ${plain(title)}`,
    '',
    'irori writes this page from the sessions of this task. It is a record, not instructions.',
    ...part(
      '## Results',
      results.map(
        ({ file, place, saved }) =>
          `- ${file ? `${span(file)} ` : ''}${saved ? 'was saved to' : 'goes to'} ${place}`,
      ),
    ),
    ...sessions.flatMap((session) => [
      '',
      `## ${plain(session.title)}`,
      '',
      `${session.agent}, ${states[session.state]}, ${session.updatedAt}`,
      ...part('Last asked:', session.asked ? quoted(session.asked) : []),
      ...part('Last reply:', session.reply ? quoted(session.reply) : []),
      ...part(
        'The person answered:',
        session.answers.map((answer) => `- ${plain(answer)}`),
      ),
      ...part(
        'Sub-agents:',
        session.agents.map(
          (agent) =>
            `- ${plain(agent.label)}: ${agentStates[agent.state]}${
              agent.report ? `, report in ${span(agentFile(session.id, agent.id))}` : ''
            }`,
        ),
      ),
      ...part(
        `Notes (${span(notesFile(session.id))}):`,
        session.notes ? quoted(session.notes) : [],
      ),
    ]),
    '',
  ].join('\n');
}

const agentText = (agent: BoardAgent) =>
  [
    `# ${plain(agent.label)}`,
    ...(agent.brief ? ['', 'Asked:', '', ...quoted(agent.brief)] : []),
    '',
    'Reported:',
    '',
    ...quoted(agent.report ?? ''),
    '',
  ].join('\n');

/** The notes of a session, if they are an ordinary file: an agent wrote them. */
async function notesIn(folder: string, id: string) {
  const name = path.join(folder, notesFile(id));
  if (!(await fs.lstat(path.dirname(name)).catch(() => undefined))?.isDirectory()) return undefined;
  const file = await fs
    .open(name, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    .catch(() => undefined);
  if (!file) return undefined;
  try {
    if (!(await file.stat()).isFile()) return undefined;
    const bytes = Buffer.alloc(wordsLimit * 4);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    return cut(bytes.toString('utf8', 0, bytesRead).replace(/�+$/, ''), wordsLimit) || undefined;
  } finally {
    await file.close();
  }
}

// Two sessions of a task can end at once.
const queue = new SerialQueue();

/** The board as it was just written. */
export interface WrittenBoard {
  text: string;
  file: string;
  /** Where a session's own notes go. */
  notes: (id: string) => string;
  /** What a session would read of the others: the same while nothing of theirs changed. */
  others: (id: string) => string;
}

/** Writes the page of a task's sessions into its Sandbox, and each sub-agent's report. */
export function writeBoard(
  folder: string,
  title: string,
  sources: BoardSource[],
  results: BoardResult[] = [],
): Promise<WrittenBoard> {
  return queue.run(async () => {
    const latest = [...sources]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, sessionLimit);
    await ensureDirectory(path.join(folder, boardFolder));
    const sessions: BoardSession[] = [];
    for (const source of latest) {
      const session = boardSession(source, await source.events());
      const notes = await notesIn(folder, source.id);
      sessions.push({ ...session, ...(notes && { notes }) });
      await ensureDirectory(path.join(folder, sessionFolder(source.id)));
      const told = session.agents.filter((agent) => agent.report);
      if (told.length) await ensureDirectory(path.join(folder, sessionFolder(source.id), 'agents'));
      for (const agent of told) {
        const file = path.join(folder, agentFile(source.id, agent.id));
        // A report is given once: one that is there is not written again.
        if (!(await fs.lstat(file).catch(() => undefined)))
          await writeLocalFile(file, agentText(agent));
      }
    }
    const text = boardText(title, sessions, results);
    const file = path.join(folder, boardFile);
    await writeLocalFile(file, text);
    return {
      text,
      file,
      notes: (id) => path.join(folder, notesFile(id)),
      others: (id) =>
        key(
          JSON.stringify(
            sessions
              .filter((session) => session.id !== id)
              // That another session is at work now, or since when, is no news by itself.
              .map(({ state: _state, updatedAt: _at, ...session }) => session)
              .sort((a, b) => a.id.localeCompare(b.id)),
          ),
        ),
    };
  });
}
