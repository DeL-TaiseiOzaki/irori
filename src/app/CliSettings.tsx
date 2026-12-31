import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { DropdownMenu, DropdownMenuItem } from '@astryxdesign/core/DropdownMenu';
import { Button, IconButton } from './controls';
import { ErrorMessage, errorText } from './ErrorMessage';
import { hostEvents } from './host-events';
import { Icon } from './Icon';
import { t } from '../domain/i18n';
import {
  accountCommandLine,
  accountLimit,
  accountName,
  takesAccounts,
  updateOutcome,
  type Provider,
  type ProviderAccount,
  type ProviderTask,
  type UpdateOutcome,
} from '../domain/providers';
import { agentNames, type AgentId } from '../domain/types';

const host = window.irori;

// The row already names the CLI. Preserve build suffixes and unfamiliar version formats.
const cliVersionLabel = (version: string) => version.replace(/^codex-cli | \(Claude Code\)$/, '');

const taskLabels: Record<ProviderTask, { start: () => string; busy: () => string }> = {
  install: {
    start: () => t('インストール', 'Install'),
    busy: () => t('インストール中…', 'Installing…'),
  },
  update: { start: () => t('更新', 'Update'), busy: () => t('更新中…', 'Updating…') },
  signIn: { start: () => t('ログイン', 'Sign in'), busy: () => t('ログイン中…', 'Signing in…') },
  signOut: {
    start: () => t('ログアウト', 'Sign out'),
    busy: () => t('ログアウト中…', 'Signing out…'),
  },
};
/** Each task on a CLI, the account's on its own account or on a further one. */
const tasks: Record<ProviderTask, (id: AgentId, account?: string) => Promise<Provider[]>> = {
  install: (id) => host.installProvider(id),
  update: (id) => host.updateProvider(id),
  signIn: (id, account) => (account ? host.signInProvider(id, account) : host.signInProvider(id)),
  signOut: (id, account) =>
    account ? host.signOutProvider(id, account) : host.signOutProvider(id),
};

/** What was last done to a CLI came to, and whether its row has shown it. */
interface Result {
  error?: string;
  outcome?: UpdateOutcome;
  seen?: boolean;
}

/**
 * The CLIs as this window knows them. Kept beside the component, which leaves the
 * screen when another part of the settings is chosen: an installation goes on
 * meanwhile, and what it came to is there when the person looks again.
 */
