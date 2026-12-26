import {
  memo,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { t } from '../domain/i18n';
import { baseName } from '../domain/paths';
import { drawnChanges } from '../domain/reply-shown';
import type { RunChange, RunFile, RunSide } from '../domain/run-changes';
import { tabLabels } from '../domain/tab-labels';
import { htmlPreviewPattern, imageMimeType } from '../domain/viewers';
import { IconButton } from './controls';
import { Dialog } from './Dialog';
import { hostEvents } from './host-events';
import { Icon } from './Icon';
import { fileIcon } from './PageMark';
import { PathBase, PathOpenerContext, usePathTarget } from './path-links';
import { ReplyImage } from './reply/ReplyImage';
import { ReplyPage } from './reply/ReplyPage';
import { useLanguage } from './useLanguage';
import './run-changes.css';

const host = window.irori;

/** How many of a run's files are on show before the rest fold. */
const shownAtFirst = 5;

const made = (change: RunChange) =>
  change.kind === 'deleted'
    ? 2
    : htmlPreviewPattern.test(change.path)
      ? 0
      : imageMimeType(change.path)
        ? 1
        : 2;

/** The folder shown beside each file's name where another of the same vault has it, as on a tab. */
function useFolders(changes: RunChange[]) {
  return useMemo(() => {
    const folders = new Map<RunChange, string | undefined>();
    for (const vault of new Set(changes.map((change) => change.scopeId))) {
      const group = changes.filter((change) => change.scopeId === vault);
      const labels = tabLabels(group.map((change) => change.path));
      for (const change of group) folders.set(change, labels.get(change.path)?.folder);
    }
    return folders;
  }, [changes]);
}

function Counts({ change }: { change: RunChange }) {
  if (change.added === undefined || change.removed === undefined) return null;
  return (
    <span className="run-change-counts">
      {change.added > 0 && <span className="added">+{change.added}</span>}
      {change.removed > 0 && <span className="removed">−{change.removed}</span>}
    </span>
  );
}

/** What a run changed in one file, over the window. */
function Diff({
  change,
  folder,
  onOpen,
  onClose,
}: {
  change: RunChange;
  folder?: string;
  onOpen?: () => void;
  onClose: () => void;
}) {
  const name = baseName(change.path);
  return (
    <Dialog
      label={t(`${name} の変更`, `Changes to ${name}`)}
      className="modal-dialog run-diff"
      closeOnBackdrop
      onClose={onClose}
    >
      <header>
        <strong title={change.path}>
          {name}
          {folder && <small>{folder}</small>}
        </strong>
        <Counts change={change} />
        {onOpen && (
          <IconButton
            label={t('ファイルを開く', 'Open the file')}
            icon={<Icon name="file" size={15} />}
            onClick={() => {
              onClose();
              onOpen();
            }}
          />
        )}
        <IconButton
          label={t('閉じる', 'Close')}
          title={t('閉じる (Esc)', 'Close (Esc)')}
          icon={<Icon name="close" size={16} />}
          onClick={onClose}
        />
      </header>
      <pre>
        {change.diff!.map((line, index) => (
          <span
            key={index}
            className={{ '+': 'added', '-': 'removed', ' ': '', '…': 'gap' }[line.kind]}
          >
            {line.kind === '…' ? '⋯' : `${line.kind} ${line.text}`}
            {'\n'}
          </span>
        ))}
      </pre>
    </Dialog>
  );
}

/** One file a run changed: a press shows what changed, or else opens it. */
function Row({
  change,
  folder,
  vault,
  stand,
  onOpen,
}: {
  change: RunChange;
  /** Its folder, where another file on the list has its name. */
  folder?: string;
  /** The vault's name, for a file of another than the conversation's. */
  vault?: string;
  /** Where the file stands, on a list whose changes can be taken back or put there again. */
  stand?: RunFile['at'] | 'unknown';
  onOpen?: (change: RunChange) => void;
}) {
  const [diff, setDiff] = useState(false);
  const back = stand === 'before';
  const gone = change.kind === (back ? 'added' : 'deleted');
  const open = !gone && onOpen ? () => onOpen(change) : undefined;
  const press = change.diff?.length ? () => setDiff(true) : open;
  const name = baseName(change.path);
  const what =
    change.kind === 'added'
      ? t('作成', 'Created')
      : change.kind === 'deleted'
        ? t('削除', 'Deleted')
        : t('変更', 'Changed');
  return (
    <>
      <button
        type="button"
        className={`run-change ${change.kind}${back ? ' back' : ''}`}
        title={`${what}: ${change.path}`}
        disabled={!press}
        onClick={press}
      >
        <Icon name={fileIcon(change.path)} size={14} />
        <span className="run-change-name">{name}</span>
        {folder && <small className="run-change-folder">{folder}</small>}
        {vault && <small>{vault}</small>}
        <span className="sr-only">{what}</span>
        <Counts change={change} />
        {back && <span className="sr-only">{t('元に戻しました', 'Undone')}</span>}
        {stand === 'changed' && (
          <small className="run-change-stand">{t('あとで変更', 'Changed since')}</small>
        )}
        {stand === 'unknown' && (
          <small className="run-change-stand">{t('戻せません', "Can't undo")}</small>
        )}
      </button>
      {diff && (
        <Diff change={change} folder={folder} onOpen={open} onClose={() => setDiff(false)} />
      )}
    </>
  );
}

/** A page or a picture a run made, drawn; the file's line where it cannot be. */
function Made({
  change,
  root,
  children,
}: {
  change: RunChange;
  root: string;
  children: ReactNode;
}) {
  const link = usePathTarget(`${root}/${change.path}`, 'file');
  if (!link) return children;
  return made(change) === 0 ? (
    <ReplyPage link={link}>{children}</ReplyPage>
  ) : (
    <ReplyImage link={link} alt={baseName(change.path)} plain={false}>
      {children}
    </ReplyImage>
  );
}

/** Where a run's files stand now, looked at while its list is on show and as files change. */
function useStands(
  place: RefObject<HTMLElement | null>,
  changes: RunChange[],
  scopeId?: string,
  runId?: string,
) {
  const [files, setFiles] = useState<RunFile[]>([]);
  const [shown, setShown] = useState(false);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!scopeId || !place.current) return;
    const observer = new IntersectionObserver((entries) =>
      setShown(entries.at(-1)!.isIntersecting),
    );
    observer.observe(place.current);
    return () => observer.disconnect();
  }, [scopeId]);
  useEffect(() => {
    if (!shown || !scopeId || !runId) return;
    let live = true;
    let timer: number | undefined;
    const look = () =>
      host.runFiles(scopeId, runId).then(
        (found) => live && setFiles(found),
        // Without an answer nothing is offered.
        () => live && setFiles([]),
      );
    void look();
    const vaults = new Set(changes.map((change) => change.scopeId));
    const stop = hostEvents.onEvent((event) => {
      if (event.type !== 'files' || !vaults.has(event.scopeId)) return;
      clearTimeout(timer);
      timer = window.setTimeout(look, 300);
    });
    return () => {
      live = false;
      clearTimeout(timer);
      stop();
    };
  }, [shown, scopeId, runId, changes, again]);
  return { files, look: () => setAgain((count) => count + 1) };
}

