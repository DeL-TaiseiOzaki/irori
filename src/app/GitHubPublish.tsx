import { useEffect, useState } from 'react';
import {
  missingValue,
  refusedField,
  suggestRepositoryName,
  validRepositoryName,
  type PublishRepository,
} from '../domain/git';
import { kindWord } from '../domain/layers';
import { t } from '../domain/i18n';
import type { Space } from '../domain/types';
import { Dialog } from './Dialog';
import { ErrorMessage, errorText } from './ErrorMessage';
import { useFieldProblems, type FieldCheck } from './FieldProblem';
import { useAction } from './useAction';
import { Button } from './controls';
import { useResource } from './useResource';
import { GitHubSignIn, useGitHubUnavailable } from './GitHubSignIn';
const host = window.irori;

/** What is wrong with a repository's name, said under its field; '' for one GitHub accepts. */
export function repositoryNameProblem(name: string) {
  return !name.trim()
    ? missingValue('repository')
    : validRepositoryName(name)
      ? ''
      : t(
          '使える文字は英数字・「-」「_」「.」（末尾 .git 不可）。',
          'Use letters, digits, "-", "_" and "." (not ending in .git).',
        );
}

export function initialPublish(from: string): PublishRepository {
  return { owner: '', name: suggestRepositoryName(from), visibility: 'private' };
}

/**
 * Where a vault goes on GitHub: the account or organization the GitHub CLI can
 * see, the repository name and whether others can see it (private unless chosen).
 */
export function PublishFields({
  value,
  name,
  onChange,
  disabled,
}: {
  value: PublishRepository;
  /** What the form says of the repository's name. */
  name: FieldCheck;
  onChange: (value: PublishRepository) => void;
  disabled: boolean;
}) {
  // Signing in from the sheet reads the account again.
  const [read, setRead] = useState(0);
  const account = useResource(() => host.githubAccount(), [read]);
  const unavailable = useGitHubUnavailable(account.error);
  const owners = account.data ? [account.data.login, ...account.data.organizations] : [];
  // The signed-in account is the default place for a new repository.
  useEffect(() => {
    if (account.data && !value.owner) onChange({ ...value, owner: account.data.login });
  }, [account.data]);
  return (
    <fieldset className="github-publish" disabled={disabled}>
      {/* Set only while the account could not be read. */}
      {unavailable === 'checking' ? (
        <p role="status">{t('確認しています…', 'Checking…')}</p>
      ) : unavailable ? (
        <GitHubSignIn
          state={unavailable}
          onCheck={() => setRead((n) => n + 1)}
          onSignedIn={() => setRead((n) => n + 1)}
        />
      ) : account.error ? (
        <ErrorMessage text={account.error} />
      ) : (
        <label>
          {t('GitHub アカウント', 'GitHub account')}
          <select
            aria-label={t('GitHub アカウント', 'GitHub account')}
            value={value.owner}
            disabled={!account.data}
            onChange={(e) => onChange({ ...value, owner: e.target.value })}
          >
            {!account.data && <option value="">{t('確認しています…', 'Checking…')}</option>}
            {owners.map((owner) => (
              <option key={owner} value={owner}>
                {owner}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {t('リポジトリ名', 'Repository name')}
        <input
          aria-label={t('リポジトリ名', 'Repository name')}
          value={value.name}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
          placeholder="my-knowledge"
          spellCheck={false}
          {...name.attributes}
        />
        {name.note}
      </label>
      <label>
        {t('公開範囲', 'Visibility')}
        <select
          aria-label={t('公開範囲', 'Visibility')}
          value={value.visibility}
          onChange={(e) =>
            onChange({ ...value, visibility: e.target.value as PublishRepository['visibility'] })
          }
        >
          <option value="private">{t('非公開（Private）', 'Private')}</option>
          <option value="public">{t('公開（Public）', 'Public')}</option>
        </select>
      </label>
      {value.visibility === 'public' && (
        <p className="muted" role="note">
          {t('公開リポジトリは誰でも閲覧できます。', 'Anyone can read a public repository.')}
        </p>
      )}
    </fieldset>
  );
}

/**
 * Publishes a vault that was just made, whose form stays when GitHub refuses. What it throws
 * says that the vault is there; `again`, that the same form can publish it with another name
 * or a second try, the vault made once.
 */
export async function publishNewVault(space: Space, value: PublishRepository) {
  try {
    const { version } = await host.gitStatus(space.scopeId);
    await host.gitPublish(space.scopeId, value, version);
  } catch (error) {
    const [advice, ...detail] = errorText(error).split('\n\n');
    // Once the repository is on GitHub, what is left is to send to it from the vault itself.
    const status = await host.gitStatus(space.scopeId).catch(() => undefined);
    throw new VaultUnpublished(space, advice, detail, !!status && !status.remote);
  }
}
export class VaultUnpublished extends Error {
  /** GitHub has a repository of that name: said at its field. */
  readonly taken: string;
  constructor(
    space: Space,
    advice: string,
    detail: string[],
    readonly again: boolean,
  ) {
    const made = t(
      `${kindWord(space)} は作成しましたが、GitHub への公開は完了していません。`,
      `The ${kindWord(space)} was created, but publishing to GitHub did not finish.`,
    );
    const taken = refusedField(advice) === 'repository' ? advice : '';
    super(taken ? made : [`${made}\n${advice}`, ...detail].join('\n\n'));
    this.taken = taken;
  }
}

/** Publishes a vault without a remote to a new GitHub repository. */
export function PublishDialog({
  suggestion,
  publish,
  onCancel,
}: {
  suggestion: string;
  /** Rejects with the reason when publishing did not finish. */
  publish: (value: PublishRepository) => Promise<void>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(() => initialPublish(suggestion));
  const { busy, error, setError, run } = useAction({
    onError: (reason) => {
      const text = errorText(reason);
      const [advice] = text.split('\n\n');
      if (refusedField(advice) === 'repository') fields.refuse('repository', advice);
      else setError(text);
    },
  });
  const fields = useFieldProblems({ repository: repositoryNameProblem(value.name) }, { busy });
  async function submit() {
    setError('');
    if (fields.pass()) await run(() => publish(value));
  }
  return (
    <Dialog label={t('GitHub に公開', 'Publish to GitHub')} busy={busy} onClose={onCancel}>
      <form
        className="modal"
        aria-label={t('GitHub に公開', 'Publish to GitHub')}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2>{t('リポジトリを作成', 'Create repository')}</h2>
        <PublishFields
          value={value}
          name={fields.check('repository')}
          onChange={setValue}
          disabled={busy}
        />
        {error && <ErrorMessage text={error} />}
        {busy && <p role="status">{t('GitHub に公開しています…', 'Publishing to GitHub…')}</p>}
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
            label={t('作成して送信', 'Create and send')}
            disabled={busy || !value.owner}
          />
        </div>
      </form>
    </Dialog>
  );
}