const store = {
  list: undefined as Provider[] | undefined,
  /** Each CLI as it last was at rest: what its row shows while it is worked on. */
  rest: new Map<AgentId, Provider>(),
  /**
   * Pressed here, until the host has answered, with the further account it is about;
   * the host's own `task` covers the other windows.
   */
  pressed: new Map<AgentId, { task: ProviderTask; account?: string }>(),
  results: new Map<AgentId, Result>(),
  /** How many times the host told of a change: an answer asked for before one is older. */
  told: 0,
  /** How many lists are on the screen, and where a failure goes when none is. */
  mounted: 0,
  report: undefined as ((error: unknown) => void) | undefined,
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
function take(list: Provider[]) {
  store.list = list;
  for (const cli of list) if (!cli.task && !store.pressed.has(cli.id)) store.rest.set(cli.id, cli);
}
/**
 * Takes the host's answer to something asked when it had told of `asked` changes.
 * The host tells every window of a change before it answers the one that made it, so
 * an answer that comes after a telling has nothing newer, and may be older.
 */
function answered(asked: number, list: Provider[]) {
  if (store.told === asked) take(list);
}
// An installation or an update another window started, or one that ended.
hostEvents.onEvent((event) => {
  if (event.type !== 'providers') return;
  // What this window said of a CLI is over once another window works on it.
  for (const cli of event.providers)
    if (cli.task && !store.pressed.has(cli.id)) store.results.delete(cli.id);
  store.told++;
  take(event.providers);
  changed();
});

function work(cli: Provider, task: ProviderTask, account?: string) {
  store.pressed.set(cli.id, { task, ...(account && { account }) });
  store.results.delete(cli.id);
  changed();
  const asked = store.told;
  void tasks[task](cli.id, account)
    .then(
      (list) => {
        const after = list.find((item) => item.id === cli.id);
        const outcome = task === 'update' ? updateOutcome(cli, after) : undefined;
        if (outcome) store.results.set(cli.id, { outcome });
        store.pressed.delete(cli.id);
        // What was told while the task ran was taken with the task still pressed here:
        // the CLI's row at rest is the latest list's.
        if (store.told === asked) take(list);
        else if (store.list) take(store.list);
      },
      (error: unknown) => {
        const text = errorText(error);
        store.results.set(cli.id, { error: text });
        // With no list on the screen to say it, the window does, in irori's sentence;
        // the row still will, with the program's own words.
        if (!store.mounted) store.report?.(Error(text.split('\n\n')[0]));
      },
    )
    .finally(() => {
      store.pressed.delete(cli.id);
      changed();
    });
}

/**
 * A change to a CLI's further accounts: one added, named again or removed. Removing
 * one signs it out first, so its row says so meanwhile.
 */
function change(id: AgentId, action: () => Promise<Provider[]>, removed?: string) {
  if (removed) store.pressed.set(id, { task: 'signOut', account: removed });
  store.results.delete(id);
  changed();
  const asked = store.told;
  return action()
    .then(
      (list) => {
        if (removed) store.pressed.delete(id);
        if (store.told === asked) take(list);
        else if (store.list) take(store.list);
        return true;
      },
      (error: unknown) => {
        store.results.set(id, { error: errorText(error) });
        return false;
      },
    )
    .finally(() => {
      if (removed) store.pressed.delete(id);
      changed();
    });
}

/**
 * The settings closed: what their list showed of a finished update or a failure is
 * not shown again. One that ended with no list on the screen is still to be shown.
 */
export function forgetSeenCliResults() {
  let any = false;
  for (const [id, result] of store.results)
    if (result.seen) {
      store.results.delete(id);
      any = true;
    }
  if (any) changed();
}

/** Where a failure is said while the settings' list is not on the screen. */
export function useCliFailures(report: (error: unknown) => void) {
  useEffect(() => {
    store.report = report;
    return () => {
      if (store.report === report) store.report = undefined;
    };
  }, [report]);
}

/** A sign-in waits for the person in their browser: they may give it up here. */
function stop(id: AgentId) {
  const asked = store.told;
  void host.stopProviderSignIn(id).then(
    (list) => {
      answered(asked, list);
      changed();
    },
    () => {
      // The sign-in ends by itself in time, and its own answer says how.
    },
  );
}

/** How long the account's button takes no press after what it does has changed. */
const settle = 600;
/**
 * The button for a CLI's account. What it does changes in place: ログイン becomes 中止,
 * and 中止 becomes ログアウト when the sign-in ends. A press that lands just after such
 * a change was meant for what the button was, as the second of a double click is, and
 * is not taken.
 */
function AccountButton({
  does,
  onPress,
  ...shown
}: {
  does: string;
  onPress: () => void;
  label: string;
  'aria-label': string;
  title?: string;
  disabled: boolean;
}) {
  const turned = useRef(0);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else turned.current = performance.now();
  }, [does]);
  return (
    <Button
      {...shown}
      onClick={() => {
        if (performance.now() - turned.current >= settle) onPress();
      }}
      // A key held down presses once.
      onKeyDown={(event) => {
        if (event.repeat) event.preventDefault();
      }}
    />
  );
}

/** What is done to a row besides its buttons, under ⋯ at its end. */
function MoreMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <DropdownMenu
      placement="below"
      alignment="end"
      renderTrigger={(trigger) => (
        <IconButton
          {...trigger}
          className="cli-more"
          label={label}
          icon={<Icon name="more" size={15} />}
        />
      )}
    >
      {children}
    </DropdownMenu>
  );
}

