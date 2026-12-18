import { agentModel } from '../domain/conversation';
import { effortChoices, keptEffort, type ModelChoice } from '../domain/agent-effort';
import type { AgentModels } from '../domain/types';

/** The options `irori call` takes before a vault or right after it (ADR 093, 094). */
const option = /^--(model|effort)(?:=(.*))?$/s;

/** One hand-off of an `irori call`: the vault as named, its task, and the choice made for it. */
export interface HandOffCall {
  name: string;
  task: string;
  chosen: ModelChoice;
}

/**
 * `irori call [options] <vault> [options] "<task>" [<vault> [options] "<task>" ...]`,
 * its words after `call` (ADR 094). Each vault is followed by its task, one
 * argument. Options before the first vault are for every task, and options right
 * after a vault are for its task alone. A lone vault's task may be missing: the
 * client reads it from standard input.
 */
export function handOffCalls(words: string[]): HandOffCall[] {
  const rest = [...words];
  const options = (into: ModelChoice) => {
    for (let match = option.exec(rest[0] ?? ''); match; match = option.exec(rest[0] ?? '')) {
      rest.shift();
      const name = match[1] as keyof ModelChoice;
      const value = (match[2] ?? rest.shift())?.trim();
      if (!value)
        throw Error(`--${name} needs a value: irori call --${name} <${name}> <vault> "<task>".`);
      if (into[name] !== undefined) throw Error(`--${name} is given twice.`);
      into[name] = value;
    }
  };
  const shared: ModelChoice = {};
  options(shared);
  const calls: HandOffCall[] = [];
  while (rest.length) {
    const name = rest.shift()!;
    if (option.test(name))
      throw Error(
        `Options for one task go right after its vault: irori call <vault> ${name.split('=')[0]} <value> "<task>".`,
      );
    const own: ModelChoice = {};
    options(own);
    calls.push({ name, task: rest.shift() ?? '', chosen: { ...shared, ...own } });
  }
  return calls;
}

/** A hand-off's model and level, and whether its model was chosen for the task. */
export interface HandOffRun extends ModelChoice {
  /** The model was chosen for this task: it stands over the vault's own definition's. */
  chosen?: true;
}

const listed = (list: AgentModels) => list.models.map((entry) => entry.id).join(', ');

/**
 * The model and level a hand-off runs on (ADR 093): the irori agent's, `inherited`,
 * with what its `irori call` chose in their place. A chosen model must be one the
 * CLI lists, or a well-formed name when it lists none; a chosen level must be one
 * the model takes. A level kept from the irori agent that the chosen model does
 * not take is left to the CLI.
 */
export function handOffRun(
  list: AgentModels,
  cli: string,
  inherited: ModelChoice,
  chosen: ModelChoice,
): HandOffRun {
  if (chosen.model === undefined && chosen.effort === undefined) return inherited;
  if (
    chosen.model !== undefined &&
    (list.custom
      ? !agentModel.safeParse(chosen.model).success
      : !list.models.some((entry) => entry.id === chosen.model))
  )
    throw Error(
      list.custom
        ? `"${chosen.model}" is not a model name.`
        : `${cli} has no model "${chosen.model}". Its models: ${listed(list)}.`,
    );
  const model = chosen.model ?? (inherited.model || undefined);
  const levels = effortChoices(list, model ?? '');
  const named = model ?? `${cli}'s default model`;
  if (chosen.effort !== undefined && !levels.levels.includes(chosen.effort))
    throw Error(
      levels.levels.length
        ? `${named} takes the effort levels ${levels.levels.join(', ')}, not "${chosen.effort}".`
        : `${named} takes no effort level. Leave out --effort.`,
    );
  const effort =
    chosen.effort ??
    (chosen.model !== undefined ? keptEffort(levels, inherited.effort ?? '') : inherited.effort);
  return {
    ...(model && { model }),
    ...(effort && { effort }),
    ...(chosen.model !== undefined && { chosen: true }),
  };
}
