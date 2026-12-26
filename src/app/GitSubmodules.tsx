import { useState } from 'react';
import {
  githubCloneURL,
  missingValue,
  refusedField,
  repositoryFolder,
  submoduleFolderProblem,
  type AddSubmodule,
  type GitSubmodule,
} from '../domain/git';
import { t } from '../domain/i18n';
import { githubRepositoryURL } from '../domain/irori-command';
import { Dialog } from './Dialog';
import { ErrorMessage, errorText } from './ErrorMessage';
import { useFieldProblems } from './FieldProblem';
import { useAction } from './useAction';
import { Icon } from './Icon';
import { Button } from './controls';

/** Chooses which of the vault's repositories the Changes view shows (ADR 022). */
export function RepositoryPicker({
  name,
  submodules,
  value,
  disabled,
  onChange,
}: {
  name: string;
  submodules: GitSubmodule[];
  value: string;
  disabled: boolean;
  onChange: (repository: string) => void;
}) {
  return (
    <label className="git-repositories">
      <Icon name="layers" size={14} />
      <select
        aria-label={t('リポジトリ', 'Repository')}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{name}</option>
        {submodules.map((m) => (
          <option key={m.path} value={m.path}>
            {m.path}
            {!m.initialized ? t('（未取得）', ' (not fetched)') : m.changed ? ' ●' : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A submodule whose files are not here yet. */
export function UnfetchedSubmodule({
  submodule,
  busy,
  error,
  onFetch,
}: {
  submodule: GitSubmodule;
  busy: boolean;
  error: string;
  onFetch: () => void;
}) {
  return (
    <div className="git-empty">
      <h2>{t('未取得', 'Not fetched')}</h2>
      <p>{submodule.repository ?? submodule.path}</p>
      {error && <ErrorMessage className="git-notice error" text={error} />}
      <Button
        variant="primary"
        label={busy ? t('取得しています…', 'Fetching…') : t('取得', 'Fetch')}
        icon={<Icon name="down" size={14} />}
        disabled={busy}
        onClick={onFetch}
      />
    </div>
  );
}

/** Clones a GitHub repository into a new folder of the vault as a submodule. */
export function AddSubmoduleDialog({
  add,
  onCancel,
}: {
  /** Rejects with the reason when the submodule was not added. */
  add: (value: AddSubmodule) => Promise<void>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState<AddSubmodule>({ url: '', path: '' }),
    [named, setNamed] = useState(false);
  const { busy, error, setError, run } = useAction({
    onError(reason) {
      const text = errorText(reason),
        field = refusedField(text);
      if (field === 'url' || field === 'name') fields.refuse(field, text);
      else setError(text);
    },
  });
  const url = githubRepositoryURL(value.url.trim()),
    path = value.path.trim().replace(/^\/+|\/+$/g, '');
  const fields = useFieldProblems(
    { url: githubCloneURL(url) ? '' : missingValue('url'), name: submoduleFolderProblem(path) },
    { busy },
  );
  const urlCheck = fields.check('url'),
    folderCheck = fields.check('name');
  async function submit() {
    setError('');
    if (fields.pass()) await run(() => add({ url, path }));
  }
  return (
    <Dialog label={t('submodule を追加', 'Add a submodule')} busy={busy} onClose={onCancel}>
      <form
        className="modal"
        aria-label={t('submodule を追加', 'Add a submodule')}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2>{t('submodule を追加', 'Add a submodule')}</h2>
        <label>
          {t('GitHub のリポジトリ URL', 'GitHub repository URL')}
          <input
            aria-label={t('GitHub のリポジトリ URL', 'GitHub repository URL')}
            value={value.url}
            onChange={(e) => {
              const url = e.target.value;
              // The folder follows the repository's name until it is named by hand.
              setValue({ url, path: named ? value.path : repositoryFolder(url) });
              if (!named) fields.changed('name');
            }}
            placeholder="https://github.com/owner/repository"
            spellCheck={false}
            disabled={busy}
            {...urlCheck.attributes}
          />
          {urlCheck.note}
        </label>
        <label>
          {t('フォルダ', 'Folder')}
          <input
            aria-label={t('フォルダ', 'Folder')}
            value={value.path}
            onChange={(e) => {
              setNamed(true);
              setValue({ ...value, path: e.target.value });
            }}
            placeholder="projects/repository"
            spellCheck={false}
            disabled={busy}
            {...folderCheck.attributes}
          />
          {folderCheck.note}
        </label>
        {error && <ErrorMessage text={error} />}
        {busy && <p role="status">{t('取得しています…', 'Fetching…')}</p>}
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
            label={t('追加', 'Add')}
            disabled={busy}
          />
        </div>
      </form>
    </Dialog>
  );
}
