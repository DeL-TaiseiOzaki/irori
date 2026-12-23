import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Space } from '../domain/types';
import { githubRepositoryURL } from '../domain/irori-command';
import {
  githubCloneURL,
  suggestRepositoryName,
  validGitEmail,
  validGitName,
  type GitAuthor,
  type GitHubRepository,
  type GitHubStatus,
  type PublishRepository,
} from '../domain/git';
import { namedLayers, type NamedLayer } from '../domain/layers';
import {
  githubSources,
  repositoryFolder,
  setupSources,
  vaultFolderName,
  type SetupCheck,
  type SetupPath,
  type SetupSource,
} from '../domain/setup';
import { languages, t, type Language } from '../domain/i18n';
import { chooseLanguage } from './device-settings';
import { appIcon, appVersion } from './branding';
import { Button } from './controls';
import { ErrorMessage, errorText } from './ErrorMessage';
import { GitHubSignIn } from './GitHubSignIn';
import { initialPublish, PublishFields, publishReady } from './GitHubPublish';
import { Icon, type IconName } from './Icon';
import { LayerChoice } from './LayerChoice';
import { CloneBranch, cloneBranchReady } from './CloneBranch';
import { useAction } from './useAction';
import { useLanguage } from './useLanguage';
import './setup-guide.css';

const host = window.irori;

/** Where Git is offered when it is not installed. */
const gitPage = 'https://git-scm.com/downloads';

type Step = 'language' | 'path' | 'tools' | 'vault';

/** The steps each path takes, in order (ADR 080). */
const stepsOf = (path: SetupPath | undefined): Step[] =>
  path === 'git' ? ['language', 'path', 'tools', 'vault'] : ['language', 'path', 'vault'];

const stepLabel: Record<Step, () => string> = {
  language: () => t('言語', 'Language'),
  path: () => 'Git',
  tools: () => t('準備', 'Tools'),
  vault: () => 'vault',
};

const languageNames: Record<Language, string> = { ja: '日本語', en: 'English' };

/** A path or a file name joined to a folder with the separator the folder already uses. */
function joinPath(parent: string, name: string) {
  const separator = parent.includes('\\') && !parent.includes('/') ? '\\' : '/';
  return parent.endsWith(separator) ? `${parent}${name}` : `${parent}${separator}${name}`;
}

/**
 * The first-run setup guide (ADR 080): one question a screen, answered with a
 * click, ending when one vault is ready. It asks first whether the person uses
 * Git, and offers only what that answer can use; names and places are filled
 * in so the simplest path needs no typing.
 */