/** A name being given to an account: a new one of `cli`, or `account` again. */
interface Naming {
  cli: AgentId;
  account?: string;
  name: string;
  /** Why the name was not taken, said under its field. */
  error?: string;
}

/** The field an account is named in, in the place of the row it names. */
function NameForm({
  naming,
  busy,
  onName,
  onSubmit,
  onCancel,
}: {
  naming: Naming;
  busy: boolean;
  onName: (name: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const label = t('アカウントの名前', 'Account name');
  return (
    <form
      className="cli-account-form"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onSubmit();
      }}
    >
      <input
        aria-label={`${agentNames[naming.cli]}: ${label}`}
        placeholder={label}
        value={naming.name}
        maxLength={40}
        autoFocus
        disabled={busy}
        onChange={(event) => onName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
          // The field closes, not the settings.
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }}
      />
      <Button type="button" label={t('キャンセル', 'Cancel')} disabled={busy} onClick={onCancel} />
      <Button
        type="submit"
        variant="primary"
        label={naming.account ? t('保存', 'Save') : t('追加', 'Add')}
        disabled={busy || !accountName.safeParse(naming.name).success}
      />
    </form>
  );
}

/**
 * The CLIs of this device, each with its version, a button for its account once it
 * says whether one is signed in, and a button for the program: its vendor's
 * installer when it is not found, its update when it is (ADR 115). Each button's
 * hint is the command it runs. Under a CLI that takes several accounts are the
 * further ones the person added, each by the name they gave it.
 */
