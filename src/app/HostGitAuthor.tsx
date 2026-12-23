import { useEffect, useState } from 'react';
import type { Space } from '../domain/types';
import { validGitEmail, validGitName, type GitIdentity } from '../domain/git';
import { t } from '../domain/i18n';
import { Dialog } from './Dialog';
import { ErrorMessage, errorText } from './ErrorMessage';
import { Icon } from './Icon';
import { Button } from './controls';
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
        <AuthorDialog
          label={t(`${name} の commit の作成者`, `Commit author on ${name}`)}
          where={t(
            `${name} の Git の設定（git config --global）に保存します。このホストのほかの vault の commit も、この作成者になります。`,
            `Saved in Git's configuration on ${name} (git config --global). Other vaults' commits on this host carry it too.`,
          )}
          offeredText={t(
            'このコンピューターの作成者を入れました。確認してください。',
            "This computer's author is filled in. Check it.",
          )}
          current={identity}
          save={(identity) => host.saveHostGitAuthor(space.scopeId, identity)}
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

/**
 * Above the commits of a vault on this computer, while Git's configuration names no
 * commit author: the author is set here, in this device's Git configuration, as in
 * Settings → Account (#884). Git may still commit with one it makes up, so nothing waits.
 */
export function LocalGitAuthor({
  identity,
  disabled,
  read,
  onSaved,
}: {
  /** The author this repository's commits carry, once read. */
  identity?: GitIdentity;
  disabled: boolean;
  /** The author as the repository sees it again, once saved. */
  read: () => Promise<GitIdentity>;
  onSaved: (identity: GitIdentity) => void;
}) {
  const [editing, setEditing] = useState(false);
  if (!identity || authorComplete(identity)) return null;
  return (
    <>
      <div className="git-notice git-warning git-author-missing" role="note">
        <p>
          {t(
            'このコンピューターの Git に commit の作成者（名前とメールアドレス）が設定されていません。commit の前に設定してください。',
            "This computer's Git has no commit author (name and email). Set one before committing.",
          )}
        </p>
        <button type="button" disabled={disabled} onClick={() => setEditing(true)}>
          {t('作成者を設定…', 'Set the author…')}
        </button>
      </div>
      {editing && (
        <AuthorDialog
          label={t('commit の作成者', 'Commit author')}
          where={t(
            'このコンピューターの Git の設定（git config --global）に保存します。ほかの vault の commit も、この作成者になります。設定 → アカウント → Git の作成者 でも変更できます。',
            "Saved in this computer's Git configuration (git config --global). Other vaults' commits carry it too. Settings → Account → Git author changes it as well.",
          )}
          offeredText={t(
            'GitHub アカウントの名前とメールアドレスを入れました。確認してください。',
            "Your GitHub account's name and email are filled in. Check them.",
          )}
          current={identity}
          save={async (identity) => {
            await host.saveGitAuthor(identity);
            return read();
          }}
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

function AuthorDialog({
  label,
  where,
  offeredText,
  current,
  save,
  onCancel,
  onSaved,
}: {
  label: string;
  /** Where the author is saved, and what else carries it. */
  where: string;
  /** Said when this device's author, or its GitHub account's, filled in the fields. */
  offeredText: string;
  current: GitIdentity;
  save: (identity: GitIdentity) => Promise<GitIdentity>;
  onCancel: () => void;
  onSaved: (identity: GitIdentity) => void;
}) {
  const [name, setName] = useState(current.name),
    [email, setEmail] = useState(current.email),
    [offered, setOffered] = useState(false),
    [failed, setFailed] = useState('');
  const { busy, error, run } = useAction();
  // What is unset is offered as this device's author, or its GitHub account's, to be checked first.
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
  return (
    <Dialog label={label} busy={busy} onClose={onCancel}>
      <form
        className="modal"
        aria-label={label}
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid || busy) return;
          void run(async () => onSaved(await save({ name: name.trim(), email: email.trim() })));
        }}
      >
        <h2>{label}</h2>
        <p>{where}</p>
        {offered && <p role="status">{offeredText}</p>}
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
          <Button
            variant="ghost"
            size="md"
            label={t('キャンセル', 'Cancel')}
            disabled={busy}
            onClick={onCancel}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            label={t('保存', 'Save')}
            disabled={busy || !valid}
          />
        </div>
      </form>
    </Dialog>
  );
}