export function SetupGuide({
  onDone,
  onSkip,
}: {
  /** The vault is ready: the start screen opens a workspace of it. */
  onDone: (space: Space) => Promise<void>;
  /** The person put the guide aside for the start screen. */
  onSkip: () => void;
}) {
  useLanguage();
  const [step, setStep] = useState<Step>('language');
  const [language, setLanguage] = useState<Language>();
  const [path, setPath] = useState<SetupPath>();
  const [check, setCheck] = useState<SetupCheck>();
  const [checking, setChecking] = useState(0);
  const [github, setGitHub] = useState<GitHubStatus | 'checking'>('checking');
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void host.setupCheck().then(
      (value) => live && setCheck(value),
      (e) => live && setError(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [checking]);
  useEffect(() => {
    if (path !== 'git') return;
    let live = true;
    setGitHub('checking');
    void host.githubStatus().then(
      (value) => live && setGitHub(value),
      // gh that answers oddly is treated as signed out: signing in is offered again.
      () => live && setGitHub({ state: 'signed-out' }),
    );
    return () => {
      live = false;
    };
  }, [path, checking]);
  // Each step's heading takes the focus the pressed choice had, for keyboards and readers.
  const main = useRef<HTMLElement>(null);
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current) main.current?.querySelector<HTMLElement>('.setup-step h2')?.focus();
    shown.current = true;
  }, [step]);
  const steps = stepsOf(path);
  const index = steps.indexOf(step);
  const go = (next: Step) => {
    setError('');
    setStep(next);
  };
  const back = index > 0 ? () => go(steps[index - 1]) : undefined;
  const signedIn = github !== 'checking' && github.state === 'signed-in' ? github.login : '';
  return (
    <div className="start setup-guide">
      <div className="start-column chrome">
        <header className="start-brand">
          <img className="brand-icon" src={appIcon} alt="" width="28" height="28" />
          <h1 className="start-title">
            irori <span>- IDE for Second Brain</span>
          </h1>
          <small>{appVersion} Preview</small>
        </header>
        <main className="start-main setup-main" ref={main}>
          <ol className="setup-steps" aria-label={t('セットアップの手順', 'Setup steps')}>
            {steps.map((item, at) => (
              <li
                key={item}
                aria-current={item === step ? 'step' : undefined}
                data-done={at < index || undefined}
              >
                <span className="setup-step-mark">
                  {at < index ? <Icon name="check" size={11} strokeWidth={3} /> : at + 1}
                </span>
                {stepLabel[item]()}
              </li>
            ))}
          </ol>
          {step === 'language' && (
            <LanguageStep
              value={language}
              onChoose={(next) => {
                setLanguage(next);
                go('path');
              }}
              onError={setError}
            />
          )}
          {step === 'path' && (
            <PathStep
              value={path}
              onChoose={(next) => {
                setPath(next);
                go(next === 'git' ? 'tools' : 'vault');
              }}
            />
          )}
          {step === 'tools' && (
            <ToolsStep
              git={check?.git}
              github={github}
              onCheck={() => setChecking((n) => n + 1)}
              onSignedIn={(login) => setGitHub({ state: 'signed-in', login })}
              onWithoutGit={() => {
                setPath('plain');
                go('vault');
              }}
              onNext={() => go('vault')}
            />
          )}
          {step === 'vault' && path && (
            <VaultStep path={path} parent={check?.parent} github={signedIn} onDone={onDone} />
          )}
          {error && <ErrorMessage text={error} />}
        </main>
        <footer className="start-footer setup-footer">
          {back && (
            <Button
              size="md"
              variant="ghost"
              icon={<Icon name="back" size={15} />}
              label={t('戻る', 'Back')}
              onClick={back}
            />
          )}
          <Button
            className="setup-skip"
            size="md"
            variant="ghost"
            label={t('あとで設定する', 'Set up later')}
            onClick={onSkip}
          />
        </footer>
      </div>
    </div>
  );
}

/** A large choice: an icon, a name and one line under it. */
function Choice({
  icon,
  title,
  detail,
  selected,
  disabled,
  lang,
  onClick,
  children,
}: {
  icon?: ReactNode;
  title: string;
  detail?: string;
  selected?: boolean;
  disabled?: boolean;
  lang?: string;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className="setup-choice"
      aria-pressed={selected}
      disabled={disabled}
      lang={lang}
      onClick={onClick}
    >
      {icon && <span className="setup-choice-icon">{icon}</span>}
      <span className="setup-choice-text">
        <strong>{title}</strong>
        {detail && <small>{detail}</small>}
      </span>
      {children}
    </button>
  );
}

// The language the device starts in is not shown as chosen: pressing a card is the answer
// that moves on, the one already in use too.
function LanguageStep({
  value,
  onChoose,
  onError,
}: {
  value: Language | undefined;
  onChoose: (language: Language) => void;
  onError: (text: string) => void;
}) {
  return (
    <section className="setup-step" aria-labelledby="setup-language">
      <h2 id="setup-language" tabIndex={-1}>
        {t('irori へようこそ', 'Welcome to irori')}
      </h2>
      <p className="setup-lead">{t('表示する言語を選んでください。', 'Choose a language.')}</p>
      <div className="setup-choices two">
        {languages.map((language) => (
          <Choice
            key={language}
            lang={language}
            icon={<Icon name="language" size={20} />}
            title={languageNames[language]}
            selected={value === language}
            onClick={() => {
              void chooseLanguage(language).then(
                () => onChoose(language),
                (e) => onError(errorText(e)),
              );
            }}
          />
        ))}
      </div>
    </section>
  );
}

