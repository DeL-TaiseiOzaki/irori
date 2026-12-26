import { z } from 'zod';
import type { DiffLine } from './line-diff';
export { lineDiff, type DiffLine } from './line-diff';
import type { AgentAccess, AgentId } from './types';
import { agentAccessLabel, iroriAgentAccess } from './agent-access';
import { t } from './i18n';

/**
 * Routines (ADR 016): jobs a person or an agent defines in a folder with
 * `routine.yaml`, and the person starts with a button. A routine belongs to the
 * irori agent's folder (`routines/<folder>/`) or to a vault
 * (`.irori/routines/<folder>/`).
 */

/** A routine's folder name: one path segment, not hidden. */
export const routineFolder = z
  .string()
  .min(1)
  .max(120)
  .refine((value) => !value.startsWith('.') && !/[\\/\0]/.test(value));
/** A routine is named by its owner (a vault's id or the irori agent's) and its folder. */
export const routineRef = z.object({ owner: z.uuid(), folder: routineFolder }).strict();
export type RoutineRef = z.infer<typeof routineRef>;

/** Runtimes a person adds on this device (ADR 016 D3). */
export const routineRuntimes = ['javascript', 'python'] as const;
export type RoutineRuntime = (typeof routineRuntimes)[number];
/** The runtimes a renderer or a saved environment may name: each at most once. */
export const routineRuntimeList = z
  .array(z.enum(routineRuntimes))
  .max(routineRuntimes.length)
  .refine((list) => new Set(list).size === list.length);

/**
 * Names a secret cannot take: they would change how irori or the program
 * starts, or where it loads code from.
 */
const reservedNames = [
  'PATH',
  'PATHEXT',
  'HOME',
  'USERPROFILE',
  'SHELL',
  'COMSPEC',
  'BASH_ENV',
  'ENV',
  'PROMPT_COMMAND',
  'ZDOTDIR',
  'TMPDIR',
  'TEMP',
  'TMP',
  'NODE_OPTIONS',
  'NODE_PATH',
  'ELECTRON_RUN_AS_NODE',
  'PYTHONPATH',
  'PYTHONSTARTUP',
  'PYTHONHOME',
  'PERL5OPT',
  'PERL5LIB',
  'RUBYOPT',
  'RUBYLIB',
  'GIT_SSH',
  'GIT_SSH_COMMAND',
  'GIT_EXEC_PATH',
  'GIT_ASKPASS',
  'GIT_PROXY_COMMAND',
  'SSH_ASKPASS',
];
/** Beginnings a secret's name cannot take: irori's own, the loaders' and Git's configuration. */
const reservedPrefixes = ['IRORI_', 'LD_', 'DYLD_', 'GIT_CONFIG'];
/**
 * A name already kept, as read back or removed: a name reserved after it was
 * saved stays readable and removable, and no routine can declare it.
 */
export const storedSecretName = z.string().regex(/^[A-Z_][A-Z0-9_]{0,63}$/);
/** A secret's name: the environment variable a `run` step receives it in (ADR 016 D5). */
export const secretName = storedSecretName.refine(
  (value) =>
    !reservedPrefixes.some((prefix) => value.startsWith(prefix)) && !reservedNames.includes(value),
);
/** What is said of a name no secret can take. */
export const refusedSecretName = (name: string) =>
  t(`${name} はシークレットの名前に使えません。`, `${name} cannot name a secret.`);
/**
 * A secret's value: one line, as an environment variable and a write-back line
 * hold it. Eight characters at least, since every copy of it in a record is hidden.
 */
export const secretValue = z
  .string()
  .min(8)
  .max(8192)
  .refine((value) => !/[\x00-\x1f\x7f]/.test(value));

/** Why this device keeps no secret: its OS holds no key to seal them with. */
export const unavailableText = () =>
  t(
    'この端末ではシークレットを保存できません。OS のキーチェーンが必要です。',
    'This device cannot store secrets. It needs the OS keychain.',
  );

/** The secrets kept on this device, by name; their values never leave the host. */
export interface SecretList {
  /** Whether the OS keeps the key that protects them (ADR 016 D5). */
  available: boolean;
  names: string[];
}

export type RoutineStep =
  | {
      kind: 'run';
      /** A file in the routine folder, or a command on PATH and its arguments. */
      run: string | string[];
      secrets?: string[];
    }
  | {
      kind: 'agent';
      agent: 'irori' | 'vault';
      /** The vaults handed to the irori agent: their names, or all of the workspace's. */
      vaults?: 'all' | string[];
      /** The access the step actually runs with, including legacy irori steps. */
      access: AgentAccess;
      cli?: AgentId;
      model?: string;
      prompt: string;
    };

export const routineRunStates = [
  'running',
  'succeeded',
  'nothing',
  'failed',
  'stopped',
  'unknown',
] as const;
export type RoutineRunState = (typeof routineRunStates)[number];
export const routineStepStates = [
  'pending',
  'waiting',
  'running',
  'succeeded',
  'failed',
  'stopped',
  'unknown',
] as const;
export type RoutineStepState = (typeof routineStepStates)[number];

export type RoutineAgentInfo = Pick<
  Extract<RoutineStep, { kind: 'agent' }>,
  'agent' | 'cli' | 'access' | 'vaults'
>;

