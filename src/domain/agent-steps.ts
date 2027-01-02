// Kept apart from agent-log, like event-target, so other views can read a step without zod.
import { hookTool } from '../agents/tool-names';
import { cutJson, inputTarget, type Target } from './event-target';
import { clipStart } from './clip-text';
import { t } from './i18n';
import { pathsInside } from './path-links';
import type { AgentEvent, AgentId } from './types';

export { cutJson };
type Item = Record<string, unknown>;
const isItem = (value: unknown): value is Item =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
const items = (value: unknown) => (Array.isArray(value) ? value.filter(isItem) : []);

/** The items a Codex turn reports, by the type its app server gives them. */
const codexTypes = new Set([
  'userMessage',
  'agentMessage',
  'plan',
  'reasoning',
  'commandExecution',
  'fileChange',
  'mcpToolCall',
  'dynamicToolCall',
  'collabAgentToolCall',
  'subAgentActivity',
  'webSearch',
  'imageView',
  'enteredReviewMode',
  'exitedReviewMode',
  'contextCompaction',
]);
/** The items that Codex reports again once they are done, with how they ended. */
const codexCompleted = new Set([
  'commandExecution',
  'fileChange',
  'mcpToolCall',
  'dynamicToolCall',
  'collabAgentToolCall',
  'webSearch',
  'imageView',
]);

/** The Codex item a step's details hold, as Codex reported it; undefined for another CLI's step. */
export function codexItem(details?: string): Item | undefined {
  if (!details) return undefined;
  const value = cutJson(details);
  return isItem(value) &&
    typeof value.type === 'string' &&
    codexTypes.has(value.type) &&
    typeof value.id === 'string'
    ? value
    : undefined;
}

const kindOf = (change: Item) =>
  text(change.kind) ?? (isItem(change.kind) ? text(change.kind.type) : undefined);

const movedTo = (change: Item) => (isItem(change.kind) ? text(change.kind.move_path) : undefined);

/**
 * What a Codex change does to a file, as a line: its path, and, when it is not a plain
 * edit, what happens to it. A move names both places, and a kind irori does not know
 * is named as it came.
 */
function changeLine(change: Item) {
  const path = text(change.path) ?? JSON.stringify(change);
  const to = movedTo(change);
  if (to) return t(`移動: ${path} → ${to}`, `Move: ${path} → ${to}`);
  const kind = kindOf(change);
  if (kind === 'add') return t(`作成: ${path}`, `Create: ${path}`);
  if (kind === 'delete') return t(`削除: ${path}`, `Delete: ${path}`);
  return kind && kind !== 'update' ? `${kind}: ${path}` : path;
}
/** Every file a Codex patch changes, a line each. */
export const changedFiles = (changes: unknown) => items(changes).map(changeLine).join('\n');
/** The diffs of a Codex patch, each under the file it changes. */
export const changeDiffs = (changes: unknown) =>
  items(changes)
    .filter((change) => text(change.diff))
    .map((change) => `${changeLine(change)}\n${text(change.diff)!.trimEnd()}`)
    .join('\n\n');
const commandOf = (item: Item) =>
  text(item.command) ??
  (Array.isArray(item.command) ? item.command.map(String).join(' ') : undefined);

/**
 * A Codex item named as Claude Code names its tool of the same kind, so that steps read
 * alike whichever CLI took them; undefined for a kind irori does not know.
 */
export function codexStepName(item: Item): string | undefined {
  switch (item.type) {
    case 'commandExecution':
      return 'Bash';
    case 'fileChange': {
      const kinds = new Set(items(item.changes).map(kindOf));
      if (kinds.size > 1) return 'Edit';
      return kinds.has('add') ? 'Write' : kinds.has('delete') ? 'Delete' : 'Edit';
    }
    case 'mcpToolCall': {
      const server = text(item.server);
      const tool = text(item.tool);
      return server && tool ? `mcp__${server}__${tool}` : tool;
    }
    case 'dynamicToolCall':
      return text(item.tool);
    case 'webSearch':
      return 'WebSearch';
    case 'imageView':
      return 'Read';
    case 'collabAgentToolCall':
    case 'subAgentActivity':
      return 'Agent';
    case 'plan':
      return t('計画', 'Plan');
    case 'contextCompaction':
      return t('コンテキストの圧縮', 'Context compaction');
  }
  return undefined;
}

function firstLine(value: unknown) {
  return text(value)
    ?.split('\n')
    .map((line) => line.trim())
    .find(Boolean);
}
const pretty = (value: unknown) =>
  value === undefined || (isItem(value) && !Object.keys(value).length)
    ? undefined
    : JSON.stringify(value, null, 2);

/** What a Codex item is about, as a step's target names it. */
function codexTarget(item: Item): Target {
  switch (item.type) {
    case 'commandExecution':
      return { text: commandOf(item) ?? '' };
    case 'fileChange':
      return {
        text: items(item.changes)
          .map((change) => [text(change.path), movedTo(change)].filter(Boolean).join(' → '))
          .filter(Boolean)
          .join(' · '),
        path: true,
      };
    case 'mcpToolCall':
    case 'dynamicToolCall':
      return inputTarget(item.arguments);
    case 'webSearch':
      return { text: text(item.query) ?? '' };
    case 'imageView':
      return { text: text(item.path) ?? '', path: true };
    case 'collabAgentToolCall':
      return { text: firstLine(item.prompt) ?? '' };
    case 'subAgentActivity':
      return { text: text(item.agentPath)?.split('/').pop() ?? '' };
  }
  return { text: '' };
}

