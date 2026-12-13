import type { ChildProcess } from 'node:child_process';
import type { AgentAccess, AgentEvent } from '../domain/types';

/** What one turn of a CLI irori starts as a process per instruction (the Antigravity CLI) is given. */
export interface NativeContext {
  cwd: string;
  prompt: string;
  session?: string;
  access?: AgentAccess;
  /** The model chosen for this instruction; the CLI's own default when absent. */
  model?: string;
  /** Files the person attached: every one is named in the prompt, images go as pictures too. */
  attached?: { name: string; path: string; image?: string }[];
  /** The environment the CLI starts with; its own defaults when absent. */
  env?: NodeJS.ProcessEnv;
  signal: AbortSignal;
  child(child: ChildProcess): void;
  event(type: AgentEvent['type'], text: string, extra?: Partial<AgentEvent>): void;
  saveSession(handle: string): Promise<void>;
  /** Folders irori adds to the CLI's workspace for this run, such as its folder of hooks (ADR 058). */
  folders?: string[];
  /**
   * A tool call starts, as the CLI's output says. A reason given back stops the
   * run before it goes on: the Schema's hooks could not see the call (ADR 058).
   */
  toolStarted?(call: { tool: string; id?: string }): string | undefined;
}
