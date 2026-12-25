import { z } from 'zod';
import { hookTool } from '../agents/tool-names';
import { codexItem, cutJson } from './agent-steps';
import { compareLines } from './line-diff';
import type { AgentEvent } from './types';

/** A file a run changed, with what of it was counted (ADR 105). */
export const runChange = z.object({
  scopeId: z.string(),
  path: z.string().max(4096),
  kind: z.enum(['added', 'modified', 'deleted']),
  added: z.number().int().min(0).optional(),
  removed: z.number().int().min(0).optional(),
  /** The lines that differ from when the run started, where Git or a copy could tell. */
  diff: z.array(z.object({ kind: z.enum([' ', '+', '-', '…']), text: z.string() })).optional(),
});
export type RunChange = z.infer<typeof runChange>;
export const runChangeLimit = 200;

/** Which of a run's two states its files are put to: as before the run, or as it left them. */
export const runSides = ['before', 'after'] as const;
export type RunSide = (typeof runSides)[number];
/**
 * Where a file a run changed stands now: at one of those, or `changed` since by something
 * else. A file missing from the answer has no copy here and is never written.
 */
export interface RunFile {
  scopeId: string;
  path: string;
  at: RunSide | 'changed';
}

/** A file an edit step of a CLI names, with the lines its own words account for. */
export interface EditedFile {
  path: string;
  kind?: 'added' | 'deleted';
  added?: number;
  removed?: number;
}

export function textLines(text: string) {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}
export function countLines(before: string[], after: string[]) {
  const rows = compareLines(before, after, true);
  return {
    added: rows.filter((row) => row.kind === '+').length,
    removed: rows.filter((row) => row.kind === '-').length,
  };
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
const parsed = (details?: string) => record(cutJson(details ?? ''));

/** A patch of Codex's: its diff, or, of a file made or removed, the whole content. */
function patchLines(diff: string | undefined, kind?: 'added' | 'deleted') {
  if (diff === undefined) return {};
  if (!/^@@/m.test(diff))
    return kind === 'added'
      ? { added: textLines(diff).length, removed: 0 }
      : kind === 'deleted'
        ? { added: 0, removed: textLines(diff).length }
        : {};
  const body = textLines(diff).filter((line) => !/^(\+\+\+|---) /.test(line));
  return {
    added: body.filter((line) => line.startsWith('+')).length,
    removed: body.filter((line) => line.startsWith('-')).length,
  };
}

type Step = Pick<
  AgentEvent,
  'type' | 'text' | 'details' | 'call' | 'result' | 'outcome' | 'changes'
>;

/**
 * The files a step that went well edited, from its call and its result: Claude Code's
 * editing tools, Codex's patches and the Antigravity CLI's tools of the same kinds.
 */
export function stepEdits(call: Step, result: Step): EditedFile[] {
  if (result.outcome === 'failed') return [];
  if (codexItem(call.details)) {
    const item = codexItem(result.details);
    if (item?.type !== 'fileChange' || item.status === 'failed' || item.status === 'declined')
      return [];
    return (Array.isArray(item.changes) ? item.changes.map(record) : []).flatMap((change) => {
      const path = text(change.path);
      if (!path) return [];
      const type = text(change.kind) ?? text(record(change.kind).type);
      const kind: EditedFile['kind'] =
        type === 'add' ? 'added' : type === 'delete' ? 'deleted' : undefined;
      const edit = { path, ...(kind && { kind }), ...patchLines(text(change.diff), kind) };
      const to = text(record(change.kind).move_path);
      return to
        ? [
            { path, kind: 'deleted' as const },
            { ...edit, path: to, kind: 'added' as const },
          ]
        : [edit];
    });
  }
  let name = call.text;
  let input = parsed(call.details);
  // The Antigravity CLI wraps a tool's input with its name.
  if (typeof input.name === 'string' && input.parameters) {
    const tool = hookTool('antigravity', input.name, input.parameters);
    name = tool.name;
    input = record(tool.input);
  }
  if (!['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return [];
  const path = text(input.file_path) ?? text(input.notebook_path);
  if (!path) return [];
  if (name === 'Write') {
    const content = text(input.content);
    return /^File created successfully/.test(result.details ?? '') && content !== undefined
      ? [{ path, kind: 'added', added: textLines(content).length, removed: 0 }]
      : [{ path }];
  }
  const edits = name === 'MultiEdit' && Array.isArray(input.edits) ? input.edits : [input];
  let added = 0;
  let removed = 0;
  for (const edit of edits.map(record)) {
    const before = text(edit.old_string);
    const after = text(edit.new_string);
    // A notebook's cell, or one edit made everywhere: the lines are not counted.
    if (before === undefined || after === undefined || edit.replace_all === true) return [{ path }];
    const counted = countLines(textLines(before), textLines(after));
    added += counted.added;
    removed += counted.removed;
  }
  return [{ path, added, removed }];
}

/**
 * The files a run's saved events say it changed: what its end lists or, where nothing
 * was listed (an SSH host, a run cut off, an earlier version), what its edit steps name.
 */
export function changedFiles(run: readonly Step[]): string[] {
  const listed = run.flatMap((event) => event.changes ?? []);
  if (listed.length) return [...new Set(listed.map((file) => `${file.scopeId}/${file.path}`))];
  const results = new Map(run.flatMap((event) => (event.result ? [[event.call, event]] : [])));
  return [
    ...new Set(
      run
        .filter((event) => event.type === 'tool' && event.call && !event.result)
        .flatMap((call) => stepEdits(call, results.get(call.call) ?? call))
        .map((file) => file.path),
    ),
  ];
}