function PathStep({
  value,
  onChoose,
}: {
  value: SetupPath | undefined;
  onChoose: (path: SetupPath) => void;
}) {
  return (
    <section className="setup-step" aria-labelledby="setup-path">
      <h2 id="setup-path" tabIndex={-1}>
        {t('Git を使いますか？', 'Do you use Git?')}
      </h2>
      <p className="setup-lead">
        {t(
          'あとから変えられます。迷ったら「Git を使わずに始める」を選んでください。',
          'You can change this later. If unsure, choose “Start without Git”.',
        )}
      </p>
      <div className="setup-choices">
        <Choice
          icon={<Icon name="penLine" size={20} />}
          title={t('Git を使わずに始める', 'Start without Git')}
          detail={t(
            'ノートはフォルダに保存します。いつでも Git を始められます。',
            'Notes are kept in a folder. You can start Git any time.',
          )}
          selected={value === 'plain'}
          onClick={() => onChoose('plain')}
        />
        <Choice
          icon={<Icon name="branch" size={20} />}
          title={t('Git を使う', 'Use Git')}
          detail={t(
            '変更の履歴を残し、GitHub と同期します。',
            'Keep a history of changes and sync with GitHub.',
          )}
          selected={value === 'git'}
          onClick={() => onChoose('git')}
        />
      </div>
    </section>
  );
}

/** One line of the checklist: a lamp, what it is, and what it found or needs. */
function CheckRow({
  state,
  title,
  value,
  children,
}: {
  state: 'ok' | 'needed' | 'checking' | 'optional';
  title: string;
  value?: string;
  children?: ReactNode;
}) {
  return (
    <div className="setup-check" data-state={state}>
      <span className="setup-lamp" aria-hidden>
        {state === 'ok' ? (
          <Icon name="check" size={12} strokeWidth={3} />
        ) : state === 'checking' ? (
          <Icon name="loader" size={12} />
        ) : null}
      </span>
      <div className="setup-check-body">
        <div className="setup-check-head">
          <strong>{title}</strong>
          {value && <span>{value}</span>}
        </div>
        {children}
      </div>
    </div>
  );
}

function ToolsStep({
  git,
  github,
  onCheck,
  onSignedIn,
  onWithoutGit,
  onNext,
}: {
  git: boolean | undefined;
  github: GitHubStatus | 'checking';
  onCheck: () => void;
  onSignedIn: (login: string) => void;
  onWithoutGit: () => void;
  onNext: () => void;
}) {
  const [author, setAuthor] = useState<GitAuthor>();
  const [read, setRead] = useState(0);
  const [name, setName] = useState(''),
    [email, setEmail] = useState('');
  const { busy, error, run } = useAction();
  const next = useRef<HTMLButtonElement>(null);
  // Once the author is saved, the keyboard goes on to Next instead of the page.
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!git) return;
    let live = true;
    void host.gitAuthor().then(
      (value) => {
        if (!live) return;
        setAuthor(value);
        // While a part is unset, the GitHub account's is offered to save.
        setName(value.name || value.github?.name || '');
        setEmail(value.email || value.github?.email || '');
      },
      () => live && setAuthor({ name: '', email: '' }),
    );
    return () => {
      live = false;
    };
  }, [git, read]);
  const authorSet = !!author?.name && !!author.email;
  const authorReady = validGitName(name) && validGitEmail(email.trim());
  const nextReady = !!git && authorSet && github !== 'checking';
  useEffect(() => {
    if (saved && nextReady) {
      next.current?.focus();
      setSaved(false);
    }
  }, [saved, nextReady]);
  return (
    <section className="setup-step" aria-labelledby="setup-tools">
      <h2 id="setup-tools" tabIndex={-1}>
        {t('Git の準備', 'Get Git ready')}
      </h2>
      <div className="setup-checklist">
        <CheckRow
          state={git === undefined ? 'checking' : git ? 'ok' : 'needed'}
          title="Git"
          value={
            git === undefined
              ? t('確認しています…', 'Checking…')
              : git
                ? t('見つかりました', 'Found')
                : t('見つかりません', 'Not found')
          }
        >
          {git === false && (
            <div className="setup-actions">
              <Button
                icon={<Icon name="link" size={14} />}
                label={t('Git を入手', 'Get Git')}
                onClick={() => void host.openUrl(gitPage).catch(() => {})}
              />
              <Button
                icon={<Icon name="refresh" size={14} />}
                label={t('再確認', 'Check again')}
                onClick={onCheck}
              />
              <Button
                variant="ghost"
                label={t('Git を使わずに続ける', 'Continue without Git')}
                onClick={onWithoutGit}
              />
            </div>
          )}
        </CheckRow>
        <CheckRow
          state={
            github === 'checking' ? 'checking' : github.state === 'signed-in' ? 'ok' : 'optional'
          }
          title="GitHub"
          value={
            github === 'checking'
              ? t('確認しています…', 'Checking…')
              : github.state === 'signed-in'
                ? t(`${github.login} でログイン中`, `Signed in as ${github.login}`)
                : t('任意', 'Optional')
          }
        >
          {github !== 'checking' && github.state !== 'signed-in' && (
            <GitHubSignIn
              state={github.state}
              onCheck={onCheck}
              onSignedIn={(result) => {
                onSignedIn(result.login);
                setRead((n) => n + 1);
              }}
            />
          )}
        </CheckRow>
        {git && (
          <CheckRow
            state={author === undefined ? 'checking' : authorSet ? 'ok' : 'needed'}
            title={t('コミットの作成者', 'Commit author')}
            value={authorSet ? `${author!.name} <${author!.email}>` : undefined}
          >
            {author && !authorSet && (
              <form
                className="setup-author"
                onSubmit={(event) => {
                  event.preventDefault();
                  void run(async () => {
                    setAuthor(await host.saveGitAuthor({ name: name.trim(), email: email.trim() }));
                    setSaved(true);
                  });
                }}
              >
                <input
                  aria-label={t('作成者名', 'Author name')}
                  placeholder={t('名前', 'Name')}
                  value={name}
                  disabled={busy}
                  onChange={(e) => setName(e.target.value)}
                />
                <input
                  aria-label={t('メールアドレス', 'Email address')}
                  placeholder="you@example.com"
                  type="email"
                  value={email}
                  disabled={busy}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <Button type="submit" label={t('保存', 'Save')} disabled={busy || !authorReady} />
              </form>
            )}
            {error && <ErrorMessage text={error} />}
          </CheckRow>
        )}
      </div>
      <div className="setup-next">
        {git && author && !authorSet && (
          <p className="setup-quiet" id="setup-next-reason">
            {t('コミットの作成者を保存すると、次へ進めます。', 'Save the commit author to go on.')}
          </p>
        )}
        <Button
          ref={next}
          variant="primary"
          size="md"
          label={t('次へ', 'Next')}
          disabled={!nextReady}
          aria-describedby={git && author && !authorSet ? 'setup-next-reason' : undefined}
          onClick={onNext}
        />
      </div>
    </section>
  );
}

