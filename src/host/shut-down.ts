import type { MessageBoxOptions } from 'electron';
import type { AgentService } from '../agents/service';
import type { CloudService } from '../cloud/service';
import { t } from '../domain/i18n';
import type { GitAuthorStore } from '../git/author';
import type { GitService } from '../git/service';
import type { TerminalService } from '../terminal/service';
import type { DraftService } from './drafts';
import type { ExternalAccessService } from './external-access';
import type { GitHubSignInService } from './github-sign-in';
import type { ProviderSetup } from './provider-setup';
import type { RemoteControlService } from './remote-control';
import type { RemoteHosts } from './remote-hosts';
import type { RoutineService } from './routines';
import type { SettingsService } from './settings';
import type { SshAskpass } from './ssh-askpass';

/** What irori runs, and has to save or stop before it ends. */
export interface RunningIrori<W> {
  /** The windows open now. */
  windows: Iterable<W>;
  /** Has a window save what was typed; false, once the person was told, when it cannot. */
  flushDraft(window: W): Promise<boolean>;
  /** Shows a message over the window in front and waits for the button. */
  ask(message: MessageBoxOptions): Promise<{ response: number }>;
  git: Pick<GitService, 'busy' | 'close'>;
  agents: Pick<AgentService, 'anyBusy' | 'hooksRunning' | 'cancel' | 'flush'>;
  terminals: Pick<TerminalService, 'busy' | 'closeAll'>;
  routines: Pick<RoutineService, 'busy' | 'stopAll'>;
  providers: Pick<ProviderSetup, 'busy' | 'close'>;
  drafts: Pick<DraftService, 'idle'>;
  settings: Pick<SettingsService, 'idle'>;
  externalAccess: Pick<ExternalAccessService, 'close'>;
  /** Opens external access again when irori stays open after all. */
  startExternalAccess(): Promise<void>;
  remoteControl: Pick<RemoteControlService, 'close'>;
  remote: Pick<RemoteHosts, 'close'>;
  askpass: Pick<SshAskpass, 'close'>;
  githubSignIn: Pick<GitHubSignInService, 'cancel'>;
  author: Pick<GitAuthorStore, 'close'>;
  cloud: Pick<CloudService, 'close'>;
  /** Stops watching the list of vaults, and the vaults' folders. */
  stopWatchingRegistrations(): void;
  closeWatchers(): Promise<unknown>;
}

/** One shutdown at a time, whether the last window is closing or an update restarts irori. */
export function oneShutDown<W>(irori: RunningIrori<W>) {
  let stopping: Promise<boolean> | undefined;
  return (restart?: () => Promise<void>) => {
    stopping ??= shutDown(irori, restart).finally(() => {
      stopping = undefined;
    });
    return stopping;
  };
}

/**
 * Stops what irori runs before its last window closes. `restart` switches to a prepared update
 * once the person has agreed and every draft is safe; if it fails, the window stays open.
 */
async function shutDown<W>(irori: RunningIrori<W>, restart?: () => Promise<void>) {
  const { git, agents, terminals, routines, providers } = irori;
  if (git.busy) {
    await irori.ask({
      noLink: true,
      message: restart
        ? t('Git 操作の完了後に再起動してください。', 'Restart after the Git operation finishes.')
        : t(
            'Git 操作の完了後にウィンドウを閉じてください。',
            'Close the window after the Git operation finishes.',
          ),
      buttons: [t('戻る', 'Back')],
    });
    return false;
  }
  for (const window of irori.windows) if (!(await irori.flushDraft(window))) return false;
  const running = agents.anyBusy || agents.hooksRunning || terminals.busy || routines.busy;
  // An installer or an update stopped halfway may leave a CLI that does not start.
  if (running || providers.busy) {
    const answer = await irori.ask({
      noLink: true,
      message: !running
        ? restart
          ? t(
              'CLI のインストール・更新を中止して再起動しますか？',
              'Stop installing or updating the CLI and restart?',
            )
          : t(
              'CLI のインストール・更新を中止して閉じますか？',
              'Stop installing or updating the CLI and close?',
            )
        : restart
          ? t(
              '実行中のエージェント・ルーティン・ターミナルを停止して再起動しますか？',
              'Stop the running agents, routines and terminals and restart?',
            )
          : t(
              '実行中のエージェント・ルーティン・ターミナルを停止して閉じますか？',
              'Stop the running agents, routines and terminals and close?',
            ),
      detail:
        running && providers.busy
          ? t(
              'CLI のインストール・更新も中止されます。',
              'Installing or updating the CLI stops too.',
            )
          : undefined,
      buttons: [
        t('戻る', 'Back'),
        restart ? t('停止して再起動', 'Stop and restart') : t('停止して閉じる', 'Stop and close'),
      ],
      cancelId: 0,
    });
    if (answer.response !== 1) return false;
  }
  try {
    await irori.externalAccess.close();
  } catch {
    await irori.ask({
      type: 'error',
      message: t(
        '外部ツールの仕事を保存できませんでした。保存先を確認して、もう一度お試しください。',
        'Could not save external jobs. Check their local storage and try again.',
      ),
    });
    return false;
  }
  await routines.stopAll();
  await agents.cancel();
  try {
    await irori.drafts.idle();
    await irori.settings.idle();
    await agents.flush();
  } catch {
    await irori.startExternalAccess();
    await irori.ask({
      type: 'error',
      message: t('会話履歴を保存できませんでした。', 'Could not save the conversation history.'),
    });
    return false;
  }
  try {
    await restart?.();
  } catch (error) {
    await irori.startExternalAccess();
    throw error;
  }
  await terminals.closeAll();
  await irori.remoteControl.close().catch(() => {});
  // A vault host goes on by itself while an agent works there; only the connections end.
  irori.remote.close();
  await irori.askpass.close();
  await irori.githubSignIn.cancel();
  await providers.close();
  await irori.author.close();
  await git.close();
  try {
    await irori.cloud.close();
  } catch (error) {
    await irori.ask({
      type: 'error',
      message: t('クラウド接続を終了できませんでした。', 'Could not close the cloud connections.'),
      detail: String(error),
    });
    return false;
  }
  irori.stopWatchingRegistrations();
  await irori.closeWatchers();
  return true;
}
