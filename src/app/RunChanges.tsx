import { memo, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { t } from '../domain/i18n';
import { baseName } from '../domain/paths';
import { drawnChanges } from '../domain/reply-shown';
import type { RunChange } from '../domain/run-changes';
import { htmlPreviewPattern, imageMimeType } from '../domain/viewers';
import { IconButton } from './controls';
import { Icon } from './Icon';
import { fileIcon } from './PageMark';
import { PathBase, PathOpenerContext, usePathTarget } from './path-links';
import { ReplyImage } from './reply/ReplyImage';
import { ReplyPage } from './reply/ReplyPage';
import { useLanguage } from './useLanguage';
import './run-changes.css';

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
  onOpen,
  onClose,
}: {
  change: RunChange;
  onOpen?: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  const name = baseName(change.path);
  return (
    <dialog
      ref={dialog}
      className="run-diff"
      aria-label={t(`${name} の変更`, `Changes to ${name}`)}
      tabIndex={-1}
      autoFocus
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && onClose()}
      // Escape closes this alone, not the view it was opened from.
      onKeyDown={(event) => event.key === 'Escape' && event.stopPropagation()}
    >
      <header>
        <strong title={change.path}>{name}</strong>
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
    </dialog>
  );
}

/** One file a run changed: a press shows what changed, or else opens it. */
function Row({
  change,
  vault,
  onOpen,
}: {
  change: RunChange;
  /** The vault's name, for a file of another than the conversation's. */
  vault?: string;
  onOpen?: (change: RunChange) => void;
}) {
  const [diff, setDiff] = useState(false);
  const open = change.kind !== 'deleted' && onOpen ? () => onOpen(change) : undefined;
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
        className={`run-change ${change.kind}`}
        title={`${what}: ${change.path}`}
        disabled={!press}
        onClick={press}
      >
        <Icon name={fileIcon(change.path)} size={14} />
        <span className="run-change-name">{name}</span>
        {vault && <small>{vault}</small>}
        <span className="sr-only">{what}</span>
        <Counts change={change} />
      </button>
      {diff && <Diff change={change} onOpen={open} onClose={() => setDiff(false)} />}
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

/**
 * What a run made and changed (ADR 105), with its end: the pages and pictures first,
 * then the other files with their lines; past five, the rest fold. A page or picture the
 * run's `reply` already draws is a line here, not drawn a second time.
 */
export const RunChanges = memo(function RunChanges({
  changes,
  reply,
}: {
  changes: RunChange[];
  reply: string;
}) {
  useLanguage();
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
      className="run-changes"
      aria-label={t('この実行で変わったファイル', 'Files this run changed')}
    >
      {shown.map((change) => {
        const row = (
          <Row
            change={change}
            vault={change.scopeId === base ? undefined : opener?.name(change.scopeId)}
            onOpen={rootOf(change.scopeId) ? open : undefined}
          />
        );
        const root = made(change) < 2 && !drawn.has(change) ? rootOf(change.scopeId) : undefined;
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
  return (
    <ul
      className="run-changes"
      aria-label={t('この実行で変わったファイル', 'Files this run changed')}
    >
      {[...changes]
        .sort((a, b) => made(a) - made(b))
        .map((change) => (
          <li key={`${change.scopeId}/${change.path}`}>
            <Row change={change} onOpen={onOpen} />
          </li>
        ))}
    </ul>
  );
}
