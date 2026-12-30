import { useEffect, useState, useSyncExternalStore } from 'react';
import { Button } from './controls';
import { ErrorMessage, errorText } from './ErrorMessage';
import { hostEvents } from './host-events';
import { t } from '../domain/i18n';
import {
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
};

/** What the last installation or update of a CLI came to, and whether its row has shown it. */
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

function work(cli: Provider) {
  const task: ProviderTask = cli.found ? 'update' : 'install';
  store.pressed.set(cli.id, task);
  store.results.delete(cli.id);
  changed();
  void (task === 'install' ? host.installProvider(cli.id) : host.updateProvider(cli.id))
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

/**
 * The CLIs of this device, each with its version and one button: its vendor's
 * installer when it is not found, its update when it is (ADR 115). The button's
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
    const labels = taskLabels[busy ?? (cli.found ? 'update' : 'install')];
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
                : result?.outcome === 'updated'
                  ? t('更新しました', 'Updated')
                  : result?.outcome === 'same'
                    ? t('変更なし', 'No change')
                    : t('使えます', 'Ready')}
          </span>
          {/* A CLI a package manager or an administrator keeps has no update to offer. */}
          {(cli.command || busy) && (
            <Button
              label={busy ? labels.busy() : labels.start()}
              aria-label={`${agentNames[cli.id]}: ${busy ? labels.busy() : labels.start()}`}
              title={cli.command}
              disabled={!!busy}
              onClick={() => work(now)}
            />
          )}
        </div>
        {result?.error && <ErrorMessage text={result.error} />}
      </div>
    );
  });
}
