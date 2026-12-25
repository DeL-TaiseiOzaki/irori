import type { AgentEvent } from './types';
import { cutJson } from './event-target';

/** The tools of Claude Code and the Antigravity CLI that write a file, by the input that names it. */
const writers: Record<string, string> = {
  Edit: 'file_path',
  MultiEdit: 'file_path',
  Write: 'file_path',
  NotebookEdit: 'notebook_path',
  write_to_file: 'TargetFile',
  replace_file_content: 'TargetFile',
  multi_replace_file_content: 'TargetFile',
};

type Step = Pick<AgentEvent, 'runId' | 'type' | 'text' | 'details' | 'call' | 'result' | 'outcome'>;
type Item = Record<string, unknown>;
const item = (value: unknown): Item =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Item) : {};
const callOf = (step: Step) => step.call && `${step.runId}:${step.call}`;

/**
 * The files a run's steps wrote, as their edit events name them: Claude Code's and the
 * Antigravity CLI's editing tools and Codex's patches. A refused or failed edit wrote
 * none; what a command changed is not told.
 */
export function editedFiles(events: readonly Step[]): string[] {
  const failed = new Set(
    events.flatMap((step) => {
      if (step.type !== 'tool' || !step.result) return [];
      const status = item(cutJson(step.details ?? '')).status;
      return step.outcome === 'failed' || status === 'failed' || status === 'declined'
        ? [callOf(step)]
        : [];
    }),
  );
  const files = new Set<string>();
  for (const step of events) {
    if (step.type !== 'tool' || (step.call && failed.has(callOf(step)))) continue;
    const details = item(cutJson(step.details ?? ''));
    let named: unknown[];
    if (details.type === 'fileChange')
      named = (Array.isArray(details.changes) ? details.changes : []).flatMap((change) => [
        item(change).path,
        item(item(change).kind).move_path,
      ]);
    else {
      const key = Object.hasOwn(writers, step.text) && writers[step.text];
      // The Antigravity CLI wraps a tool's input as `parameters`.
      named = key ? [item(details.parameters ?? details)[key]] : [];
    }
    for (const file of named) if (typeof file === 'string' && file) files.add(file);
  }
  return [...files];
}
