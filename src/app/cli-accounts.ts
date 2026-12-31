import { useEffect, useSyncExternalStore } from 'react';
import { hostEvents } from './host-events';
import { accountNamesOf, ownAccount, type AccountNames } from '../domain/providers';
import type { AgentId } from '../domain/types';

const host = window.irori;

/**
 * The further accounts of the CLIs as this window knows them, and the account the
 * person chose here for each conversation (ADR 115). Kept beside the columns: a
 * conversation keeps its choice while it is shown in another column or not at all.
 */
const store = {
  names: {} as AccountNames,
  /** Asked of the host once; the settings tell every window of each change after. */
  asked: false,
  /** How many times the host told of a change: an answer asked for before one is older. */
  told: 0,
  /** By conversation: a further account's id, or `own` for the CLI's own. */
  chosen: new Map<string, string>(),
  /** The conversations not made yet: each keeps the account it is shown with until it is. */
  starting: new Set<string>(),
  revision: 0,
  listeners: new Set<() => void>(),
};
function changed() {
  store.revision++;
  for (const listener of store.listeners) listener();
}
const subscribe = (listener: () => void) => {
  store.listeners.add(listener);
  return () => void store.listeners.delete(listener);
};
/**
 * Takes the accounts as the host now has them. A choice of one that is gone is no
 * choice any more: its conversation goes on with the account it last ran with. One
 * that has not begun ran with none: it is shown the CLI's own from then, and starts
 * with that, whatever its vault is used with meanwhile.
 */
function take(names: AccountNames) {
  store.names = names;
  const here = new Set(
    Object.values(names).flatMap((list) => list?.map((account) => account.id) ?? []),
  );
  for (const [conversation, account] of store.chosen)
    if (account !== ownAccount && !here.has(account)) {
      if (store.starting.has(conversation)) store.chosen.set(conversation, ownAccount);
      else store.chosen.delete(conversation);
    }
  changed();
}
hostEvents.onEvent((event) => {
  if (event.type !== 'providers') return;
  // A list the host could not read tells nothing of the accounts: what the window
  // knows stays, and a send that names one is refused by the host with the reason.
  if (event.providers.some((cli) => cli.accountsUnread)) return;
  store.told++;
  take(accountNamesOf(event.providers));
});

const none: NonNullable<AccountNames[AgentId]> = [];
/** The further accounts of a CLI on this device, by the names the person gave them. */
export function useCliAccounts(agent: AgentId) {
  useSyncExternalStore(subscribe, () => store.revision);
  useEffect(() => {
    if (store.asked) return;
    store.asked = true;
    const told = store.told;
    void host.providerAccounts().then(
      (names) => {
        // Told of a change meanwhile, the window already has what is newer.
        if (store.told === told) take(names);
      },
      () => {
        // Asked again by the next column: until then every CLI has its own account alone.
        store.asked = false;
      },
    );
  }, []);
  return store.names[agent] ?? none;
}

/**
 * The account the person chose here for a conversation: a further one's id, `own`
 * for the CLI's own, undefined when they chose none and it keeps the one it has.
 */
export function useAccountChoice(conversation: string | undefined) {
  useSyncExternalStore(subscribe, () => store.revision);
  return conversation === undefined ? undefined : accountChoiceOf(conversation);
}
/** The choice as it is now, for what is no component. */
export const accountChoiceOf = (conversation: string) => store.chosen.get(conversation);
/** Chooses a conversation's account: a further one by its id, the CLI's own by ''. */
export function chooseAccount(conversation: string, account: string) {
  store.chosen.set(conversation, account || ownAccount);
  changed();
}
/**
 * A conversation that is not made yet keeps the account it is shown with: the one last
 * used in its vault when it opened, whatever is used there before its first
 * instruction is sent (ADR 115 decision 12). What the person chose for it stays.
 */
export function startWithAccount(conversation: string, account: string | undefined) {
  store.starting.add(conversation);
  if (store.chosen.has(conversation)) return;
  store.chosen.set(conversation, account ?? ownAccount);
  changed();
}
/** The conversation is made: from now its choice ends as any other's does. */
export function accountStarted(conversation: string) {
  store.starting.delete(conversation);
}
/**
 * The host says which account the conversation has now. A choice it has taken is
 * over: the conversation keeps it, and what is chosen for it in another window later
 * is not undone from here. While instructions wait in its queue (`waiting`), one of
 * them may still change the account, so the choice stays to be sent after them.
 */
export function settleAccountChoice(
  conversation: string,
  has: string | undefined,
  waiting = false,
) {
  const chosen = store.chosen.get(conversation);
  // One not made yet has taken nothing: what the host says of it is where it would start.
  if (waiting || chosen === undefined || store.starting.has(conversation)) return;
  if ((chosen === ownAccount ? undefined : chosen) !== has) return;
  store.chosen.delete(conversation);
  changed();
}