/** A Codex call in words: the command, the files, the query, or what it was given. */
function codexCall(item: Item) {
  switch (item.type) {
    case 'commandExecution':
      return commandOf(item);
    case 'fileChange':
      return changedFiles(item.changes) || undefined;
    case 'mcpToolCall':
    case 'dynamicToolCall':
      return pretty(item.arguments);
    case 'webSearch':
      return text(item.query);
    case 'imageView':
      return text(item.path);
    case 'collabAgentToolCall':
      return text(item.prompt);
    case 'plan':
      return text(item.text);
  }
  const { id: _id, type: _type, status: _status, ...rest } = item;
  return pretty(rest);
}

const contentText = (value: unknown) =>
  items(value)
    .map((part) => text(part.text))
    .filter(Boolean)
    .join('\n');

/** What a Codex call gave back, in words: a command's output, the diffs, a tool's answer. */
function codexOutput(item: Item) {
  switch (item.type) {
    case 'commandExecution':
      return text(item.aggregatedOutput) ?? text(item.formattedOutput);
    case 'fileChange':
      return changeDiffs(item.changes) || undefined;
    case 'mcpToolCall': {
      if (isItem(item.error)) return text(item.error.message);
      const result = isItem(item.result) ? item.result : {};
      return contentText(result.content) || pretty(result.structuredContent);
    }
    case 'dynamicToolCall':
      return contentText(item.contentItems) || undefined;
  }
  return undefined;
}

/**
 * The tool an Antigravity CLI step reports (`tool_info`: its name and parameters, and once
 * done its output or error); undefined for another CLI's step.
 */
function antigravityInfo(details?: string): Item | undefined {
  const value = details ? cutJson(details) : undefined;
  return isItem(value) &&
    typeof value.name === 'string' &&
    (isItem(value.parameters) || 'output' in value || isItem(value.error))
    ? value
    : undefined;
}

/** The items of a to-do list as a line each, with how far each is. */
function todoLines(value: unknown) {
  const words = (status: unknown) =>
    status === 'completed'
      ? t('完了', 'Done')
      : status === 'in_progress'
        ? t('作業中', 'Doing')
        : t('これから', 'To do');
  return items(value).map((todo) => `${words(todo.status)}: ${text(todo.content) ?? ''}`);
}

/**
 * A call in Claude Code's shape, in words rather than keys: the command, file, pattern or
 * query it names, then what it writes or asks, an edit as the lines it takes out and puts
 * in, and what else it sets. One that names none of these, or gives what these words would
 * leave out, is undefined: it is shown as given.
 */
function callText(input: Item): string | undefined {
  const rest = { ...input };
  const take = (key: string) => {
    const value = text(rest[key]);
    if (value !== undefined) delete rest[key];
    return value;
  };
  const named = [
    'command',
    'file_path',
    'filePath',
    'notebook_path',
    'pattern',
    'path',
    'glob',
    'query',
    'url',
  ]
    .map(take)
    .filter(Boolean);
  const prompt = take('prompt');
  const todos = todoLines(rest.todos);
  if (!named.length && !prompt && !todos.length) return undefined;
  delete rest.todos;
  const lines = (value: string | undefined, mark: string) =>
    value ? value.split('\n').map((line) => `${mark} ${line}`) : [];
  const edits = [
    ...lines(take('old_string'), '-'),
    ...lines(take('new_string'), '+'),
    ...items(rest.edits).flatMap((edit) => [
      ...lines(text(edit.old_string), '-'),
      ...lines(text(edit.new_string), '+'),
    ]),
  ];
  if (edits.length) delete rest.edits;
  const parts = [
    named.join('\n'),
    take('description'),
    prompt,
    todos.join('\n'),
    edits.join('\n'),
    take('content') ?? take('new_source'),
  ];
  const others = Object.entries(rest).filter(([, value]) => value != null);
  if (others.some(([, value]) => [value].flat().some((each) => typeof each === 'object')))
    return undefined;
  const set = others.map(([key, value]) => `${key}: ${[value].flat().join(', ')}`);
  return [...parts, set.join('\n')].filter(Boolean).join('\n\n');
}

/** A step as the log shows it: named, and opened, its call and what came back. */
export interface StepView {
  verb: string;
  /** The file, command or query it is about. */
  target: string;
  /** The target is a file's or a folder's path, or several. */
  path?: true;
  /** The call, as text. */
  call?: string;
  /** What came back, as text. */
  output?: string;
  /** A command's exit code. */
  exitCode?: number;
  /** It failed, or was declined. */
  failed: boolean;
  /** A result is to come: until one does, the step is not done. */
  awaits: boolean;
}

const about = ({ text: target, path }: Target) => ({ target, ...(target && path && { path }) });

