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
  /** By conversation: a further account's id, or `own` for the CLI's own. */
  chosen: new Map<string, string>(),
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
hostEvents.onEvent((event) => {
  if (event.type !== 'providers') return;
  store.names = accountNamesOf(event.providers);
  changed();
});

const none: NonNullable<AccountNames[AgentId]> = [];
/** The further accounts of a CLI on this device, by the names the person gave them. */
export function useCliAccounts(agent: AgentId) {
  useSyncExternalStore(subscribe, () => store.revision);
  useEffect(() => {
    if (store.asked) return;
    store.asked = true;
    void host.providerAccounts().then(
      (names) => {
        store.names = names;
        changed();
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
  return conversation === undefined ? undefined : store.chosen.get(conversation);
}
/** Chooses a conversation's account: a further one by its id, the CLI's own by ''. */
export function chooseAccount(conversation: string, account: string) {
  store.chosen.set(conversation, account || ownAccount);
  changed();
}
