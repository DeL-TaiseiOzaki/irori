// Kept apart from agent-log, like event-target, so other views can read a step without zod.
import { hookTool } from '../agents/tool-names';
import { eventTarget } from './event-target';
import { t } from './i18n';
import type { AgentEvent, AgentId } from './types';

type Item = Record<string, unknown>;
const isItem = (value: unknown): value is Item =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
const items = (value: unknown) => (Array.isArray(value) ? value.filter(isItem) : []);

/**
 * JSON that a view may have been given cut short, since a view gets the first part of
 * a step's details: the whole value, or what came of an object, closed at the cut. A
 * string cut short keeps what came of it, and a key cut short is left out.
 */
export function cutJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    if (!json.trimStart().startsWith('{')) return undefined;
  }
  const open: string[] = [];
  const closers = () =>
    open
      .map((bracket) => (bracket === '{' ? '}' : ']'))
      .reverse()
      .join('');
  // Where the text could end with its objects and arrays closed: after a value or an opener.
  let safe = 0;
  let safeClosers = '';
  const mark = (at: number) => {
    safe = at;
    safeClosers = closers();
  };
  let inString = false;
  let isKey = false;
  let expectKey = false;
  for (let index = 0; index < json.length; index++) {
    const char = json[index];
    if (inString) {
      if (char === '\\') index++;
      else if (char === '"') {
        inString = false;
        if (!isKey) mark(index + 1);
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      isKey = expectKey && open.at(-1) === '{';
    } else if (char === '{' || char === '[') {
      open.push(char);
      expectKey = char === '{';
      mark(index + 1);
    } else if (char === '}' || char === ']') {
      open.pop();
      expectKey = false;
      mark(index + 1);
    } else if (char === ',') {
      mark(index);
      expectKey = open.at(-1) === '{';
    } else if (char === ':') expectKey = false;
  }
  const tries = [json.slice(0, safe) + safeClosers];
  if (inString && !isKey) {
    // A string value cut short: what came of it, without half an escape.
    const head = json.replace(/\\u[0-9a-fA-F]{0,3}$/, '');
    const slashes = /\\*$/.exec(head)![0].length;
    tries.unshift(head.slice(0, head.length - (slashes % 2)) + '"' + closers());
  }
  for (const attempt of tries)
    try {
      return JSON.parse(attempt);
    } catch {
      // The next way of closing it.
    }
  return undefined;
}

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

/**
 * What a Codex change does to a file, as a line: its path, and, when it is not a plain
 * edit, what happens to it. A move names both places, and a kind irori does not know
 * is named as it came.
 */
function changeLine(change: Item) {
  const path = text(change.path) ?? JSON.stringify(change);
  const to = isItem(change.kind) ? text(change.kind.move_path) : undefined;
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
function codexTarget(item: Item) {
  switch (item.type) {
    case 'commandExecution':
      return commandOf(item) ?? '';
    case 'fileChange':
      return text(items(item.changes)[0]?.path) ?? '';
    case 'mcpToolCall':
    case 'dynamicToolCall':
      return item.arguments === undefined ? '' : eventTarget(JSON.stringify(item.arguments));
    case 'webSearch':
      return text(item.query) ?? '';
    case 'imageView':
      return text(item.path) ?? '';
    case 'collabAgentToolCall':
      return firstLine(item.prompt) ?? '';
    case 'subAgentActivity':
      return text(item.agentPath)?.split('/').pop() ?? '';
  }
  return '';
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

/**
 * A call in Claude Code's shape, in words rather than keys: the command, file, pattern or
 * query it names, then what it writes, an edit as the lines it takes out and puts in.
 * One that names none of these is shown as given.
 */
function callText(input: Item) {
  const named = [
    input.command,
    input.file_path,
    input.pattern,
    input.path,
    input.glob,
    input.query,
    input.url,
  ]
    .map(text)
    .filter(Boolean);
  const lines = (value: unknown, mark: string) =>
    text(value)
      ?.split('\n')
      .map((line) => `${mark} ${line}`) ?? [];
  const edits = [input, ...items(input.edits)].flatMap((edit) => [
    ...lines(edit.old_string, '-'),
    ...lines(edit.new_string, '+'),
  ]);
  if (!named.length) return pretty(input);
  return [named.join('\n'), edits.join('\n'), text(input.content)].filter(Boolean).join('\n\n');
}

/** A step as the log shows it: named, and opened, its call and what came back. */
export interface StepView {
  verb: string;
  /** The file, command or query it is about. */
  target: string;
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

/**
 * A step and its result as the log shows them. A Codex item, also from records made
 * before its steps were named, reads as Claude Code's would, with its command, output
 * and exit code as text; so does an Antigravity CLI tool, with its output or error.
 * Another CLI's are shown as they came. A step failed when its result says so: the
 * CLI's error (`outcome`), or, for Codex, how the item ended.
 */
export function stepView(event: AgentEvent, result?: AgentEvent): StepView {
  // A result-only step is its own outcome.
  const end = result ?? (event.result ? event : undefined);
  const antigravity = isFrom(event, 'antigravity', (id) => /^step-\d+$/.test(id));
  const info = antigravity ? antigravityInfo(event.details) : undefined;
  if (info) {
    // Named as Claude Code names its tool of the same kind, as the Schema's hooks hear it.
    const tool = hookTool('antigravity', String(info.name), info.parameters);
    const ended = end && antigravityInfo(end.details);
    const error = ended?.error;
    return {
      verb: tool.name,
      target: eventTarget(JSON.stringify(tool.input)) || (text(tool.input.query) ?? ''),
      call: callText(tool.input),
      output: (isItem(error) ? text(error.message) : undefined) ?? text(ended?.output),
      failed: end?.outcome === 'failed',
      awaits: !!event.call && !event.result,
    };
  }
  const reported = codexItem(event.details);
  const item = isFrom(event, 'codex', (id) => id === reported?.id) ? reported : undefined;
  if (!item)
    return {
      verb: event.text,
      target: eventTarget(event.details),
      call: event.details,
      output: result?.details,
      failed: end?.outcome === 'failed',
      awaits: !!event.call && !event.result,
    };
  const ended = end && codexItem(end.details);
  const exitCode = typeof ended?.exitCode === 'number' ? ended.exitCode : undefined;
  return {
    verb: codexStepName(item) ?? event.text,
    target: codexTarget(item),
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
