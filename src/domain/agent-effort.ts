import type { AgentId, AgentModels } from './types';

export interface ModelChoice {
  model?: string;
  effort?: string;
}

/** A fixed choice wins even when it is the CLI default ({}). A null patch
 * returns to following the last choice in the composer (ADR 059). */
export type VaultModels = Record<string, { fixed?: ModelChoice | null; recent?: ModelChoice }>;

export function vaultModelKey(scopeId: string, agent: AgentId) {
  return `${scopeId}:${agent}`;
}

export function vaultModelFor(choices: VaultModels, scopeId: string, agent: AgentId): ModelChoice {
  const choice = choices[vaultModelKey(scopeId, agent)];
  return choice?.fixed ?? choice?.recent ?? {};
}

/** A composer updates only the recent choice. It cannot undo a preference
 * saved in another window, nor can a settings edit forget the latest choice. */
export function mergeVaultModels(current: VaultModels, patch?: VaultModels) {
  if (!patch) return current;
  const next = { ...current };
  for (const [key, change] of Object.entries(patch)) {
    const entry = { ...next[key], ...change };
    if (entry.fixed === null) delete entry.fixed;
    if (entry.recent || entry.fixed) next[key] = entry;
    else delete next[key];
  }
  return next;
}

/** What the thinking-level picker offers for one model of a CLI's list. */
export interface EffortChoices {
  /** The levels to pick from, as the CLI names them. */
  levels: string[];
  /** The level the CLI thinks at when none is passed. */
  default?: string;
}

/**
 * The thinking levels `model` takes ('' for the CLI's default model): those the
 * CLI lists for it, else those of its default model, else the CLI's own. No
 * levels means the CLI takes no level (the Antigravity CLI).
 */
export function effortChoices(list: AgentModels, model: string): EffortChoices {
  const own =
    list.models.find((entry) => entry.id === model) ?? list.models.find((entry) => entry.default);
  return {
    levels: own?.efforts ?? list.efforts ?? [],
    ...(own?.defaultEffort && { default: own.defaultEffort }),
  };
}

/** A level kept from an earlier choice that `choices` no longer offers is dropped. */
export function keptEffort(choices: EffortChoices, effort: string) {
  return !effort || choices.levels.includes(effort) ? effort : '';
}

/**
 * What a conversation runs with, for its model or its thinking level ('' for the
 * CLI's default): the person's choice for it, else what its last run used, else,
 * before its first instruction, what a new conversation starts with. Each
 * conversation keeps its own: a choice made in one never changes another, as
 * with its access (ADR 059 D2).
 */
export function conversationRun(
  chosen: string | undefined,
  last: { begun: boolean; value?: string | null } | undefined,
  start: string | undefined,
): string {
  if (chosen !== undefined) return chosen;
  return last?.begun ? (last.value ?? '') : (start ?? '');
}
