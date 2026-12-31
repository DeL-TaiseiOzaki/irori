import assert from 'node:assert/strict';
import test from 'node:test';
import type { Provider } from '../src/domain/providers';
import type { HostEvent } from '../src/domain/types';

// The window's choice of a conversation's account (src/app/cli-accounts.ts) against a
// stand-in host that only tells of the accounts.
let receive: (event: HostEvent) => void;
(globalThis as unknown as { window: unknown }).window = {
  irori: {
    providerAccounts: async () => ({}),
    onEvent(callback: typeof receive) {
      receive = callback;
      return () => {};
    },
  },
};
const accounts = await import('../src/app/cli-accounts');
const work = '6f1c2a3e-58a1-4f0e-9a51-1d0f3f7f1c11';
const side = '0b0f6a4e-3f0f-4c56-9d0c-3c1c8f0a7b21';
/** The host tells the windows which further accounts Codex has. */
const told = (...ids: string[]) =>
  receive({
    type: 'providers',
    providers: [
      {
        id: 'codex',
        found: true,
        available: true,
        version: '1',
        accounts: ids.map((id) => ({ id, name: id.slice(0, 4), signedIn: true })),
      } as Provider,
    ],
  });

test('a conversation not made yet keeps the account it showed until it is made', () => {
  told(work, side);
  // Opened while its vault was last used with an account: it shows it, and will name it.
  accounts.startWithAccount('new', work);
  assert.equal(accounts.accountChoiceOf('new'), work);
  // The host saying the same of it, as when a queue is read again, takes nothing: the
  // conversation has run with none. Nor does its vault being used with another since.
  accounts.settleAccountChoice('new', work);
  assert.equal(accounts.accountChoiceOf('new'), work);
  accounts.settleAccountChoice('new', side);
  accounts.startWithAccount('new', side);
  assert.equal(accounts.accountChoiceOf('new'), work);
  // What the person chooses for it stays as well, the CLI's own included.
  accounts.chooseAccount('new', '');
  accounts.settleAccountChoice('new', undefined);
  accounts.startWithAccount('new', work);
  assert.equal(accounts.accountChoiceOf('new'), 'own');
  // Made, its choice ends once the host has taken it, as any conversation's.
  accounts.accountStarted('new');
  accounts.settleAccountChoice('new', work);
  assert.equal(accounts.accountChoiceOf('new'), 'own');
  accounts.settleAccountChoice('new', undefined);
  assert.equal(accounts.accountChoiceOf('new'), undefined);
  // One opened where nothing but the CLI's own was used names the CLI's own.
  accounts.startWithAccount('plain', undefined);
  assert.equal(accounts.accountChoiceOf('plain'), 'own');
});

test('an account that goes leaves a new conversation on the CLI’s own, and a made one with no choice', () => {
  told(work, side);
  accounts.startWithAccount('opened', work);
  accounts.chooseAccount('made', work);
  accounts.chooseAccount('other', side);
  told(side);
  // The new one shows the CLI's own from then and starts with it, whatever its vault is
  // used with meanwhile; the made one goes on with the account it last ran with.
  assert.equal(accounts.accountChoiceOf('opened'), 'own');
  assert.equal(accounts.accountChoiceOf('made'), undefined);
  assert.equal(accounts.accountChoiceOf('other'), side);
  // A list the host could not read tells nothing of the accounts.
  receive({
    type: 'providers',
    providers: [
      { id: 'codex', found: true, available: true, version: '1', accountsUnread: true } as Provider,
    ],
  });
  assert.equal(accounts.accountChoiceOf('other'), side);
});
