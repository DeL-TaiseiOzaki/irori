import { useEffect, useState } from 'react';
import type { Space } from '../domain/types';
import { validGitEmail, validGitName, type GitIdentity } from '../domain/git';
import { t } from '../domain/i18n';
import { Dialog } from './Dialog';
import { ErrorMessage, errorText } from './ErrorMessage';
import { Icon } from './Icon';
import { ArrowFillButton } from './obsidian/ArrowFillButton';
import { useAction } from './useAction';

const host = window.irori;

/** A Git author with both parts set, which a commit can carry. */
export const authorComplete = (identity?: GitIdentity) => !!identity?.name && !!identity.email;

/**
 * Above the commits of a vault on an SSH host: its Git runs there, with the host's
 * configuration, credentials and SSH keys (ADR 087).
 */
export function HostGitNote({ space }: { space: Space }) {
  const name = space.host?.name ?? '';
  const description = t(
    `SSH ホスト「${name}」の Git で実行します。認証もホストの設定を使います。`,
    `Runs with Git on the SSH host ${name}, signed in as Git is there.`,
  );
  return (
    <small className="git-host" role="note" aria-label={description} title={description}>
      <Icon name="server" size={12} />
      <span>{t(`${name} の Git`, `Git on ${name}`)}</span>
    </small>
  );
}

/**
 * Who the commits of a vault on an SSH host carry: Git's configuration there. While
 * it names no one, a commit waits, and the author is set there, offered as this
 * device's (ADR 087).
 */
export function HostGitAuthor({
  space,
  identity,
  error,
  disabled,
  onSaved,
}: {
  space: Space;
  /** The author there, once read. */
  identity?: GitIdentity;
  error?: string;
  disabled: boolean;
  onSaved: (identity: GitIdentity) => void;
}) {
  const [editing, setEditing] = useState(false);
  const name = space.host?.name ?? '';
  if (error) return <ErrorMessage className="git-notice error" text={error} />;
  if (!identity) return null;
  const complete = authorComplete(identity);
  return (
    <>
      {complete ? (
        <p className="git-author">
          <span>
            {t('作成者', 'Author')}: {identity.name} &lt;{identity.email}&gt;
          </span>
          <button type="button" disabled={disabled} onClick={() => setEditing(true)}>
            {t('変更…', 'Change…')}
          </button>
        </p>
      ) : (
        <div className="git-notice git-warning git-author-missing" role="status">
          <p>
            {t(
              `${name} の Git に commit の作成者（名前とメールアドレス）が設定されていません。commit の前に設定してください。`,
              `Git on ${name} has no commit author (name and email). Set one before committing.`,
            )}
          </p>
          <button type="button" disabled={disabled} onClick={() => setEditing(true)}>
            {t('作成者を設定…', 'Set the author…')}
          </button>
        </div>
      )}
      {editing && (
        <HostAuthorDialog
          space={space}
          current={identity}
          onCancel={() => setEditing(false)}
          onSaved={(next) => {
            setEditing(false);
            onSaved(next);
          }}
        />
      )}
    </>
  );
}

function HostAuthorDialog({
  space,
  current,
  onCancel,
  onSaved,
}: {
  space: Space;
  current: GitIdentity;
  onCancel: () => void;
  onSaved: (identity: GitIdentity) => void;
}) {
  const hostName = space.host?.name ?? '';
  const [name, setName] = useState(current.name),
    [email, setEmail] = useState(current.email),
    [offered, setOffered] = useState(false),
    [failed, setFailed] = useState('');
  const { busy, error, run } = useAction();
  // What the host leaves unset is offered as this device's author, to be checked first.
  useEffect(() => {
    if (authorComplete(current)) return;
    let live = true;
    void host.gitAuthor().then(
      (here) => {
        if (!live) return;
        const mine = {
          name: here.name || here.github?.name || '',
          email: here.email || here.github?.email || '',
        };
        setName((value) => value || mine.name);
        setEmail((value) => value || mine.email);
        setOffered(!!(mine.name || mine.email));
      },
      (e) => live && setFailed(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, []);
  const valid = validGitName(name.trim()) && validGitEmail(email.trim());
  const label = t(`${hostName} の commit の作成者`, `Commit author on ${hostName}`);
  return (
    <Dialog label={label} busy={busy} onClose={onCancel}>
      <form
        className="modal"
        aria-label={label}
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid || busy) return;
          void run(async () =>
            onSaved(
              await host.saveHostGitAuthor(space.scopeId, {
                name: name.trim(),
                email: email.trim(),
              }),
            ),
          );
        }}
      >
        <h2>{label}</h2>
        <p>
          {t(
            `${hostName} の Git の設定（git config --global）に保存します。このホストのほかの vault の commit も、この作成者になります。`,
            `Saved in Git's configuration on ${hostName} (git config --global). Other vaults' commits on this host carry it too.`,
          )}
        </p>
        {offered && (
          <p role="status">
            {t(
              'このコンピューターの作成者を入れました。確認してください。',
              "This computer's author is filled in. Check it.",
            )}
          </p>
        )}
        <fieldset disabled={busy}>
          <label>
            {t('名前', 'Name')}
            <input
              aria-label={t('名前', 'Name')}
              value={name}
              maxLength={200}
              autoComplete="name"
              onChange={(e) => setName(e.target.value)}
              required
            />
          </label>
          <label>
            {t('メールアドレス', 'Email')}
            <input
              aria-label={t('メールアドレス', 'Email')}
              type="email"
              value={email}
              maxLength={254}
              autoComplete="email"
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
        </fieldset>
        {failed && <ErrorMessage text={failed} />}
        {error && <ErrorMessage text={error} />}
        <div className="actions">
          <button type="button" disabled={busy} onClick={onCancel}>
            {t('キャンセル', 'Cancel')}
          </button>
          <ArrowFillButton type="submit" disabled={busy || !valid}>
            {t('保存', 'Save')}
          </ArrowFillButton>
        </div>
      </form>
    </Dialog>
  );
}
