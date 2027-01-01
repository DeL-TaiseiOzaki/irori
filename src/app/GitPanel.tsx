import { ContextMenu } from '@astryxdesign/core/ContextMenu';
import { DropdownMenu, DropdownMenuItem } from '@astryxdesign/core/DropdownMenu';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { countLabel, shortWhen } from './display';
import { createPortal, flushSync } from 'react-dom';
import { kindWord, knowledgeFolder } from '../domain/layers';
import { useEffect, useRef, useState } from 'react';
import type { Space } from '../domain/types';
import { classify } from '../domain/scopes';
import { baseName } from '../domain/paths';
import { Crumbs } from './NoteBar';
import type {
  GitCommit,
  GitConflict,
  GitDiff,
  GitIdentity,
  GitStatus,
  GitSubmodule,
  GitSyncAction,
  GitTarget,
} from '../domain/git';
import { Icon } from './Icon';
import { Button, IconButton, Segmented, NONE } from './controls';
import { useDraft } from './useDraft';
import { displayLocale, t } from '../domain/i18n';
import { ErrorMessage, errorText } from './ErrorMessage';
import { PublishDialog } from './GitHubPublish';
import { Dialog } from './Dialog';
import { AddSubmoduleDialog, RepositoryPicker, UnfetchedSubmodule } from './GitSubmodules';
import { authorComplete, HostGitAuthor, HostGitNote, LocalGitAuthor } from './HostGitAuthor';
import { SwitchBranchDialog } from './SwitchBranch';
import { Patch, ReviewPatch, ReviewNotesButton } from './GitReview';
import './git-panel.css';
const host = window.irori;
// A function so each entry is read in the language of the current render.
const stateNames = (): Record<string, string> => ({
  M: t('変更', 'Modified'),
  A: t('追加', 'Added'),
  D: t('削除', 'Deleted'),
  T: t('種別変更', 'Type changed'),
  '?': t('新規', 'New'),
  U: t('競合', 'Conflict'),
});

/** The layer's icon for a changed path, so a Schema change reads as one at a glance. */
function layerIcon(space: Space, path: string) {
  return ({ schema: 'schema', Knowledge_Base: 'book', contents: 'cloud' } as const)[
    classify(space, path)
  ];
}

/** The folder part shown dimmed before the name, without the Knowledge layer's own root. */
function shortFolder(space: Space, folder: string) {
  const root = knowledgeFolder(space) + '/';
  return classify(space, folder + 'x') === 'Knowledge_Base' && folder.startsWith(root)
    ? folder.slice(root.length)
    : folder;
}

/**
 * The Changes view of the brain on show: its repository, commits and diffs, and
 * those of each repository it holds as a submodule (ADR 022).
 */
