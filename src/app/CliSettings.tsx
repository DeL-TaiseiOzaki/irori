import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from './controls';
import { ErrorMessage, errorText } from './ErrorMessage';
import { hostEvents } from './host-events';
import { t } from '../domain/i18n';
import {
  accountCommandLine,
  updateOutcome,
  type Provider,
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
const tasks: Record<ProviderTask, (id: AgentId) => Promise<Provider[]>> = {
  install: (id) => host.installProvider(id),
  update: (id) => host.updateProvider(id),
  signIn: (id) => host.signInProvider(id),
  signOut: (id) => host.signOutProvider(id),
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
  /** Pressed here, until the host has answered; its own `task` covers the other windows. */
  pressed: new Map<AgentId, ProviderTask>(),
  results: new Map<AgentId, Result>(),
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
// An installation or an update another window started, or one that ended.
hostEvents.onEvent((event) => {
  if (event.type !== 'providers') return;
  // What this window said of a CLI is over once another window works on it.
  for (const cli of event.providers)
    if (cli.task && !store.pressed.has(cli.id)) store.results.delete(cli.id);
  take(event.providers);
  changed();
});

function work(cli: Provider, task: ProviderTask) {
  store.pressed.set(cli.id, task);
  store.results.delete(cli.id);
  changed();
  void tasks[task](cli.id)
    .then(
      (list) => {
        const after = list.find((item) => item.id === cli.id);
        const outcome = task === 'update' ? updateOutcome(cli, after) : undefined;
        if (outcome) store.results.set(cli.id, { outcome });
        store.pressed.delete(cli.id);
        take(list);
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
  void host.stopProviderSignIn(id).then(
    (list) => {
      take(list);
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

/**
 * The CLIs of this device, each with its version, a button for its account once it
 * says whether one is signed in, and a button for the program: its vendor's
 * installer when it is not found, its update when it is (ADR 115). Each button's
 * hint is the command it runs.
 */
export function CliSettings() {
  useSyncExternalStore(subscribe, () => store.revision);
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    store.mounted++;
    let live = true;
    void host.providers().then(
      (list) => {
        if (!live) return;
        setUnread(false);
        take(list);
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
  return list.map((now) => {
    const busy = store.pressed.get(now.id) ?? now.task;
    // While it is worked on, the row stays as it was: its files come and go meanwhile.
    const cli = busy ? (store.rest.get(now.id) ?? now) : now;
    const result = busy ? undefined : store.results.get(cli.id);
    if (result) showing.push(cli.id);
    const upkeep: ProviderTask = cli.found ? 'update' : 'install';
    const kept = busy === upkeep ? taskLabels[upkeep].busy() : taskLabels[upkeep].start();
    // Offered once the CLI has said whether an account is signed in.
    const account: ProviderTask | undefined =
      !cli.available || cli.signedIn === undefined
        ? undefined
        : cli.signedIn
          ? 'signOut'
          : 'signIn';
    const signingIn = busy === 'signIn';
    const asked = signingIn
      ? t('中止', 'Stop')
      : account && (busy === account ? taskLabels[account].busy() : taskLabels[account].start());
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
                : signingIn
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
          {asked && (
            <AccountButton
              does={signingIn ? 'stop' : (account ?? '')}
              label={asked}
              aria-label={`${agentNames[cli.id]}: ${asked}`}
              title={signingIn || !account ? undefined : accountCommandLine(cli.id, account)}
              disabled={!!busy && !signingIn}
              onPress={() => (signingIn ? stop(cli.id) : account && work(now, account))}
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
        </div>
        {result?.error && <ErrorMessage text={result.error} />}
      </div>
    );
  });
}