const sourceIcons: Record<SetupSource, IconName> = {
  create: 'plus',
  clone: 'download',
  folder: 'folderOpen',
};

function VaultStep({
  path,
  parent: suggested,
  github,
  onDone,
}: {
  path: SetupPath;
  parent: string | undefined;
  /** The GitHub account signed in, or '' without one. */
  github: string;
  onDone: (space: Space) => Promise<void>;
}) {
  const [source, setSource] = useState<SetupSource>('create');
  // The parent folder chosen instead of the suggested one.
  const [chosenParent, setParent] = useState<string>();
  const parent = chosenParent ?? suggested ?? '';
  const [name, setName] = useState<string>();
  const [layers, setLayers] = useState<NamedLayer[]>(() => [...namedLayers]);
  const [publishing, setPublishing] = useState(true);
  const [publish, setPublish] = useState<PublishRepository>();
  const [repository, setRepository] = useState('');
  // The branch the clone checks out; '' for the one the repository's HEAD names.
  const [branch, setBranch] = useState('');
  const [folder, setFolder] = useState('');
  const [created, setCreated] = useState<Space>();
  // A clone whose registration failed is registered on the next try, not cloned again.
  const [cloned, setCloned] = useState<{ repository: string; branch: string; path: string }>();
  const { busy, error, setError, run } = useAction();
  const sourceLabel: Record<SetupSource, () => string> = {
    create: () => t('新しく作る', 'Create new'),
    clone: () => t('GitHub から取得', 'Clone from GitHub'),
    folder: () => t('手元のフォルダを開く', 'Open a folder'),
  };
  const defaultName =
    source === 'folder'
      ? (folder.split(/[/\\]/).filter(Boolean).at(-1) ?? '')
      : source === 'clone'
        ? repositoryFolder(repository)
        : t('マイノート', 'My notes');
  const vaultName = (name ?? defaultName).trim();
  const folderName = vaultFolderName(source === 'clone' ? repositoryFolder(repository) : vaultName);
  const withGitHub = path === 'git' && !!github && source === 'create' && publishing;
  // The repository's name follows the vault's until someone edits it; a name GitHub
  // cannot take, such as a Japanese one, gives `notes`.
  const publishValue = publish ?? {
    ...initialPublish(folderName),
    name: suggestRepositoryName(folderName) || 'notes',
    owner: github,
  };
  const cloneURL = githubRepositoryURL(repository.trim());
  function chooseSource(next: SetupSource) {
    setSource(next);
    setName(undefined);
    setError('');
  }
  // Opening a folder is chosen with the folder itself; a dialog put aside changes nothing.
  function chooseFolder() {
    void host
      .chooseFolder()
      .then((value) => {
        if (!value) return;
        setFolder(value);
        chooseSource('folder');
      })
      .catch((e) => setError(errorText(e)));
  }
  async function parentFolder() {
    // The suggested folder is made only now, when something goes into it.
    return chosenParent ?? (await host.prepareSetupFolder());
  }
  async function submit() {
    if (created) return onDone(created);
    await run(async () => {
      if (source === 'create') {
        const result = await host.createSpace({
          parent: await parentFolder(),
          folder: folderName,
          name: vaultName,
          layers,
          git: path === 'git',
        });
        if (!withGitHub && !result.notice) return onDone(result.space);
        // From here the vault exists; what follows can only add a notice to it.
        setCreated(result.space);
        if (result.notice) throw Error(result.notice);
        const status = await host.gitStatus(result.space.scopeId);
        await host.gitPublish(result.space.scopeId, publishValue, status.version);
        return onDone(result.space);
      }
      if (source === 'clone') {
        let root =
          cloned?.repository === repository && cloned.branch === branch ? cloned.path : undefined;
        if (!root) {
          root = (
            await host.gitClone({
              url: cloneURL,
              parent: await parentFolder(),
              name: folderName,
              ...(branch.trim() && { branch: branch.trim() }),
            })
          ).path;
          setCloned({ repository, branch, path: root });
        }
        return onDone(await host.register(root, vaultName, undefined, layers));
      }
      if (source === 'folder')
        return onDone(await host.register(folder, vaultName, undefined, layers));
    });
  }
  const ready =
    !busy &&
    (created
      ? true
      : source === 'create'
        ? !!parent && !!folderName && !!vaultName && (!withGitHub || publishReady(publishValue))
        : source === 'clone'
          ? !!parent &&
            githubCloneURL(cloneURL) &&
            cloneBranchReady(branch) &&
            !!folderName &&
            !!vaultName
          : !!folder && !!vaultName);
  const where = folderName ? joinPath(parent, folderName) : parent;
  const location = (
    <div className="setup-location">
      <span>{t('保存先', 'Saved in')}</span>
      <code title={where}>
        <bdi dir="ltr">{where}</bdi>
      </code>
      <Button
        label={t('変更', 'Change')}
        disabled={busy || !!created}
        onClick={() =>
          void host
            .chooseFolder()
            .then((value) => {
              if (value) {
                setParent(value);
                setError('');
              }
            })
            .catch((e) => setError(errorText(e)))
        }
      />
    </div>
  );
  return (
    <section className="setup-step" aria-labelledby="setup-vault">
      <h2 id="setup-vault" tabIndex={-1}>
        {t('最初の vault を用意する', 'Set up your first vault')}
      </h2>
      <p className="setup-lead">
        {t(
          'vault はノートと資料をまとめるフォルダです。',
          'A vault is a folder for your notes and materials.',
        )}
      </p>
      <div
        className="setup-choices sources"
        role="radiogroup"
        aria-label={t('始め方', 'How to start')}
      >
        {setupSources[path].map((item) => {
          const needsGitHub = githubSources.includes(item) && !github;
          return (
            <button
              key={item}
              type="button"
              role="radio"
              className="setup-source"
              aria-checked={source === item}
              disabled={busy || !!created || needsGitHub}
              title={
                needsGitHub
                  ? t('GitHub にログインすると使えます', 'Sign in to GitHub to use this')
                  : undefined
              }
              onClick={() => (item === 'folder' ? chooseFolder() : chooseSource(item))}
            >
              <Icon name={sourceIcons[item]} size={16} />
              {sourceLabel[item]()}
            </button>
          );
        })}
      </div>
      <form
        className="setup-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {source === 'clone' && (
          <RepositoryPicker
            value={repository}
            disabled={busy}
            onChange={(next) => {
              setRepository(next);
              setBranch('');
            }}
          />
        )}
        {source === 'clone' && repository && (
          <CloneBranch
            className="setup-field"
            url={cloneURL}
            value={branch}
            disabled={busy}
            onChange={setBranch}
          />
        )}
        {source === 'folder' && (
          <div className="setup-location">
            <span>{t('フォルダ', 'Folder')}</span>
            <code title={folder}>
              <bdi dir="ltr">{folder}</bdi>
            </code>
            <Button label={t('変更', 'Change')} disabled={busy} onClick={chooseFolder} />
          </div>
        )}
        <label className="setup-field">
          <span>{t('vault の名前', 'Vault name')}</span>
          <input
            aria-label={t('vault の名前', 'Vault name')}
            value={name ?? defaultName}
            disabled={busy || !!created}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {source !== 'folder' && location}
        {path === 'git' && source === 'create' && github && (
          <div className="setup-publish">
            <CheckboxInput
              className="checkbox-row"
              label={t('GitHub にもリポジトリを作る', 'Also create a repository on GitHub')}
              value={publishing}
              isDisabled={busy || !!created}
              onChange={setPublishing}
            />
            {publishing && (
              <PublishFields
                value={publishValue}
                onChange={setPublish}
                disabled={busy || !!created}
              />
            )}
          </div>
        )}
        <details className="setup-more">
          <summary>{t('詳細設定', 'More options')}</summary>
          <LayerChoice value={layers} disabled={busy || !!created} onChange={setLayers} />
        </details>
        {error && <ErrorMessage text={error} />}
        {busy && (
          <p role="status" className="setup-quiet">
            <Icon name="loader" size={13} />{' '}
            {source === 'clone'
              ? t('リポジトリを取得しています…', 'Cloning the repository…')
              : withGitHub
                ? t('作成して GitHub に公開しています…', 'Creating and publishing to GitHub…')
                : t('用意しています…', 'Setting up…')}
          </p>
        )}
        <div className="setup-next">
          <Button
            type="submit"
            variant="primary"
            size="md"
            disabled={!ready}
            label={
              created
                ? t('このまま開く', 'Open it as it is')
                : source === 'clone'
                  ? t('取得して始める', 'Clone and start')
                  : source === 'folder'
                    ? t('登録して始める', 'Register and start')
                    : t('作成して始める', 'Create and start')
            }
          />
        </div>
      </form>
    </section>
  );
}

