import { promises as fs } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { FileService, hash, utf8Text } from '../host/files';
import { unsavedDraft } from '../domain/note-drafts';
import { textFileByteLimit } from '../domain/viewers';
import { ifPresent, isMissing, replaceFile } from '../host/local-json';
import { classify, inContentsFolder, owner, within } from '../domain/scopes';
import { lineRanges } from '../domain/knowledge';
import { lineKey, type AuthorshipStore } from '../knowledge/authorship';
import type { Space } from '../domain/types';
import type {
  CloneRepository,
  CloneResult,
  CreateSpace,
  PublishRepository,
  GitChange,
  GitConflict,
  GitDiff,
  GitHistory,
  GitIdentity,
  GitRemote,
  GitStatus,
  GitSyncAction,
  GitTarget,
  GitSubmodule,
  GitSubmodules,
  AddSubmodule,
  GitBranches,
  RemoteBranches,
} from '../domain/git';
import {
  cloneStopped,
  githubCloneURL,
  githubRepository,
  gitRepository,
  gitScope,
  isBranchName,
  missingValue,
  submoduleFolderProblem,
  validFolderName,
} from '../domain/git';
import { authorMissing, GitError, GitMissingError, GitProcess } from './process';
import { GitHubCli } from './github';
import { keepUntracked } from './untracked';
import {
  PlaceTaken,
  putBack,
  relink,
  repositoryOf,
  setAside,
  setAsides,
  type LeavingSubmodule,
} from './set-aside';
import { t } from '../domain/i18n';
import {
  formatNote,
  humanId,
  isHuman,
  notesRef,
  parseNote,
  rangeLines,
  schemaVersion,
  type Note,
  type NoteFile,
} from './notes';

/**
 * A repository a vault holds: its own checkout (`prefix` empty) or a submodule
 * at `prefix` inside it. Paths Git reports are relative to `root`; the vault's
 * layers and ownership are decided on `prefix + path` against `space`.
 */
type Repo = Space & { prefix: string; space: Space };
const main = (space: Space): Repo => ({ ...space, prefix: '', space });
export { githubCloneURL };
const cloneURLRequired = () =>
  Error(
    t(
      'GitHub の HTTPS または SSH のリポジトリ URL を入力してください。',
      'Enter a GitHub HTTPS or SSH repository URL.',
    ),
  );
const partialKept = () =>
  t('取得途中のフォルダを保持しています。', 'The partially cloned folder is kept.');
const literal = (name: string) => `:(top,literal)${name}`;
const oidPattern = /^[a-f0-9]{40,64}$/;
/** Checks out a branch or a commit, leaving ignored files and the submodules as they are. */
const checkout = ['switch', '--no-overwrite-ignore', '--no-recurse-submodules'];
const conflictCodes = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);
const diffOptions = ['--no-ext-diff', '--no-textconv', '--no-renames', '--no-color'];
/** How many changes a status lists; staging takes as many paths at once. */
const listedChanges = 4000;
/** What an operation that brings another tree into the vault says when it does not happen. */
const refusals = {
  switch: () => t('ブランチを切り替えられません。', 'the branch was not switched.'),
  sync: () => t('取り込めません。', 'nothing was brought in.'),
};
/** A lock file changed more recently than this may be a running Git's, and is not removed. */
const lockQuiet = 30_000;
const stale = () =>
  Error(
    t(
      '確認後に Git またはファイルが変更されました。',
      'Git or the files changed after this was checked.',
    ),
  );

