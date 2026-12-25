import { t } from './i18n';
import { relativePath } from './knowledge';

/** A GitHub repository over HTTPS or SSH, the only remotes irori clones from. */
export function githubCloneURL(url: string) {
  return (
    !!githubRepository(url) &&
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)/.test(url) &&
    !/[?#\s]/.test(url)
  );
}
/**
 * The words for a value of the forms that add a vault or a submodule, in both languages, by
 * the field at fault: first for a value still to be given, then what the host refuses before
 * doing anything (`GitService.clone`, `newFolder` and `addSubmodule`, `FileService.register`,
 * `GitHubCli.create`).
 */
const refusals = {
  folder: [
    ['フォルダを選択してください。', 'Choose a folder.'],
    ['この vault はすでに登録されています。', 'This vault is already registered.'],
    [
      'この vault は SSH ホストにすでに登録されています。同じ vault を登録できるのは 1 か所だけです。',
      'This vault is already registered on an SSH host. One vault is registered in one place only.',
    ],
    [
      'この vault は、このコンピューターか別の SSH ホストにすでに登録されています。同じ vault を登録できるのは 1 か所だけです。',
      'This vault is already registered on this computer or on another SSH host. One vault is registered in one place only.',
    ],
    [
      '別の vault の Contents の中にあるフォルダは vault にできません。',
      "A folder inside another vault's Contents cannot be a vault.",
    ],
    [
      'このフォルダの Contents の中に別の vault があります。',
      'Another vault is inside the Contents of this folder.',
    ],
  ],
  url: [
    [
      'GitHub の HTTPS または SSH のリポジトリ URL を入力してください。',
      'Enter a GitHub HTTPS or SSH repository URL.',
    ],
  ],
  name: [
    ['新しいフォルダ名を入力してください。', 'Enter a name for the new folder.'],
    ['同じ名前のフォルダがあります。', 'A folder with this name already exists.'],
    [
      'submodule は Knowledge のフォルダに置いてください。',
      'Put a submodule in a Knowledge folder.',
    ],
    ['クラウド資料は Git の対象にできません。', 'Cloud materials cannot be a Git target.'],
  ],
  parent: [
    ['保存先の親フォルダを選択してください。', 'Select the parent folder to save into.'],
    ['保存先が登録済みスペースの内側です。', 'The destination is inside a registered space.'],
    [
      'クラウド資料の中にはリポジトリを取得できません。',
      'A repository cannot be cloned inside cloud materials.',
    ],
    [
      'クラウド資料の中には vault を作成できません。',
      'A vault cannot be created inside cloud materials.',
    ],
    [
      '保存先の親フォルダに書き込めません。アクセス権を確認してください。',
      'irori cannot write to the parent folder. Check its permissions.',
    ],
  ],
  repository: [
    ['リポジトリ名を入力してください。', 'Enter a repository name.'],
    [
      '同じ名前のリポジトリが GitHub にすでにあります。',
      'A repository with this name already exists on GitHub.',
    ],
  ],
} satisfies Record<string, [ja: string, en: string][]>;
export type RefusedField = keyof typeof refusals;
/** What a clone the person stopped ends with, once the folder it made is gone. */
export const cloneStopped = () => t('取得を中止しました。', 'Cloning was stopped.');
/** What to say of a field whose value is still to be given. */
export const missingValue = (field: RefusedField) => t(...refusals[field][0]);
/** The field a refusal of that form is about, so that the form says it there; else none. */
export function refusedField(message: string) {
  return (Object.keys(refusals) as RefusedField[]).find((field) =>
    refusals[field].some((words) => words.includes(message)),
  );
}
/** A name for the new folder of a clone or a vault: one level, visible, and one Windows takes. */
export function validFolderName(name: string) {
  return (
    !!name.trim() &&
    name.length <= 120 &&
    !/[\\/:*?"<>|\x00-\x1f]/.test(name) &&
    !name.startsWith('.') &&
    !/[. ]$/.test(name)
  );
}
/**
 * A branch name irori passes to Git: a plain ref name that cannot be read as an
 * option or a revision range.
 */
export function isBranchName(name: string) {
  return /^[A-Za-z0-9._/-]{1,200}$/.test(name) && !/^[-/.]|\.\.|\/\/|\/\.|[/.]$|\.lock$/.test(name);
}
export interface GitChange {
  path: string;
  index: string;
  worktree: string;
  conflict: boolean;
  blocked?: string;
}
export interface GitRemote {
  name: string;
  label: string;
  fetchLabel: string;
  repository?: string;
  branch: string;
  tracking?: string;
}
export interface GitStatus {
  available: boolean;
  detail?: string;
  branch?: string;
  head?: string;
  remote?: GitRemote;
  ahead?: number;
  behind?: number;
  operation: 'none' | 'merge' | 'other';
  /** The changes listed: past 4,000, conflicts and staged files first, then the rest in order. */
  changes: GitChange[];
  /** How many more changes there are than `changes` lists. */
  omitted?: number;
  version: string;
  fetchedAt?: string;
  /** What a completed operation could not also do, such as carry the authorship notes. */
  notice?: string;
  /** The vault is an ordinary folder that `gitInit` can make a repository. */
  initializable?: boolean;
  /** Git is not installed: the vault works as an ordinary folder until it is. */
  missing?: boolean;
  /**
   * When the index's lock file last changed, while there is one: a Git operation is
   * running, or an interrupted one left it, and Git changes nothing until it is gone.
   */
  lock?: string;
}
export interface GitDiff {
  path: string;
  patch: string;
  version: string;
}
export interface GitCommit {
  oid: string;
  author: string;
  date: string;
  subject: string;
}
export interface GitHistory {
  commits: GitCommit[];
  more: boolean;
}
export interface GitConflict {
  path: string;
  base?: string;
  ours?: string;
  theirs?: string;
  working?: string;
  version: string;
  editable: boolean;
  detail?: string;
}
export type GitSyncAction = 'fetch' | 'pull' | 'merge' | 'push';
export interface CloneRepository {
  url: string;
  parent: string;
  name: string;
  /** The branch the clone checks out; the one the repository's HEAD names when not given. */
  branch?: string;
}
/** The branches a repository can switch to. */
export interface GitBranches {
  /** The branch checked out; none when HEAD is detached. */
  current?: string;
  /** The branches here, by name. */
  local: string[];
  /** Those the remote has and this repository lacks; switching to one makes it here, tracking the remote's. */
  remote: string[];
  /** Why `remote` is what was last fetched rather than what the remote has now. */
  notice?: string;
}
/** A GitHub repository's branches, read before it is cloned. */
export interface RemoteBranches {
  /** The branch the repository's HEAD names, which a clone checks out when none is given. */
  head?: string;
  /** Every branch: `head` first, then the rest by name. */
  branches: string[];
}
export interface CloneResult {
  path: string;
  notice?: string;
}
/** A new vault made here: an empty folder that becomes a KB, and a Git repository unless asked not to. */
export interface CreateSpace {
  parent: string;
  /** The new folder's name. */
  folder: string;
  name: string;
  category?: import('./types').Category;
  /** The Knowledge and Contents layers the new vault has; both when not given (ADR 072). */
  layers?: import('./layers').NamedLayer[];
  /**
   * `false`: an ordinary folder, for a person who chose to keep notes without Git
   * (ADR 080); Git can be started there later. Otherwise a repository when Git is installed.
   */
  git?: boolean;
}
export interface CreatedSpace {
  space: import('./types').Space;
  /** What creation could not also do, such as the first commit. */
  notice?: string;
}
/** The GitHub account the GitHub CLI is signed in to, and the organizations it can see. */
export interface GitHubAccount {
  login: string;
  organizations: string[];
}
/** Whether the GitHub CLI is installed here and signed in to github.com (ADR 062). */
export type GitHubStatus =
  { state: 'signed-in'; login: string } | { state: 'signed-out' } | { state: 'missing' };
/**
 * What `gh auth login --web` shows before it waits: the one-time code to enter
 * on GitHub, absent in the browser flow that needs none, and the page to open.
 */
export interface GitHubDeviceCode {
  code?: string;
  url: string;
}
/** The name and email Git records as the author of a commit. */
export interface GitIdentity {
  name: string;
  email: string;
}
/** This device's Git author (`git config --global`), each part empty while unset. */
export interface GitAuthor extends GitIdentity {
  /** The signed-in GitHub account's name and email, offered while a part is unset. */
  github?: GitIdentity;
}
export interface GitHubSignIn {
  login: string;
  author: GitAuthor;
  /** The parts of the Git author irori took from the account because they were unset. */
  filled: (keyof GitIdentity)[];
}
/** A Git author name: one line, without the brackets that delimit the email. */
export function validGitName(name: string) {
  return name.trim().length > 0 && name.length <= 200 && !/[<>\p{Cc}]/u.test(name);
}
/** A Git author email: one address, as Git writes it between brackets. */
export function validGitEmail(email: string) {
  return email.length <= 254 && /^[^\s<>@\p{Cc}]+@[^\s<>@\p{Cc}]+$/u.test(email);
}
/** GitHub's private address for an account, which attributes commits without showing an email. */
export const githubNoreplyEmail = (id: number, login: string) =>
  `${id}+${login}@users.noreply.github.com`;
/** A repository the signed-in GitHub account can reach, offered to clone with a click. */
export interface GitHubRepository {
  /** `owner/name`. */
  name: string;
  private: boolean;
  description: string;
}
export type GitHubVisibility = 'private' | 'public';
export interface PublishRepository {
  owner: string;
  name: string;
  visibility: GitHubVisibility;
  description?: string;
}
/** GitHub's rules for an account or organization name. */
export const githubOwnerPattern = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
/** GitHub's rules for a repository name, which also rules out `.`, `..` and a `.git` suffix. */
export function validRepositoryName(name: string) {
  return (
    /^[A-Za-z0-9._-]{1,100}$/.test(name) && name !== '.' && name !== '..' && !/\.git$/i.test(name)
  );
}
/** A repository name suggested from a folder or vault name; empty when nothing usable is left. */
export function suggestRepositoryName(from: string) {
  const name = from
    .normalize('NFKC')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .replace(/\.git$/i, '')
    .slice(0, 100);
  return validRepositoryName(name) ? name : '';
}
/**
 * The repository a Git operation acts on: a vault's own checkout (its scope ID
 * alone), or a submodule inside it named by its path from the vault's root.
 */
export type GitTarget = string | { scopeId: string; repository: string };
export function gitScope(target: GitTarget) {
  return typeof target === 'string' ? target : target.scopeId;
}
export function gitRepository(target: GitTarget) {
  return typeof target === 'string' ? '' : target.repository;
}
/** A repository a vault holds as a submodule (ADR 022). */
export interface GitSubmodule {
  /** Its folder from the vault's root. */
  path: string;
  name: string;
  /** owner/name when it comes from GitHub. */
  repository?: string;
  /** Its files are here; an uninitialized submodule is an empty folder until fetched. */
  initialized: boolean;
  branch?: string;
  /** It has changes of its own not yet committed. */
  changed?: boolean;
}
export interface GitSubmodules {
  submodules: GitSubmodule[];
  /** What an addition or a fetch could not also do. */
  notice?: string;
}
export interface AddSubmodule {
  url: string;
  /** The new folder, from the vault's root. */
  path: string;
}
/** What to say of a submodule's folder that is not one of the vault's Knowledge. */
export const submoduleFolderProblem = (path: string) =>
  !path
    ? missingValue('name')
    : !relativePath(path) || path.startsWith('.') || path.split('/')[0] === 'schema'
      ? t(
          'submodule は Knowledge のフォルダに置いてください。',
          'Put a submodule in a Knowledge folder.',
        )
      : '';
/** A folder name suggested from a repository URL: its last segment without `.git`. */
export function repositoryFolder(url: string) {
  const name = /[/:]([\w.-]+?)(?:\.git)?\/?$/.exec(url.trim())?.[1] ?? '';
  return validRepositoryName(name) ? name : '';
}
/** The owner/repository a GitHub remote names, or undefined for any other remote. */
export function githubRepository(remote: string): string | undefined {
  // Return only an owner/repository identity; never display embedded credentials or query strings.
  const pair = (owner: string, name: string) =>
    githubOwnerPattern.test(owner) && validRepositoryName(name) ? `${owner}/${name}` : undefined;
  const scp = /^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(remote);
  if (scp) return pair(scp[1], scp[2]);
  try {
    const url = new URL(remote);
    if (url.hostname.toLowerCase() !== 'github.com' || !['https:', 'ssh:'].includes(url.protocol))
      return;
    const parts = /^\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url.pathname);
    if (parts) return pair(parts[1], parts[2]);
  } catch {
    /* not a supported GitHub remote */
  }
}
/** The page GitHub shows for an owner/repository, at a branch when one is named. */
export function githubPage(repository: string, branch?: string) {
  const base = `https://github.com/${repository}`;
  return branch ? `${base}/tree/${branch.split('/').map(encodeURIComponent).join('/')}` : base;
}
/** A GitHub repository a vault holds: its own, a submodule's, or one connected in contents. */
export interface LinkedRepository {
  kind: 'vault' | 'submodule' | 'contents';
  /** Where it is in the vault: empty for the vault itself, a folder otherwise. */
  place: string;
  /** owner/name, when the repository is on GitHub. */
  repository?: string;
  /** The branch checked out, or the one a connection records. */
  branch?: string;
  /** The remote's name when it is not a single GitHub repository. */
  remote?: string;
  /** Not cloned or not connected on this computer. */
  absent?: boolean;
}
/**
 * The GitHub repositories tied to a vault, its own first, then its submodules
 * and its repositories in contents, each by place.
 */