/**
 * Whether a step can be this CLI's, so that another CLI's call whose input happens to have
 * the same keys is not read as its own. The log of a hand-off names the irori agent's CLI,
 * not the vault agent's: there `own` says whether the call's id is as this CLI makes them.
 */
const isFrom = (
  { agent, delegate, call }: AgentEvent,
  cli: AgentId,
  own: (id: string) => boolean,
) => (agent && !delegate ? agent === cli : !call || own(call));

/** The sub-agents an Antigravity CLI step launches, each as Claude Code's `Task` input. */
const launchedTasks = (details?: string) => {
  const value = details ? cutJson(details) : undefined;
  return items(isItem(value) ? value.subagents : undefined).map(
    ({ role, initial_prompt, type_name, ...rest }): Item => ({
      description: role,
      prompt: initial_prompt,
      subagent_type: type_name,
      ...rest,
    }),
  );
};

/**
 * A step and its result as the log shows them. A Codex item, also from records made
 * before its steps were named, reads as Claude Code's would, with its command, output
 * and exit code as text; so does an Antigravity CLI tool, with its output or error, and
 * a Claude Code tool irori knows. Any other is shown as it came. A step failed when its
 * result says so: the CLI's error (`outcome`), or, for Codex, how the item ended.
 */
export function stepView(event: AgentEvent, result?: AgentEvent): StepView {
  // A result-only step is its own outcome.
  const end = result ?? (event.result ? event : undefined);
  const antigravity = isFrom(event, 'antigravity', (id) => /^step-\d+$/.test(id));
  // Launching sub-agents, which it reports without the tool's name; its result is the
  // same again, since what they find comes later, as the conversation's own words.
  const tasks = antigravity && event.text === 'invoke_subagent' ? launchedTasks(event.details) : [];
  if (tasks.length)
    return {
      verb: 'Task',
      target: tasks
        .map((task) => firstLine(task.description) ?? firstLine(task.prompt))
        .filter(Boolean)
        .join(' · '),
      call: tasks.map((task) => callText(task) ?? pretty(task)).join('\n\n'),
      failed: end?.outcome === 'failed',
      awaits: !!event.call && !event.result,
    };
  const info = antigravity ? antigravityInfo(event.details) : undefined;
  if (info) {
    // Named as Claude Code names its tool of the same kind, as the Schema's hooks hear it.
    const tool = hookTool('antigravity', String(info.name), info.parameters);
    const ended = end && antigravityInfo(end.details);
    const error = ended?.error;
    return {
      verb: tool.name,
      ...about(inputTarget(tool.input)),
      call: callText(tool.input) ?? pretty(tool.input),
      output: (isItem(error) ? text(error.message) : undefined) ?? text(ended?.output),
      failed: end?.outcome === 'failed',
      awaits: !!event.call && !event.result,
    };
  }
  const reported = codexItem(event.details);
  const item = isFrom(event, 'codex', (id) => id === reported?.id) ? reported : undefined;
  if (!item) {
    // A step known by its result alone has that for its details, and not a call.
    const value = event.details && !event.result ? cutJson(event.details) : undefined;
    return {
      verb: event.text,
      ...about(inputTarget(value)),
      call: (isItem(value) && callText(value)) || event.details,
      output: result?.details,
      failed: end?.outcome === 'failed',
      awaits: !!event.call && !event.result,
    };
  }
  const ended = end && codexItem(end.details);
  const exitCode = typeof ended?.exitCode === 'number' ? ended.exitCode : undefined;
  return {
    verb: codexStepName(item) ?? event.text,
    ...about(codexTarget(item)),
    call: codexCall(item),
    output: ended ? codexOutput(ended) : result?.details,
    exitCode,
    failed:
      end?.outcome === 'failed' ||
      (!!ended &&
        (ended.status === 'failed' ||
          ended.status === 'declined' ||
          (exitCode !== undefined && exitCode !== 0) ||
          ended.success === false)),
    awaits: !!event.call && !event.result && codexCompleted.has(String(item.type)),
  };
}

/** What a step does, in the words of a sub-agent's row: what it reads, writes, runs or looks for. */
export function doingWords(event: AgentEvent, root?: string): string {
  const { verb, target, path } = stepView(event);
  const about = path
    ? pathsInside(target, root)
        .split(' · ')
        .map((file) => file.split(/[\\/]/).pop())
        .join(' · ')
    : clipStart(target.replace(/^cd [^&|;]+ && /, '').split('\n')[0], 80);
  switch (verb) {
    case 'Read':
      if (!about) break;
      return t(`${about} を読んでいます`, `Reading ${about}`);
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      if (!about) break;
      return t(`${about} を書いています`, `Writing ${about}`);
    case 'Bash':
      if (!about) break;
      return t(`${about} を実行しています`, `Running ${about}`);
    case 'Grep':
    case 'Glob':
      if (!about) break;
      return t(`${about} を探しています`, `Looking for ${about}`);
    case 'WebSearch':
    case 'WebFetch':
      return t('Web を調べています', 'Searching the web');
  }
  return [verb, about].filter(Boolean).join(' ');
}