/**
 * Takes back all a run changed, or puts it there again. It asks nothing first, since a
 * press on the same place undoes it, and it says how many files it means when not all.
 */
function TakeBack({
  side,
  count,
  total,
  onPut,
}: {
  side: RunSide;
  count: number;
  total: number;
  onPut: (side: RunSide) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="run-change more"
      title={
        side === 'after'
          ? t('戻したファイルを、実行後の内容にします', 'Puts the files back as the run left them')
          : t(
              'この実行中に変わったファイルを、実行前の内容に戻します',
              'Puts the files that changed during this run back as they were before it',
            )
      }
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void onPut(side).finally(() => setBusy(false));
      }}
    >
      <Icon name={side === 'before' ? 'revert' : 'redo'} size={14} />
      {side === 'after'
        ? t('もう一度反映', 'Apply again')
        : count === total
          ? t('元に戻す', 'Undo')
          : t(`${total} 件中 ${count} 件を元に戻す`, `Undo ${count} of ${total}`)}
    </button>
  );
}

/**
 * What a run made and changed (ADR 105), with its end: the pages and pictures first,
 * then the other files with their lines; past five, the rest fold. A page or picture the
 * run's `reply` already draws is a line here, not drawn a second time.
 */
export const RunChanges = memo(function RunChanges({
  changes,
  reply,
  scopeId,
  runId,
  onError,
}: {
  changes: RunChange[];
  reply: string;
  /** The conversation's owner and the run, where its changes can be taken back. */
  scopeId?: string;
  runId?: string;
  onError: (error: unknown) => void;
}) {
  useLanguage();
  const list = useRef<HTMLUListElement>(null);
  const { files, look } = useStands(list, changes, scopeId, runId);
  const at = new Map(files.map((file) => [`${file.scopeId}/${file.path}`, file.at]));
  const count = (stand: RunSide) => files.filter((file) => file.at === stand).length;
  const side = count('after') ? 'before' : count('before') ? 'after' : undefined;
  const standOf = (change: RunChange) =>
    side && (at.get(`${change.scopeId}/${change.path}`) ?? 'unknown');
  const folders = useFolders(changes);
  const drawn = useMemo(() => drawnChanges(reply, changes), [reply, changes]);
  const opener = useContext(PathOpenerContext);
  const base = useContext(PathBase);
  const [all, setAll] = useState(false);
  const sorted = [...changes].sort((a, b) => made(a) - made(b));
  const shown = all ? sorted : sorted.slice(0, shownAtFirst);
  const rootOf = (scopeId: string) =>
    opener?.roots.find((root) => root.scopeId === scopeId && !root.prefix)?.root;
  const open = opener && ((change: RunChange) => opener.open(change));
  return (
    <ul
      ref={list}
      className="run-changes"
      aria-label={t('この実行で変わったファイル', 'Files this run changed')}
    >
      {shown.map((change) => {
        const stand = standOf(change);
        const row = (
          <Row
            change={change}
            folder={folders.get(change)}
            stand={stand}
            vault={change.scopeId === base ? undefined : opener?.name(change.scopeId)}
            onOpen={rootOf(change.scopeId) ? open : undefined}
          />
        );
        const there = stand !== 'before' || change.kind !== 'added';
        const root =
          made(change) < 2 && there && !drawn.has(change) ? rootOf(change.scopeId) : undefined;
        return (
          <li key={`${change.scopeId}/${change.path}`}>
            {root ? (
              <Made change={change} root={root}>
                {row}
              </Made>
            ) : (
              row
            )}
          </li>
        );
      })}
      {sorted.length > shownAtFirst && (
        <li>
          <button
            type="button"
            className="run-change more"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all
              ? t('たたむ', 'Fewer')
              : t(
                  `ほか ${sorted.length - shownAtFirst} 件`,
                  `${sorted.length - shownAtFirst} more`,
                )}
          </button>
        </li>
      )}
      {side && (
        <li>
          <TakeBack
            side={side}
            count={count('after')}
            total={changes.length}
            onPut={(to) => host.putRunFiles(scopeId!, runId!, to).catch(onError).finally(look)}
          />
        </li>
      )}
    </ul>
  );
});

/** The same files in a run's record, as lines alone, in the same order. */
export function RunChangeList({
  changes,
  onOpen,
}: {
  changes: RunChange[];
  onOpen?: (change: RunChange) => void;
}) {
  const folders = useFolders(changes);
  return (
    <ul
      className="run-changes"
      aria-label={t('この実行で変わったファイル', 'Files this run changed')}
    >
      {[...changes]
        .sort((a, b) => made(a) - made(b))
        .map((change) => (
          <li key={`${change.scopeId}/${change.path}`}>
            <Row change={change} folder={folders.get(change)} onOpen={onOpen} />
          </li>
        ))}
    </ul>
  );
}
