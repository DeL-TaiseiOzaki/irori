import { promises as fs } from 'node:fs';
import path from 'node:path';
import { GitProcess } from '../git/process';
import { keepUntracked } from '../git/untracked';
import { githubRepository, isBranchName, type GitBranches } from '../domain/git';
import type { RepositoryUpdate } from '../domain/types';
import { t } from '../domain/i18n';

/** A clone or an update may move a large repository: minutes, not Git's usual 90 seconds. */
const longTimeout = 30 * 60_000;

/**
 * The Git work of a GitHub repository in contents (ADR 046): cloning it on this
 * device, checking that a chosen folder is a clone of it, bringing a clone up to
 * date and switching its branch. Everything else, commits and pushes among them,
 * is the person's or an agent's, in a terminal.
 */
export class RepositoryGit {
  constructor(
    private process = new GitProcess(),
    /** The transports Git may use for the repository. */
    private protocols = ['https', 'ssh'],
  ) {}
  private transports() {
    return [
      '-c',
      'protocol.allow=never',
      ...this.protocols.flatMap((name) => ['-c', `protocol.${name}.allow=always`]),
    ];
  }
  /**
   * Clones into `destination`, an empty folder. A partial clone: the files of
   * earlier versions are fetched only when something asks for them.
   */
  async clone(url: string, branch: string | undefined, destination: string) {
    await this.process.run(
      path.dirname(destination),
      [
        ...this.transports(),
        'clone',
        '--filter=blob:none',
        '--origin',
        'origin',
        '--no-recurse-submodules',
        ...(branch ? ['--branch', branch] : []),
        '--',
        url,
        destination,
      ],
      { network: true, timeout: longTimeout },
    );
  }
  /** Refuses a folder that is not the top of a clone whose origin is the repository `url` names. */
  async check(folder: string, url: string) {
    const wanted = githubRepository(url)!;
    const refused = () =>
      Error(
        t(
          `このフォルダは ${wanted} のクローンではありません。リポジトリの一番上のフォルダを選んでください。`,
          `This folder is not a clone of ${wanted}. Choose the top folder of its clone.`,
        ),
      );
    let top: string, origin: string;
    try {
      top = (await this.process.run(folder, ['rev-parse', '--show-toplevel'])).trim();
      // As written in its configuration, before any URL rewriting.
      origin = (await this.process.run(folder, ['config', '--get', 'remote.origin.url'])).trim();
    } catch {
      throw refused();
    }
    const [actualTop, actualFolder] = await Promise.all([
      fs.realpath(top).catch(() => top),
      fs.realpath(folder).catch(() => folder),
    ]);
    if (
      actualTop !== actualFolder ||
      githubRepository(origin)?.toLowerCase() !== wanted.toLowerCase()
    )
      throw refused();
  }
  /**
   * Fetches and moves the checked-out branch forward to its upstream. Nothing
   * moves when a tracked file has changes, the branch has its own commits, no
   * branch is checked out, or a file Git does not track is in the way; the error
   * says which.
   */
  async update(folder: string): Promise<RepositoryUpdate> {
    const git = (args: string[], options?: Parameters<GitProcess['run']>[2]) =>
      this.process.run(folder, args, options).then((value) => value.trim());
    const branch = await git(['symbolic-ref', '--quiet', '--short', 'HEAD'], { codes: [0, 1] });
    if (!branch)
      throw Error(
        t(
          'ブランチを checkout していないため、更新できません。',
          'No branch is checked out, so it cannot be updated.',
        ),
      );
    const upstream = await git(
      ['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${branch}@{upstream}`],
      { codes: [0, 128] },
    );
    if (!upstream)
      throw Error(
        t(
          `ブランチ ${branch} に追跡するリモートのブランチがありません。`,
          `The branch ${branch} tracks no remote branch.`,
        ),
      );
    if (await git(['status', '--porcelain', '--untracked-files=no', '--ignore-submodules']))
      throw Error(
        t(
          'コミットしていない変更があるため、更新しません。',
          'It has uncommitted changes, so it was not updated.',
        ),
      );
    await git([...this.transports(), 'fetch', '--quiet', '--no-recurse-submodules'], {
      network: true,
      timeout: longTimeout,
    });
    const target = `${branch}@{upstream}`;
    const ahead = Number(await git(['rev-list', '--count', `${target}..HEAD`]));
    if (ahead)
      throw Error(
        t(
          `ブランチ ${branch} にリモートにないコミットがあるため、更新しません。`,
          `The branch ${branch} has commits the remote does not, so it was not updated.`,
        ),
      );
    const commits = Number(await git(['rev-list', '--count', `HEAD..${target}`]));
    if (!commits) return { branch, commits: 0 };
    await keepUntracked(
      (args, options) => this.process.run(folder, args, { ...options, timeout: longTimeout }),
      folder,
      { head: 'HEAD', target },
    );
    // Moving forward fetches the files of the new versions, so it may use the network.
    await git(
      [...this.transports(), 'merge', '--ff-only', '--no-overwrite-ignore', '--quiet', target],
      { network: true, timeout: longTimeout },
    );
    return { branch, commits };
  }
  /**
   * The clone's branches: its own, and those `origin` has that it lacks, read from
   * the remote, or as last fetched when it cannot be reached.
   */
  async branches(folder: string): Promise<GitBranches> {
    const git = (args: string[], options?: Parameters<GitProcess['run']>[2]) =>
      this.process.run(folder, args, options).then((value) => value.trim());
    const names = (text: string) => text.split('\n').filter(Boolean);
    const byName = (a: string, b: string) => a.localeCompare(b);
    const current = await git(['symbolic-ref', '--quiet', '--short', 'HEAD'], { codes: [0, 1] });
    const local = names(await git(['for-each-ref', '--format=%(refname:strip=2)', 'refs/heads/']))
      .filter(isBranchName)
      .sort(byName);
    let there: string[];
    let notice: string | undefined;
    try {
      const output = await git(
        [...this.transports(), 'ls-remote', '--', 'origin', 'refs/heads/*'],
        {
          network: true,
        },
      );
      there = names(output).flatMap((line) => {
        const ref = line.split('\t')[1] ?? '';
        return ref.startsWith('refs/heads/') ? [ref.slice('refs/heads/'.length)] : [];
      });
    } catch {
      there = names(
        await git(['for-each-ref', '--format=%(refname:strip=3)', 'refs/remotes/origin/']),
      ).filter((name) => name !== 'HEAD');
      notice = t(
        'リモートに接続できなかったため、前回取得したブランチを表示しています。',
        'The remote could not be reached, so its branches are as last fetched.',
      );
    }
    const remote = [...new Set(there)]
      .filter((name) => isBranchName(name) && !local.includes(name))
      .sort(byName);
    return { ...(current && { current }), local, remote, ...(notice && { notice }) };
  }
  /**
   * Checks out another branch of the clone; one only `origin` has is fetched and
   * made here, tracking it. Nothing moves when a tracked file has changes, and Git
   * leaves ignored files as they are.
   */
  async switch(folder: string, branch: string) {
    if (!isBranchName(branch))
      throw Error(t('ブランチ名を確認してください。', 'Check the branch name.'));
    const git = (args: string[], options?: Parameters<GitProcess['run']>[2]) =>
      this.process.run(folder, args, options).then((value) => value.trim());
    if (await git(['status', '--porcelain', '--untracked-files=no', '--ignore-submodules']))
      throw Error(
        t(
          'コミットしていない変更があるため、ブランチを切り替えません。',
          'It has uncommitted changes, so the branch was not switched.',
        ),
      );
    if ((await git(['symbolic-ref', '--quiet', '--short', 'HEAD'], { codes: [0, 1] })) === branch)
      return;
    const here = await git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], {
      codes: [0, 1],
    });
    const tracking = `refs/remotes/origin/${branch}`;
    if (!here)
      await git(
        [
          ...this.transports(),
          'fetch',
          '--quiet',
          '--no-tags',
          '--no-recurse-submodules',
          'origin',
          `+refs/heads/${branch}:${tracking}`,
        ],
        { network: true, timeout: longTimeout },
      );
    // Checking out fetches the files of that version, so it may use the network.
    await git(
      [
        ...this.transports(),
        'switch',
        '--quiet',
        '--no-guess',
        '--no-overwrite-ignore',
        ...(here ? [branch] : ['--track', '-c', branch, tracking]),
      ],
      { network: true, timeout: longTimeout },
    );
  }
}
