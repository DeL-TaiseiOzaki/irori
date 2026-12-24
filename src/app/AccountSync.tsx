import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { useEffect, useRef, useState } from 'react';
import { Dialog } from './Dialog';
import { Button } from './controls';
import { ErrorMessage, errorText } from './ErrorMessage';
import { useAction } from './useAction';
import { Icon } from './Icon';
import { reloadDeviceSettings } from './device-settings';
import { useLanguage } from './useLanguage';
import { displayLocale, t } from '../domain/i18n';
import { unavailableText } from '../domain/routines';
import {
  passphraseLength,
  type EnvironmentRestore,
  type EnvironmentState,
} from '../domain/environment';
import { validGitEmail, validGitName, type GitAuthor } from '../domain/git';
import { GitHubSignIn, signedInText } from './GitHubSignIn';
import './account.css';

const host = window.irori;

const when = (iso: string) =>
  new Date(iso).toLocaleString(displayLocale(), { dateStyle: 'medium', timeStyle: 'short' });

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A few paths, and how many more there are. */
const someOf = (paths: string[]) =>
  paths.length > 3
    ? t(
        `${paths.slice(0, 3).join('・')} ほか ${paths.length - 3} 件`,
        `${paths.slice(0, 3).join(', ')} and ${paths.length - 3} more`,
      )
    : paths.join(t('・', ', '));

/** What a restore added, secrets named only when there were some. */
function tookIn({ restored, workspaces, routines, agentFiles, secrets }: EnvironmentRestore) {
  const ja = [`vault ${restored.length} 件`, `ワークスペース ${workspaces} 件`];
  const en = [count(restored.length, 'vault'), count(workspaces, 'workspace')];
  if (agentFiles.length) {
    ja.push(`irori agent のファイル ${agentFiles.length} 件`);
    en.push(count(agentFiles.length, 'irori agent file'));
  }
  ja.push(`ルーティン ${routines.length} 件`);
  en.push(count(routines.length, 'routine'));
  if (secrets.length) {
    ja.push(`シークレット ${secrets.length} 件`);
    en.push(count(secrets.length, 'secret'));
  }
  const last = en.pop();
  return t(`${ja.join('・')}を取り込みました。`, `Took in ${en.join(', ')} and ${last}.`);
}

/**
 * The environment on the GitHub account, read once and again on request, or
 * when `revision` changes: what was read stays on show meanwhile. When
 * it cannot be read because the GitHub CLI is signed out or missing, the window
 * offers to sign in instead of the error (ADR 062).
 */
function useEnvironment(revision = 0) {
  const [state, setState] = useState<EnvironmentState>();
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState<'signed-out' | 'missing'>();
  const load = () => {
    setError('');
    setUnavailable(undefined);
    void host.environment().then(setState, async (e) => {
      const status = await host.githubStatus().catch(() => undefined);
      setUnavailable(status && status.state !== 'signed-in' ? status.state : undefined);
      setError(errorText(e));
    });
  };
  useEffect(load, [revision]);
  // An error is worded in the language it was read in: read it again in a new one.
  const language = useLanguage();
  const read = useRef(language);
  useEffect(() => {
    if (read.current === language) return;
    read.current = language;
    if (error) load();
  }, [language]);
  return { state, setState, error, unavailable, load };
}

/**
 * The name and email this device's commits carry (`git config --global`).
 * Where a part is unset and gh is signed in, the account's are filled in to save.
 */
