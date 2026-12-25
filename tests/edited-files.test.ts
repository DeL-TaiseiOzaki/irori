import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editedFiles } from '../src/domain/edited-files';
import type { AgentEvent } from '../src/domain/types';

const step = (text: string, details: unknown, extra: Partial<AgentEvent> = {}): AgentEvent => ({
  runId: 'run',
  type: 'tool',
  text,
  details: typeof details === 'string' ? details : JSON.stringify(details),
  ...extra,
});

test("a run's changed files are those its edit steps name, on each CLI", () => {
  assert.deepEqual(
    editedFiles([
      // Claude Code.
      step('Edit', { file_path: '/kb/a.md', old_string: 'x', new_string: 'y' }, { call: '1' }),
      step('Write', { file_path: '/kb/b.md', content: 'b' }, { call: '2' }),
      step('MultiEdit', { file_path: '/kb/a.md', edits: [] }, { call: '3' }),
      step('NotebookEdit', { notebook_path: '/kb/c.ipynb' }, { call: '4' }),
      // Codex: every file of a patch, where a moved one went too.
      step(
        'Edit',
        {
          type: 'fileChange',
          changes: [
            { path: '/kb/d.md', kind: { type: 'update', move_path: '/kb/e.md' } },
            { path: '/kb/f.md', kind: { type: 'delete' } },
          ],
        },
        { call: '5' },
      ),
      // The Antigravity CLI.
      step(
        'write_to_file',
        { name: 'write_to_file', parameters: { TargetFile: '/kb/g.md' } },
        { call: '6' },
      ),
      // Reading, searching and running commands change nothing irori can tell.
      step('Read', { file_path: '/kb/read.md' }, { call: '7' }),
      step('Bash', { command: 'rm /kb/h.md' }, { call: '8' }),
    ]),
    ['/kb/a.md', '/kb/b.md', '/kb/c.ipynb', '/kb/d.md', '/kb/e.md', '/kb/f.md', '/kb/g.md'],
  );
});

test('a refused or failed edit changed nothing, and cut details still name the file', () => {
  assert.deepEqual(
    editedFiles([
      step('Edit', { file_path: '/kb/a.md' }, { call: '1' }),
      step('Edit result', 'no such text', { call: '1', result: true, outcome: 'failed' }),
      step('Edit', { type: 'fileChange', changes: [{ path: '/kb/b.md' }] }, { call: '2' }),
      step('Edit result', { type: 'fileChange', status: 'declined' }, { call: '2', result: true }),
      step('Write', '{"file_path":"/kb/c.md","content":"cut of', { call: '3' }),
    ]),
    ['/kb/c.md'],
  );
});
