import { useEffect, useState } from 'react';
import { DropdownMenu, DropdownMenuItem } from '@astryxdesign/core/DropdownMenu';
import { agentNames } from '../domain/types';
import { isDamaged, type ConversationRow, type ConversationSummary } from '../domain/conversation';
import { t } from '../domain/i18n';
import { runStateWords, type RunState } from '../domain/run-state';
import { baseName } from '../domain/paths';
import { labelText, tabLabels } from '../domain/tab-labels';
import { shortWhen as when } from './display';
import { Icon } from './Icon';
import { Button, IconButton, NONE } from './controls';
import { useAction } from './useAction';

const host = window.irori;

/**
 * One owner's conversations (ADR 017 D5): pinned first, then by last update, with
 * archived ones apart. Rows open, rename, pin, archive and go to the trash, which the
 * home keeps (ADR 113); grouping by linked note and the open note's conversations
 * narrow the list.
 */
export function ConversationHistory({
  rows,
  error,
  onChanged,
  current,
  note,
  stateOf,
  queueHeld,
  onOpen,
  onDeleted,
  onError,
}: {
  rows?: ConversationRow[];
  error?: string;
  onChanged: () => void;
  /** The conversation on show. */
  current?: string;
  /** The note open beside the panel, whose conversations can be listed alone. */
  note?: string;
  /** A conversation's state, as its tab shows it. */
  stateOf: (id: string) => RunState | undefined;
  /** Whether a conversation's queue waits for the person, with no run under way. */
  queueHeld: (id: string) => boolean;
  onOpen: (row: ConversationSummary) => void;
  onDeleted: (id: string) => void;
  onError: (error: unknown) => void;
}) {
  useEffect(() => {
    if (error) onError(error);
  }, [error]);
  const [byNote, setByNote] = useState(false);
  const [onlyNote, setOnlyNote] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; title: string }>();
  const [deleting, setDeleting] = useState<string>();
  const { busy, run: act } = useAction({
    onError,
    after: onChanged,
  });
  /** One that cannot be read has nothing to bring back: it is deleted at once. */
  async function remove(id: string) {
    if (await act(() => host.deleteConversation(id))) {
      setDeleting(undefined);
      onDeleted(id);
    }
  }
  /** Into the trash, where the home gives it back or deletes it for good. */
  async function discard(id: string) {
    if (await act(() => host.trashConversation(id, true))) onDeleted(id);
  }
  async function rename() {
    const target = renaming;
    if (!target) return;
    if (await act(() => host.renameConversation(target.id, target.title))) setRenaming(undefined);
  }
  if (!rows) return <p className="hint">{t('読み込み中…', 'Loading…')}</p>;
  const noted = rows.some((row) => !isDamaged(row) && row.linkedNote);
  const filterByNote = onlyNote && !!note;
  // The open note's: begun on it, sent about it, or changed it (ADR 105).
  const visible = filterByNote
    ? rows.filter(
        (row) => !isDamaged(row) && (row.linkedNote === note || row.notes?.includes(note)),
      )
    : rows;
  const live = visible.filter((row) => isDamaged(row) || !row.archived);
  const pinned = live.filter((row) => !isDamaged(row) && row.pinned);
  const others = live.filter((row) => isDamaged(row) || !row.pinned);
  const archived = visible.filter(
    (row): row is ConversationSummary => !isDamaged(row) && row.archived,
  );
  // Two notes with one name show as much of their folders as tells them apart (#1003).
  const notes = tabLabels(
    rows.flatMap((row) => (!isDamaged(row) && row.linkedNote ? [row.linkedNote] : [])),
  );
  const noteName = (path: string) => labelText(notes.get(path) ?? { name: baseName(path) });
  const groups = new Map<string, ConversationRow[]>();
  if (byNote)
    for (const row of others) {
      const key = (!isDamaged(row) && row.linkedNote) || '';
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
  const item = (row: ConversationRow) => {
    // The row may be read before this window hears of the run.
    const state = stateOf(row.id) ?? (!isDamaged(row) && row.running ? 'running' : undefined);
    const going = state === 'waiting' || state === 'running';
    return isDamaged(row) ? (
      <li key={row.id} className="history-row damaged">
        <span className="history-open">
          <span className="history-title">{t('読み込めない会話', 'Unreadable conversation')}</span>
          <small>{row.damaged}</small>
        </span>
        <Button
          data-history-action
          label={t('削除', 'Delete')}
          disabled={busy}
          onClick={() => setDeleting(row.id)}
        />
        {deleting === row.id && confirmation(row.id)}
      </li>
    ) : (
      <li
        key={row.id}
        className={`history-row ${row.id === current ? 'current' : ''}`}
        aria-current={row.id === current || undefined}
      >
        {renaming?.id === row.id ? (
          <form
            className="history-rename"
            onSubmit={(event) => {
              event.preventDefault();
              void rename();
            }}
          >
            <input
              aria-label={t('会話の名前', 'Conversation name')}
              value={renaming.title}
              maxLength={200}
              autoFocus
              disabled={busy}
              onChange={(event) => setRenaming({ id: row.id, title: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !event.nativeEvent.isComposing)
                  setRenaming(undefined);
              }}
            />
            <Button
              type="submit"
              label={t('保存', 'Save')}
              disabled={busy || !renaming.title.trim()}
            />
          </form>
        ) : (
          <button className="history-open" onClick={() => onOpen(row)}>
            <span className="history-title">
              {row.pinned && <Icon name="pin" size={12} />}
              <span title={row.title}>{row.title}</span>
            </span>
            <small>
              {[
                agentNames[row.agent],
                when(row.updatedAt),
                row.linkedNote && noteName(row.linkedNote),
                row.origin === 'routine' && t('ルーティン', 'Routine'),
                row.origin === 'hand-off' && t('irori agent から', 'From the irori agent'),
                state && state !== 'paused' && runStateWords(state),
                row.queued > 0 &&
                  runStateWords(!going && queueHeld(row.id) ? 'paused' : 'queued', row.queued),
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </button>
        )}
        <DropdownMenu
          placement="below"
          alignment="end"
          renderTrigger={(trigger) => (
            <IconButton
              {...trigger}
              data-history-action
              disabled={busy}
              label={t(`${row.title} の操作`, `Actions for ${row.title}`)}
              icon={<Icon name="more" size={15} />}
            />
          )}
        >
          <DropdownMenuItem
            icon={<Icon name="penLine" size={14} />}
            label={t('名前を変更', 'Rename')}
            onClick={() => setRenaming({ id: row.id, title: row.title })}
          />
          <DropdownMenuItem
            icon={<Icon name="pin" size={14} />}
            label={row.pinned ? t('ピン留めを外す', 'Unpin') : t('ピン留め', 'Pin')}
            onClick={() => void act(() => host.pinConversation(row.id, !row.pinned))}
          />
          <DropdownMenuItem
            icon={<Icon name="archive" size={14} />}
            label={row.archived ? t('アーカイブから戻す', 'Unarchive') : t('アーカイブ', 'Archive')}
            onClick={() => void act(() => host.archiveConversation(row.id, !row.archived))}
          />
          <DropdownMenuItem
            icon={<Icon name="trash" size={14} />}
            label={t('ゴミ箱に移す', 'Move to trash')}
            onClick={() => void discard(row.id)}
          />
        </DropdownMenu>
      </li>
    );
  };
  function cancelDeletion(element: HTMLElement) {
    setDeleting(undefined);
    element
      .closest('.history-row')
      ?.querySelector<HTMLButtonElement>('[data-history-action]')
      ?.focus();
  }
  const confirmation = (id: string) => (
    <div
      className="history-confirm"
      role="group"
      aria-label={t('削除の確認', 'Confirm deletion')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || busy || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        cancelDeletion(event.currentTarget);
      }}
    >
      <span>
        {t(
          '削除しますか？CLI 側の履歴は残ります。実行に使ったノートや資料の控えも irori のデータフォルダに残ります。',
          "Delete? The CLI's own history stays, as do the copies of notes and materials its runs used in irori's data folder.",
        )}
      </span>
      <Button
        className="danger"
        variant="ghost"
        label={t('削除する', 'Delete')}
        disabled={busy}
        onClick={() => void remove(id)}
      />
      <Button
        autoFocus
        label={t('戻る', 'Back')}
        disabled={busy}
        onClick={(event) => cancelDeletion(event.currentTarget)}
      />
    </div>
  );
  return (
    <section className="conversation-history" aria-label={t('履歴', 'History')}>
      {(noted || note) && (
        <div className="history-tools">
          {noted && (
            <button aria-pressed={byNote} onClick={() => setByNote((value) => !value)}>
              {t('ノート別', 'By note')}
            </button>
          )}
          {note && (
            <button aria-pressed={onlyNote} onClick={() => setOnlyNote((value) => !value)}>
              {t('このノート', 'This note')}
            </button>
          )}
        </div>
      )}
      {!visible.length && <p className="hint">{NONE}</p>}
      {pinned.length > 0 && (
        <>
          <h3>{t('ピン留め', 'Pinned')}</h3>
          <ul>{pinned.map(item)}</ul>
        </>
      )}
      {byNote ? (
        [...groups].map(([key, group]) => (
          <div key={key || 'none'}>
            <h3 title={key || undefined}>{key ? noteName(key) : t('ノートなし', 'No note')}</h3>
            <ul>{group.map(item)}</ul>
          </div>
        ))
      ) : (
        <ul>{others.map(item)}</ul>
      )}
      {archived.length > 0 && (
        <details>
          <summary>{t(`アーカイブ ${archived.length}`, `Archived ${archived.length}`)}</summary>
          <ul>{archived.map(item)}</ul>
        </details>
      )}
    </section>
  );
}