function GitAuthorFields({ refresh }: { refresh: number }) {
  const [author, setAuthor] = useState<GitAuthor>();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [failed, setFailed] = useState('');
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const take = (value: GitAuthor) => {
    setAuthor(value);
    setName(value.name || value.github?.name || '');
    setEmail(value.email || value.github?.email || '');
  };
  useEffect(() => {
    let live = true;
    setFailed('');
    void host.gitAuthor().then(
      (value) => live && take(value),
      (e) => live && setFailed(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [refresh]);
  const changed = !!author && (name.trim() !== author.name || email.trim() !== author.email);
  const valid = validGitName(name.trim()) && validGitEmail(email.trim());
  const offered =
    !!author?.github &&
    ((!author.name && name === author.github.name) ||
      (!author.email && email === author.github.email));
  async function save() {
    await run(async () => {
      setSaved(false);
      take(await host.saveGitAuthor({ name: name.trim(), email: email.trim() }));
      setSaved(true);
    });
  }
  const label = t('Git の作成者', 'Git author');
  return (
    <form
      className="account-author"
      aria-label={label}
      onSubmit={(e) => {
        e.preventDefault();
        if (changed && valid && !busy) void save();
      }}
    >
      <h4>{label}</h4>
      {failed ? (
        <ErrorMessage text={failed} />
      ) : (
        <>
          <label>
            <span>{t('名前', 'Name')}</span>
            <input
              value={name}
              disabled={!author || busy}
              maxLength={200}
              autoComplete="name"
              onChange={(e) => {
                setSaved(false);
                setName(e.target.value);
              }}
            />
          </label>
          <label>
            <span>{t('メールアドレス', 'Email')}</span>
            <input
              type="email"
              value={email}
              disabled={!author || busy}
              maxLength={254}
              autoComplete="email"
              onChange={(e) => {
                setSaved(false);
                setEmail(e.target.value);
              }}
            />
          </label>
          <div className="account-actions">
            <Button
              type="submit"
              icon={<Icon name="check" size={14} />}
              label={t('作成者を保存', 'Save author')}
              disabled={busy || !changed || !valid}
            />
          </div>
          {saved && <p role="status">{t('作成者を保存しました。', 'Author saved.')}</p>}
          {error && <ErrorMessage text={error} />}
        </>
      )}
    </form>
  );
}

/**
 * The settings' account section (ADR 026): the GitHub account the GitHub CLI
 * is signed in to, and the environment saved there.
 */
export function AccountSection({
  heading = true,
  revision,
  onRestore,
}: {
  /** The settings' account page names the part above it already. */
  heading?: boolean;
  /** Changes when a restore has changed what this device holds. */
  revision: number;
  onRestore: () => void;
}) {
  const { state, setState, error, unavailable, load } = useEnvironment(revision);
  const { busy, error: issue, run } = useAction();
  const [saved, setSaved] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [signedIn, setSignedIn] = useState('');
  const [authorRead, setAuthorRead] = useState(0);
  async function save() {
    await run(async () => {
      setSaved(false);
      setState(await host.saveEnvironment(passphrase || undefined));
      setPassphrase('');
      setSaved(true);
    });
  }
  const keys = state?.local.secretsAvailable ? state.local.secrets : [];
  const shortPassphrase = !!passphrase && passphrase.length < passphraseLength.min;
  const droppedKeys = passphrase
    ? (state?.saved?.secrets?.filter((item) => !item.here).length ?? 0)
    : 0;
  const dropped = state?.saved?.vaults.filter((item) => !item.here).length ?? 0;
  const droppedRoutines = state?.saved?.routines.filter((item) => !item.here).length ?? 0;
  const left = state?.local.routinesLeft ?? [];
  const filesLeft = state?.local.agentFilesLeft ?? [];
  return (
    <section className="settings-account" aria-label={t('アカウント', 'Account')}>
      {heading && <h3>{t('アカウント', 'Account')}</h3>}
      {signedIn && (
        <p role="status" className="account-signed-in">
          {signedIn}
        </p>
      )}
      {state ? (
        <>
          <p className="account-name">
            <Icon name="user" size={15} />
            <span>GitHub: {state.account}</span>
          </p>
          <p className="account-saved">
            {state.saved
              ? t(`環境を保存：${when(state.saved.savedAt)}`, `Saved ${when(state.saved.savedAt)}`)
              : t('未保存', 'Not saved')}
          </p>
          {droppedRoutines > 0 && (
            <p className="account-hint">
              {t(
                `保存時に除外（この端末外）：ルーティン ${droppedRoutines} 件`,
                `Excluded on save (not on device): ${droppedRoutines} routine${droppedRoutines === 1 ? '' : 's'}`,
              )}
            </p>
          )}
          {dropped > 0 && (
            <p className="account-hint">
              {t(
                `保存時に除外（この端末外）：vault ${dropped} 件`,
                `Excluded on save (not on device): ${dropped} vault${dropped === 1 ? '' : 's'}`,
              )}
            </p>
          )}
          {left.length > 0 && (
            <p className="account-hint">
              {t(`サイズ上限で未保存：${left.join('・')}`, `Too large: ${left.join(', ')}`)}
            </p>
          )}
          {filesLeft.length > 0 && (
            <p className="account-hint">
              {t(`未保存：${someOf(filesLeft)}`, `Not saved: ${someOf(filesLeft)}`)}
            </p>
          )}
          {keys.length > 0 && (
            <label className="account-passphrase">
              <span>
                {t(
                  `シークレット ${keys.length} 件の合言葉`,
                  `Passphrase for ${keys.length} secret${keys.length === 1 ? '' : 's'}`,
                )}
              </span>
              <input
                type="password"
                autoComplete="new-password"
                value={passphrase}
                disabled={busy}
                maxLength={passphraseLength.max}
                placeholder={t(
                  `${passphraseLength.min} 文字以上`,
                  `${passphraseLength.min}+ characters`,
                )}
                onChange={(e) => setPassphrase(e.target.value)}
              />
            </label>
          )}
          {droppedKeys > 0 && (
            <p className="account-hint">
              {t(
                `保存時に除外（この端末外）：シークレット ${droppedKeys} 件`,
                `Excluded on save (not on device): ${droppedKeys} secret${droppedKeys === 1 ? '' : 's'}`,
              )}
            </p>
          )}
          <div className="account-actions">
            <Button
              icon={<Icon name="cloudUp" size={14} />}
              label={t('環境を保存', 'Save environment')}
              disabled={busy || shortPassphrase}
              onClick={() => void save()}
            />
            {state.saved && (
              <Button
                icon={<Icon name="download" size={14} />}
                label={t('復元', 'Restore')}
                disabled={busy}
                onClick={onRestore}
              />
            )}
          </div>
          {busy && <p role="status">{t('保存しています…', 'Saving…')}</p>}
          {saved && <p role="status">{t('保存しました。', 'Saved.')}</p>}
          {issue && <ErrorMessage text={issue} />}
        </>
      ) : error && unavailable ? (
        <GitHubSignIn
          state={unavailable}
          onCheck={load}
          onSignedIn={(result) => {
            setSignedIn(signedInText(result));
            setAuthorRead((n) => n + 1);
            load();
          }}
        />
      ) : error ? (
        <>
          <ErrorMessage text={error} />
          <Button
            icon={<Icon name="refresh" size={14} />}
            label={t('再確認', 'Check again')}
            onClick={load}
          />
        </>
      ) : (
        <p role="status">{t('確認しています…', 'Checking…')}</p>
      )}
      <GitAuthorFields refresh={authorRead} />
    </section>
  );
}

/**
 * Restores the environment saved on the GitHub account to this device: the
 * chosen vaults are cloned, the workspaces and preferences taken in.
 */
export function RestoreEnvironment({
  onClose,
  onRestored,
}: {
  onClose: () => void;
  /** This device's vaults, workspaces and preferences changed. */
  onRestored: () => void | Promise<void>;
}) {
  const { state, error, unavailable, load } = useEnvironment();
  const [signedIn, setSignedIn] = useState('');
  const [selected, setSelected] = useState<string[]>(),
    [agent, setAgent] = useState(true),
    [routines, setRoutines] = useState<string[]>(),
    [files, setFiles] = useState(true),
    [keys, setKeys] = useState<string[]>(),
    [passphrase, setPassphrase] = useState(''),
    [parent, setParent] = useState<string>(),
    [result, setResult] = useState<EnvironmentRestore>();
  const { busy, error: issue, run } = useAction();
  const saved = state?.saved;
  // Every vault not yet here is chosen until the person says otherwise.
  const chosen =
    selected ?? saved?.vaults.filter((item) => !item.here).map((item) => item.scopeId) ?? [];
  const agentMissing = !!saved?.agent && !saved.agent.here;
  const filesMissing = !!saved?.agentFiles?.missing;
  const chosenRoutines =
    routines ?? saved?.routines.filter((item) => !item.here).map((item) => item.folder) ?? [];
  const keysAvailable = !!state?.local.secretsAvailable;
  const chosenKeys = keysAvailable
    ? (keys ?? saved?.secrets?.filter((item) => !item.here).map((item) => item.name) ?? [])
    : [];
  const needsPassphrase = chosenKeys.length > 0;
  async function chooseParent() {
    const folder = await host.chooseFolder();
    if (folder) setParent(folder);
  }
  async function restore() {
    await run(async () => {
      const restored = await host.restoreEnvironment({
        scopeIds: chosen,
        agent: agentMissing && agent,
        routines: chosenRoutines,
        agentFiles: filesMissing && files,
        ...(needsPassphrase && { secrets: chosenKeys, passphrase }),
        ...(parent && { parent }),
      });
      await reloadDeviceSettings();
      setResult(restored);
      await onRestored();
    });
  }
  const label = t('環境を復元', 'Restore environment');
  return (
    <Dialog label={label} busy={busy} onClose={onClose}>
      <form
        className="modal restore-environment"
        aria-label={label}
        onSubmit={(e) => {
          e.preventDefault();
          if (result) onClose();
          else void restore();
        }}
      >
        <h2>{label}</h2>
        {result ? (
          <div className="restore-result">
            <p role="status">{tookIn(result)}</p>
            {result.agentFilesKept.length > 0 && (
              <p className="account-hint">
                {t(
                  `この端末のものを残したファイル：${someOf(result.agentFilesKept)}`,
                  `Kept this device's files: ${someOf(result.agentFilesKept)}`,
                )}
              </p>
            )}
            {result.failed.map((item) => (
              <ErrorMessage key={item.name} text={`${item.name}: ${item.message}`} />
            ))}
          </div>
        ) : state && !saved ? (
          <p>
            {t(
              'この GitHub アカウントには保存された環境がありません。',
              'This GitHub account has no saved environment.',
            )}
          </p>
        ) : state && saved ? (
          <>
            <p className="restore-source">
              GitHub: {state.account} · {when(saved.savedAt)}
            </p>
            <fieldset className="restore-list">
              <legend>vault</legend>
              {saved.vaults.map((item) => (
                <CheckboxInput
                  key={item.scopeId}
                  label={item.name}
                  description={
                    item.here ? t('この端末にあります', 'On this device') : item.repository
                  }
                  isDisabled={busy || item.here}
                  value={item.here || chosen.includes(item.scopeId)}
                  onChange={(checked) =>
                    setSelected(
                      checked
                        ? [...chosen, item.scopeId]
                        : chosen.filter((id) => id !== item.scopeId),
                    )
                  }
                />
              ))}
              {saved.agent && (
                <CheckboxInput
                  label="irori agent"
                  description={
                    saved.agent.here
                      ? t('この端末にあります', 'On this device')
                      : saved.agent.repository
                  }
                  isDisabled={busy || saved.agent.here}
                  value={saved.agent.here || agent}
                  onChange={setAgent}
                />
              )}
              {saved.agentFiles && (
                <CheckboxInput
                  label={t('irori agent のファイル', 'irori agent files')}
                  description={
                    filesMissing
                      ? t(`${saved.agentFiles.missing} 件`, count(saved.agentFiles.missing, 'file'))
                      : t('この端末にあります', 'On this device')
                  }
                  isDisabled={busy || !filesMissing}
                  value={!filesMissing || files}
                  onChange={setFiles}
                />
              )}
            </fieldset>
            {saved.routines.length > 0 && (
              <fieldset className="restore-list">
                <legend>{t('ルーティン', 'Routines')}</legend>
                {saved.routines.map((item) => (
                  <CheckboxInput
                    key={item.folder}
                    label={item.name}
                    description={
                      item.here ? t('この端末にあります', 'On this device') : 'irori agent'
                    }
                    isDisabled={busy || item.here}
                    value={item.here || chosenRoutines.includes(item.folder)}
                    onChange={(checked) =>
                      setRoutines(
                        checked
                          ? [...chosenRoutines, item.folder]
                          : chosenRoutines.filter((folder) => folder !== item.folder),
                      )
                    }
                  />
                ))}
              </fieldset>
            )}
            {!!saved.secrets?.length && (
              <fieldset className="restore-list">
                <legend>{t('シークレット', 'Secrets')}</legend>
                {saved.secrets.map((item) => (
                  <CheckboxInput
                    key={item.name}
                    label={item.name}
                    description={item.here ? t('この端末にあります', 'On this device') : undefined}
                    isDisabled={busy || item.here || !keysAvailable}
                    value={item.here || chosenKeys.includes(item.name)}
                    onChange={(checked) =>
                      setKeys(
                        checked
                          ? [...chosenKeys, item.name]
                          : chosenKeys.filter((name) => name !== item.name),
                      )
                    }
                  />
                ))}
                {keysAvailable ? (
                  needsPassphrase && (
                    <label className="restore-passphrase">
                      <span>{t('合言葉', 'Passphrase')}</span>
                      <input
                        type="password"
                        autoComplete="current-password"
                        value={passphrase}
                        disabled={busy}
                        maxLength={passphraseLength.max}
                        onChange={(e) => setPassphrase(e.target.value)}
                      />
                    </label>
                  )
                ) : (
                  <small className="restore-unavailable">{unavailableText()}</small>
                )}
              </fieldset>
            )}
            {saved.workspaces.length > 0 && (
              <p className="restore-workspaces">
                {t('ワークスペース', 'Workspaces')}: {saved.workspaces.join(t('・', ', '))}
              </p>
            )}
            <div className="restore-parent">
              <span>{t('取得先', 'Clone into')}</span>
              <code title={parent ?? state.parent}>
                <bdi dir="ltr">{parent ?? state.parent}</bdi>
              </code>
              <Button
                label={t('変更', 'Change')}
                disabled={busy}
                onClick={() => void chooseParent()}
              />
            </div>
          </>
        ) : error && unavailable ? (
          <GitHubSignIn
            state={unavailable}
            onCheck={load}
            onSignedIn={(result) => {
              setSignedIn(signedInText(result));
              load();
            }}
          />
        ) : error ? (
          <>
            <ErrorMessage text={error} />
            <Button label={t('再確認', 'Check again')} onClick={load} />
          </>
        ) : (
          <p role="status">{t('確認しています…', 'Checking…')}</p>
        )}
        {signedIn && !result && <p className="account-hint">{signedIn}</p>}
        {issue && <ErrorMessage text={issue} />}
        {busy && !result && <p role="status">{t('復元しています…', 'Restoring…')}</p>}
        <div className="actions">
          {result ? (
            <Button type="submit" variant="primary" size="md" label={t('閉じる', 'Close')} />
          ) : (
            <>
              <Button
                variant="ghost"
                size="md"
                label={t('キャンセル', 'Cancel')}
                disabled={busy}
                onClick={onClose}
              />
              <Button
                type="submit"
                variant="primary"
                size="md"
                label={t('復元', 'Restore')}
                disabled={
                  busy || !saved || (needsPassphrase && passphrase.length < passphraseLength.min)
                }
              />
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
}