export class GitService {
  private queues = new Map<string, Promise<unknown>>();
  private pending = 0;
  private fetched = new Map<string, string>();
  private statuses = new Map<
    string,
    { result: Promise<GitStatus>; started: boolean; followup: boolean }
  >();
  private mutationRefreshes = new Map<string, { root: string; target: GitTarget }>();
  private closing = false;
  private revisions = new Map<string, number>();
  private noting = new Map<string, Promise<Set<string>>>();
  private notedCache = new Map<string, { revision: string; keys: Set<string> }>();
  constructor(
    private files: FileService,
    /**
     * Whether a Git operation may start now in the vault `scopeId` (none for a new
     * vault's folder). `tree`: it changes the vault's files (a pull or merge, a
     * resolved conflict, submodule checkouts), which a run working there would find
     * changed under it; the others only change what Git records (ADR 020 D5).
     */
    private canMutate: (scopeId: string | undefined, tree: boolean) => boolean = () => true,
    private authorship?: Pick<AuthorshipStore, 'view'>,
    private process = new GitProcess(),
    private github = new GitHubCli(),
    /** Where a submodule may come from, and the transports Git may use to fetch it. */
    private submoduleRemotes = { accepts: githubCloneURL, protocols: ['https', 'ssh'] },
    /**
     * Lets go of what irori itself holds open in the vault's folders, as its watcher does,
     * while a folder is moved; the function it gives takes it up again.
     */
    private letGo?: (scopeId: string) => Promise<() => void>,
  ) {}
  get busy() {
    return this.pending > 0;
  }
  private git(s: Pick<Space, 'root'>, args: string[], options?: Parameters<GitProcess['run']>[2]) {
    return this.process.run(s.root, args, options);
  }
  private async repo(target: GitTarget): Promise<Repo> {
    const s = this.files.get(gitScope(target));
    if ((await fs.realpath(s.root)) !== s.root)
      throw Error(t('スペースの配置が変更されました。', "The space's location has changed."));
    const repository = gitRepository(target);
    const root = repository ? path.join(s.root, repository) : s.root;
    if (repository) {
      this.boundary(main(s), repository);
      if (!(await this.submodulePaths(main(s))).has(repository))
        throw Error(
          t('この vault の submodule ではありません。', 'This is not a submodule of the vault.'),
        );
      try {
        if ((await fs.realpath(root)) !== root) throw Error('alias');
      } catch {
        throw Error(
          t('submodule のフォルダを確認できません。', "Could not check the submodule's folder."),
        );
      }
      if (!(await this.initialized(root)))
        throw Error(
          t(
            'この submodule はまだ取得されていません。',
            'This submodule has not been fetched yet.',
          ),
        );
    }
    const gitRoot = (await this.git({ root }, ['rev-parse', '--show-toplevel'])).trimEnd();
    if ((await fs.realpath(gitRoot)) !== root)
      throw Error(
        t('リポジトリのルートが登録されていません。', "The repository's root is not registered."),
      );
    return { ...s, root, prefix: repository ? repository + '/' : '', space: s };
  }
  /** A submodule's files are here: its folder is a checkout of its own. */
  private async initialized(root: string) {
    try {
      await fs.lstat(path.join(root, '.git'));
      const top = await this.optional({ root }, ['rev-parse', '--show-toplevel']);
      return !!top && (await fs.realpath(top)) === root;
    } catch {
      return false;
    }
  }
  /**
   * The submodules `.gitmodules` declares, by name. A declaration whose path is
   * unusable (outside the vault, a Git path, a link) is left out.
   */
  private async declared(s: Repo) {
    const file = path.join(s.root, '.gitmodules');
    try {
      if (!(await fs.lstat(file)).isFile()) return [];
    } catch {
      return [];
    }
    const read = async (key: string) =>
      new Map(
        (await this.optional(s, ['config', '--file', '.gitmodules', '-z', '--get-regexp', key]))
          .split('\0')
          .filter(Boolean)
          .map((entry) => {
            const end = entry.indexOf('\n');
            return [entry.slice(0, end), entry.slice(end + 1)] as const;
          }),
      );
    const [paths, urls, branches] = await Promise.all([
      read('^submodule\\..*\\.path$'),
      read('^submodule\\..*\\.url$'),
      read('^submodule\\..*\\.branch$'),
    ]);
    const found: { name: string; path: string; url: string; branch: string }[] = [];
    for (const [key, value] of paths) {
      const name = key.slice('submodule.'.length, -'.path'.length);
      const p = value.replace(/\/+$/, '');
      try {
        this.boundary(s, p);
      } catch {
        continue;
      }
      found.push({
        name,
        path: p,
        url: urls.get(`submodule.${name}.url`) ?? '',
        branch: branches.get(`submodule.${name}.branch`) ?? '',
      });
    }
    return found;
  }
  /**
   * The declared submodules the index also records as submodule commits
   * (gitlinks). Only the declared paths are listed, so a large index is not read.
   */
  private async recorded(s: Repo) {
    if (s.prefix) return [];
    const declared = await this.declared(s);
    if (!declared.length) return [];
    const links = new Set(
      (
        await this.optional(s, [
          'ls-files',
          '--stage',
          '-z',
          '--',
          ...declared.map((m) => literal(m.path)),
        ])
      )
        .split('\0')
        .filter((row) => row.startsWith('160000 '))
        .map((row) => row.slice(row.indexOf('\t') + 1)),
    );
    return declared.filter((m) => links.has(m.path));
  }
  /** A vault's submodules: declared in `.gitmodules` and recorded in its index. */
  private async submodulePaths(s: Repo) {
    return new Set((await this.recorded(s)).map((m) => m.path));
  }
  /** A Git operation that changes the vault's files when `tree` is true: see `canMutate`. */
  private mutateFiles<T>(tree: boolean, id: GitTarget, fn: (s: Repo) => Promise<T>) {
    return this.mutate(id, fn, undefined, false, tree);
  }
  /**
   * `fresh`: the repository is a vault just made in a new folder, which no
   * run, save or connection can be working in, so it waits for none of them.
   * `tree`: the operation changes the vault's files, so a run there holds it.
   */
  private mutate<T>(
    id: GitTarget,
    fn: (s: Repo) => Promise<T>,
    resolve: (id: GitTarget) => Promise<Repo> = (id) => this.repo(id),
    fresh = false,
    tree = false,
  ): Promise<T> {
    const may = () => fresh || this.canMutate(gitScope(id), tree);
    if (!may())
      return Promise.reject(
        Error(
          tree
            ? t(
                '保存・この vault のエージェント・ルーティン・接続処理の完了後に、ファイルを書き換える Git 操作ができます。',
                "Git operations that change the vault's files are available after saving, this vault's agent, routine and connection work finishes.",
              )
            : t(
                '保存・ルーティン・接続処理の完了後に Git 操作ができます。',
                'Git operations are available after saving, routine and connection work finishes.',
              ),
        ),
      );
    // A vault's submodules queue with it: committing one moves what the vault records.
    const key = this.files.get(gitScope(id)).root;
    this.revisions.set(key, (this.revisions.get(key) ?? 0) + 1);
    this.pending++;
    const next = (this.queues.get(key) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        if (!may()) throw Error(t('別の処理が実行中です。', 'Another operation is running.'));
        return fn(await resolve(id));
      });
    this.queues.set(key, next);
    return next.finally(() => {
      this.revisions.set(key, (this.revisions.get(key) ?? 0) + 1);
      this.pending--;
      if (this.queues.get(key) === next) {
        this.queues.delete(key);
        for (const [statusKey, refresh] of this.mutationRefreshes) {
          if (refresh.root !== key) continue;
          this.mutationRefreshes.delete(statusKey);
          if (!this.closing) void this.status(refresh.target).catch(() => {});
        }
      }
    });
  }
  private validateName(p: string) {
    if (
      !p ||
      p.length > 4096 ||
      p.includes('\0') ||
      p.includes('\\') ||
      path.isAbsolute(p) ||
      path.win32.isAbsolute(p) ||
      p.split('/').some((v) => !v || v === '.' || v === '..' || v.toLowerCase() === '.git')
    )
      throw Error(t('この Git パスは操作できません。', 'This Git path cannot be used.'));
  }
  private boundary(s: Repo, p: string) {
    this.validateName(p);
    const target = path.join(s.root, p);
    // A contents folder holds connections; the vault's own files in Contents are Git's (ADR 071).
    if (inContentsFolder(s.space, s.prefix + p))
      throw Error(
        t('クラウド資料は Git の対象にできません。', 'Cloud materials cannot be a Git target.'),
      );
    // A clone not registered yet is owned by no space, and its scope ID is empty.
    if ((owner(this.files.list(), target)?.scopeId ?? '') !== s.scopeId)
      throw Error(t('別のスペースが所有するファイルです。', 'This file belongs to another space.'));
  }
  /** `gitlinks` are the submodule paths this repository may name as a whole. */
  private async safePath(s: Repo, p: string, gitlinks?: Set<string>) {
    this.boundary(s, p);
    const segments = p.split('/');
    let current = s.root;
    for (const segment of segments) {
      current = path.join(current, segment);
      try {
        const info = await fs.lstat(current);
        if (info.isSymbolicLink())
          throw Error(
            t(
              'リンクを経由する Git 操作には対応していません。',
              'Git operations through a link are not supported.',
            ),
          );
        if (current === path.join(s.root, p) && info.isDirectory() && !gitlinks?.has(p))
          throw Error(
            t(
              'ディレクトリ・submodule はこのリポジトリでは操作できません。',
              'Directories and submodules cannot be operated on from this repository.',
            ),
          );
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }
  }
  private exclusions(s: Repo) {
    return [
      // Contents are declared from the vault's root; a submodule sees those inside it.
      ...s.space.contents.flatMap((c) =>
        !s.prefix ? [c] : c.startsWith(s.prefix) ? [c.slice(s.prefix.length)] : [],
      ),
      ...this.files
        .list()
        .filter((other) => other.scopeId !== s.scopeId && within(s.root, other.root))
        .map((other) => path.relative(s.root, other.root).replaceAll('\\', '/')),
    ].map((p) => `:(top,exclude,literal)${p}`);
  }
  private async optional(s: Pick<Space, 'root'>, args: string[]) {
    try {
      return (await this.git(s, args)).trimEnd();
    } catch (error) {
      if (error instanceof GitError && [1, 128].includes(error.code ?? -1)) return '';
      throw error;
    }
  }
  /** The person's Git author email for this space's checkout, or '' when unset. */
  async userEmail(id: string): Promise<string> {
    return this.config(main(this.files.get(id)), 'user.email');
  }
  /**
   * The author a commit in this repository carries, as Git's configuration for it
   * says: the repository's own, else the person's; each part '' while unset.
   */
  async identity(target: GitTarget): Promise<GitIdentity> {
    const s = await this.repo(target);
    return { name: await this.config(s, 'user.name'), email: await this.config(s, 'user.email') };
  }
  private async config(s: Repo, key: string) {
    return this.optional(s, ['config', '--get', key]);
  }
  private async blob(s: Repo, name: string) {
    try {
      return await this.git(s, ['cat-file', 'blob', name]);
    } catch (error) {
      if (error instanceof GitError && error.code === 128) return;
      throw error;
    }
  }
  private ref(s: Pick<Space, 'root'>, name: string) {
    return this.optional(s, ['rev-parse', '--verify', '-q', name]);
  }
  /**
   * The lines of this note that the repository's authorship notes name as a
   * person's, keyed by line text like the device record so that a line stays
   * the person's wherever it has moved since. A note names lines by number in
   * the file as that commit had it, so each noted commit's version is read.
   */
  async noted(id: string, notePath: string): Promise<Set<string>> {
    const root = this.files.get(id).root;
    const key = JSON.stringify([root, notePath]);
    const pending = this.noting.get(key);
    if (pending) return pending.then((keys) => new Set(keys));
    // Attestation calls back here from inside commit; it cannot wait on the
    // mutation queue. readNoted checks the history refs before publishing.
    const next = this.readNoted(id, notePath, key).finally(() => this.noting.delete(key));
    this.noting.set(key, next);
    return next.then((keys) => new Set(keys));
  }
  private async readNoted(id: string, notePath: string, key: string): Promise<Set<string>> {
    this.validateName(notePath);
    // A note inside a submodule has its history, and its notes, in that repository.
    const vault = main(this.files.get(id));
    const repository = [...(await this.submodulePaths(vault))].find((m) =>
      notePath.startsWith(m + '/'),
    );
    const s = await this.repo(repository ? { scopeId: id, repository } : id);
    const p = notePath.slice(s.prefix.length);
    for (;;) {
      // Authorship notes can move without HEAD moving, including a notes-only fetch.
      const [head, notes] = await Promise.all([this.ref(s, 'HEAD'), this.ref(s, notesRef)]);
      const revision = JSON.stringify([s.root, p, head, notes]);
      const cached = this.notedCache.get(key);
      if (cached?.revision === revision) return cached.keys;
      const keys = await this.notedAt(s, p, head);
      const after = await Promise.all([this.ref(s, 'HEAD'), this.ref(s, notesRef)]);
      if (head !== after[0] || notes !== after[1]) continue;
      this.notedCache.delete(key);
      this.notedCache.set(key, { revision, keys });
      if (this.notedCache.size > 200) this.notedCache.delete(this.notedCache.keys().next().value!);
      return keys;
    }
  }
  private async notedAt(s: Repo, p: string, head: string): Promise<Set<string>> {
    const found = new Set<string>();
    const records = (
      await this.optional(s, [
        'log',
        '-z',
        '--follow',
        '--find-renames',
        '--name-status',
        '--no-ext-diff',
        '--no-textconv',
        '--no-notes',
        `--notes=${notesRef}`,
        '--format=%H%x00%N',
        '--max-count=50',
        head || 'HEAD',
        '--',
        literal(p),
      ])
    ).split('\0');
    let currentPath = p;
    for (let i = 0; i + 1 < records.length;) {
      const oid = records[i++],
        note = parseNote(records[i++]),
        at = currentPath;
      // Name-status fields are NUL-delimited too: consume path fields with
      // their status, so a filename shaped like a commit SHA stays a filename.
      while (i < records.length && !oidPattern.test(records[i])) {
        const status = records[i++].trim();
        if (!status) continue;
        const previous = records[i++];
        if (/^[RC]\d+$/.test(status)) {
          const next = records[i++];
          if (next === currentPath) currentPath = previous;
        }
      }
      if (!oidPattern.test(oid) || !note) continue;
      const entries = note.files
        .filter((f) => f.path === at)
        .flatMap((f) => f.entries)
        .filter((entry) => isHuman(entry.key));
      if (!entries.length) continue;
      const lines = ((await this.blob(s, `${oid}:${at}`)) ?? '').split('\n');
      for (const entry of entries)
        for (const n of rangeLines(entry.ranges, lines.length)) {
          const key = lineKey(lines[n - 1]);
          if (key) found.add(key);
        }
    }
    return found;
  }
  /**
   * Attaches the standard's note to a commit irori just made, naming as the
   * committer's (`h_`) the lines this device saw the person write or revise.
   * Nothing else is claimed: an agent's line and one that arrived by pull stay
   * unattested. A note another tool already attached keeps every entry it had,
   * with irori's after them, and the write is refused rather than forced when
   * the notes ref has moved in between.
   */
  private async attest(s: Repo, oid: string): Promise<string | undefined> {
    if (!this.authorship) return;
    const changed = (
      await this.git(s, [
        'diff-tree',
        '--root',
        '--no-commit-id',
        '-r',
        '--name-only',
        '-z',
        '--no-renames',
        '--diff-filter=AM',
        oid,
      ])
    )
      .split('\0')
      .filter(
        (p) =>
          p.endsWith('.md') &&
          !p.includes('\n') &&
          classify(s.space, s.prefix + p) === 'Knowledge_Base',
      );
    const identity = (await this.git(s, ['log', '-1', '--format=%cn <%ce>', oid])).trim(),
      key = humanId(identity),
      files: NoteFile[] = [];
    for (const p of changed) {
      const text = await this.blob(s, `${oid}:${p}`);
      if (text === undefined) continue;
      const view = await this.authorship.view({ scopeId: s.scopeId, path: s.prefix + p }, text);
      const lines = view.lines.flatMap((mine, index) => (mine ? [index + 1] : []));
      if (lines.length) files.push({ path: p, entries: [{ key, ranges: lineRanges(lines, ',') }] });
    }
    if (!files.length) return;
    const tip = await this.ref(s, notesRef),
      existing = await this.optional(s, ['notes', `--ref=${notesRef}`, 'show', oid]),
      humans = { [key]: { author: identity } };
    let note: Note = {
      files,
      metadata: { schema_version: schemaVersion, base_commit_sha: oid, prompts: {}, humans },
    };
    if (existing) {
      const theirs = parseNote(existing);
      if (!theirs)
        return t(
          '既存の作者情報ノート（refs/notes/ai）を読めませんでした。',
          'Could not read the existing authorship note (refs/notes/ai).',
        );
      for (const file of files) {
        const own = theirs.files.find((f) => f.path === file.path);
        // git-ai reads a file's entries last first, so the person's come last.
        if (own) own.entries = [...own.entries.filter((e) => e.key !== key), ...file.entries];
        else theirs.files.push(file);
      }
      const known = theirs.metadata.humans;
      theirs.metadata.humans = {
        ...(known && typeof known === 'object' && !Array.isArray(known) ? known : {}),
        ...humans,
      };
      theirs.metadata.prompts ??= {};
      note = theirs;
    }
    const content = formatNote(note),
      message = 'Authorship note from irori';
    try {
      // fast-import is how git-ai writes notes too, and it refuses to move the
      // ref unless the new tip contains the current one.
      await this.git(s, ['fast-import', '--quiet', '--done'], {
        input:
          `commit ${notesRef}\ncommitter irori <irori@local> ${Math.floor(Date.now() / 1000)} +0000\n` +
          `data ${Buffer.byteLength(message)}\n${message}\n` +
          (tip ? `from ${tip}\n` : '') +
          `N inline ${oid}\ndata ${Buffer.byteLength(content)}\n${content}\ndone\n`,
      });
    } catch {
      return t(
        '作者情報ノート（refs/notes/ai）を書き込めませんでした。',
        'Could not write the authorship note (refs/notes/ai).',
      );
    }
  }
  /**
   * Notes travel the way git-ai carries them: fetched into the tracking ref it
   * uses, then merged keeping this side's version of any note both changed, so
   * the two tools agree about a repository they share.
   */
  private async fetchNotes(
    s: Pick<Space, 'root'>,
    remoteName: string,
    signal?: AbortSignal,
  ): Promise<string | undefined> {
    const tracking = `refs/notes/ai-remote/${remoteName.replace(/[^\w-]/g, '_')}`;
    try {
      // Missing notes are normal; a transport failure is not. Discover the
      // exact ref first, since `fetch` reports both with the same exit code.
      const advertised = await this.git(s, ['ls-remote', '--refs', remoteName, notesRef], {
        network: true,
        signal,
      });
      if (!advertised.trim()) return;
      await this.git(
        s,
        ['fetch', '--no-tags', '--no-recurse-submodules', remoteName, `+${notesRef}:${tracking}`],
        { network: true, signal },
      );
    } catch {
      return t(
        'クローンは完了しましたが、作者情報ノート（refs/notes/ai）を受信できませんでした。',
        'Cloning finished, but the authorship note (refs/notes/ai) could not be received.',
      );
    }
    try {
      if (!(await this.ref(s, tracking))) return;
      if (!(await this.ref(s, notesRef))) {
        await this.git(s, ['update-ref', notesRef, tracking]);
        return;
      }
      await this.git(s, ['notes', `--ref=${notesRef}`, 'merge', '-s', 'ours', '--quiet', tracking]);
    } catch {
      return t(
        '受信した作者情報ノート（refs/notes/ai）を統合できませんでした。',
        'Could not merge the received authorship note (refs/notes/ai).',
      );
    }
  }
  private async gitDirectory(s: Repo) {
    // Git resolves linked worktrees and separate administrative directories.
    return (await this.git(s, ['rev-parse', '--absolute-git-dir'])).trimEnd();
  }
  private async gitFile(directory: string, name: string) {
    try {
      return await fs.readFile(path.join(directory, name));
    } catch (error) {
      if (isMissing(error)) return Buffer.alloc(0);
      throw error;
    }
  }
  /** The index's lock file, while there is one. */
  private async indexLock(directory: string) {
    try {
      return await fs.lstat(path.join(directory, 'index.lock'));
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }
  private async operation(directory: string): Promise<GitStatus['operation']> {
    for (const name of [
      'rebase-merge',
      'rebase-apply',
      'CHERRY_PICK_HEAD',
      'REVERT_HEAD',
      'sequencer',
    ]) {
      try {
        await fs.access(path.join(directory, name));
        return 'other';
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }
    return (await this.gitFile(directory, 'MERGE_HEAD')).length ? 'merge' : 'none';
  }
  private async remote(s: Repo, branch?: string): Promise<{ value?: GitRemote; identity: string }> {
    if (!branch) return { identity: '' };
    const configured = await this.config(s, `branch.${branch}.remote`);
    const name = configured || 'origin';
    if (!/^[\w.][\w.-]*$/.test(name) || name === '.' || name === '..') return { identity: '' };
    if (!(await this.config(s, `remote.${name}.url`))) return { identity: '' };
    const url = await this.optional(s, ['remote', 'get-url', name]);
    if (!url) return { identity: '' };
    const pushes = (await this.git(s, ['remote', 'get-url', '--push', '--all', name]))
      .trimEnd()
      .split('\n');
    const mergeRef = await this.config(s, `branch.${branch}.merge`);
    const remoteBranch = mergeRef.startsWith('refs/heads/') ? mergeRef.slice(11) : branch;
    let tracking = await this.optional(s, ['rev-parse', '--symbolic-full-name', '@{upstream}']);
    const fallback = `refs/remotes/${name}/${remoteBranch}`;
    if (!tracking && (await this.optional(s, ['rev-parse', '--verify', fallback])))
      tracking = fallback;
    const repository = pushes.length === 1 ? githubRepository(pushes[0]) : undefined;
    const value = {
      name,
      label:
        repository ??
        (pushes.length > 1
          ? t(`${name}（複数の送信先）`, `${name} (multiple push destinations)`)
          : name),
      fetchLabel: githubRepository(url) ?? name,
      repository,
      branch: remoteBranch,
      tracking: tracking || undefined,
    };
    return { value, identity: JSON.stringify([value, url, pushes]) };
  }
  async status(id: GitTarget): Promise<GitStatus> {
    const root = this.files.get(gitScope(id)).root;
    const key = JSON.stringify([root, gitRepository(id)]);
    const pending = this.statuses.get(key);
    if (pending) {
      // Each pass coalesces its arrivals into one queued follow-up. An edit
      // arriving during a follow-up still needs a subsequent fresh snapshot.
      if (pending.started) pending.followup = true;
      return pending.result;
    }
    const state = { result: undefined! as Promise<GitStatus>, started: false, followup: false };
    const next = (async () => {
      await Promise.resolve();
      for (;;) {
        state.followup = false;
        const revision = this.revisions.get(root);
        if (this.queues.has(root)) this.mutationRefreshes.set(key, { root, target: id });
        state.started = true;
        const repeat = () => {
          const mutating = this.queues.has(root);
          // Keep reads responsive during network writes. Their completion queues
          // one refresh after the last mutation; mutation results use snapshot directly.
          if (mutating) this.mutationRefreshes.set(key, { root, target: id });
          return state.followup || (!mutating && revision !== this.revisions.get(root));
        };
        try {
          const result = await this.readStatus(id);
          if (!repeat()) return result;
        } catch (error) {
          if (!repeat()) throw error;
        }
      }
    })().finally(() => this.statuses.delete(key));
    state.result = next;
    this.statuses.set(key, state);
    return next;
  }
  private async readStatus(id: GitTarget): Promise<GitStatus> {
    let s: Repo;
    try {
      s = await this.repo(id);
    } catch (error) {
      if (error instanceof GitMissingError)
        return {
          available: false,
          missing: true,
          detail: error.message,
          changes: [],
          operation: 'none',
          version: '',
        };
      return {
        available: false,
        initializable: typeof id === 'string' && (await this.initializable(id, error)),
        detail:
          error instanceof GitError
            ? t('Git リポジトリを確認できません。', 'Could not find a Git repository.')
            : (error as Error).message,
        changes: [],
        operation: 'none',
        version: '',
      };
    }
    // Do not run the generic onboarding inspection here: its unscoped status would scan contents.
    return this.snapshot(s);
  }
  /** An ordinary folder: Git finds no repository at or above it, and no `.git` entry is there. */
  private async initializable(id: string, error: unknown) {
    if (!(error instanceof GitError) || !/not a git repository/i.test(error.diagnostic))
      return false;
    try {
      await fs.lstat(path.join(this.files.get(id).root, '.git'));
      return false;
    } catch (missing) {
      return isMissing(missing);
    }
  }
  private async snapshot(s: Repo): Promise<GitStatus> {
    const directory = await this.gitDirectory(s);
    const [head, branch, index, op, mergeHead, lock] = await Promise.all([
      this.optional(s, ['rev-parse', '--verify', 'HEAD']),
      this.optional(s, ['symbolic-ref', '--short', 'HEAD']),
      this.gitFile(directory, 'index'),
      this.operation(directory),
      this.gitFile(directory, 'MERGE_HEAD'),
      this.indexLock(directory),
    ]);
    const [raw, stagedRaw, remote] = await Promise.all([
      this.git(s, [
        'status',
        '--porcelain=v1',
        '-z',
        '--no-renames',
        '--untracked-files=all',
        // A submodule's own edits are its repository's; here only the commit it is on shows.
        '--ignore-submodules=dirty',
        '--',
        '.',
        ...this.exclusions(s),
      ]),
      this.git(s, ['diff', '--cached', '--name-status', '-z', ...diffOptions]),
      this.remote(s, branch || undefined),
    ]);
    const submodules = await this.submodulePaths(s);
    const changes: GitChange[] = raw
      .split('\0')
      .filter(Boolean)
      .map((row) => ({
        path: row.slice(3),
        index: row[0],
        worktree: row[1],
        conflict: conflictCodes.has(row.slice(0, 2)),
      }));
    const staged = stagedRaw.split('\0');
    const paths = new Set(changes.map((change) => change.path));
    for (let i = 0; i + 1 < staged.length; i += 2)
      if (!paths.has(staged[i + 1]))
        changes.push({
          path: staged[i + 1],
          index: staged[i],
          worktree: ' ',
          conflict: staged[i] === 'U',
        });
    // Past the limit, conflicts and staged files come first, so a merge and a commit can
    // still be reviewed, and the rest are counted rather than listed (#915).
    const rank = (c: GitChange) => (c.conflict ? 0 : [' ', '?'].includes(c.index) ? 2 : 1);
    const listed =
      changes.length > listedChanges
        ? [...changes].sort((a, b) => rank(a) - rank(b)).slice(0, listedChanges)
        : changes;
    for (const change of listed) {
      try {
        await this.safePath(s, change.path, submodules);
      } catch (error) {
        if (op !== 'merge' || !(await this.mergedRecord(s, change.path)))
          change.blocked = (error as Error).message;
      }
    }
    let ahead: number | undefined, behind: number | undefined;
    const trackingOid = remote.value?.tracking
      ? await this.optional(s, ['rev-parse', '--verify', remote.value.tracking])
      : '';
    if (head && trackingOid) {
      const counts = (
        await this.git(s, ['rev-list', '--left-right', '--count', `${head}...${trackingOid}`])
      )
        .trim()
        .split(/\s+/)
        .map(Number);
      [ahead, behind] = counts;
    }
    if (
      head !== (await this.optional(s, ['rev-parse', '--verify', 'HEAD'])) ||
      // Resolve again so a replaced .git pointer cannot hide an index change.
      hash(index) !== hash(await this.gitFile(await this.gitDirectory(s), 'index'))
    )
      throw stale();
    return {
      available: true,
      branch: branch || undefined,
      head: head || undefined,
      remote: remote.value,
      ahead,
      behind,
      operation: op,
      changes: listed,
      ...(changes.length > listed.length && { omitted: changes.length - listed.length }),
      version: hash(
        JSON.stringify([
          head,
          branch,
          hash(index),
          raw,
          stagedRaw,
          op,
          mergeHead.toString(),
          remote.identity,
          trackingOid,
        ]),
      ),
      fetchedAt: this.fetched.get(s.root),
      ...(lock && { lock: lock.mtime.toISOString() }),
    };
  }
  private async checked(s: Repo, version: string) {
    const status = await this.snapshot(s);
    if (status.version !== version) throw stale();
    return status;
  }
  private async working(s: Repo, p: string): Promise<Buffer | undefined> {
    const submodules = await this.submodulePaths(s);
    const merged = !submodules.has(p) && (await this.mergedRecord(s, p));
    if (!merged) await this.safePath(s, p, submodules);
    if (merged || submodules.has(p)) {
      // A submodule is on a commit, which is what the vault records of it.
      const root = path.join(s.root, p);
      if (!(await this.initialized(root))) return;
      return Buffer.from(await this.optional({ root }, ['rev-parse', '--verify', 'HEAD']));
    }
    try {
      const filename = path.join(s.root, p);
      if ((await fs.stat(filename)).size > textFileByteLimit)
        throw Error(
          t(
            'このファイルは 2 MiB の差分・編集上限を超えています。',
            'This file exceeds the 2 MiB diff and edit limit.',
          ),
        );
      return await fs.readFile(filename);
    } catch (error) {
      if (isMissing(error)) return;
      throw error;
    }
  }
  private text(bytes: Buffer) {
    const text = utf8Text(bytes);
    if (text === undefined) throw Error(t('バイナリファイルです。', 'This is a binary file.'));
    return text;
  }
  async diff(id: GitTarget, p: string, staged: boolean): Promise<GitDiff> {
    const s = await this.repo(id),
      state = await this.snapshot(s);
    const change = state.changes.find((c) => c.path === p);
    if (!change) throw stale();
    if (change.blocked) return { path: p, patch: change.blocked, version: state.version };
    const bytes = await this.working(s, p);
    let patch: string;
    if (change.index === '?' && !staged) {
      try {
        patch =
          t(`新規ファイル: ${p}\n`, `New file: ${p}\n`) +
          this.text(bytes ?? Buffer.alloc(0))
            .split('\n')
            .map((line) => '+' + line)
            .join('\n');
      } catch {
        patch = t(
          '新規のバイナリファイルです。内容のテキスト表示はできません。',
          'This is a new binary file. Its contents cannot be shown as text.',
        );
      }
    } else
      patch = await this.git(s, [
        'diff',
        ...diffOptions,
        // A submodule's change reads as the commits it moved over.
        '--submodule=log',
        ...(staged ? ['--cached'] : []),
        '--',
        literal(p),
      ]);
    const after = await this.working(s, p);
    if (
      hash(bytes ?? '') !== hash(after ?? '') ||
      (await this.snapshot(s)).version !== state.version
    )
      throw stale();
    return {
      path: p,
      patch: patch || t('この側に差分はありません。', 'There is no difference on this side.'),
      version: hash(state.version + '\0' + (bytes ? hash(bytes) : 'missing')),
    };
  }
  async stage(id: GitTarget, p: string, stage: boolean, version: string) {
    return this.mutate(id, async (s) => {
      const state = await this.snapshot(s),
        change = state.changes.find((c) => c.path === p);
      if (!change || change.conflict || state.operation === 'other')
        throw Error(
          t(
            '競合が未解決か、他の Git 操作が進行中です。',
            'There is an unresolved conflict, or another Git operation is in progress.',
          ),
        );
      if ((await this.diff(id, p, !stage)).version !== version) throw stale();
      this.validateName(p);
      if (stage) {
        if (change.blocked) throw Error(change.blocked);
        await this.safePath(s, p, await this.submodulePaths(s));
        await this.git(s, ['add', '-A', '--', literal(p)]);
      } else if (state.head)
        await this.git(s, ['restore', '--staged', '--source=HEAD', '--', literal(p)]);
      else await this.git(s, ['rm', '--cached', '--force', '--ignore-unmatch', '--', literal(p)]);
      return this.snapshot(s);
    });
  }
  async stageMany(id: GitTarget, paths: string[], stage: boolean, version: string) {
    return this.mutate(id, async (s) => {
      const state = await this.checked(s, version);
      if (!paths.length || paths.length > listedChanges || state.operation === 'other')
        throw stale();
      const selected = [...new Set(paths)];
      const submodules = await this.submodulePaths(s);
      for (const p of selected) {
        this.validateName(p);
        const change = state.changes.find((c) => c.path === p);
        if (!change || change.conflict) throw stale();
        if (stage) {
          if (change.blocked) throw Error(change.blocked);
          await this.safePath(s, p, submodules);
        }
      }
      // One native index transaction, with NUL pathspecs for long/Japanese/option-like names.
      await this.checked(s, version);
      const command = stage
        ? ['add', '-A']
        : state.head
          ? ['restore', '--staged', '--source=HEAD']
          : ['rm', '--cached', '--force', '--ignore-unmatch'];
      await this.git(s, [...command, '--pathspec-from-file=-', '--pathspec-file-nul'], {
        input: selected.map(literal).join('\0') + '\0',
      });
      return this.snapshot(s);
    });
  }
  /**
   * Gives up what is not staged of one file (ADR 107): whatever is in the file goes to
   * `trash`, and then a file the index has comes back from it. It waits for the vault's runs,
   * which may be writing it.
   */
  async discard(
    id: GitTarget,
    p: string,
    version: string,
    trash: (filename: string) => Promise<void>,
  ) {
    return this.mutateFiles(true, id, async (s) => {
      const state = await this.checked(s, version);
      const change = state.changes.find((c) => c.path === p);
      const submodules = await this.submodulePaths(s);
      if (
        !change ||
        change.conflict ||
        change.blocked ||
        // Changed, deleted, new, or only marked to be added.
        !'MTDA?'.includes(change.worktree) ||
        state.operation === 'other' ||
        // A submodule and a repository inside this one are not one file's changes.
        submodules.has(p) ||
        p.endsWith('/')
      )
        throw stale();
      this.validateName(p);
      await this.safePath(s, p, submodules);
      const filename = path.join(s.root, p);
      // Words typed into the note and not in its file would be lost with it, or come back.
      const draft = await this.files.readDraft({ scopeId: gitScope(id), path: s.prefix + p });
      if (draft && unsavedDraft(draft, await fs.readFile(filename, 'utf8').catch(() => '')))
        throw Error(t('保存していない内容があります。', 'It has unsaved changes.'));
      // The checked version does not cover the file's words, which another program may have
      // just written, so nothing is written over: it goes to the trash first, or nothing does.
      const trashed = await fs.lstat(filename).then(
        () => true,
        (error) => {
          if (!isMissing(error)) throw error;
          return false;
        },
      );
      if (trashed) await trash(filename);
      // `git add -N` left an entry without content: it goes too.
      if (change.worktree === 'A')
        await this.git(s, ['rm', '--cached', '--force', '--quiet', '--', literal(p)]);
      else if (change.worktree !== '?')
        try {
          await this.git(s, ['restore', '--worktree', '--', literal(p)]);
        } catch (error) {
          if (!trashed) throw error;
          const reason = error instanceof Error ? error.message : String(error);
          throw Error(
            t(
              `ファイルを戻せませんでした。内容はゴミ箱にあります。${reason}`,
              `The file could not be restored. What it held is in the trash. ${reason}`,
            ),
          );
        }
      return this.snapshot(s);
    });
  }
  async commit(id: GitTarget, message: string, version: string) {
    return this.mutate(id, async (s) => {
      const state = await this.checked(s, version);
      if (!message.trim() || message.length > 10000 || message.includes('\0'))
        throw Error(t('commit メッセージを入力してください。', 'Enter a commit message.'));
      if (!state.branch || state.operation === 'other' || state.changes.some((c) => c.conflict))
        throw Error(
          t(
            'ブランチがないか、未解決の競合があります。',
            'There is no branch, or there is an unresolved conflict.',
          ),
        );
      const staged = state.changes.filter((c) => ![' ', '?'].includes(c.index));
      if (!staged.length && state.operation !== 'merge')
        throw Error(t('commit 対象を選択してください。', 'Select what to commit.'));
      for (const c of staged) if (c.blocked) throw Error(`${c.path}: ${c.blocked}`);
      if (state.omitted) await this.checkStaged(s);
      await this.git(s, ['commit', '--file=-'], { input: message.trim() + '\n' });
      // The commit stands whatever happens to its note.
      const notice = await this.attest(s, await this.ref(s, 'HEAD')).catch(() =>
        t(
          '作者情報ノート（refs/notes/ai）を書き込めませんでした。',
          'Could not write the authorship note (refs/notes/ai).',
        ),
      );
      const status = await this.snapshot(s);
      return notice ? { ...status, notice } : status;
    });
  }
  /** Every staged path passes a listed change's checks, when the status could not list them all. */
  private async checkStaged(s: Repo) {
    const names = (await this.git(s, ['diff', '--cached', '--name-only', '-z', ...diffOptions]))
      .split('\0')
      .filter(Boolean);
    const submodules = await this.submodulePaths(s);
    for (const p of names)
      try {
        await this.safePath(s, p, submodules);
      } catch (error) {
        if (!(await this.mergedRecord(s, p))) throw Error(`${p}: ${(error as Error).message}`);
      }
  }
  async history(id: GitTarget, offset = 0): Promise<GitHistory> {
    if (!Number.isInteger(offset) || offset < 0 || offset > 10000)
      throw Error(t('履歴の範囲が不正です。', 'The history range is invalid.'));
    const s = await this.repo(id);
    if (!(await this.optional(s, ['rev-parse', '--verify', 'HEAD'])))
      return { commits: [], more: false };
    const fields = (
      await this.git(s, [
        'log',
        '-z',
        '--no-show-signature',
        '--format=%H%x00%an%x00%aI%x00%s',
        `--skip=${offset}`,
        '--max-count=31',
        'HEAD',
        '--',
      ])
    ).split('\0');
    const commits = [];
    for (let i = 0; i + 3 < fields.length; i += 4)
      commits.push({
        oid: fields[i],
        author: fields[i + 1],
        date: fields[i + 2],
        subject: fields[i + 3],
      });
    return { commits: commits.slice(0, 30), more: commits.length > 30 };
  }
  async commitDiff(id: GitTarget, oid: string) {
    if (!oidPattern.test(oid))
      throw Error(t('履歴の ID が不正です。', 'The history ID is invalid.'));
    const s = await this.repo(id);
    await this.git(s, ['merge-base', '--is-ancestor', oid, 'HEAD']);
    return this.git(s, [
      'show',
      '--format=fuller',
      '--no-show-signature',
      '--first-parent',
      // A commit with nothing in these paths still says who made it, when and why.
      '--sparse',
      ...diffOptions,
      oid,
      '--',
      '.',
      ...this.exclusions(s),
    ]);
  }
  private requireRemote(state: GitStatus) {
    if (!state.remote || !state.branch || !state.head)
      throw Error(
        t(
          'ブランチ・リモート・最初の commit のいずれかがありません。',
          'Missing a branch, remote, or first commit.',
        ),
      );
    return state.remote;
  }
  /** The submodules whose commit differs between two commits of a vault, by path, with both. */
  private async movedSubmodules(s: Repo, from: string, to: string) {
    const moved = new Map<string, { was: string; oid: string }>();
    for (const { path: p, now, was, oid } of await this.submoduleChanges(s, from, to))
      if (now) moved.set(p, { was, oid });
    return moved;
  }
  /** Each path that is a submodule in either of two commits and differs between them. */
  private async submoduleChanges(s: Repo, from: string, to: string) {
    const raw = (
      await this.git(s, ['diff', '--raw', '-z', '--no-renames', '--no-abbrev', from, to, '--'])
    ).split('\0');
    const changes: { path: string; before: boolean; now: boolean; was: string; oid: string }[] = [];
    for (let i = 0; i + 1 < raw.length; i += 2) {
      // `:old-mode new-mode old-oid new-oid status`
      const [old, mode, was, oid] = raw[i].split(' ');
      const before = old === ':160000';
      const now = mode === '160000';
      if (before || now) changes.push({ path: raw[i + 1], before, now, was, oid });
    }
    return changes;
  }
  /** The other registered vaults inside this repository's folder, by their paths in it. */
  private vaultsInside(s: Repo) {
    return new Set(
      this.files
        .list()
        .filter((other) => other.scopeId !== s.scopeId && within(s.root, other.root))
        .map((other) => this.inVault(s, other.root)),
    );
  }
  /**
   * The registered vaults inside this repository's folder that irori could not open, by their
   * paths in it: `files.list` does not have them. One whose folder is gone or empty has
   * nothing to keep.
   */
  private async closedInside(s: Repo) {
    const found = new Set<string>();
    for (const { root } of this.files.unavailable()) {
      if (!within(s.root, root)) continue;
      const kept = await ifPresent(fs.readdir(root)).then(
        (names) => !!names?.length,
        () => true,
      );
      if (kept) found.add(this.inVault(s, root));
    }
    return found;
  }
  /** The commit a commit's tree records for the submodule at this path, or ''. */
  private async recordedAt(s: Repo, commit: string, p: string) {
    const [mode, , oid] = (
      await this.optional(s, ['--literal-pathspecs', 'ls-tree', '-z', commit, '--', p])
    ).split(/[ \t]/);
    return mode === '160000' ? oid : '';
  }
  /**
   * The submodules that are registered vaults of their own and of which `to` records another
   * commit than `from`. That record is this repository's; the vault's folder is not, and it
   * moves by its own Pull (ADR 088 D8). One that `to` has another repository for is left out,
   * and one that a merge into `head` could not settle, which would stay a conflict.
   */
  private async innerRecords(s: Repo, from: string, to: string, head: string) {
    const vaults = this.vaultsInside(s);
    const found = new Set<string>();
    if (!vaults.size) return found;
    const changes = (await this.submoduleChanges(s, from, to)).filter(
      (change) => change.before && change.now && vaults.has(change.path),
    );
    if (!changes.length) return found;
    const [here, there] = [await this.declaredAt(s, from), await this.declaredAt(s, to)];
    for (const { path: p, was, oid } of changes) {
      const sub = { root: path.join(s.root, p) };
      if (!(await this.initialized(sub.root))) continue;
      const [before, after] = [here.get(p), there.get(p)];
      if (
        before?.url !== after?.url &&
        (before?.name !== after?.name || !(await this.ref(sub, `${oid}^{commit}`)))
      )
        continue;
      const ours = head === from ? was : await this.recordedAt(s, head, p);
      const settled =
        ours === was ||
        ours === oid ||
        (!!ours &&
          (await this.follows(sub, was, ours)) &&
          (await this.follows(sub, was, oid)) &&
          ((await this.follows(sub, ours, oid)) || (await this.follows(sub, oid, ours))));
      if (settled) found.add(p);
    }
    return found;
  }
  /** Whether a repository has both commits and the second comes after the first, or is it. */
  private follows(sub: Pick<Space, 'root'>, first: string, second: string) {
    return this.git(sub, ['merge-base', '--is-ancestor', first, second]).then(
      () => true,
      () => false,
    );
  }
  /** Whether what is staged here is the commit the merge under way records for an inner vault. */
  private async mergedRecord(s: Repo, p: string) {
    if (!this.vaultsInside(s).has(p)) return false;
    const [mode, oid] = (
      await this.optional(s, ['ls-files', '--stage', '-z', '--', literal(p)])
    ).split(' ');
    return mode === '160000' && oid === (await this.recordedAt(s, 'MERGE_HEAD', p));
  }
  /**
   * The submodules of `from` that `to` does not have at their places: gone, elsewhere, or
   * another repository there. One that only has another name, or another URL of a repository
   * that gives the recorded commit, is the same.
   */
  private async leaving(s: Repo, from: string, to: string): Promise<LeavingSubmodule[]> {
    const changes = (await this.submoduleChanges(s, from, to)).filter((change) => change.before);
    if (!changes.length) return [];
    const [here, there] = [await this.declaredAt(s, from), await this.declaredAt(s, to)];
    const vaults = this.vaultsInside(s);
    const leaving: LeavingSubmodule[] = [];
    for (const { path: p, now, was, oid } of changes) {
      // `checkPaths` says whether the record of a registered vault may change.
      if (now && vaults.has(p)) continue;
      const before = here.get(p) ?? { name: p, url: '' };
      if (now) {
        const after = there.get(p) ?? { name: p, url: '' };
        if (after.url === before.url) continue;
        const root = path.join(s.root, p);
        if (
          after.name === before.name &&
          (!(await this.initialized(root)) ||
            // A remote that cannot be asked says nothing: `follow` names the submodule then.
            (await this.obtain({ root }, oid).catch(() => true)))
        )
          continue;
      }
      leaving.push({ ...before, path: p, commit: was });
    }
    return leaving;
  }
  /** The names and URLs a commit's `.gitmodules` gives its submodules, by path. */
  private async declaredAt(s: Repo, commit: string) {
    const entries = new Map(
      (
        await this.optional(s, [
          ...['config', '--blob', `${commit}:.gitmodules`, '-z'],
          ...['--get-regexp', '^submodule\\..*\\.(path|url)$'],
        ])
      )
        .split('\0')
        .filter(Boolean)
        .map((entry) => {
          const end = entry.indexOf('\n');
          return [entry.slice(0, end), entry.slice(end + 1)] as const;
        }),
    );
    const found = new Map<string, { name: string; url: string }>();
    for (const [key, value] of entries) {
      if (!key.endsWith('.path')) continue;
      const name = key.slice('submodule.'.length, -'.path'.length);
      found.set(value.replace(/\/+$/, ''), {
        name,
        url: entries.get(`submodule.${name}.url`) ?? '',
      });
    }
    return found;
  }
  /**
   * Brings another tree into the vault with `run`. The submodules `leaving` are set aside
   * first, or nothing happens; afterwards, whether `run` was done or failed, each submodule of
   * the tree that stands is put back where that tree has it. Returns the ones put back, which
   * could not be, and those of `leaving` that the tree does not have.
   */
  private async exchange(
    s: Repo,
    leaving: LeavingSubmodule[],
    refusal: keyof typeof refusals,
    run: () => Promise<unknown>,
    only?: string,
  ) {
    const away = await this.movable(s, leaving, refusal);
    const directory = await this.gitDirectory(s);
    const moves = away.length || (!s.prefix && (await setAsides(directory)).length);
    const takeUp = moves ? await this.letGo?.(s.space.scopeId) : undefined;
    try {
      const settle = () =>
        this.bringBack(s, only).catch(async () => {
          const held = await this.asideOf(s, away);
          return {
            back: new Map<string, { was: string; oid: string }>(),
            stuck: held.map((m) => this.notBack(s, m.path, m.folder)).join(' '),
            named: held.map((m) => m.folder),
          };
        });
      for (const submodule of away)
        try {
          await setAside(s.root, directory, submodule);
        } catch (error) {
          const { stuck } = await settle();
          throw Error(
            [this.immovable(s, submodule.path, refusal, error), stuck].filter(Boolean).join('\n'),
          );
        }
      try {
        await run();
      } catch (error) {
        const { stuck } = await settle();
        if (!stuck) throw error;
        const [advice, ...detail] = (error as Error).message.split('\n\n');
        throw Error([`${advice}\n${stuck}`, ...detail].join('\n\n'));
      }
      const { back, stuck, named } = await settle();
      const aside = (await this.asideOf(s, away)).filter((m) => !named.includes(m.folder));
      return { back, stuck, aside };
    } finally {
      takeUp?.();
    }
  }
  /** Those of `submodules` whose folders are set aside now, with their places. */
  private async asideOf(s: Repo, submodules: LeavingSubmodule[]) {
    if (!submodules.length) return [];
    const names = new Set(submodules.map((m) => m.name));
    return (await setAsides(await this.gitDirectory(s))).filter((m) => names.has(m.name));
  }
  private inVault(s: Repo, folder: string) {
    return path.relative(s.root, folder).replaceAll('\\', '/');
  }
  private notBack(s: Repo, p: string, folder: string) {
    return t(
      `submodule ${p} のフォルダは元の場所に戻せず、${this.inVault(s, folder)} にあります。${p} を空けてから「取得」を選ぶと戻ります。`,
      `The folder of the submodule ${p} could not be put back and is at ${this.inVault(s, folder)}. Clear ${p}, then choose Fetch to put it back.`,
    );
  }
  /**
   * Those of `leaving` with files here, all of which can be set aside without hiding work Git
   * does not have. Otherwise nothing is moved and the error names the submodule.
   */
  private async movable(s: Repo, leaving: LeavingSubmodule[], refusal: keyof typeof refusals) {
    const away: LeavingSubmodule[] = [];
    for (const submodule of leaving) {
      const p = submodule.path;
      const root = path.join(s.root, p);
      // One whose files are not here leaves with the branch, as Git does it.
      if (!(await ifPresent(fs.readdir(root)))?.length) continue;
      const unsaved =
        !(await this.initialized(root)) ||
        (await this.git({ root }, [
          ...['status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'],
        ]));
      if (unsaved)
        throw Error(
          t(
            `submodule ${p} に commit していない変更か、Git が記録していないファイルがあるため、${refusals[refusal]()}`,
            `The submodule ${p} has uncommitted changes or files Git does not track, so ${refusals[refusal]()}`,
          ),
        );
      if (
        this.files
          .list()
          .some((other) => other.scopeId !== s.scopeId && within(root, other.root)) ||
        [...(await this.closedInside(s))].some((at) => within(root, path.join(s.root, at))) ||
        s.space.contents.some((folder) => within(root, path.join(s.root, folder)))
      )
        throw Error(
          t(
            `submodule ${p} の中に登録済みの vault か、この vault の Contents フォルダがあるため、${refusals[refusal]()}`,
            `The submodule ${p} holds a registered vault or a Contents folder of this vault, so ${refusals[refusal]()}`,
          ),
        );
      away.push(submodule);
    }
    // Only the vault's own `.git` keeps a folder for as long as the vault: a linked worktree's goes with it.
    const own = path.join(s.root, '.git');
    if (
      away.length &&
      (!(await fs.lstat(own)).isDirectory() ||
        (await fs.realpath(await this.gitDirectory(s))) !== own)
    )
      throw Error(this.immovable(s, away[0].path, refusal, { code: 'EXDEV' }));
    return away;
  }
  /** Why a submodule's folder was not set aside. */
  private immovable(s: Repo, p: string, refusal: keyof typeof refusals, error: unknown) {
    if (error instanceof PlaceTaken)
      return t(
        `submodule ${p} の前のフォルダが ${this.inVault(s, error.folder)} に残っているため、${refusals[refusal]()}`,
        `An earlier folder of the submodule ${p} is still at ${this.inVault(s, error.folder)}, so ${refusals[refusal]()}`,
      );
    if ((error as NodeJS.ErrnoException).code === 'EXDEV')
      return t(
        `vault の .git が vault のフォルダと別の場所にあり、submodule ${p} のフォルダを移せないため、${refusals[refusal]()}`,
        `The vault's .git is kept apart from its folder and the submodule ${p} cannot be moved there, so ${refusals[refusal]()}`,
      );
    return t(
      `submodule ${p} のフォルダを動かせないため、${refusals[refusal]()}中のファイルを使っているアプリがあれば閉じてください。`,
      `The folder of the submodule ${p} could not be moved, so ${refusals[refusal]()} Close any app that is using its files.`,
    );
  }
  /**
   * Puts the folders set aside back where the vault's index has their submodules, those not
   * here yet; with `only`, at that path alone. A folder of another repository stays aside.
   */
  private async bringBack(s: Repo, only?: string) {
    const back = new Map<string, { was: string; oid: string }>();
    const waiting = s.prefix ? [] : await setAsides(await this.gitDirectory(s));
    if (!waiting.length) return { back, stuck: '', named: [] };
    const declared = new Map((await this.declared(s)).map((m) => [m.path, m]));
    const places = new Set(declared.keys());
    for (const { path: p } of waiting)
      try {
        this.boundary(s, p);
        places.add(p);
      } catch {
        /* not a place in this vault now */
      }
    const links = new Map<string, string>();
    for (const row of (
      await this.git(s, ['ls-files', '--stage', '-z', '--', ...[...places].map(literal)])
    ).split('\0')) {
      const [mode, oid] = row.split(' ');
      if (mode === '160000') links.set(row.slice(row.indexOf('\t') + 1), oid);
    }
    const stuck: string[] = [];
    const named: string[] = [];
    for (const [p, oid] of links) {
      if (only && p !== only) continue;
      const m = declared.get(p);
      const aside =
        waiting.find((held) => held.name === (m?.name ?? p)) ??
        waiting.find((held) => held.path === p && (!m || held.url === m.url));
      const root = path.join(s.root, p);
      if (!aside || (await this.initialized(root))) continue;
      const was = path.join(s.root, aside.path);
      try {
        if (m && m.url !== aside.url && !(await this.holds(s, aside.folder, was, oid))) continue;
        await this.safePath(s, p, new Set([p]));
        await putBack(s.root, aside, p);
      } catch {
        stuck.push(this.notBack(s, p, aside.folder));
        named.push(aside.folder);
        continue;
      }
      waiting.splice(waiting.indexOf(aside), 1);
      if (root !== was)
        try {
          await relink((args) => this.git(s, args), was, root);
        } catch {
          stuck.push(
            t(
              `submodule ${p} のフォルダは戻しましたが、その Git リポジトリ（.git/modules の中）とつなげませんでした。`,
              `The folder of the submodule ${p} is back, but could not be joined to its Git repository in .git/modules.`,
            ),
          );
          continue;
        }
      back.set(p, { was: aside.commit, oid });
    }
    return { back, stuck: stuck.join(' '), named };
  }
  /** Whether the repository of a folder set aside, which stood at `was`, has the commit. */
  private async holds(s: Repo, folder: string, was: string, oid: string) {
    return !!(await this.optional(s, [
      `--git-dir=${await repositoryOf(folder, was)}`,
      // Its own setting names the folder that is away.
      `--work-tree=${s.root}`,
      ...['rev-parse', '--verify', '-q', `${oid}^{commit}`],
    ]));
  }
  /** Whether a submodule has the commit, after asking its remote when it is not here. */
  private async obtain(sub: Pick<Space, 'root'>, oid: string) {
    if (await this.ref(sub, `${oid}^{commit}`)) return true;
    const branch = await this.optional(sub, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
    const remote =
      (await this.optional(sub, ['config', '--get', `branch.${branch}.remote`])) || 'origin';
    if (!/^[\w.][\w.-]*$/.test(remote) || remote === '.' || remote === '..') throw Error('remote');
    await this.git(sub, ['fetch', '--no-tags', '--no-recurse-submodules', '--', remote], {
      network: true,
    });
    return !!(await this.ref(sub, `${oid}^{commit}`));
  }
  private async checkIncoming(s: Repo, head: string, target: string) {
    const base = (await this.git(s, ['merge-base', head, target])).trim();
    const declaration = await this.checkPaths(s, base, target, 'sync', head);
    if (declaration) await this.checkIncomingDeclaration(s, base, head, target);
    await keepUntracked((args, options) => this.git(s, args, options), s.root, {
      base,
      head,
      target,
    });
    return declaration;
  }
  /**
   * Checks each path that differs between two commits as one Git may write here,
   * and says whether the vault's `.irori/scope.json` is among them. `head` is the commit
   * that the difference comes into.
   */
  private async checkPaths(
    s: Repo,
    from: string,
    to: string,
    refusal: keyof typeof refusals,
    head = from,
  ) {
    const names = (await this.git(s, ['diff', '--name-only', '-z', '--no-renames', from, to, '--']))
      .split('\0')
      .filter(Boolean);
    const here = await this.submodulePaths(s);
    const changes = await this.submoduleChanges(s, from, to);
    // A submodule the other side records is named as a whole, like one already here.
    const gitlinks = new Set([...here, ...changes.filter((c) => c.now).map((c) => c.path)]);
    const submodules = new Set([...here, ...changes.map((c) => c.path)]);
    const inner = await this.innerRecords(s, from, to, head);
    const open = [...this.vaultsInside(s)].filter((at) => submodules.has(at));
    const closed = [...(await this.closedInside(s))];
    let declaration = false;
    for (const p of names) {
      if (inner.has(p)) continue;
      const holds = (at: string) => p === at || p.startsWith(at + '/');
      const own = open.find(holds);
      if (own)
        throw Error(
          t(
            `submodule ${s.prefix + own} は登録済みの vault でもあるため、${refusals[refusal]()}`,
            `The submodule ${s.prefix + own} is also a registered vault, so ${refusals[refusal]()}`,
          ),
        );
      const shut = closed.find(holds);
      if (shut)
        throw Error(
          t(
            `${s.prefix + shut} にある登録済みの vault を開けないため、${refusals[refusal]()}`,
            `The registered vault at ${s.prefix + shut} cannot be opened, so ${refusals[refusal]()}`,
          ),
        );
      await this.safePath(s, p, gitlinks);
      if (!s.prefix && p === '.irori/scope.json') declaration = true;
    }
    return declaration;
  }
  /**
   * The `.irori/scope.json` of a branch switched to replaces the vault's: it must
   * be there, keep the vault's identity and pass the checks a pulled one does.
   */
  private async checkSwitchedDeclaration(s: Repo, target: string) {
    const theirs = await this.optional(s, [
      'rev-parse',
      '--verify',
      '--quiet',
      `${target}:.irori/scope.json`,
    ]);
    const refused = () =>
      Error(
        t(
          'このブランチには、この vault の定義（.irori/scope.json）がないため切り替えられません。',
          "This branch does not hold this vault's definition (.irori/scope.json), so it was not switched to.",
        ),
      );
    if (!oidPattern.test(theirs)) throw refused();
    if (Number(await this.git(s, ['cat-file', '-s', theirs])) > 64 * 1024) throw refused();
    const text = await this.git(s, ['cat-file', 'blob', theirs]);
    if (await this.files.incomingDeclarationProblem(s.space.scopeId, text)) throw refused();
  }
  /** The remote a branch is fetched from to switch to it: the current branch's, else `origin`. */
  private async switchRemote(s: Repo, branch?: string) {
    const name = (branch && (await this.config(s, `branch.${branch}.remote`))) || 'origin';
    if (!/^[\w.][\w.-]*$/.test(name) || name === '.' || name === '..') return undefined;
    return (await this.config(s, `remote.${name}.url`)) ? name : undefined;
  }
  /**
   * The branches a repository can switch to: its own, and those its remote has
   * that it lacks, read from the remote, or as last fetched when it cannot be reached.
   */
  async branches(id: GitTarget): Promise<GitBranches> {
    const s = await this.repo(id);
    const names = (text: string) => text.split('\n').filter(Boolean);
    const byName = (a: string, b: string) => a.localeCompare(b);
    const [current, here] = await Promise.all([
      this.optional(s, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
      this.optional(s, ['for-each-ref', '--format=%(refname:strip=2)', 'refs/heads/']),
    ]);
    const local = names(here).filter(isBranchName).sort(byName);
    const remoteName = await this.switchRemote(s, current || undefined);
    let there: string[] = [];
    let notice: string | undefined;
    if (remoteName) {
      try {
        const output = await this.git(s, ['ls-remote', '--', remoteName, 'refs/heads/*'], {
          network: true,
        });
        there = names(output).flatMap((line) => {
          const ref = line.split('\t')[1] ?? '';
          return ref.startsWith('refs/heads/') ? [ref.slice('refs/heads/'.length)] : [];
        });
      } catch {
        there = names(
          await this.optional(s, [
            'for-each-ref',
            '--format=%(refname:strip=3)',
            `refs/remotes/${remoteName}/`,
          ]),
        ).filter((name) => name !== 'HEAD');
        notice = t(
          'リモートに接続できなかったため、前回取得したブランチを表示しています。',
          'The remote could not be reached, so its branches are as last fetched.',
        );
      }
    }
    const remote = [...new Set(there)]
      .filter((name) => isBranchName(name) && !local.includes(name))
      .sort(byName);
    return { ...(current && { current }), local, remote, ...(notice && { notice }) };
  }
  /**
   * Checks out another branch. One only the remote has is fetched and made here,
   * tracking the remote's. Nothing uncommitted may be in the way, and Git leaves
   * ignored files as they are. A submodule the branch does not have is set aside whole
   * until a branch has it again (`exchange`). After a vault's switch, its submodules go to
   * the commits the branch records (`follow`), and a changed declaration is taken in.
   */
  async switchBranch(id: GitTarget, branch: string, version: string): Promise<GitStatus> {
    if (!isBranchName(branch))
      throw Error(t('ブランチ名を確認してください。', 'Check the branch name.'));
    return this.mutateFiles(true, id, async (s) => {
      const state = await this.checked(s, version);
      if (state.operation !== 'none')
        throw Error(t('別の Git 操作が進行中です。', 'Another Git operation is in progress.'));
      if (state.changes.length)
        throw Error(
          t(
            'commit していない変更があるため、ブランチを切り替えられません。変更を commit してから切り替えてください。',
            'There are uncommitted changes, so the branch was not switched. Commit them first.',
          ),
        );
      if (!state.head)
        throw Error(
          t(
            '最初の commit のあとでブランチを切り替えられます。',
            'Branches can be switched after the first commit.',
          ),
        );
      if (state.branch === branch) return state;
      let target = await this.ref(s, `refs/heads/${branch}`);
      let tracking: string | undefined;
      if (!target) {
        const remote = await this.switchRemote(s, state.branch);
        if (!remote)
          throw Error(t(`ブランチ ${branch} はありません。`, `There is no branch ${branch}.`));
        tracking = `refs/remotes/${remote}/${branch}`;
        await this.git(
          s,
          [
            'fetch',
            '--no-tags',
            '--no-recurse-submodules',
            remote,
            `+refs/heads/${branch}:${tracking}`,
          ],
          { network: true },
        );
        this.fetched.set(s.root, new Date().toISOString());
        target = await this.ref(s, `${tracking}^{commit}`);
        if (!target)
          throw Error(t(`ブランチ ${branch} はありません。`, `There is no branch ${branch}.`));
      }
      const leaving = s.prefix ? [] : await this.leaving(s, state.head, target);
      const now = await this.snapshot(s);
      if (
        now.head !== state.head ||
        now.branch !== state.branch ||
        now.changes.length ||
        now.operation !== 'none'
      )
        throw stale();
      const declaration = await this.checkPaths(s, state.head, target, 'switch');
      if (declaration) await this.checkSwitchedDeclaration(s, target);
      const { back, stuck } = await this.exchange(s, leaving, 'switch', () =>
        this.git(
          s,
          tracking
            ? [...checkout, '--no-guess', '--track', '-c', branch, tracking]
            : [...checkout, '--no-guess', branch],
        ),
      );
      // Renamed layers, their names and the look apply now, without a restart (ADR 028).
      if (declaration) await this.files.reloadDeclaration(s.space.scopeId);
      const moved = s.prefix ? back : await this.movedSubmodules(s, state.head, target);
      const left = await this.follow(s, new Map([...moved, ...back]), true);
      const notice = [stuck, left].filter(Boolean).join(' ') || undefined;
      const status = await this.snapshot(s);
      return notice ? { ...status, notice } : status;
    });
  }
  /**
   * An incoming `.irori/scope.json` is taken when it keeps the vault's identity
   * and passes the checks a local rename applies, and this side has not changed
   * it too (ADR 028). A removed file, another `scopeId` or a broken one is refused.
   */
  private async checkIncomingDeclaration(s: Repo, base: string, head: string, target: string) {
    const refused = () =>
      Error(
        t(
          '受信内容にスペース定義の変更があります。',
          'The incoming content changes the space definition.',
        ),
      );
    const blob = (commit: string) =>
      this.optional(s, ['rev-parse', '--verify', '--quiet', `${commit}:.irori/scope.json`]);
    const [ancestor, ours, theirs] = await Promise.all([blob(base), blob(head), blob(target)]);
    if (!oidPattern.test(theirs) || (ours !== ancestor && ours !== theirs)) throw refused();
    if (Number(await this.git(s, ['cat-file', '-s', theirs])) > 64 * 1024) throw refused();
    const text = await this.git(s, ['cat-file', 'blob', theirs]);
    if (await this.files.incomingDeclarationProblem(s.space.scopeId, text)) throw refused();
  }
  /**
   * After a pull or a switch moved the commits the vault records for its submodules,
   * moves each submodule along when it has nothing uncommitted and no untracked file
   * in the way. After a pull that is a fast-forward of its branch only; after a
   * `switched` branch a clean submodule also goes back, or to another line, unless
   * that would leave a commit of its own on no branch (ADR 088 D4). One that is a
   * registered vault is never moved, and is named while it lacks the recorded commit.
   * Returns what it left for the person to do.
   */
  private async follow(
    s: Repo,
    moved: Map<string, { was: string; oid: string }>,
    switched = false,
  ): Promise<string | undefined> {
    const left: string[] = [];
    const behind: string[] = [];
    const inTheWay: string[] = [];
    const vaults = new Set([...this.vaultsInside(s), ...(await this.closedInside(s))]);
    for (const [p, { was, oid }] of moved) {
      const root = path.join(s.root, p);
      if (!oidPattern.test(oid) || !(await this.initialized(root))) continue;
      const sub = { root };
      if (vaults.has(p)) {
        if (!(await this.follows(sub, oid, 'HEAD'))) behind.push(p);
        continue;
      }
      try {
        const [head, ref, dirty] = await Promise.all([
          this.optional(sub, ['rev-parse', '--verify', 'HEAD']),
          this.optional(sub, ['symbolic-ref', '--quiet', 'HEAD']),
          this.optional(sub, ['status', '--porcelain', '--ignore-submodules=all']),
        ]);
        if (head === oid) continue;
        const branch = ref.replace(/^refs\/heads\//, '');
        if (dirty || (!branch && !switched)) throw Error('unsafe');
        if (!(await this.obtain(sub, oid))) throw Error('missing');
        const forward = await this.follows(sub, head, oid);
        const unkept = !forward && !(await this.keptElsewhere(sub, head, ref));
        if (!forward && (!switched || (unkept && head !== was))) throw Error('unsafe');
        await keepUntracked((args, options) => this.git(sub, args, options), root, {
          head,
          target: oid,
        }).catch((error: Error) => {
          inTheWay.push(`${p}: ${error.message}`);
          throw error;
        });
        // The vault's history names this commit, but only a ref keeps Git from clearing it away.
        if (unkept) await this.git(sub, ['update-ref', `refs/irori/kept/${head}`, head]);
        await this.git(
          sub,
          forward && branch
            ? ['merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', oid]
            : [...checkout, ...(branch ? ['-C', branch] : ['--detach']), oid],
        );
      } catch {
        left.push(p);
      }
    }
    const pull = (names: string[]) => {
      const one = names.length === 1;
      return t(
        `submodule ${names.join('、')} は記録された commit に移していません。各 submodule で Pull してください。`,
        `The submodule${one ? '' : 's'} ${names.join(', ')} ${one ? 'was' : 'were'} not moved to the recorded commit. Pull in each submodule.`,
      );
    };
    if (!switched) behind.unshift(...left.splice(0));
    const told = behind.length ? pull(behind) : '';
    if (!left.length) return told || undefined;
    const one = left.length === 1;
    // A Pull in the submodule only goes forward, so it cannot bring an older commit back.
    const update = t(
      `submodule ${left.join('、')} は記録された commit に移していません${inTheWay.length ? `（${inTheWay.join('、')}）` : ''}。中の変更と commit をブランチに残してから、vault のターミナルで git submodule update を実行してください。`,
      `The submodule${one ? '' : 's'} ${left.join(', ')} ${one ? 'was' : 'were'} not moved to the recorded commit${inTheWay.length ? ` (${inTheWay.join('; ')})` : ''}. Keep ${one ? 'its' : 'their'} changes and commits on a branch, then run git submodule update in the vault's terminal.`,
    );
    return [update, told].filter(Boolean).join(' ');
  }
  /** Whether a branch here or on a remote, other than `except`, holds the commit. */
  private async keptElsewhere(s: Pick<Space, 'root'>, commit: string, except: string) {
    const refs = await this.git(s, [
      'for-each-ref',
      '--contains',
      commit,
      // A symbolic ref is another name of a branch, `except` perhaps.
      '--format=%(if)%(symref)%(then)%(else)%(refname)%(end)',
      'refs/heads/',
      'refs/remotes/',
    ]);
    return refs.split('\n').some((ref) => ref && ref !== except);
  }
  /** Pushes the checked-out commit to its branch on `remote`, and the notes after it. */
  private async push(s: Repo, state: GitStatus, remote: GitRemote): Promise<string | undefined> {
    const urls = (await this.git(s, ['remote', 'get-url', '--push', '--all', remote.name]))
      .trimEnd()
      .split('\n');
    if (urls.length !== 1)
      throw Error(t('送信先が複数あります。', 'There are multiple push destinations.'));
    if ((await this.config(s, `remote.${remote.name}.mirror`)) === 'true')
      throw Error(
        t(
          'ミラー設定のリモートにはこの画面から送信できません。',
          'A mirrored remote cannot be pushed to from this screen.',
        ),
      );
    // Explicit source OID and one branch: configured push refspecs/tags cannot broaden publication.
    await this.git(
      s,
      [
        '-c',
        'push.followTags=false',
        'push',
        '--porcelain',
        '--no-force',
        '--no-recurse-submodules',
        remote.name,
        `${state.head}:refs/heads/${remote.branch}`,
      ],
      { network: true },
    );
    // The notes follow the branch, never forced: a rejection means another
    // device's notes are not merged here yet, which Fetch does.
    if (await this.ref(s, notesRef))
      try {
        await this.git(
          s,
          [
            '-c',
            'push.followTags=false',
            'push',
            '--porcelain',
            '--no-force',
            '--no-recurse-submodules',
            remote.name,
            `${notesRef}:${notesRef}`,
          ],
          { network: true },
        );
      } catch {
        return t(
          '作者情報ノート（refs/notes/ai）は送信されませんでした。',
          'The authorship note (refs/notes/ai) was not pushed.',
        );
      }
  }
  async sync(id: GitTarget, action: GitSyncAction, version: string) {
    // A push or fetch leaves the files as they are; a pull or merge changes them.
    return this.mutateFiles(action !== 'push' && action !== 'fetch', id, async (s) => {
      const state = await this.checked(s, version),
        remote = this.requireRemote(state);
      if (state.operation !== 'none' && action !== 'fetch')
        throw Error(t('別の Git 操作が進行中です。', 'Another Git operation is in progress.'));
      let notice: string | undefined;
      if (action === 'push') notice = await this.push(s, state, remote);
      else {
        if (action !== 'fetch' && state.changes.length)
          throw Error(
            t(
              'ローカルに commit していない変更があります。',
              'There are uncommitted local changes.',
            ),
          );
        const ref = `refs/remotes/${remote.name}/${remote.branch}`;
        await this.git(s, ['check-ref-format', `refs/heads/${remote.branch}`]);
        await this.git(
          s,
          [
            'fetch',
            '--no-tags',
            '--no-recurse-submodules',
            remote.name,
            `+refs/heads/${remote.branch}:${ref}`,
          ],
          { network: true },
        );
        this.fetched.set(s.root, new Date().toISOString());
        notice = await this.fetchNotes(s, remote.name);
        if (action !== 'fetch') {
          const now = await this.snapshot(s);
          if (
            now.head !== state.head ||
            now.branch !== state.branch ||
            now.changes.length ||
            now.operation !== 'none'
          )
            throw stale();
          const target = (await this.git(s, ['rev-parse', '--verify', ref])).trim();
          const declaration = await this.checkIncoming(s, state.head!, target);
          const base = (await this.git(s, ['merge-base', state.head!, target])).trim();
          // A Pull that is no fast-forward changes nothing, so nothing makes way for it.
          const applies = !s.prefix && (action === 'merge' || base === state.head);
          const leaving = applies ? await this.leaving(s, base, target) : [];
          const { back, stuck, aside } = await this.exchange(s, leaving, 'sync', async () => {
            try {
              await this.git(s, [
                'merge',
                action === 'pull' ? '--ff-only' : '--no-ff',
                '--no-commit',
                '--no-autostash',
                '--no-overwrite-ignore',
                '--no-edit',
                target,
              ]);
            } catch (error) {
              if (
                action !== 'merge' ||
                (await this.operation(await this.gitDirectory(s))) !== 'merge'
              ) {
                if (action === 'pull' && error instanceof GitError)
                  throw Error(
                    t(
                      '履歴が分岐しているか、受信内容を適用できません。',
                      'The history has diverged, or the incoming content cannot be applied.',
                    ),
                  );
                throw error;
              }
            }
          });
          // No switch back brings these: what is only in their folders is found by this.
          const gone = aside.map(({ path: p, folder }) =>
            t(
              `submodule ${p} はこの vault から外れました。フォルダは ${this.inVault(s, folder)} に残しています。`,
              `The submodule ${p} is no longer in this vault. Its folder is kept at ${this.inVault(s, folder)}.`,
            ),
          );
          let left: string | undefined;
          if (action === 'pull' && !s.prefix) {
            const moved = await this.movedSubmodules(s, state.head!, target);
            left = await this.follow(s, new Map([...moved, ...back]));
          } else if (!s.prefix) {
            // A merge, not committed yet, moves no submodule: it only names an inner vault.
            const vaults = this.vaultsInside(s);
            const moved = await this.movedSubmodules(s, base, target);
            left = await this.follow(s, new Map([...moved].filter(([p]) => vaults.has(p))));
          }
          notice = [notice, stuck, ...gone, left].filter(Boolean).join(' ') || undefined;
          // Renamed layers, their names and the look apply now, without a restart (ADR 028).
          if (declaration) await this.files.reloadDeclaration(s.space.scopeId);
        }
      }
      const status = await this.snapshot(s);
      return notice ? { ...status, notice } : status;
    });
  }
  async conflict(id: GitTarget, p: string): Promise<GitConflict> {
    const s = await this.repo(id),
      state = await this.snapshot(s);
    await this.safePath(s, p, await this.submodulePaths(s));
    if (!state.changes.some((c) => c.path === p && c.conflict)) throw stale();
    const stages = (await this.git(s, ['ls-files', '--stage', '-z', '--', literal(p)]))
      .split('\0')
      .filter(Boolean)
      .map((line) => line.slice(0, line.indexOf('\t')).split(' '));
    const blobs: (Buffer | undefined)[] = [];
    let editable = state.operation === 'merge',
      detail = editable
        ? undefined
        : t(
            'rebase・cherry-pick 等はここでは編集できません。',
            'Cannot be edited here during a rebase, cherry-pick, or similar operation.',
          );
    for (let stage = 1; stage <= 3; stage++) {
      const entry = stages.find((v) => v[2] === String(stage));
      if (!entry) {
        blobs.push(undefined);
        continue;
      }
      if (!['100644', '100755'].includes(entry[0])) {
        editable = false;
        detail = t(
          'リンク・submodule の競合はここでは編集できません。',
          'Link and submodule conflicts cannot be edited here.',
        );
        blobs.push(undefined);
        continue;
      }
      if (Number(await this.git(s, ['cat-file', '-s', entry[1]])) > textFileByteLimit) {
        editable = false;
        detail = t(
          '2 MiB を超える競合はここでは編集できません。',
          'Conflicts over 2 MiB cannot be edited here.',
        );
        blobs.push(undefined);
        continue;
      }
      // Conflict editing is restricted to bounded UTF-8 regular-file blobs.
      const output = await this.git(s, ['cat-file', 'blob', entry[1]]);
      const bytes = Buffer.from(output);
      if (bytes.includes(0) || output.includes('\ufffd')) {
        editable = false;
        detail = t(
          'バイナリ・UTF-8 以外の競合はここでは編集できません。',
          'Binary and non-UTF-8 conflicts cannot be edited here.',
        );
      }
      blobs.push(bytes);
    }
    const working = await this.working(s, p);
    let workText: string | undefined;
    try {
      workText = working ? this.text(working) : undefined;
    } catch {
      editable = false;
      detail = t(
        '作業ファイルをテキストとして編集できません。',
        'The working file cannot be edited as text.',
      );
    }
    if ((await this.snapshot(s)).version !== state.version) throw stale();
    return {
      path: p,
      base: blobs[0]?.toString('utf8'),
      ours: blobs[1]?.toString('utf8'),
      theirs: blobs[2]?.toString('utf8'),
      working: workText,
      version: hash(state.version + '\0' + (working ? hash(working) : 'missing')),
      editable,
      detail,
    };
  }
  async resolve(id: GitTarget, p: string, text: string | null, version: string) {
    return this.mutateFiles(true, id, async (s) => {
      const conflict = await this.conflict(id, p);
      if (conflict.version !== version) throw stale();
      if (!conflict.editable) throw Error(conflict.detail);
      if (
        text !== null &&
        (Buffer.byteLength(text) > textFileByteLimit ||
          text.includes('\0') ||
          /^(?:<{7}|={7}|>{7}|\|{7})(?: |$)/m.test(text))
      )
        throw Error(
          t(
            '統合内容に競合マーカーがあるか、2 MiB を超えています。',
            'The merged content has conflict markers, or is larger than 2 MiB.',
          ),
        );
      if (text === null && conflict.ours !== undefined && conflict.theirs !== undefined)
        throw Error(
          t(
            '双方にあるファイルの削除はこの解決操作では選べません。',
            'A file present on both sides cannot be resolved as a deletion here.',
          ),
        );
      const backup = path.join(this.files.dataDir, 'git-recovery');
      await fs.mkdir(backup, { recursive: true, mode: 0o700 });
      await fs.writeFile(
        path.join(backup, randomUUID() + '.json'),
        JSON.stringify({ scopeId: s.scopeId, repository: s.prefix.slice(0, -1), ...conflict }),
        { flag: 'wx', mode: 0o600 },
      );
      if ((await this.conflict(id, p)).version !== version) throw stale();
      const filename = path.join(s.root, p);
      if (text === null) await fs.rm(filename, { force: true });
      else {
        const temp = path.join(path.dirname(filename), `.irori-git-${randomUUID()}.tmp`);
        const mode = await fs
          .stat(filename)
          .then((v) => v.mode)
          .catch(() => 0o644);
        try {
          await fs.writeFile(temp, text, { flag: 'wx', mode });
          await replaceFile(temp, filename);
        } finally {
          await fs.rm(temp, { force: true });
        }
      }
      await this.git(s, ['add', '-A', '--', literal(p)]);
      return this.snapshot(s);
    });
  }
  /** The submodules the vault holds, with whether each one's files are here. */
  async submodules(id: string): Promise<GitSubmodules> {
    let s: Repo;
    try {
      s = await this.repo(id);
    } catch {
      return { submodules: [] };
    }
    return { submodules: await this.listSubmodules(s) };
  }
  private async listSubmodules(s: Repo): Promise<GitSubmodule[]> {
    const list: GitSubmodule[] = [];
    for (const m of await this.recorded(s)) {
      const root = path.join(s.root, m.path);
      const item: GitSubmodule = {
        path: m.path,
        name: m.name,
        repository: githubRepository(m.url),
        initialized: await this.initialized(root),
      };
      if (item.initialized) {
        const sub: Repo = { ...s, root, prefix: m.path + '/' };
        item.branch = (await this.optional(sub, ['symbolic-ref', '--short', 'HEAD'])) || undefined;
        item.changed = !!(await this.optional(sub, [
          'status',
          '--porcelain=v1',
          '--untracked-files=normal',
          '--ignore-submodules=dirty',
          '--',
          '.',
          ...this.exclusions(sub),
        ]));
      }
      list.push(item);
    }
    return list;
  }
  /** Git configuration that lets a submodule come only over the allowed transports. */
  private protocols() {
    return [
      '-c',
      'protocol.allow=never',
      ...this.submoduleRemotes.protocols.flatMap((p) => ['-c', `protocol.${p}.allow=always`]),
    ];
  }
  /**
   * Clones a repository into a new folder of the vault as a submodule. Git
   * stages the submodule and `.gitmodules`; committing them is the person's.
   */
  async addSubmodule(id: string, input: AddSubmodule): Promise<GitSubmodules> {
    if (!this.submoduleRemotes.accepts(input.url)) throw cloneURLRequired();
    return this.mutate(id, async (s) => {
      const p = input.path.replace(/\/+$/, '');
      // A folder already there is told as one, below.
      await this.safePath(s, p, new Set([p]));
      const misplaced = submoduleFolderProblem(p);
      if (misplaced) throw Error(misplaced);
      try {
        await fs.lstat(path.join(s.root, p));
        throw Error(t('同じ名前のフォルダがあります。', 'A folder with this name already exists.'));
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
      await this.git(
        s,
        [...this.protocols(), '--literal-pathspecs', 'submodule', 'add', '--', input.url, p],
        { network: true },
      );
      const notes = await this.fetchNotes({ root: path.join(s.root, p) }, 'origin');
      return { submodules: await this.listSubmodules(s), notice: notes };
    });
  }
  /** Fetches the files of the submodule at `only`, or of every submodule not yet here. */
  async initSubmodules(id: string, only?: string): Promise<GitSubmodules> {
    return this.mutateFiles(true, id, async (s) => {
      if (only && !(await this.submodulePaths(s)).has(only))
        throw Error(
          t('この vault の submodule ではありません。', 'This is not a submodule of the vault.'),
        );
      // One set aside is put back with what only its folder holds, not fetched anew.
      const { back, stuck } = await this.exchange(s, [], 'sync', async () => {}, only);
      const failed = [stuck, await this.fetchSubmodules(s, only)].filter(Boolean).join(' ');
      if (only && failed) throw Error(failed);
      const left = await this.follow(s, back, true);
      const notice = [failed, left].filter(Boolean).join(' ') || undefined;
      return { submodules: await this.listSubmodules(s), notice };
    });
  }
  /** A clone before registration, seen with the contents its declaration names. */
  private async unregistered(root: string): Promise<Repo> {
    let contents = ['contents'];
    try {
      const declared = JSON.parse(
        await fs.readFile(path.join(root, '.irori', 'scope.json'), 'utf8'),
      ) as { contents?: unknown };
      if (Array.isArray(declared.contents) && declared.contents.every((c) => typeof c === 'string'))
        contents = declared.contents;
    } catch {
      /* no declaration yet: registration will write the default */
    }
    return main({ schemaVersion: 1, scopeId: '', name: '', contents, root });
  }
  /**
   * Fetches each submodule whose files are not here yet, and returns what could
   * not be fetched. A submodule comes only from an allowed remote, without its
   * own submodules, and is put on its branch when the commit the vault records
   * is on it, so it can be committed to and pushed.
   */
  private async fetchSubmodules(
    s: Repo,
    only?: string,
    signal?: AbortSignal,
  ): Promise<string | undefined> {
    const failed: string[] = [];
    const recorded = await this.recorded(s);
    const links = new Set(recorded.map((m) => m.path));
    const aside = recorded.length ? await setAsides(await this.gitDirectory(s)) : [];
    for (const m of recorded) {
      if (signal?.aborted) return;
      if (only && m.path !== only) continue;
      const root = path.join(s.root, m.path);
      if (await this.initialized(root)) continue;
      // Git would make a second folder for the repository of one that is set aside.
      const earlier = aside.find((held) => held.name === m.name);
      if (earlier) {
        const at = this.inVault(s, earlier.folder);
        failed.push(
          t(
            `${m.path}（前のフォルダが ${at} にあります）`,
            `${m.path} (its earlier folder is at ${at})`,
          ),
        );
        continue;
      }
      try {
        await this.safePath(s, m.path, links);
        const entries = await fs.readdir(root).catch(() => [] as string[]);
        if (entries.length) throw Error('occupied');
        await this.git(s, ['--literal-pathspecs', 'submodule', 'init', '--', m.path]);
        const url = await this.config(s, `submodule.${m.name}.url`);
        if (!this.submoduleRemotes.accepts(url)) {
          await this.optional(s, ['config', '--remove-section', `submodule.${m.name}`]);
          throw Error('remote');
        }
        await this.git(
          s,
          [
            ...this.protocols(),
            '--literal-pathspecs',
            'submodule',
            'update',
            '--checkout',
            '--no-recommend-shallow',
            '--',
            m.path,
          ],
          { network: true, signal },
        );
        if (!(await this.initialized(root))) throw Error('missing');
        await this.attach({ root }, m.branch);
        await this.fetchNotes({ root }, 'origin', signal);
      } catch {
        failed.push(m.path);
      }
    }
    if (failed.length)
      return t(
        `submodule ${failed.join('、')} を取得できませんでした。`,
        `Could not fetch the submodule${failed.length === 1 ? '' : 's'} ${failed.join(', ')}.`,
      );
  }
  /**
   * Puts a newly fetched submodule on a branch at the commit the vault records,
   * when that commit is on the branch `.gitmodules` names or the remote's default.
   * Otherwise it stays on the commit itself, where it can be read but not committed to.
   */
  private async attach(sub: Pick<Space, 'root'>, declared: string) {
    const head = await this.ref(sub, 'HEAD');
    const branch =
      declared && declared !== '.'
        ? declared
        : (
            await this.optional(sub, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])
          ).replace(/^origin\//, '');
    if (!head || !branch || !(await this.optional(sub, ['check-ref-format', '--branch', branch])))
      return;
    const upstream = `refs/remotes/origin/${branch}`;
    if (!(await this.ref(sub, upstream))) return;
    try {
      await this.git(sub, ['merge-base', '--is-ancestor', head, upstream]);
    } catch {
      return;
    }
    await this.git(sub, ['checkout', '--quiet', '-B', branch, head]);
    await this.git(sub, ['branch', '--quiet', `--set-upstream-to=origin/${branch}`, branch]);
  }
  async repositoryURL(id: GitTarget) {
    const s = await this.repo(id),
      state = await this.snapshot(s);
    const repository = state.remote?.repository;
    if (!repository)
      throw Error(
        t(
          'GitHub のリポジトリ URL を確認できません。',
          'Could not determine the GitHub repository URL.',
        ),
      );
    return `https://github.com/${repository}`;
  }
  /**
   * A new, empty folder for a clone or a new vault: outside every registered
   * space and cloud material, never an existing folder.
   */
  private async newFolder(parentInput: string, name: string, purpose: 'clone' | 'create') {
    if (!validFolderName(name)) throw Error(missingValue('name'));
    const parent = await fs.realpath(parentInput).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined;
      throw error;
    });
    if (!parent || !(await fs.stat(parent)).isDirectory()) throw Error(missingValue('parent'));
    for (const s of this.files.list()) {
      if (within(s.root, parent))
        throw Error(
          t(
            '保存先が登録済みスペースの内側です。',
            'The destination is inside a registered space.',
          ),
        );
      for (const contents of s.contents) {
        const root = path.join(s.root, contents);
        const children = await fs.readdir(root).catch(() => [] as string[]);
        for (const candidate of [root, ...children.map((c) => path.join(root, c))]) {
          const actual = await fs.realpath(candidate).catch(() => undefined);
          if (actual && within(actual, parent))
            throw Error(
              purpose === 'clone'
                ? t(
                    'クラウド資料の中にはリポジトリを取得できません。',
                    'A repository cannot be cloned inside cloud materials.',
                  )
                : t(
                    'クラウド資料の中には vault を作成できません。',
                    'A vault cannot be created inside cloud materials.',
                  ),
            );
        }
      }
    }
    const destination = path.join(parent, name);
    try {
      await fs.mkdir(destination);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === 'EEXIST')
        throw Error(t('同じ名前のフォルダがあります。', 'A folder with this name already exists.'));
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS')
        throw Error(
          t(
            '保存先の親フォルダに書き込めません。アクセス権を確認してください。',
            'irori cannot write to the parent folder. Check its permissions.',
          ),
        );
      throw error;
    }
    return { parent, destination };
  }
  /** The clone under way: one at a time, as it keeps this service busy. */
  private cloning?: { input: CloneRepository; stop: AbortController };
  /** Stops the clone into that folder, if it is still under way; `clone` then ends with it. */
  cancelClone({ parent, name }: Pick<CloneRepository, 'parent' | 'name'>) {
    const { input, stop } = this.cloning ?? {};
    if (input?.parent === parent && input.name === name) stop!.abort(Error(cloneStopped()));
  }
  /**
   * Clones into a new folder. `duringRuns`: the irori agent asked from its run,
   * and a new folder is out of every run's reach, so runs do not stop it.
   */
  async clone(input: CloneRepository, duringRuns = false): Promise<CloneResult> {
    if ((!duringRuns && !this.canMutate(undefined, false)) || this.busy)
      throw Error(t('別の処理が実行中です。', 'Another operation is running.'));
    if (!githubCloneURL(input.url)) throw cloneURLRequired();
    if (input.branch !== undefined && !isBranchName(input.branch))
      throw Error(t('ブランチ名を確認してください。', 'Check the branch name.'));
    this.pending++;
    const stop = new AbortController();
    const { signal } = stop;
    this.cloning = { input, stop };
    try {
      const { parent, destination } = await this.newFolder(input.parent, input.name, 'clone');
      try {
        await this.process.run(
          parent,
          [
            'clone',
            '--origin',
            'origin',
            '--no-recurse-submodules',
            '--no-hardlinks',
            ...(input.branch ? ['--branch', input.branch] : []),
            '--',
            input.url,
            destination,
          ],
          { network: true, signal },
        );
      } catch (error) {
        if (signal.aborted) await this.dropClone(destination);
        // Git empties a destination that existed before the clone, so the folder irori
        // created is removed only while it is still empty; anything left in it is kept.
        const kept = await fs.rmdir(destination).then(
          () => false,
          () => true,
        );
        if (!kept) throw error;
        const [advice, ...detail] = (error as Error).message.split('\n\n');
        throw Error([`${advice}\n${partialKept()}`, ...detail].join('\n\n'));
      }
      const notes = await this.fetchNotes({ root: destination }, 'origin', signal);
      const root = await this.unregistered(destination);
      const fetched = await this.fetchSubmodules(root, undefined, signal);
      if (signal.aborted) await this.dropClone(destination);
      const notice = [notes, fetched].filter(Boolean).join(' ') || undefined;
      return { path: destination, notice };
    } finally {
      this.cloning = undefined;
      this.pending--;
    }
  }
  /** Ends a stopped clone: the folder `newFolder` made for it goes with what Git put there. */
  private async dropClone(destination: string): Promise<never> {
    await fs.rm(destination, { recursive: true, force: true, maxRetries: 3 }).catch(() => {
      throw Error(`${cloneStopped()} ${partialKept()}`);
    });
    throw Error(cloneStopped());
  }
  /**
   * The branches of a GitHub repository not cloned yet, for choosing the one a
   * clone checks out. Nothing is written; the remote is only asked.
   */
  async remoteBranches(url: string): Promise<RemoteBranches> {
    if (!githubCloneURL(url)) throw cloneURLRequired();
    // Outside every repository, so no repository's own configuration takes part.
    const output = await this.process.run(
      tmpdir(),
      ['ls-remote', '--symref', '--', url, 'HEAD', 'refs/heads/*'],
      { network: true },
    );
    let head: string | undefined;
    const names = new Set<string>();
    for (const line of output.split('\n')) {
      const [ref = '', name] = line.split('\t');
      const symref = /^ref: refs\/heads\/(.+)$/.exec(ref);
      if (symref && name === 'HEAD') head = symref[1];
      else if (name?.startsWith('refs/heads/')) names.add(name.slice('refs/heads/'.length));
    }
    const branches = [...names].filter(isBranchName).sort((a, b) => a.localeCompare(b));
    // An empty repository's HEAD names a branch that does not exist yet.
    if (!head || !branches.includes(head)) return { branches };
    return { head, branches: [head, ...branches.filter((branch) => branch !== head)] };
  }
  /**
   * The folder of a new vault: created empty and made a Git repository on
   * `main`, ready for registration. Nothing is committed yet. Without Git
   * installed, or with `git: false` (ADR 080), it stays an ordinary folder, which
   * `init` can make a repository later.
   */
  async create(
    input: Pick<CreateSpace, 'parent' | 'folder' | 'git'>,
    duringRuns = false,
  ): Promise<string> {
    if ((!duringRuns && !this.canMutate(undefined, false)) || this.busy)
      throw Error(t('別の処理が実行中です。', 'Another operation is running.'));
    this.pending++;
    try {
      const { destination } = await this.newFolder(input.parent, input.folder, 'create');
      if (input.git === false) return destination;
      try {
        await this.initialize({ root: destination });
      } catch (error) {
        if (error instanceof GitMissingError) return destination;
        await this.abandon(destination);
        throw error;
      }
      return destination;
    } finally {
      this.pending--;
    }
  }
  /**
   * Removes a new vault's folder that could not be registered, but only while
   * it holds nothing beyond what irori itself wrote there.
   */
  async abandon(root: string) {
    const written = new Set(['.git', '.irori', '.gitignore']);
    const entries = await fs.readdir(root).catch(() => undefined);
    if (!entries?.every((entry) => written.has(entry))) return;
    for (const entry of entries)
      await fs.rm(path.join(root, entry), { recursive: true, force: true });
    await fs.rmdir(root).catch(() => {});
  }
  private async initialize(s: Pick<Space, 'root'>) {
    await this.git(s, ['init', '--quiet']);
    // Every Git version, whatever its `init.defaultBranch`, starts on `main`.
    await this.git(s, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
  }
  /**
   * The first commit of a vault made here: only the files registration wrote.
   * Returns why it was not made (no author identity, a hook, signing) instead of failing.
   */
  async firstCommit(id: string, duringRuns = false): Promise<string | undefined> {
    try {
      await this.mutate(
        id,
        async (s) => {
          const paths = ['.irori/scope.json', '.gitignore'];
          for (const p of paths) this.boundary(s, p);
          await this.git(s, ['add', '--', ...paths.map(literal)]);
          await this.git(s, [
            'commit',
            '--quiet',
            '-m',
            t(`vault「${s.name}」を作成`, `Create the vault ${s.name}`),
            '--',
            ...paths.map(literal),
          ]);
        },
        undefined,
        duringRuns,
      );
    } catch (error) {
      if (error instanceof GitMissingError)
        return t(
          'Git が見つからないため、Git を使わないフォルダとして作成しました。Git をインストールすると、ソース管理から履歴を始められます。',
          'Git was not found, so the vault was created as a folder without Git. Install Git to start its history from Source Control.',
        );
      // Where the author is set, and what is left to do then (#884).
      if (error instanceof GitError && authorMissing(error.diagnostic))
        return t(
          'vault は作成しましたが、commit の作成者（名前とメールアドレス）が未設定のため、最初の commit はできませんでした。vault の 変更 で「作成者を設定…」から設定し、表示された変更を commit してください（このコンピューターにある vault なら、設定 → アカウント → Git の作成者 でも設定できます）。',
          "The vault was created, but its first commit could not be made: no commit author (name and email) is set. In the vault's Changes, choose Set the author…, then commit the changes listed (for a vault on this computer, Settings → Account → Git author sets it too).",
        );
      const [advice, ...detail] = (error as Error).message.split('\n\n');
      return [
        `${t(
          'vault は作成しましたが、最初の commit はできませんでした。',
          'The vault was created, but its first commit could not be made.',
        )}\n${advice}`,
        ...detail,
      ].join('\n\n');
    }
  }
  /**
   * Removes the index's lock file that an interrupted Git left behind, once the
   * person has checked that no Git program is running (#910). Only the lock they
   * saw, unchanged for a while, and never while irori's own Git or this vault's
   * agents may be using the repository; a lock that is already gone is fine.
   */
  async removeLock(id: GitTarget, since: string): Promise<GitStatus> {
    return this.mutateFiles(true, id, async (s) => {
      const directory = await this.gitDirectory(s);
      const lock = await this.indexLock(directory);
      if (lock) {
        if (!lock.isFile() || lock.mtime.toISOString() !== since) throw stale();
        const age = Date.now() - lock.mtimeMs;
        if (age >= 0 && age < lockQuiet)
          throw Error(
            t(
              'ロックファイルは少し前に変わったばかりで、Git が使っている可能性があります。しばらく待ってから、もう一度確認してください。',
              'The lock file changed only moments ago, so Git may be using it. Wait a little, then check again.',
            ),
          );
        await fs.unlink(path.join(directory, 'index.lock')).catch((error) => {
          if (!isMissing(error)) throw error;
        });
      }
      return this.snapshot(s);
    });
  }
  /** Makes a registered vault that is an ordinary folder a Git repository on `main`. */
  async init(id: string): Promise<GitStatus> {
    await this.mutate(
      id,
      async (s) => s,
      async () => {
        const s = main(this.files.get(id));
        const status = await this.readStatus(id);
        if (status.missing) throw new GitMissingError();
        if (!status.initializable)
          throw Error(
            t(
              'この vault はすでに Git リポジトリか、Git で扱えない場所にあります。',
              'This vault is already a Git repository, or is somewhere Git cannot use.',
            ),
          );
        await this.initialize(s);
        return s;
      },
    );
    return this.status(id);
  }
  /** The GitHub account the GitHub CLI is signed in to, for choosing where to publish. */
  githubAccount() {
    return this.github.account();
  }
  /**
   * Creates a repository on GitHub for a vault that has none, sets it as
   * `origin` and pushes the checked-out branch to it, with the authorship notes.
   */
  async publish(id: string, input: PublishRepository, version: string): Promise<GitStatus> {
    return this.mutate(id, async (s) => {
      const state = await this.checked(s, version);
      if (!state.head || !state.branch)
        throw Error(t('commit がありません。', 'There is no commit yet.'));
      if (state.operation !== 'none')
        throw Error(t('別の Git 操作が進行中です。', 'Another Git operation is in progress.'));
      if (await this.optional(s, ['remote']))
        throw Error(
          t(
            'この vault にはすでにリモートが設定されています。',
            'This vault already has a remote.',
          ),
        );
      await this.git(s, ['check-ref-format', `refs/heads/${state.branch}`]);
      const repository = await this.github.create(input);
      const url =
        (await this.github.protocol()) === 'ssh'
          ? `git@github.com:${repository}.git`
          : `https://github.com/${repository}.git`;
      let notice: string | undefined;
      try {
        await this.git(s, ['remote', 'add', 'origin', url]);
        await this.git(s, ['config', `branch.${state.branch}.remote`, 'origin']);
        await this.git(s, ['config', `branch.${state.branch}.merge`, `refs/heads/${state.branch}`]);
        const next = await this.snapshot(s);
        notice = await this.push(s, next, this.requireRemote(next));
      } catch (error) {
        const [advice, ...detail] = (error as Error).message.split('\n\n');
        throw Error(
          [
            `${t(
              `GitHub に ${repository} を作成しましたが、送信は完了していません。`,
              `${repository} was created on GitHub, but sending did not finish.`,
            )}\n${advice}`,
            ...detail,
          ].join('\n\n'),
        );
      }
      // The push above set the branch on GitHub to this commit, as a named push would record.
      await this.git(s, ['update-ref', `refs/remotes/origin/${state.branch}`, state.head]);
      const status = await this.snapshot(s);
      return notice ? { ...status, notice } : status;
    });
  }
  async close() {
    this.closing = true;
    await Promise.allSettled(this.queues.values());
    await this.process.close();
    await this.github.close();
  }
}