export function linkedRepositories(
  status: Pick<GitStatus, 'available' | 'branch' | 'remote'> | undefined,
  submodules: GitSubmodule[],
  connections: {
    provider: string;
    url?: string;
    branch?: string;
    contentsRoot: string;
    name: string;
    state: string;
  }[],
): LinkedRepository[] {
  const own: LinkedRepository[] = status?.available
    ? [
        {
          kind: 'vault',
          place: '',
          repository: status.remote?.repository,
          branch: status.branch,
          remote: status.remote && !status.remote.repository ? status.remote.label : undefined,
        },
      ]
    : [];
  const byPlace = (a: LinkedRepository, b: LinkedRepository) =>
    a.place < b.place ? -1 : a.place > b.place ? 1 : 0;
  return [
    ...own,
    ...submodules
      .map((m): LinkedRepository => ({
        kind: 'submodule',
        place: m.path,
        repository: m.repository,
        branch: m.branch,
        absent: !m.initialized,
      }))
      .sort(byPlace),
    ...connections
      .filter((c) => c.provider === 'github' && c.url)
      .map((c): LinkedRepository => ({
        kind: 'contents',
        place: `${c.contentsRoot}/${c.name}`,
        repository: githubRepository(c.url!),
        branch: c.branch,
        absent: c.state === 'unconfigured',
      }))
      .sort(byPlace),
  ];
}