export function CliSettings() {
  useSyncExternalStore(subscribe, () => store.revision);
  const [unread, setUnread] = useState(false);
  const [naming, setNaming] = useState<Naming>();
  // The name being saved: a field opened elsewhere meanwhile is the person's to type in.
  const [saving, setSaving] = useState<Naming>();
  const shown = useRef(naming);
  shown.current = naming;
  // The account whose removal is asked about once, in the place of its row.
  const [removing, setRemoving] = useState<{ cli: AgentId; account: string }>();
  // The row a removal was asked about: its ⋯ takes the focus again, while the row is there.
  const back = useRef<string>(undefined);
  useEffect(() => {
    if (removing || !back.current) return;
    const row = [...document.querySelectorAll<HTMLElement>('[data-cli-account]')].find(
      (element) => element.dataset.cliAccount === back.current,
    );
    back.current = undefined;
    row?.querySelector<HTMLElement>('.cli-more')?.focus();
  }, [removing]);
  useEffect(() => {
    store.mounted++;
    let live = true;
    const asked = store.told;
    void host.providers().then(
      (list) => {
        if (!live) return;
        setUnread(false);
        answered(asked, list);
        changed();
      },
      () => live && setUnread(true),
    );
    return () => {
      live = false;
      store.mounted--;
    };
  }, []);
  // What a row has on show now has been seen.
  const showing: AgentId[] = [];
  useEffect(() => {
    for (const id of showing) {
      const result = store.results.get(id);
      if (result) result.seen = true;
    }
  });

  const list = store.list;
  if (!list)
    return (
      <p className="settings-item settings-empty" role="status">
        {unread
          ? t('CLI を確認できませんでした。', 'Could not check the CLIs.')
          : t('CLI を確認中…', 'Checking the CLIs…')}
      </p>
    );
  const named = () => {
    if (!naming) return;
    const asked = naming;
    const { cli, account, name } = asked;
    setSaving(asked);
    const told = store.told;
    void (
      account ? host.renameProviderAccount(cli, account, name) : host.addProviderAccount(cli, name)
    )
      .then(
        (list) => {
          answered(told, list);
          // A field opened elsewhere meanwhile stays open.
          if (shown.current === asked) setNaming(undefined);
        },
        (error: unknown) => {
          const text = errorText(error);
          // A name that was not taken stays in the field, over what was wrong with it,
          // which is said whatever else the CLI is doing. With its field gone, its row says it.
          if (shown.current === asked) setNaming({ ...asked, error: text });
          else store.results.set(cli, { error: text });
        },
      )
      .finally(() => {
        setSaving((now) => (now === asked ? undefined : now));
        changed();
      });
  };
  const form = naming && (
    <>
      <NameForm
        naming={naming}
        busy={saving === naming}
        onName={(name) => setNaming({ cli: naming.cli, account: naming.account, name })}
        onSubmit={named}
        onCancel={() => setNaming(undefined)}
      />
      {naming.error && <ErrorMessage text={naming.error} />}
    </>
  );
  // Every row ends where ⋯ is, so the buttons of a CLI that has none stand under the others'.
  const several = list.some((cli) => takesAccounts(cli.id));
  return list.map((now) => {
    const pressed = store.pressed.get(now.id);
    const busy = pressed?.task ?? now.task;
    const busyWith = pressed ? pressed.account : now.taskAccount;
    // While it is worked on, the row stays as it was: its files come and go meanwhile.
    const cli = busy ? (store.rest.get(now.id) ?? now) : now;
    const result = busy ? undefined : store.results.get(cli.id);
    if (result) showing.push(cli.id);
    const upkeep: ProviderTask = cli.found ? 'update' : 'install';
    const kept = busy === upkeep ? taskLabels[upkeep].busy() : taskLabels[upkeep].start();
    /** What an account's button does, and says: the CLI's own account, or a further one. */
    const button = (signedIn: boolean | undefined, id?: string) => {
      // Offered once the CLI has said whether an account is signed in.
      const does: ProviderTask | undefined =
        !cli.available || signedIn === undefined ? undefined : signedIn ? 'signOut' : 'signIn';
      const mine = !!busy && busyWith === id;
      const signingIn = mine && busy === 'signIn';
      const label = signingIn
        ? t('中止', 'Stop')
        : does && (mine && busy === does ? taskLabels[does].busy() : taskLabels[does].start());
      return { does, signingIn, label };
    };
    const own = button(cli.signedIn);
    // The accounts are the ones there now; what each last said stands while the CLI is worked on.
    const accounts: ProviderAccount[] = (now.accounts ?? []).map((account) =>
      busy
        ? {
            ...account,
            signedIn: cli.accounts?.find((one) => one.id === account.id)?.signedIn,
          }
        : account,
    );
    const adding = naming?.cli === cli.id && !naming.account;
    return (
      <div key={cli.id} className="settings-item settings-folder">
        <div className="settings-row settings-row-flat">
          <div className="settings-row-text">
            <span className="settings-row-label">{agentNames[cli.id]}</span>
            {cli.available && (
              <p className="settings-description">
                <span className="mono">{cliVersionLabel(cli.version)}</span>
              </p>
            )}
          </div>
          {/* Always a status, so that a change of its words is read out. */}
          <span className="settings-row-aside" role="status">
            {!cli.found
              ? t('未検出', 'Not found')
              : !cli.available
                ? t('起動できません', 'Does not start')
                : own.signingIn
                  ? taskLabels.signIn.busy()
                  : // What an update came to is said first: the button still says ログイン.
                    result?.outcome === 'updated'
                    ? t('更新しました', 'Updated')
                    : result?.outcome === 'same'
                      ? t('変更なし', 'No change')
                      : cli.signedIn === false
                        ? t('未ログイン', 'Not signed in')
                        : t('使えます', 'Ready')}
          </span>
          {own.label && (
            <AccountButton
              does={own.signingIn ? 'stop' : (own.does ?? '')}
              label={own.label}
              aria-label={`${agentNames[cli.id]}: ${own.label}`}
              title={own.signingIn || !own.does ? undefined : accountCommandLine(cli.id, own.does)}
              disabled={!!busy && !own.signingIn}
              onPress={() => (own.signingIn ? stop(cli.id) : own.does && work(now, own.does))}
            />
          )}
          {/* A CLI a package manager or an administrator keeps has no update to offer. */}
          {(cli.command || busy) && (
            <Button
              label={kept}
              aria-label={`${agentNames[cli.id]}: ${kept}`}
              title={cli.command}
              disabled={!!busy}
              onClick={() => work(now, upkeep)}
            />
          )}
          {/* A further account is offered where the CLI answers for its own: one it says
              nothing of could not be signed in to here. */}
          {takesAccounts(cli.id) && cli.available && cli.signedIn !== undefined ? (
            <MoreMenu label={t(`${agentNames[cli.id]} の操作`, `${agentNames[cli.id]} actions`)}>
              <DropdownMenuItem
                label={t('アカウントを追加', 'Add an account')}
                isDisabled={accounts.length >= accountLimit}
                onClick={() => setNaming({ cli: cli.id, name: '' })}
              />
            </MoreMenu>
          ) : (
            several && <span className="cli-more-space" aria-hidden />
          )}
        </div>
        {accounts.map((account) => {
          if (naming?.cli === cli.id && naming.account === account.id)
            return <div key={account.id}>{form}</div>;
          const its = button(account.signedIn, account.id);
          const said = `${agentNames[cli.id]}（${account.name}）`;
          if (removing?.cli === cli.id && removing.account === account.id) {
            const cancel = () => {
              back.current = account.id;
              setRemoving(undefined);
            };
            return (
              <div
                key={account.id}
                className="cli-account-confirm"
                role="group"
                aria-label={t(`${said} の削除の確認`, `Confirm removing ${said}`)}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
                  // The question closes, not the settings.
                  event.preventDefault();
                  event.stopPropagation();
                  cancel();
                }}
              >
                <span>
                  {t(
                    `「${account.name}」を削除しますか？ログインと CLI のセッションも消えます。`,
                    `Remove "${account.name}"? Its sign-in and its CLI sessions go with it.`,
                  )}
                </span>
                <Button
                  className="danger"
                  variant="ghost"
                  label={t('削除する', 'Remove')}
                  disabled={!!busy}
                  onClick={() => {
                    back.current = account.id;
                    setRemoving(undefined);
                    void change(
                      cli.id,
                      () => host.removeProviderAccount(cli.id, account.id),
                      account.id,
                    );
                  }}
                />
                <Button autoFocus label={t('戻る', 'Back')} onClick={cancel} />
              </div>
            );
          }
          return (
            <div
              key={account.id}
              className="settings-row settings-row-flat cli-account"
              data-cli-account={account.id}
            >
              <div className="settings-row-text">
                <span className="cli-account-name">{account.name}</span>
              </div>
              <span className="settings-row-aside" role="status">
                {its.signingIn
                  ? taskLabels.signIn.busy()
                  : account.signedIn === false
                    ? t('未ログイン', 'Not signed in')
                    : account.signedIn
                      ? t('使えます', 'Ready')
                      : ''}
              </span>
              {its.label && (
                <AccountButton
                  does={its.signingIn ? 'stop' : (its.does ?? '')}
                  label={its.label}
                  aria-label={`${said}: ${its.label}`}
                  title={
                    its.signingIn || !its.does ? undefined : accountCommandLine(cli.id, its.does)
                  }
                  disabled={!!busy && !its.signingIn}
                  onPress={() =>
                    its.signingIn ? stop(cli.id) : its.does && work(now, its.does, account.id)
                  }
                />
              )}
              <MoreMenu label={t(`${said} の操作`, `${said} actions`)}>
                <DropdownMenuItem
                  label={t('名前を変更', 'Rename')}
                  onClick={() =>
                    setNaming({ cli: cli.id, account: account.id, name: account.name })
                  }
                />
                <DropdownMenuItem
                  label={t('削除', 'Remove')}
                  variant="destructive"
                  isDisabled={!!busy}
                  onClick={() => setRemoving({ cli: cli.id, account: account.id })}
                />
              </MoreMenu>
            </div>
          );
        })}
        {adding && form}
        {result?.error && <ErrorMessage text={result.error} />}
      </div>
    );
  });
}
