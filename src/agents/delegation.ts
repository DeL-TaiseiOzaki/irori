import { realpathSync } from 'node:fs';
import path from 'node:path';
import { handToVaultAgent, outsideIroriAgent } from '../../prompts';
import { within } from '../domain/scopes';

function canonical(base: string, file: string) {
  const resolved = path.resolve(base, file);
  let probe = resolved;
  const tail: string[] = [];
  for (;;) {
    try {
      const real = realpathSync(probe);
      return tail.length ? path.join(real, ...tail.reverse()) : real;
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return resolved;
      tail.push(path.basename(probe));
      probe = parent;
    }
  }
}

/**
 * What your AI may reach in one run: its own folder, and the brains handed to
 * it, each worked on by its vault agent through `irori call` (ADR 050).
 */
export interface Delegation {
  conversationId?: string;
  /** The agent's Schema root. */
  you: string;
  /** Only this conversation’s work folder is writable for scratch. */
  scratch?: string;
  /**
   * `work`: the folder work on that brain keeps its scratch in, when it has one.
   * `host`: the SSH host a brain lives on (ADR 061); its `root` is a folder
   * there, so no path on this device is inside it.
   */
  brains: {
    scopeId: string;
    name: string;
    agent: string;
    root: string;
    work?: string;
    host?: string;
  }[];
}

/** One vault handed to the irori agent's run. */
export type HandedVault = Delegation['brains'][number];

/** The handed brains on this device: only their folders are paths here. */
export const onThisDevice = (delegation: Delegation) =>
  delegation.brains.filter((brain) => !brain.host);

export type Decision = { allow: true } | { allow: false; reason: string };

/** The brain a path lies in, if any. */
export function brainOfPath(delegation: Delegation, file: string) {
  const absolute = canonical(delegation.scratch ?? delegation.you, file);
  return onThisDevice(delegation).find((brain) =>
    within(canonical(delegation.you, brain.root), absolute),
  );
}

/**
 * Where a file tool of your AI's run may write, its own sub-agents' too: its
 * own folder, and a brain's work folder, scratch rather than the brain's
 * material. Work in a brain goes to that brain's vault agent with
 * `irori call`, which runs inside the brain with its Schema (ADR 050).
 */
export function writeDecision(delegation: Delegation, file: string): Decision {
  const absolute = canonical(delegation.scratch ?? delegation.you, file);
  if (
    delegation.scratch
      ? within(canonical(delegation.you, delegation.scratch), absolute)
      : onThisDevice(delegation).some(
          (item) => item.work && within(canonical(delegation.you, item.work), absolute),
        )
  )
    return { allow: true };
  const schema = canonical(delegation.you, delegation.you);
  if (within(schema, absolute)) {
    const top = path.relative(schema, absolute).split(path.sep)[0];
    if (
      !delegation.scratch ||
      [
        'AGENTS.md',
        'CLAUDE.md',
        'GEMINI.md',
        '.irori',
        '.agents',
        '.claude',
        '.codex',
        'routines',
      ].includes(top)
    )
      return { allow: true };
  }
  const target = brainOfPath(delegation, absolute);
  return { allow: false, reason: target ? handToVaultAgent(target) : outsideIroriAgent };
}

/** The first of `keys` in a tool call's input that holds a string. */
function fileOf(input: unknown, keys: string[]) {
  const value = (input ?? {}) as Record<string, unknown>;
  return keys.map((key) => value[key]).find((file): file is string => typeof file === 'string');
}
/** The file a Claude Code write tool names: `file_path`, or NotebookEdit's `notebook_path`. */
export const toolFile = (input: unknown) => fileOf(input, ['file_path', 'notebook_path']);
/** The file one of Claude Code's edit tools names. */
export const editedPath = (input: unknown) => fileOf(input, ['file_path']);

/** Claude Code's tools that write a file, as its hook matcher names them. */
export const writeToolMatcher = 'Write|Edit|MultiEdit|NotebookEdit';

/**
 * The handed vault `irori call` names: by its vault agent name, or by its
 * name when only one handed vault has it. Any other is refused, with the names
 * this run may use.
 */
export function vaultOf(delegation: Delegation, name: string) {
  const fold = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  const byAgent = delegation.brains.find((brain) => brain.agent === name);
  if (byAgent) return byAgent;
  const byName = delegation.brains.filter((brain) => fold(brain.name) === fold(name));
  if (byName.length === 1) return byName[0];
  const names = delegation.brains.map((brain) => `${brain.agent} (${brain.name})`).join(', ');
  throw Error(
    byName.length
      ? `More than one vault is named ${JSON.stringify(name)}. Use its vault agent name: ${names}.`
      : `No vault named ${JSON.stringify(name)} was handed to this request. Use one of: ${names || 'none'}.`,
  );
}