export function GitPanel({
  space,
  onChanged,
  detailTarget,
  onReviewChange,
  onBusyChange,
  revision,
  beforeAction,
  held = false,
  unsaved,
  onDraftReview,
}: {
  space: Space;
  /** The open note's path while it has words its file does not: its change is not discarded. */
  unsaved?: string;
  onDraftReview: (text: string) => Promise<boolean>;
  onChanged: () => void;
  detailTarget: HTMLElement | null;
  onReviewChange: (reviewing: boolean) => void;
  onBusyChange: (busy: boolean) => void;
  revision: number;
  beforeAction: () => Promise<boolean>;
  /**
   * A run works in the vault: a pull or merge, which would change its files under
   * it, waits; staging, commits, pushes and fetches go on (ADR 020 D5).
   */
  held?: boolean;
}) {
  const [submodules, setSubmodules] = useState<GitSubmodule[]>([]),
    [repository, setRepository] = useState(''),
    [adding, setAdding] = useState(false),
    [fetching, setFetching] = useState(false),
    [fetchError, setFetchError] = useState(''),
    [panelBusy, setPanelBusy] = useState(false),
    [own, setOwn] = useState(0);
  useEffect(() => {
    setRepository('');
    setSubmodules([]);
  }, [space.scopeId]);
  useEffect(() => {
    let cancelled = false;
    void host
      .gitSubmodules(space.scopeId)
      .then((value) => {
        if (!cancelled) setSubmodules(value.submodules);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [space.scopeId, revision, own]);
  const shown = submodules.find((m) => m.path === repository);
  // A submodule that went away (another device removed it) shows the vault again.
  useEffect(() => {
    if (repository && submodules.length && !shown) setRepository('');
  }, [submodules]);
  function busy(value: boolean) {
    setPanelBusy(value);
    onBusyChange(value);
  }
  async function fetchSubmodule(path: string) {
    if (fetching || !(await beforeAction())) return;
    setFetching(true);
    setFetchError('');
    onBusyChange(true);
    try {
      setSubmodules((await host.gitSubmoduleInit(space.scopeId, path)).submodules);
    } catch (e) {
      setFetchError(errorText(e));
    } finally {
      setFetching(false);
      onBusyChange(false);
      setOwn((n) => n + 1);
      onChanged();
    }
  }
  return (
    <div className="git-sidebar" role="region" aria-label={t('ソース管理', 'Source control')}>
      {submodules.length > 0 && (
        <RepositoryPicker
          name={space.name}
          submodules={submodules}
          value={repository}
          disabled={panelBusy || fetching}
          onChange={(value) => {
            setFetchError('');
            setRepository(value);
          }}
        />
      )}
      {shown && !shown.initialized ? (
        <UnfetchedSubmodule
          submodule={shown}
          busy={fetching}
          error={fetchError}
          onFetch={() => void fetchSubmodule(shown.path)}
        />
      ) : (
        <RepositoryPanel
          key={`${space.scopeId}\0${shown ? shown.path : ''}`}
          space={space}
          repository={shown ? shown.path : ''}
          onBusy={busy}
          onChanged={() => {
            setOwn((n) => n + 1);
            onChanged();
          }}
          onAddSubmodule={() => setAdding(true)}
          detailTarget={detailTarget}
          onReviewChange={onReviewChange}
          externalRevision={revision}
          beforeAction={beforeAction}
          held={held}
          unsaved={unsaved}
          submodules={submodules.map((item) => item.path)}
          onDraftReview={onDraftReview}
        />
      )}
      {adding && (
        <AddSubmoduleDialog
          onCancel={() => setAdding(false)}
          add={async (value) => {
            if (panelBusy || !(await beforeAction()))
              throw Error(t('別の操作を実行中です。', 'Another operation is running.'));
            onBusyChange(true);
            try {
              const next = await host.gitSubmoduleAdd(space.scopeId, value);
              setSubmodules(next.submodules);
              setAdding(false);
            } finally {
              onBusyChange(false);
              setOwn((n) => n + 1);
              onChanged();
            }
          }}
        />
      )}
    </div>
  );
}

function RepositoryPanel({
  space,
  repository,
  onBusy,
  onChanged,
  onAddSubmodule,
  detailTarget,
  onReviewChange,
  externalRevision,
  beforeAction,
  held,
  unsaved,
  submodules,
  onDraftReview,
}: {
  space: Space;
  unsaved?: string;
  /** The folders of the vault's submodules. */
  submodules: string[];
  onDraftReview: (text: string) => Promise<boolean>;
  /** A submodule's folder, or empty for the vault's own repository. */
  repository: string;
  onBusy: (busy: boolean) => void;
  onChanged: () => void;
  onAddSubmodule: () => void;
  detailTarget: HTMLElement | null;
  onReviewChange: (reviewing: boolean) => void;
  externalRevision: number;
  beforeAction: () => Promise<boolean>;
  held: boolean;
}) {
  const heldNote = held
    ? t(
        `この ${kindWord(space)} でエージェントが実行中です。ファイルを書き換える Pull と統合は、実行が終わってからできます。`,
        `An agent runs in this ${kindWord(space)}. Pull and merge, which change its files, can be done once the run ends.`,
      )
    : undefined;
  // A vault on an SSH host is committed and synced there, by the host's Git (ADR 087).
  const onHost = !!space.host;
  const target: GitTarget = repository ? { scopeId: space.scopeId, repository } : space.scopeId;
  // Paths Git reports are the repository's; the vault's layers are decided from its root.
  const prefix = repository ? repository + '/' : '';
  const label = repository ? `${space.name} / ${repository}` : space.name;
  const [status, setStatus] = useState<GitStatus>(),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    // Heard, not shown: a row that leaves the list is answer enough.
    [quiet, setQuiet] = useState(false);
  const [busy, setBusy] = useState(false),
    [tab, setTab] = useState<'changes' | 'history'>('changes');
  const [selection, setSelection] = useState<{ path: string; staged: boolean }>();
  const [diff, setDiff] = useState<GitDiff>(),
    [conflict, setConflict] = useState<GitConflict>(),
    [resolution, setResolution] = useState('');
  const [confirmation, setConfirmation] = useState<GitSyncAction>();
  // The file whose change is asked to be discarded.
  const [discarding, setDiscarding] = useState<string>();
  const [publishing, setPublishing] = useState(false),
    [switching, setSwitching] = useState(false),
    [removingLock, setRemovingLock] = useState(false);
  const lockAsk = useRef<HTMLButtonElement>(null);
  const [history, setHistory] = useState<GitCommit[]>([]),
    [more, setMore] = useState(false),
    [commit, setCommit] = useState<GitCommit>(),
    // Not there until the answer is, and `null` when the read failed.
    [commitPatch, setCommitPatch] = useState<string | null>();
  const [revision, setRevision] = useState(0);
  const [loadingReview, setLoadingReview] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const alive = useRef(true),
    active = useRef(false),
    reads = useRef(0),
    commitReads = useRef(0),
    statusReads = useRef(0),
    shownReview = useRef(''),
    reviewInFlight = useRef<{ target: string; again: boolean }>(undefined);
  const [reviewRepeat, setReviewRepeat] = useState(0);
  const resolutionDraft = useRef<{ path: string; text: string } | undefined>(undefined);
  const messageDraft = useDraft(
    repository
      ? { scopeId: space.scopeId, kind: 'git-commit', repository }
      : { scopeId: space.scopeId, kind: 'git-commit' },
    space.root,
  );
  const message = messageDraft.text;
  const resolutionPath =
    resolutionDraft.current?.path ??
    (selection && status?.changes.find((entry) => entry.path === selection.path)?.conflict
      ? selection.path
      : undefined);
  const storedResolution = useDraft(
    resolutionPath
      ? {
          scopeId: space.scopeId,
          kind: 'git-resolution',
          path: prefix + resolutionPath,
        }
      : null,
    space.root,
  );
  const draftBlocked =
    !messageDraft.ready ||
    messageDraft.pending ||
    !!messageDraft.error ||
    (!!resolutionPath &&
      (!storedResolution.ready || storedResolution.pending || !!storedResolution.error));
  const confirmationVersion = useRef('');
  const conflictDirty = !!conflict && resolution !== (conflict.working ?? '');
  // A refresh of the conflict on screen keeps it resolvable: the host compares
  // versions, so a click is never lost to a brief re-read. Only a conflict that is
  // not the selected file's (still loading, or another file's) cannot be resolved.
  const conflictShown = !!conflict && conflict.path === selection?.path;
  const reviewing = tab === 'history' ? !!commit : !!selection || notesOpen;
  useEffect(() => {
    onReviewChange(reviewing);
  }, [reviewing, onReviewChange]);
  useEffect(
    () => () => {
      onReviewChange(false);
      onBusy(false);
    },
    [],
  );
  // A draft being saved holds the window for a moment; one that cannot be saved is
  // reported here and holds only the panel's own actions (#878).
  const draftSaving =
    (!messageDraft.error && (!messageDraft.ready || messageDraft.pending)) ||
    (!!resolutionPath &&
      !storedResolution.error &&
      (!storedResolution.ready || storedResolution.pending));
  useEffect(() => {
    onBusy(busy || conflictDirty || draftSaving);
  }, [busy, conflictDirty, draftSaving]);
  function accept(value: GitStatus) {
    if (alive.current) {
      setStatus(value);
      setRevision((n) => n + 1);
    }
  }
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      reads.current++;
      commitReads.current++;
    };
  }, [space.scopeId]);
  useEffect(() => {
    if (active.current || conflictDirty) return;
    let cancelled = false;
    const generation = ++statusReads.current;
    void host
      .gitStatus(target)
      .then((value) => {
        if (!cancelled && generation === statusReads.current) accept(value);
      })
      .catch((e) => {
        if (!cancelled && generation === statusReads.current && alive.current)
          setError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [space.scopeId, externalRevision, conflictDirty]);
  // Who a commit carries is Git's configuration: on an SSH host, there (ADR 087), else this
  // device's (#884). It is read again with each status, so an author set in a terminal
  // shows after a refresh.
  const [hostAuthor, setHostAuthor] = useState<{ identity?: GitIdentity; error?: string }>({});
  const gitReady = !!status?.available;
  useEffect(() => {
    if (!gitReady) return;
    let live = true;
    void host.gitIdentity(target).then(
      (identity) => live && setHostAuthor({ identity }),
      (e) => live && setHostAuthor({ error: errorText(e) }),
    );
    return () => {
      live = false;
    };
  }, [space.scopeId, repository, gitReady, revision]);
  async function perform(fn: () => Promise<GitStatus | void>, success = '', unseen = false) {
    if (active.current) {
      setNotice(t('別の Git 操作を実行中です。', 'Another Git operation is running.'));
      return;
    }
    active.current = true;
    statusReads.current++;
    setBusy(true);
    onBusy(true);
    setError('');
    setNotice('');
    setQuiet(unseen);
    setConfirmation(undefined);
    try {
      if (!(await messageDraft.flush()) || !(await storedResolution.flush())) {
        throw Error(t('下書きを保存できませんでした。', 'Could not save the draft.'));
      }
      if (!(await beforeAction())) return;
      const value = await fn();
      if (value) accept(value);
      // What Git adds of its own is shown.
      if (value?.notice) setQuiet(false);
      if (alive.current) setNotice(value?.notice ? `${success} ${value.notice}` : success);
    } catch (e) {
      if (alive.current) setError(errorText(e));
      // A failed command may still change Git state (for example a merge conflict).
      try {
        accept(await host.gitStatus(target));
      } catch (e) {
        if (alive.current) setError(errorText(e));
      }
    } finally {
      if (alive.current) {
        setBusy(false);
      }
      active.current = false;
      onChanged();
    }
  }
  useEffect(() => {
    if (tab !== 'changes') {
      // Leaving the changes view discards its in-flight read, so the flag that
      // reports one (aria-busy) must not survive.
      reads.current++;
      shownReview.current = '';
      reviewInFlight.current = undefined;
      setLoadingReview(false);
      return;
    }
    if (!selection) {
      shownReview.current = '';
      reviewInFlight.current = undefined;
      setDiff(undefined);
      setConflict(undefined);
      setLoadingReview(false);
      return;
    }
    const reviewed = `${selection.path}:${selection.staged}`;
    // A file event re-reads the same target. Replace what is on screen only when
    // the target itself changed; otherwise refresh it in place, so a burst of
    // events cannot leave the reader looking at the loading text.
    // A refresh of the file already being read waits for that read instead of
    // restarting it, and queues one repeat so the newest state still arrives.
    if (reviewInFlight.current?.target === reviewed) {
      reviewInFlight.current.again = true;
      return;
    }
    const replacing = shownReview.current !== reviewed;
    shownReview.current = reviewed;
    const entry = status?.changes.find((c) => c.path === selection.path);
    if (!entry) {
      shownReview.current = '';
      reviewInFlight.current = undefined;
      setSelection(undefined);
      return;
    }
    const conflicted = !!entry.conflict && !entry.blocked;
    const generation = ++reads.current;
    reviewInFlight.current = { target: reviewed, again: false };
    // The read is still in flight either way — callers and assistive technology
    // read that from aria-busy — but only a new target blanks what is shown.
    setLoadingReview(true);
    if (replacing) setDiff(undefined);
    // A resolved file must lose its conflict state even during an in-place
    // refresh: it is what re-enables the ordinary status reads.
    if (!resolutionDraft.current && (replacing || !conflicted)) setConflict(undefined);
    const fetch = conflicted
      ? host.gitConflict(target, selection.path).then((value) => {
          if (generation === reads.current && alive.current) {
            setConflict(value);
            setResolution(
              resolutionDraft.current?.path === value.path
                ? resolutionDraft.current.text
                : (value.working ?? ''),
            );
          }
        })
      : host.gitDiff(target, selection.path, selection.staged).then((value) => {
          if (generation === reads.current && alive.current) setDiff(value);
        });
    void fetch
      .catch((e) => {
        if (generation === reads.current && alive.current) setError(errorText(e));
      })
      .finally(() => {
        if (generation !== reads.current || !alive.current) return;
        const repeat = reviewInFlight.current?.again;
        reviewInFlight.current = undefined;
        // The queued repeat re-runs this effect, so the branch between a diff
        // and a conflict is decided from the state that exists by then.
        if (repeat) setReviewRepeat((value) => value + 1);
        else setLoadingReview(false);
      });
  }, [selection, revision, tab, reviewRepeat]);
  // A confirmation is for the lock it was asked about.
  useEffect(() => setRemovingLock(false), [status?.lock]);
  async function loadHistory(append = false) {
    const page = await host.gitHistory(target, append ? history.length : 0);
    if (alive.current) {
      setHistory((previous) => (append ? [...previous, ...page.commits] : page.commits));
      setMore(page.more);
    }
  }
  /** The list again, and with it the chosen commit's diff where that could not be read. */
  async function readHistory() {
    if (commit && commitPatch === null) void showCommit(commit);
    await loadHistory();
  }
  async function showCommit(value: GitCommit) {
    const generation = ++commitReads.current;
    setCommit(value);
    setCommitPatch(undefined);
    try {
      const patch = await host.gitCommitDiff(target, value.oid);
      if (generation === commitReads.current && alive.current) setCommitPatch(patch);
    } catch (e) {
      if (generation === commitReads.current && alive.current) {
        setCommitPatch(null);
        setError(errorText(e));
      }
    }
  }
  if (!status)
    return (
      <p className="git-empty" role={error ? 'alert' : 'status'}>
        {error || t('リポジトリを確認しています…', 'Checking the repository…')}
      </p>
    );
  if (!status.available)
    return status.initializable ? (
      <div className="git-empty-state">
        <EmptyState
          isCompact
          headingLevel={2}
          title={t('Git 未設定', 'Not in Git')}
          actions={
            <Button
              variant="primary"
              label={t('Git を始める', 'Start Git')}
              disabled={busy}
              onClick={() =>
                void perform(
                  () => host.gitInit(space.scopeId),
                  t('Git を始めました。', 'Git started.'),
                )
              }
            />
          }
        />
        {error && <ErrorMessage className="git-notice error" text={error} />}
      </div>
    ) : (
      <div className="git-empty-state">
        <EmptyState
          isCompact
          headingLevel={2}
          title={
            status.missing
              ? t('Git が見つかりません', 'Git is not installed')
              : t('Git リポジトリがありません', 'No Git repository')
          }
          description={status.detail}
        />
      </div>
    );
  const staged = status.changes.filter((c) => ![' ', '?'].includes(c.index) && !c.conflict);
  const unstaged = status.changes.filter((c) => c.worktree !== ' ' || c.conflict);
  const conflicts = status.changes.filter((c) => c.conflict);
  const chosen = status.changes.find((c) => c.path === selection?.path);
  const canCommit =
    !draftBlocked &&
    !!status.branch &&
    status.operation !== 'other' &&
    !conflicts.length &&
    !staged.some((c) => c.blocked) &&
    (!onHost || authorComplete(hostAuthor.identity)) &&
    (!!staged.length || status.operation === 'merge');
  const canSync = !!status.remote && !!status.head && !!status.branch;
  const remoteLabel = `${status.remote?.label ?? t('リモート未設定', 'No remote set')} / ${status.remote?.branch ?? ''}`;
  const confirmLabels: Record<GitSyncAction, string> = {
    fetch: t('取得', 'Fetch'),
    pull: t('Pull', 'Pull'),
    merge: t('統合', 'Merge'),
    push: t('Push', 'Push'),
  };
  function confirm(action: GitSyncAction) {
    confirmationVersion.current = status!.version;
    setConfirmation(action);
  }
  async function resolveConflict(text: string | null) {
    if (!selection || !conflict) return;
    const acknowledged = storedResolution.snapshot().record?.revision;
    // A re-read of this conflict still in flight would describe the file before this
    // resolution. Drop it; the status refresh that follows reads the file again.
    reads.current++;
    reviewInFlight.current = undefined;
    setLoadingReview(false);
    let value: GitStatus;
    try {
      value = await host.gitResolve(target, selection.path, text, conflict.version);
    } catch (error) {
      // The file may have changed underneath. A conflicted file's status stays
      // the same, so read the conflict itself again now: the next attempt then
      // compares with what is on disk, not with a file event still on its way.
      const fresh = await host.gitConflict(target, selection.path).catch(() => undefined);
      if (fresh && alive.current && fresh.path === selection.path) setConflict(fresh);
      throw error;
    }
    if (!(await storedResolution.clear(acknowledged)))
      throw Error(t('下書きの完了を保存できませんでした。', 'Could not mark the draft complete.'));
    resolutionDraft.current = undefined;
    return value;
  }
  return (
    <>
      <div className="git-repository-bar">
        <div className="git-branch">
          <Icon name="branch" size={14} />
          <Button
            variant="ghost"
            className="git-branch-switch"
            label={t('ブランチを切り替え', 'Switch branch')}
            title={t('ブランチを切り替え', 'Switch branch')}
            disabled={busy || conflictDirty || draftBlocked}
            onClick={() => setSwitching(true)}
          >
            <strong>{status.branch ?? 'detached HEAD'}</strong>
          </Button>
          <Icon name="arrow" size={12} className="git-arrow" />
          <span className="git-remote">{remoteLabel}</span>
          <span className="git-ahead">
            {status.ahead === undefined
              ? t('未取得', 'Not fetched')
              : `↑${status.ahead} ↓${status.behind}`}
          </span>
        </div>
        {status.remote && status.remote.fetchLabel !== status.remote.label && (
          <small>
            {t('受信元', 'Fetches from')}: {status.remote.fetchLabel}
          </small>
        )}
        {onHost && <HostGitNote space={space} />}
        {!status.remote &&
          !repository &&
          !onHost &&
          (status.head && status.branch ? (
            <Button
              className="git-publish"
              label={t('GitHub に公開…', 'Publish to GitHub…')}
              icon={<Icon name="up" size={14} />}
              disabled={busy || conflictDirty || draftBlocked || status.operation !== 'none'}
              onClick={() => setPublishing(true)}
            />
          ) : null)}
        <small className="git-sr-only">
          {status.ahead === undefined
            ? t('未取得', 'Not fetched')
            : t(
                `送信待ち ${status.ahead} commit ・ 受信待ち ${status.behind} commit`,
                `${status.ahead} commit to send, ${status.behind} commit to receive`,
              )}
        </small>
      </div>
      <ReviewNotesButton
        space={space}
        repository={repository}
        disabled={busy || conflictDirty || draftBlocked}
        onOpen={() => {
          setTab('changes');
          setSelection(undefined);
          setNotesOpen(true);
        }}
      />
      <div className="git-toolbar">
        <IconButton
          variant="secondary"
          label={t('更新', 'Refresh')}
          icon={<Icon name="refresh" size={14} />}
          disabled={busy || conflictDirty || draftBlocked}
          onClick={() =>
            void perform(async () => {
              if (tab === 'history') await readHistory();
              return host.gitStatus(target);
            })
          }
        />
        <DropdownMenu
          placement="below"
          alignment="start"
          renderTrigger={(trigger) => (
            <IconButton
              {...trigger}
              variant="secondary"
              className="git-more-actions"
              label={t('その他の Git 操作', 'More Git actions')}
              icon={<Icon name="more" size={15} />}
            />
          )}
        >
          <DropdownMenuItem
            label="Fetch"
            isDisabled={busy || conflictDirty || draftBlocked || !canSync}
            onClick={() =>
              void perform(
                () => host.gitSync(target, 'fetch', status.version),
                t('取得しました。', 'Fetched.'),
              )
            }
          />
          <DropdownMenuItem
            label={<span title={heldNote}>{t('履歴を統合', 'Merge history')}</span>}
            isDisabled={
              busy || held || !canSync || !!status.changes.length || status.operation !== 'none'
            }
            onClick={() => confirm('merge')}
          />
          {status.remote?.repository && (
            <DropdownMenuItem
              label={t('GitHub を開く', 'Open on GitHub')}
              isDisabled={busy}
              onClick={() =>
                void host.gitOpenRepository(target).catch((e) => setError(errorText(e)))
              }
            />
          )}
          {!repository && (
            <DropdownMenuItem
              label={t('submodule を追加…', 'Add a submodule…')}
              isDisabled={busy || conflictDirty || draftBlocked || status.operation !== 'none'}
              onClick={onAddSubmodule}
            />
          )}
        </DropdownMenu>
        <Button
          className="git-pull"
          label="Pull"
          icon={<Icon name="down" size={14} />}
          disabled={
            busy ||
            held ||
            conflictDirty ||
            !canSync ||
            !!status.changes.length ||
            status.operation !== 'none'
          }
          title={heldNote}
          onClick={() => confirm('pull')}
        />
        <Button
          variant="primary"
          className="git-push"
          label="Push"
          icon={<Icon name="up" size={14} />}
          disabled={
            busy || conflictDirty || draftBlocked || !canSync || status.operation !== 'none'
          }
          onClick={() => confirm('push')}
        />
      </div>
      {onHost && (
        <HostGitAuthor
          space={space}
          identity={hostAuthor.identity}
          error={hostAuthor.error}
          disabled={busy}
          onSaved={(identity) => setHostAuthor({ identity })}
        />
      )}
      {!onHost && (
        <LocalGitAuthor
          identity={hostAuthor.identity}
          disabled={busy}
          read={() => host.gitIdentity(target)}
          onSaved={(identity) => setHostAuthor({ identity })}
        />
      )}
      {/* A commit needs a branch, which irori neither creates nor keeps changes across (#969). */}
      {!status.branch && status.changes.length > 0 && (
        <p className="git-notice git-warning git-detached" role="note">
          {t(
            'ブランチ上にない（detached HEAD）ため、commit できません。ターミナルなどの Git でブランチを作るか切り替えてから commit してください（git switch -c <名前> なら、変更を保ったままブランチを作れます）。',
            'HEAD is detached (not on a branch), so nothing can be committed. Create or switch to a branch with Git in a terminal, then commit; git switch -c <name> makes one and keeps your changes.',
          )}
        </p>
      )}
      <form
        className="git-commit-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!canCommit || !message.trim()) return;
          void perform(
            async () => {
              const acknowledged = messageDraft.snapshot().record?.revision;
              const value = await host.gitCommit(target, message, status.version);
              if (!(await messageDraft.clear(acknowledged)))
                throw Error(
                  t('下書きの完了を保存できませんでした。', 'Could not mark the draft complete.'),
                );
              return value;
            },
            t('コミットしました。', 'Committed.'),
          );
        }}
      >
        <input
          aria-label={t('commit メッセージ', 'Commit message')}
          value={message}
          onChange={(e) => messageDraft.setText(e.target.value)}
          placeholder={t('メッセージ', 'Message')}
          maxLength={10000}
          disabled={busy || !messageDraft.ready}
          required
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          label={t('コミット', 'Commit')}
          icon={<Icon name="check" size={14} />}
          disabled={busy || !canCommit || !message.trim()}
        >
          {t('コミット', 'Commit')}
          {staged.length ? ` (${staged.length})` : ''}
        </Button>
      </form>
      {(messageDraft.error || storedResolution.error) && (
        <div className="git-notice error" role="alert">
          <p>{messageDraft.error || storedResolution.error}</p>
          <button
            onClick={() => void Promise.all([messageDraft.retry(), storedResolution.retry()])}
          >
            {t('再試行', 'Retry')}
          </button>
        </div>
      )}
      {(messageDraft.pending || storedResolution.pending) && (
        <p className="git-notice" aria-live="polite">
          {t('下書きを保存中…', 'Saving the draft…')}
        </p>
      )}
      {/* One pressed view at a time, with the group's own roving focus. */}
      <Segmented
        className="git-tabs"
        label={t('Git の表示', 'Git view')}
        value={tab}
        onValueChange={(selected) => {
          setTab(selected);
          if (selected === 'history') void perform(readHistory);
        }}
        options={[
          {
            value: 'changes',
            label: `${t('変更', 'Changes')} ${countLabel(status.changes.length + (status.omitted ?? 0))}`,
            disabled: busy || conflictDirty || draftBlocked,
          },
          {
            value: 'history',
            label: t('履歴', 'History'),
            icon: <Icon name="history" size={13} />,
            disabled: busy || conflictDirty || draftBlocked,
          },
        ]}
      />
      {error && <ErrorMessage className="git-notice error" text={error} />}
      {(notice || busy) && (
        <p className={quiet ? 'sr-only' : 'git-notice'} role="status">
          {busy ? t('Git 操作を実行中…', 'Running Git operation…') : notice}
        </p>
      )}
      {status.operation !== 'none' && (
        <p className="git-notice git-warning" role="status">
          {status.operation === 'merge'
            ? t(
                `履歴の統合中です（未解決 ${conflicts.length} 件）。`,
                `Merging history (${conflicts.length} unresolved).`,
              )
            : t('rebase・cherry-pick 等が進行中です。', 'A rebase or cherry-pick is in progress.')}
        </p>
      )}
      {/* Git changes nothing while its index is locked: wait, or remove a lock left over (#910). */}
      {status.lock && (
        <div
          className="git-notice git-warning git-lock"
          role="region"
          aria-label={t('Git のロックファイル', "Git's lock file")}
        >
          <p>
            {t(
              `Git のロックファイル（index.lock）があります（${shortWhen(status.lock)} に更新）。これがある間は、ステージ・commit・Pull などができません。ターミナル、エディタの Git 連携、Git のアプリ、同期ツールなどで Git が動いていれば、終わるまで待ってください。どれも動いていなければ、中断された Git 操作が残したもので、削除できます。`,
              `Git's lock file (index.lock) is here (last changed ${shortWhen(status.lock)}). While it is, nothing can be staged, committed or pulled. If Git is running in a terminal, an editor's Git integration, a Git app or a sync tool, wait for it to finish. If none is running, an interrupted Git operation left it, and it can be removed.`,
            )}
          </p>
          {removingLock ? (
            <>
              <p>
                {t(
                  'Git を使うプログラムがすべて終わっていることを確かめてから削除してください。動いている Git のロックファイルを削除すると、リポジトリが壊れることがあります。',
                  'Make sure every program that uses Git has finished before removing it. Removing the lock file of a Git that is running can damage the repository.',
                )}
              </p>
              <div className="actions">
                {/* The question takes the focus from the button that asked it, on its safe answer. */}
                <Button
                  label={t('戻る', 'Back')}
                  disabled={busy}
                  autoFocus
                  onClick={(event) => {
                    // Back where it was asked: the focus returns to the button that asked,
                    // ringed when a key, not the pointer, answered (a key's click has no detail).
                    flushSync(() => setRemovingLock(false));
                    lockAsk.current?.focus({ focusVisible: event.detail === 0 });
                  }}
                />
                <Button
                  variant="primary"
                  label={t('ロックファイルを削除', 'Remove the lock file')}
                  disabled={busy}
                  onClick={() =>
                    void perform(
                      async () => {
                        const next = await host.gitRemoveLock(target, status.lock!);
                        setRemovingLock(false);
                        return next;
                      },
                      t('ロックファイルを削除しました。', 'Removed the lock file.'),
                    )
                  }
                />
              </div>
            </>
          ) : (
            <button
              ref={lockAsk}
              type="button"
              disabled={busy}
              onClick={() => setRemovingLock(true)}
            >
              {t('ロックファイルを削除…', 'Remove the lock file…')}
            </button>
          )}
        </div>
      )}
      {!!status.omitted && tab === 'changes' && (
        <p className="git-notice git-warning" role="note">
          {t(
            `変更が多いため、${status.changes.length.toLocaleString(displayLocale())} 件だけを表示しています（ほか ${status.omitted.toLocaleString(displayLocale())} 件）。表示された分を追加して commit すると、残りが表示されます。commit しないファイルやフォルダは .gitignore に加えてください。`,
            `There are too many changes to list: ${status.changes.length.toLocaleString(displayLocale())} are shown and ${status.omitted.toLocaleString(displayLocale())} more are not. Stage and commit those shown, and the rest appear. Add files and folders you do not commit to .gitignore.`,
          )}
        </p>
      )}
      <div
        className="git-list"
        aria-label={
          tab === 'changes'
            ? t('変更ファイル', 'Changed files')
            : t('commit 履歴', 'Commit history')
        }
      >
        {tab === 'changes' ? (
          <>
            {[
              { title: t('ステージ済みの変更', 'Staged changes'), entries: staged, staged: true },
              { title: t('変更', 'Changes'), entries: unstaged, staged: false },
            ].map((group) => (
              <section key={group.title}>
                <h3>
                  {group.title}
                  <span>{group.entries.length}</span>
                  <button
                    className="git-stage-all"
                    disabled={
                      busy ||
                      conflictDirty ||
                      status.operation === 'other' ||
                      !group.entries.some(
                        (entry) => !entry.conflict && (group.staged || !entry.blocked),
                      )
                    }
                    onClick={() =>
                      void perform(
                        () =>
                          host.gitStageMany(
                            target,
                            group.entries
                              .filter(
                                (entry) => !entry.conflict && (group.staged || !entry.blocked),
                              )
                              .map((entry) => entry.path),
                            !group.staged,
                            status.version,
                          ),
                        group.staged
                          ? t('対象をすべて外しました。', 'Unstaged everything.')
                          : t('すべて追加しました。', 'Staged all.'),
                        true,
                      )
                    }
                  >
                    {group.staged ? t('すべて解除', 'Unstage all') : t('すべて追加', 'Stage all')}
                  </button>
                </h3>
                {!group.entries.length && <p className="muted">{NONE}</p>}
                {group.entries.map((entry) => {
                  const folder = entry.path.includes('/')
                    ? entry.path.slice(0, entry.path.lastIndexOf('/') + 1)
                    : '';
                  const state = entry.conflict ? 'U' : group.staged ? entry.index : entry.worktree;
                  // Why irori leaves the file alone, and what the person can do instead.
                  const excluded =
                    entry.blocked &&
                    `${entry.blocked} ${
                      group.staged
                        ? t(
                            'ステージされたままでは commit できません。ステージから外してください。',
                            'It cannot be committed while staged. Unstage it.',
                          )
                        : t(
                            'irori からはステージできません。名前を変えるか、.gitignore に加えるか、ターミナルなどの Git で扱ってください。',
                            'irori cannot stage it. Rename it, add it to .gitignore, or use Git in a terminal.',
                          )
                    }`;
                  // Only what is not staged is given up, and never under unsaved words.
                  const discardable =
                    !group.staged &&
                    !entry.conflict &&
                    !entry.blocked &&
                    status.operation !== 'other' &&
                    !entry.path.endsWith('/') &&
                    !(repository === '' && submodules.includes(entry.path)) &&
                    unsaved !== prefix + entry.path;
                  const row = (
                    <div className="git-file-row" key={entry.path}>
                      <button
                        className="git-file"
                        aria-pressed={
                          selection?.path === entry.path && selection.staged === group.staged
                        }
                        disabled={busy || conflictDirty || draftBlocked}
                        onClick={() => {
                          setError('');
                          setSelection({ path: entry.path, staged: group.staged });
                        }}
                        title={excluded ? `${entry.path}\n${excluded}` : entry.path}
                      >
                        <Icon
                          name={layerIcon(space, prefix + entry.path)}
                          size={14}
                          className={`git-layer ${classify(space, prefix + entry.path)}`}
                        />
                        <span className="git-path">
                          <span className="git-folder">
                            {prefix ? folder : shortFolder(space, folder)}
                          </span>
                          {entry.path.slice(folder.length)}
                        </span>
                        <span className={`git-file-state state-${state === '?' ? 'new' : state}`}>
                          {entry.conflict
                            ? t('競合', 'Conflict')
                            : (stateNames()[state] ?? t('変更', 'Modified'))}
                        </span>
                        {excluded && (
                          <small className="git-excluded" title={excluded}>
                            {t('対象外', 'Excluded')}
                            <span className="git-sr-only">{`: ${excluded}`}</span>
                          </small>
                        )}
                      </button>
                      {discardable && (
                        <button
                          className="git-discard-file"
                          aria-label={t(`${entry.path} の変更を破棄`, `Discard ${entry.path}`)}
                          title={t('破棄', 'Discard')}
                          disabled={busy || held || conflictDirty || draftBlocked}
                          onClick={() => setDiscarding(entry.path)}
                        >
                          <Icon name="revert" size={13} />
                        </button>
                      )}
                      <button
                        className="git-stage-file"
                        aria-label={
                          group.staged
                            ? t(`${entry.path} をステージから外す`, `Unstage ${entry.path}`)
                            : t(`${entry.path} をステージする`, `Stage ${entry.path}`)
                        }
                        title={
                          group.staged ? t('ステージから外す', 'Unstage') : t('ステージ', 'Stage')
                        }
                        disabled={
                          busy ||
                          conflictDirty ||
                          entry.conflict ||
                          status.operation === 'other' ||
                          (!group.staged && !!entry.blocked)
                        }
                        onClick={() =>
                          void perform(
                            () =>
                              host.gitStageMany(
                                target,
                                [entry.path],
                                !group.staged,
                                status.version,
                              ),
                            group.staged
                              ? t('ステージから外しました。', 'Unstaged.')
                              : t('ステージに追加しました。', 'Staged.'),
                            true,
                          )
                        }
                      >
                        <Icon name={group.staged ? 'minus' : 'plus'} size={13} />
                      </button>
                    </div>
                  );
                  return discardable ? (
                    <ContextMenu
                      key={entry.path}
                      label={t(`${entry.path} の操作`, `Actions for ${entry.path}`)}
                      menuContent={
                        <DropdownMenuItem
                          icon={<Icon name="revert" size={15} />}
                          label={t('破棄', 'Discard')}
                          isDisabled={busy || held || conflictDirty || draftBlocked}
                          onClick={() => setDiscarding(entry.path)}
                        />
                      }
                    >
                      {row}
                    </ContextMenu>
                  ) : (
                    row
                  );
                })}
              </section>
            ))}
          </>
        ) : (
          <>
            {!history.length && <p className="git-empty">{NONE}</p>}
            {history.map((item) => (
              <button
                key={item.oid}
                className="git-history-item"
                title={item.subject}
                aria-pressed={commit?.oid === item.oid}
                disabled={busy}
                onClick={() => void showCommit(item)}
              >
                <strong>{item.subject}</strong>
                <small>
                  {item.author}
                  {t(' ・ ', ' · ')}
                  {new Date(item.date).toLocaleString(displayLocale(), {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </small>
                <code>{item.oid.slice(0, 8)}</code>
              </button>
            ))}
            {more && (
              <button
                className="git-more-history"
                disabled={busy}
                onClick={() => void perform(() => loadHistory(true))}
              >
                {t('以前の履歴を表示', 'Show earlier history')}
              </button>
            )}
          </>
        )}
      </div>
      {reviewing &&
        detailTarget &&
        createPortal(
          <section
            className="git-detail git-workspace-detail"
            aria-label={t('Git の差分', 'Git diff')}
            aria-busy={loadingReview}
          >
            <header className="stage-bar">
              <Crumbs
                space={space}
                items={[
                  { icon: 'branch', label: t('変更', 'Changes') },
                  ...(tab === 'history'
                    ? [{ icon: 'history' as const, label: t('履歴', 'History') }]
                    : []),
                ]}
                here={
                  tab === 'history'
                    ? commit?.subject
                    : selection
                      ? baseName(selection.path)
                      : t('レビューの指摘', 'Review notes')
                }
              />
              <div className="stage-actions git-review-navigation">
                {tab === 'changes' && selection && (
                  <span className={`diff-kind ${chosen?.conflict ? 'conflict' : ''}`}>
                    {chosen?.conflict
                      ? t('競合', 'Conflict')
                      : selection.staged
                        ? t('ステージ済み差分', 'Staged diff')
                        : t('作業差分', 'Working diff')}
                  </span>
                )}
                {selection && diff && !chosen?.conflict && (
                  <Button
                    variant="secondary"
                    size="md"
                    label={
                      selection.staged ? t('ステージから外す', 'Unstage') : t('ステージ', 'Stage')
                    }
                    icon={<Icon name={selection.staged ? 'minus' : 'plus'} size={14} />}
                    disabled={
                      busy ||
                      status.operation === 'other' ||
                      (!selection.staged && !!chosen?.blocked)
                    }
                    onClick={() =>
                      void perform(
                        () =>
                          host.gitStage(target, selection.path, !selection.staged, diff.version),
                        selection.staged
                          ? t('ステージから外しました。', 'Unstaged.')
                          : t('ステージに追加しました。', 'Staged.'),
                        true,
                      )
                    }
                  />
                )}
                <Button
                  variant="ghost"
                  size="md"
                  label={t('ノートに戻る', 'Back to the note')}
                  icon={<Icon name="back" size={14} />}
                  disabled={busy || conflictDirty || draftBlocked}
                  onClick={() => {
                    reads.current++;
                    commitReads.current++;
                    setSelection(undefined);
                    setCommit(undefined);
                    setNotesOpen(false);
                  }}
                />
              </div>
            </header>
            <div className="git-detail-body">
              {tab === 'history' ? (
                commit ? (
                  commitPatch === undefined ? (
                    <p className="git-empty">{t('差分を読み込み中…', 'Loading the diff…')}</p>
                  ) : (
                    commitPatch !== null && <Patch text={commitPatch} commit />
                  )
                ) : (
                  <div className="git-empty">
                    <Icon name="history" size={32} />
                    <h2>{t('commit を選ぶ', 'Choose a commit')}</h2>
                  </div>
                )
              ) : !selection ? (
                notesOpen ? (
                  <ReviewPatch
                    space={space}
                    repository={repository}
                    staged={false}
                    added={false}
                    disabled={busy}
                    onDraft={onDraftReview}
                  />
                ) : (
                  <div className="git-empty">
                    <Icon name="branch" size={32} />
                    <h2>{t('共有する変更を選ぶ', 'Choose a change to share')}</h2>
                  </div>
                )
              ) : conflict ? (
                <>
                  {storedResolution.ready &&
                    storedResolution.record?.text != null &&
                    resolutionDraft.current?.path !== conflict.path && (
                      <div
                        className="git-notice git-warning"
                        role="region"
                        aria-label={t('統合の下書きの復元', 'Restore the merge draft')}
                      >
                        <p>
                          {storedResolution.record.baseVersion === conflict.version
                            ? t('未完了の下書きがあります。', 'There is an unfinished draft.')
                            : t('Git の状態が変わりました。', 'The Git state has changed.')}
                        </p>
                        <details>
                          <summary>{t('保存済みの下書きを確認', 'View the saved draft')}</summary>
                          <pre>
                            {storedResolution.record.text || t('（空の内容）', '(empty content)')}
                          </pre>
                        </details>
                        <button
                          disabled={busy || draftBlocked}
                          onClick={() => {
                            const text = storedResolution.record!.text!;
                            resolutionDraft.current = { path: conflict.path, text };
                            setResolution(text);
                            storedResolution.setText(text, conflict.version);
                          }}
                        >
                          {t('下書きを編集に戻す', 'Restore the draft to editing')}
                        </button>
                      </div>
                    )}
                  <div className="git-conflict-versions">
                    {[
                      {
                        id: 'base',
                        label: t('共通の元データ', 'Common ancestor'),
                        value: conflict.base,
                      },
                      {
                        id: 'ours',
                        label: t('このブランチ', 'This branch'),
                        value: conflict.ours,
                      },
                      {
                        id: 'theirs',
                        label: t('取り込むブランチ', 'Incoming branch'),
                        value: conflict.theirs,
                      },
                    ].map((v) => (
                      <details key={v.id} open={v.id !== 'base'}>
                        <summary>
                          {v.label}
                          {v.value === undefined ? t('（ファイルなし）', '(no file)') : ''}
                        </summary>
                        <pre>
                          {v.value ??
                            t('この版にはファイルがありません。', 'This version has no file.')}
                        </pre>
                      </details>
                    ))}
                  </div>
                  {conflict.editable ? (
                    <div className="git-resolution">
                      <label>
                        {t('統合する内容', 'Merged content')}
                        <textarea
                          aria-label={t('統合する内容', 'Merged content')}
                          value={resolution}
                          disabled={busy || !storedResolution.ready}
                          onChange={(e) => {
                            resolutionDraft.current = {
                              path: conflict.path,
                              text: e.target.value,
                            };
                            setResolution(e.target.value);
                            storedResolution.setText(e.target.value, conflict.version);
                          }}
                          spellCheck={false}
                        />
                      </label>
                      <div className="actions">
                        {conflictDirty && (
                          <button
                            disabled={busy}
                            onClick={() => {
                              const text = conflict.working ?? '';
                              resolutionDraft.current = { path: conflict.path, text };
                              setResolution(text);
                              storedResolution.setText(text, conflict.version);
                            }}
                          >
                            {t('統合の編集を戻す', 'Revert the merge edit')}
                          </button>
                        )}
                        {(conflict.ours === undefined || conflict.theirs === undefined) && (
                          <button
                            disabled={busy || !conflictShown || draftBlocked}
                            onClick={() =>
                              void perform(
                                () => resolveConflict(null),
                                t('削除として解決しました。', 'Resolved as deleted.'),
                              )
                            }
                          >
                            {t('削除として解決', 'Resolve as deleted')}
                          </button>
                        )}
                        <Button
                          variant="primary"
                          label={t('統合内容を保存して解決', 'Save and resolve')}
                          disabled={busy || !conflictShown || draftBlocked}
                          onClick={() =>
                            void perform(
                              () => resolveConflict(resolution),
                              t('保存しました。', 'Saved.'),
                            )
                          }
                        />
                      </div>
                    </div>
                  ) : (
                    <p role="status">{conflict.detail}</p>
                  )}
                </>
              ) : diff ? (
                <ReviewPatch
                  space={space}
                  repository={repository}
                  diff={diff}
                  staged={selection.staged}
                  added={chosen?.index === '?'}
                  disabled={busy || loadingReview}
                  onDraft={onDraftReview}
                />
              ) : (
                loadingReview && (
                  <p className="git-empty">{t('差分を読み込み中…', 'Loading the diff…')}</p>
                )
              )}
            </div>
          </section>,
          detailTarget,
        )}
      {discarding !== undefined && (
        <Dialog label={t('変更を破棄', 'Discard changes')} onClose={() => setDiscarding(undefined)}>
          <form
            className="modal"
            onSubmit={(event) => {
              event.preventDefault();
              setDiscarding(undefined);
              void perform(
                () => host.gitDiscard(target, discarding, status.version),
                t('破棄しました。', 'Discarded.'),
                true,
              );
            }}
          >
            <h2>{t('変更を破棄', 'Discard changes')}</h2>
            <p className="mono">{prefix + discarding}</p>
            <div className="actions">
              <Button
                variant="ghost"
                size="md"
                label={t('キャンセル', 'Cancel')}
                data-autofocus
                onClick={() => setDiscarding(undefined)}
              />
              <Button type="submit" variant="primary" size="md" label={t('破棄', 'Discard')} />
            </div>
          </form>
        </Dialog>
      )}
      {switching && (
        <SwitchBranchDialog
          name={repository || space.name}
          load={() => host.gitBranches(target)}
          blocked={
            status.operation !== 'none'
              ? t('別の Git 操作が進行中です。', 'Another Git operation is in progress.')
              : status.changes.length
                ? t(
                    'commit していない変更があります。変更を commit してから切り替えます。',
                    'There are uncommitted changes. Commit them before switching.',
                  )
                : !status.head
                  ? t(
                      '最初の commit のあとで切り替えられます。',
                      'Branches can be switched after the first commit.',
                    )
                  : held
                    ? t(
                        `この ${kindWord(space)} でエージェントが実行中です。ファイルを書き換える切り替えは、実行が終わってからできます。`,
                        `An agent runs in this ${kindWord(space)}. Switching, which changes its files, can be done once the run ends.`,
                      )
                    : undefined
          }
          onCancel={() => setSwitching(false)}
          onSwitch={async (branch) => {
            if (active.current || !(await beforeAction()))
              throw Error(t('別の操作を実行中です。', 'Another operation is running.'));
            active.current = true;
            statusReads.current++;
            setBusy(true);
            onBusy(true);
            try {
              if (!(await messageDraft.flush()) || !(await storedResolution.flush()))
                throw Error(t('下書きを保存できませんでした。', 'Could not save the draft.'));
              const next = await host.gitSwitchBranch(target, branch, status.version);
              accept(next);
              setSwitching(false);
              setError('');
              setNotice(
                [t(`${branch} に切り替えました。`, `Switched to ${branch}.`), next.notice]
                  .filter(Boolean)
                  .join(' '),
              );
              if (tab === 'history') await loadHistory();
            } catch (e) {
              await host.gitStatus(target).then(accept, () => {});
              throw e;
            } finally {
              active.current = false;
              if (alive.current) setBusy(false);
              onBusy(false);
              onChanged();
            }
          }}
        />
      )}
      {publishing && (
        <PublishDialog
          suggestion={space.root.split(/[/\\]/).at(-1) ?? space.name}
          onCancel={() => setPublishing(false)}
          publish={async (value) => {
            if (active.current || !(await beforeAction()))
              throw Error(t('別の操作を実行中です。', 'Another operation is running.'));
            active.current = true;
            onBusy(true);
            try {
              const next = await host.gitPublish(space.scopeId, value, status.version);
              accept(next);
              setPublishing(false);
              setError('');
              setNotice(
                [
                  t(
                    `${value.owner}/${value.name} を公開しました。`,
                    `Published ${value.owner}/${value.name}.`,
                  ),
                  next.notice,
                ]
                  .filter(Boolean)
                  .join(' '),
              );
            } catch (e) {
              // A repository may exist on GitHub now even though sending failed.
              await host.gitStatus(target).then(accept, () => {});
              throw e;
            } finally {
              active.current = false;
              onBusy(false);
            }
          }}
        />
      )}
      {confirmation && (
        <div
          className="git-confirmation"
          role="region"
          aria-label={t('Git 操作の確認', 'Confirm Git action')}
        >
          <div>
            <strong>
              {`${label} / ${status.branch} ${t('と', 'and')} ${confirmation === 'push' ? remoteLabel : `${status.remote?.fetchLabel} / ${status.remote?.branch}`}`}
            </strong>
            {confirmation === 'push' && status.head && (
              <p className="mono">{status.head.slice(0, 8)}</p>
            )}
          </div>
          <div className="actions">
            <button disabled={busy} onClick={() => setConfirmation(undefined)}>
              {t('戻る', 'Back')}
            </button>
            <Button
              variant="primary"
              label={confirmLabels[confirmation]}
              disabled={busy}
              onClick={() =>
                void perform(
                  () => host.gitSync(target, confirmation, confirmationVersion.current),
                  confirmation === 'push'
                    ? t('送信しました。', 'Pushed.')
                    : t('受信しました。', 'Fetched.'),
                )
              }
            />
          </div>
        </div>
      )}
    </>
  );
}