/**
 * The repositories the signed-in account reaches, to choose one with a click;
 * a URL or `owner/name` may be typed instead, for one the list does not hold.
 */
function RepositoryPicker({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (repository: string) => void;
}) {
  const [list, setList] = useState<GitHubRepository[]>();
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  useEffect(() => {
    let live = true;
    void host.githubRepositories().then(
      (repositories) => live && setList(repositories),
      (e) => {
        if (!live) return;
        setList([]);
        setError(errorText(e));
      },
    );
    return () => {
      live = false;
    };
  }, []);
  const needle = filter.trim().toLowerCase();
  const shown = (list ?? []).filter(
    (item) =>
      !needle ||
      item.name.toLowerCase().includes(needle) ||
      item.description.toLowerCase().includes(needle),
  );
  return (
    <div className="setup-repositories">
      <input
        aria-label={t(
          'リポジトリを絞り込む、または URL を入力',
          'Filter repositories, or enter a URL',
        )}
        placeholder={t('絞り込み・owner/name・URL', 'Filter, owner/name or URL')}
        value={filter}
        disabled={disabled}
        onChange={(e) => {
          const next = e.target.value;
          setFilter(next);
          // A typed repository is the choice; a filter that names none leaves it as it was.
          if (githubCloneURL(githubRepositoryURL(next.trim()))) onChange(next.trim());
        }}
      />
      {!list ? (
        <p role="status" className="setup-quiet">
          <Icon name="loader" size={13} />{' '}
          {t('リポジトリを読み込んでいます…', 'Loading repositories…')}
        </p>
      ) : (
        <div
          className="setup-repository-list"
          role="radiogroup"
          aria-label={t('リポジトリ', 'Repositories')}
        >
          {shown.map((item) => (
            <button
              key={item.name}
              type="button"
              role="radio"
              aria-checked={value === item.name}
              disabled={disabled}
              onClick={() => onChange(item.name)}
            >
              <Icon name={item.private ? 'lock' : 'book'} size={13} />
              <span className="setup-repository-name">{item.name}</span>
              {value === item.name && <Icon name="check" size={14} strokeWidth={2.4} />}
              {item.description && <small>{item.description}</small>}
            </button>
          ))}
          {!shown.length && <p className="start-note">—</p>}
        </div>
      )}
      {error && <ErrorMessage text={error} />}
    </div>
  );
}