export interface RoutineStepRun {
  kind: 'run' | 'agent';
  label: string;
  state: RoutineStepState;
  startedAt?: string;
  endedAt?: string;
  /** A program's exit code; null when a signal ended it. */
  exitCode?: number | null;
  /** The end of a program's output, or an agent's report. */
  output: string;
  truncated?: boolean;
  /** Why the step failed or waits, in one sentence. */
  detail?: string;
  /** Access and CLI for this run. Older records predate this field. */
  agentInfo?: RoutineAgentInfo;
  /** An agent step's run and the conversation of its own it is kept in (ADR 017). */
  conversation?: { scopeId: string; agent: AgentId; runId: string; conversationId?: string };
}

/** One run of a routine, kept on this device (D8). */
export interface RoutineRun {
  id: string;
  routine: RoutineRef;
  name: string;
  startedAt: string;
  endedAt?: string;
  state: RoutineRunState;
  steps: RoutineStepRun[];
  /** Files each vault's Git status shows changed between the run's start and end. */
  changes: { scopeId: string; name: string; paths: string[] }[];
  /** Why the run could not go on, when no step says it. */
  detail?: string;
  /** The person saw that it failed and closed it, as a failed conversation's card is (ADR 106). */
  closed?: boolean;
}

/** A routine's `routine.yaml` as the person edits it; `version` names the text read. */
export interface RoutineSource {
  text: string;
  version: string;
  /** The other files of the routine's folder, which a `run` step can name. */
  files: string[];
}

export interface Routine {
  ref: RoutineRef;
  owner: 'irori' | 'vault';
  /** The name in `routine.yaml`, or the folder's when it cannot be read. */
  name: string;
  /** The routine's folder on this device. */
  path: string;
  steps: RoutineStep[];
  /** Why `routine.yaml` or the folder cannot be used; such a routine never runs. */
  problem?: string;
  /** What this device or workspace lacks before the routine can run. */
  needs?: { text: string; runtime?: RoutineRuntime; secrets?: string[] };
  /** Whether the person confirmed its files as they are now on this device (D4). */
  review: 'unreviewed' | 'changed' | 'reviewed';
  /** The run in progress. */
  running?: string;
  last?: Pick<RoutineRun, 'id' | 'state' | 'startedAt' | 'endedAt' | 'closed'> & {
    /** The conversation of the agent step that failed it. */
    failedConversation?: string;
  };
}

export interface RoutineReviewFile {
  path: string;
  /** Against what the person confirmed before; everything is `added` the first time. */
  status: 'added' | 'changed' | 'removed' | 'same';
  size: number;
  /** The text as it is now, for an added text file. */
  text?: string;
  /** The changed lines of a changed text file. */
  diff?: DiffLine[];
  /** Not shown as text: binary, or too large. */
  opaque?: boolean;
}

export interface RoutineReview {
  ref: RoutineRef;
  name: string;
  path: string;
  /** What `runRoutine` is given to confirm these files. */
  digest: string;
  /** Confirmed before on this device, in some version. */
  confirmedBefore: boolean;
  files: RoutineReviewFile[];
  /** Permissions of the steps covered by this review's digest. */
  agents: (RoutineAgentInfo & { step: number })[];
  /** The secrets its `run` steps receive. */
  secrets: string[];
  problem?: string;
}

/** What `runRoutine` takes besides the routine. */
export interface RunRoutine {
  workspaceId: string;
  /** The digest of the files the person reviewed, when the review is asked for. */
  digest?: string;
  /** The CLI, model and thinking level chosen in each agent's panel, by its scope. */
  agents: Record<string, { agent: AgentId; model?: string; effort?: string }>;
}

export function routineKey(ref: RoutineRef) {
  return `${ref.owner}/${ref.folder}`;
}

/**
 * Older irori agent steps say `access: default` even though the agent has
 * always used full access since ADR 050. Keep those files readable.
 */
export function routineAccess(owner: Routine['owner'], access: AgentAccess): AgentAccess {
  return owner === 'irori' ? iroriAgentAccess : access;
}

export const iroriStepNotice = () =>
  t(
    'irori agent のステップは常にフルアクセスで、承認を求めずにコマンドを実行し、ファイルを変更します。',
    'The irori agent always has full access. It runs commands and changes files without asking for approval.',
  );

/** argv as a command line that `splitCommand` reads back. */
export function joinCommand(argv: string[]) {
  return argv
    .map((arg) => (arg && !/[\s'"\\]/.test(arg) ? arg : `"${arg.replace(/["\\]/g, '\\$&')}"`))
    .join(' ');
}

/** What a step is, in a few words: a program's arguments quoted as the editor writes them. */
export function stepLabel(step: RoutineStep) {
  if (step.kind === 'run') return Array.isArray(step.run) ? joinCommand(step.run) : step.run;
  return step.agent === 'irori' ? 'irori agent' : 'vault agent';
}

/**
 * An agent step's access as it runs. Without `cli` the CLI chosen in the panel
 * when the run starts takes the step, so the approvals are that CLI's own.
 */
export function stepAccessLabel(step: RoutineAgentInfo) {
  const access = routineAccess(step.agent, step.access);
  if (step.cli) return agentAccessLabel(step.cli, access);
  return access === 'full-access'
    ? t('フルアクセス', 'Full access')
    : t('承認はパネルの CLI 次第', "Approvals depend on the panel's CLI");
}
