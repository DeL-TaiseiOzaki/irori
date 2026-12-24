import { useEffect } from 'react';
import { githubCloneURL, isBranchName } from '../domain/git';
import { t } from '../domain/i18n';
import type { FieldCheck } from './FieldProblem';
import { useResource } from './useResource';

const host = window.irori;

/** What is wrong with a clone's branch: none, for the one HEAD names, or a plain name is right. */
export const cloneBranchProblem = (branch: string) =>
  !branch.trim() || isBranchName(branch.trim())
    ? ''
    : t('ブランチ名を確認してください。', 'Check the branch name.');

/**
 * The branch a new vault's clone checks out. Once `url` names a GitHub
 * repository its branches are read and offered, the one its HEAD names first
 * and chosen as `''`; when they cannot be read, a name may be typed instead.
 */
export function CloneBranch({
  url,
  value,
  check,
  disabled,
  className,
  onChange,
}: {
  url: string;
  /** `''` for the branch the repository's HEAD names. */
  value: string;
  /** What the form says of the branch. */
  check: FieldCheck;
  disabled?: boolean;
  className?: string;
  onChange: (branch: string) => void;
}) {
  const valid = githubCloneURL(url);
  const remote = useResource(() => host.gitRemoteBranches(url), [url], {
    enabled: valid,
    delay: 400,
  });
  const listed = remote.data;
  // A choice the list no longer holds would clone a branch the field does not show.
  useEffect(() => {
    if (listed && value && !listed.branches.includes(value)) onChange('');
  }, [listed]);
  const label = t('ブランチ', 'Branch');
  const head = t('既定のブランチ', 'Default branch');
  return (
    <>
      <label className={className}>
        <span>{label}</span>
        {remote.error ? (
          <input
            aria-label={label}
            value={value}
            placeholder={head}
            spellCheck={false}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
            {...check.attributes}
          />
        ) : (
          <select
            aria-label={label}
            value={value}
            disabled={disabled || !listed}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">
              {valid && !listed
                ? t('ブランチを読み込んでいます…', 'Loading branches…')
                : listed?.head
                  ? t(`${listed.head}（既定）`, `${listed.head} (default)`)
                  : head}
            </option>
            {listed?.branches
              .filter((branch) => branch !== listed.head)
              .map((branch) => (
                <option key={branch} value={branch}>
                  {branch}
                </option>
              ))}
          </select>
        )}
        {check.note}
      </label>
      {remote.error && !check.note && (
        <p className="muted clone-branch-note" role="note">
          {t(
            'ブランチの一覧を読み込めませんでした。名前を入力できます（空欄なら既定のブランチ）。',
            'The branches could not be read. Type a name, or leave it empty for the default branch.',
          )}
        </p>
      )}
    </>
  );
}
