import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { DropdownMenu, DropdownMenuItem } from '@astryxdesign/core/DropdownMenu';
import type { Space } from '../domain/types';
import {
  canJoin,
  sessionToOpen,
  trashDays,
  type HomeLine,
  type HomePlace,
  type HomeRow,
  type HomeSession,
  type HomeTask,
} from '../domain/home';
import { runStateWords, type RunState } from '../domain/run-state';
import { daysLeft, endsSoon } from '../domain/task';
import { t } from '../domain/i18n';
import { BrainTile } from './BrainTile';
import { Button, IconButton, NONE } from './controls';
import { Dialog } from './Dialog';
import { listWhen, shortWhen } from './display';
import { ErrorMessage } from './ErrorMessage';
import { Icon } from './Icon';
import { useAction } from './useAction';

const host = window.irori;
/** How many rows are drawn at first, and how many more each time the end comes near. */
const page = 100;
const day = 24 * 60 * 60 * 1000;

/** What an action or a drag is of: a whole row, or one session in it. */
interface Target {
  key: string;
  title: string;
  /** Its sessions, those it was handed on to among them. */
  sessions: HomeSession[];
  /** The row, when it is all of it. */
  row?: HomeRow;
}
const wholeRow = (row: HomeRow): Target => ({
  key: row.id,
  title: row.title,
  sessions: row.lines.map((line) => line.session),
  row,
});
/** A session in a row, with the ones it handed work to. */
const oneLine = (row: HomeRow, { session }: HomeLine): Target => ({
  key: session.id,
  title: session.title,
  sessions: row.lines.flatMap((line) =>
    line.session === session || line.session.handedBy === session.id ? [line.session] : [],
  ),
});

/**
 * The sessions of every workspace (ADR 113 decisions 4 and 5): newest first, a task's
 * together, with the archive and the trash at the foot, which take what is dragged on
 * them and give it back.
 */
export function HomeSessions({
  rows,
  spaces,
  loading,
  onOpen,
  onChanged,
}: {
  rows: Record<HomePlace, HomeRow[]>;
  spaces: Space[];
  loading: boolean;
  onOpen: (session: HomeSession) => void;
  /** Something was renamed, moved or deleted: the list is read again. */
  onChanged: () => Promise<void>;
}) {
  const { busy, error, run } = useAction();
  const act = (action: () => Promise<void>) =>
    run(async () => {
      try {
        await action();
      } finally {
        await onChanged();
      }
    });
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<{ key: string; title: string }>();
  const [bin, setBin] = useState<'archive' | 'trash'>();
  const [deleting, setDeleting] = useState<Target>();
  const [dragged, setDragged] = useState<Target>();
  const [over, setOver] = useState<string>();
  const [joining, setJoining] = useState<HomeRow>();
  // The times and the days left go on by themselves.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const [drawn, setDrawn] = useState(page);
  const list = useRef<HTMLUListElement>(null);
  const end = useRef<HTMLLIElement>(null);
  const more = rows.list.length > drawn;
  useEffect(() => {
    if (!more || !end.current) return;
    const near = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setDrawn((count) => count + page);
      },
      { root: list.current, rootMargin: '400px 0px' },
    );
    near.observe(end.current);
    return () => near.disconnect();
  }, [more, drawn]);

  /** Every session of it, one after the other: a vault's host may be another computer. */
  const each = (target: Target, action: (id: string) => Promise<unknown>) =>
    act(async () => {
      for (const session of target.sessions) await action(session.id);
    });
  const archive = (target: Target, on: boolean) =>
    void each(target, (id) => host.archiveConversation(id, on));
  const trash = (target: Target, on: boolean) =>
    void each(target, (id) => host.trashConversation(id, on));
  const extend = ({ scopeId, id, workspace }: HomeTask) =>
    void act(() => host.extendTask(scopeId, id, workspace));
  /** A task is pinned by its newest session, and let go by all of them. */
  const pin = (target: Target, on: boolean) =>
    void act(async () => {
      for (const session of on ? target.sessions.slice(0, 1) : target.sessions)
        if (session.pinned !== on) await host.pinConversation(session.id, on);
    });
  async function rename(target: Target) {
    const title = renaming?.title.trim();
    if (!title) return;
    const task = target.row?.task;
    const done = await act(async () => {
      if (task) await host.renameTask(task.scopeId, task.id, title, task.workspace);
      // A task of one session is that session to the person: its tab takes the name too.
      if (!task || target.sessions.length === 1)
        await host.renameConversation(target.sessions[0].id, title);
    });
    if (done) setRenaming(undefined);
  }
  /** The tasks a row can be added to. */
  const tasksFor = (row?: HomeRow) =>
    row ? rows.list.flatMap(({ task }) => (task && canJoin(row, task) ? [task] : [])) : [];
  const join = ({ lines: [{ session }] }: HomeRow, { id, workspace }: HomeTask) =>
    act(() => host.joinTask(session.scopeId, session.id, id, session.workspace ?? workspace));
  async function erase(target: Target) {
    // What was handed on goes first: with its parent gone it would be there no more.
    const done = await act(async () => {
      for (const session of [...target.sessions].reverse())
        await host.deleteConversation(session.id);
    });
    if (done) setDeleting(undefined);
  }

  const tiles = (ids: string[]) => {
    const found = ids.flatMap((id) => spaces.find((space) => space.scopeId === id) ?? []);
    if (!found.length) return null;
    const names = found.map((space) => space.name).join(t('・', ' · '));
    return (
      <span className="start-session-vaults" role="img" aria-label={names} title={names}>
        {found.slice(0, 4).map((space) => (
          <BrainTile key={space.scopeId} space={space} size={16} />
        ))}
        {found.length > 4 && <small>+{found.length - 4}</small>}
      </span>
    );
  };
  const when = (iso: string) => (
    <time dateTime={iso} title={shortWhen(iso)}>
      {listWhen(iso, new Date(now))}
    </time>
  );
  const nameField = (target: Target) => (
    <form
      className="start-session-rename"
      onSubmit={(event) => {
        event.preventDefault();
        void rename(target);
      }}
    >
      <input
        aria-label={t('会話の名前', 'Conversation name')}
        value={renaming!.title}
        maxLength={200}
        autoFocus
        disabled={busy}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setRenaming({ key: target.key, title: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) setRenaming(undefined);
        }}
      />
      <Button type="submit" label={t('保存', 'Save')} disabled={busy || !renaming!.title.trim()} />
    </form>
  );
  const menu = (target: Target, pinned: boolean) => (
    <DropdownMenu
      placement="below"
      alignment="end"
      renderTrigger={(trigger) => (
        <IconButton
          {...trigger}
          className="start-session-tool"
          disabled={busy}
          title={t('操作', 'Actions')}
          label={t(`${target.title} の操作`, `Actions for ${target.title}`)}
          icon={<Icon name="more" size={15} />}
        />
      )}
    >
      <DropdownMenuItem
        icon={<Icon name="penLine" size={14} />}
        label={t('名前を変更', 'Rename')}
        onClick={() => setRenaming({ key: target.key, title: target.title })}
      />
      <DropdownMenuItem
        icon={<Icon name="pin" size={14} />}
        label={pinned ? t('ピン留めを外す', 'Unpin') : t('ピン留め', 'Pin')}
        onClick={() => pin(target, !pinned)}
      />
      {target.row?.task?.deletesAt && (
        <DropdownMenuItem
          icon={<Icon name="clock" size={14} />}
          label={t('Sandbox を延長', 'Extend the Sandbox')}
          onClick={() => extend(target.row!.task!)}
        />
      )}
      {tasksFor(target.row).length > 0 && (
        <DropdownMenuItem
          icon={<Icon name="sandbox" size={14} />}
          label={t('タスクに加える…', 'Add to a task…')}
          onClick={() => setJoining(target.row)}
        />
      )}
      <DropdownMenuItem
        icon={<Icon name="archive" size={14} />}
        label={t('アーカイブ', 'Archive')}
        onClick={() => archive(target, true)}
      />
      <DropdownMenuItem
        icon={<Icon name="trash" size={14} />}
        label={t('ゴミ箱に移す', 'Move to trash')}
        onClick={() => trash(target, true)}
      />
    </DropdownMenu>
  );
  const dragging = (target: Target) => ({
    draggable: !busy && renaming?.key !== target.key,
    onDragStart: (event: DragEvent) => {
      // A session inside a task is dragged alone.
      event.stopPropagation();
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', target.title);
      setDragged(target);
    },
    onDragEnd: () => {
      setDragged(undefined);
      setOver(undefined);
    },
  });

  /** A place a drag can end on, and what is done there with what was dragged. */
  const taking = (key: string, drop: (target: Target) => void) => ({
    'data-over': (dragged && over === key) || undefined,
    onDragOver: (event: DragEvent) => {
      if (!dragged) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      setOver(key);
    },
    onDragLeave: () => setOver(undefined),
    onDrop: (event: DragEvent) => {
      if (!dragged) return;
      event.preventDefault();
      setOver(undefined);
      setDragged(undefined);
      drop(dragged);
    },
  });

  const sessionLine = (row: HomeRow, line: HomeLine) => {
    const target = oneLine(row, line);
    const { session, state } = line;
    return (
      <li key={session.id} {...dragging(target)}>
        <div className={`start-session-line${line.handed ? ' handed' : ''}`}>
          {renaming?.key === target.key ? (
            nameField(target)
          ) : (
            <button type="button" className="start-session-open" onClick={() => onOpen(session)}>
              <Dot state={state} queued={session.queued} />
              <span className="start-session-name" title={session.title}>
                {session.title}
              </span>
              {line.handed && tiles(session.vaults)}
              {when(session.updatedAt)}
            </button>
          )}
          {menu(target, session.pinned)}
        </div>
      </li>
    );
  };
  const sessionRow = (row: HomeRow) => {
    const target = wholeRow(row);
    // A session of no task is the row itself; what it handed on is under it.
    const inside = row.task ? (row.lines.length > 1 ? row.lines : []) : row.lines.slice(1);
    const open = opened.has(row.id) && inside.length > 0;
    const soon =
      row.task?.deletesAt && endsSoon(row.task, now)
        ? daysLeft(row.task.deletesAt, now)
        : undefined;
    return (
      <li key={row.id} className="start-session" {...dragging(target)}>
        <div
          className="start-session-line"
          {...(row.task &&
            dragged?.row &&
            canJoin(dragged.row, row.task) &&
            taking(row.id, ({ row: session }) => void join(session!, row.task!)))}
        >
          {inside.length > 0 ? (
            <IconButton
              className="start-session-fold"
              aria-expanded={open}
              label={t(`${row.title} の会話`, `Sessions of ${row.title}`)}
              title={open ? t('閉じる', 'Close') : t('会話を表示', 'Show the sessions')}
              icon={<Icon name={open ? 'chevronDown' : 'chevron'} size={14} />}
              onClick={() =>
                setOpened((all) => {
                  const next = new Set(all);
                  if (!next.delete(row.id)) next.add(row.id);
                  return next;
                })
              }
            />
          ) : (
            <span className="start-session-fold" />
          )}
          {renaming?.key === target.key ? (
            nameField(target)
          ) : (
            <button
              type="button"
              className="start-session-open"
              onClick={() => onOpen(sessionToOpen(row))}
            >
              <Dot state={row.state} queued={row.lines.reduce((n, l) => n + l.session.queued, 0)} />
              <strong className="start-session-name" title={row.title}>
                {row.title}
              </strong>
              {row.pinned && (
                <span role="img" aria-label={t('ピン留め', 'Pinned')}>
                  <Icon name="pin" size={12} />
                </span>
              )}
              {tiles(row.vaults)}
              {soon !== undefined && (
                <span className="start-session-soon">
                  <Icon name="clock" size={12} />
                  {leftWords(soon)}
                </span>
              )}
              {when(row.updatedAt)}
            </button>
          )}
          {menu(target, row.pinned)}
        </div>
        {open && <ul>{inside.map((line) => sessionLine(row, line))}</ul>}
      </li>
    );
  };

  const bins = [
    { place: 'archive', icon: 'archive', label: t('アーカイブ', 'Archive') },
    { place: 'trash', icon: 'trash', label: t('ゴミ箱', 'Trash') },
  ] as const;
  const put = bin && rows[bin];
  /** The days until the trash lets it go: the first of its sessions to have been put there. */
  const trashLeft = (row: HomeRow) => {
    const first = row.lines
      .flatMap((line) => line.session.trashed ?? [])
      .reduce((a, b) => (a < b ? a : b));
    const end = new Date(Date.parse(first) + trashDays * day).toISOString();
    // `now` is up to a minute old, and what was just put in has no more than all its days.
    return Math.min(trashDays, daysLeft(end, now));
  };
  return (
    <>
      <h2 id="start-sessions">{t('セッション', 'Sessions')}</h2>
      <ul className="start-sessions" aria-labelledby="start-sessions" ref={list}>
        {rows.list.slice(0, drawn).map(sessionRow)}
        {more && <li ref={end} aria-hidden="true" />}
        {!rows.list.length && !loading && <li className="start-note">{NONE}</li>}
      </ul>
      {error && <ErrorMessage text={error} />}
      {bin && put && (
        <ul
          className="start-put"
          id="start-put"
          aria-label={bins.find((item) => item.place === bin)!.label}
        >
          {put.map((row) => {
            const target = wholeRow(row);
            return (
              <li key={row.id} {...(bin === 'archive' && dragging(target))}>
                {bin === 'archive' ? (
                  <button
                    type="button"
                    className="start-session-open"
                    onClick={() => onOpen(sessionToOpen(row))}
                  >
                    <span className="start-session-name" title={row.title}>
                      {row.title}
                    </span>
                    {tiles(row.vaults)}
                    {when(row.updatedAt)}
                  </button>
                ) : (
                  <span className="start-session-open">
                    <span className="start-session-name" title={row.title}>
                      {row.title}
                    </span>
                    {tiles(row.vaults)}
                    <time>{leftWords(trashLeft(row))}</time>
                  </span>
                )}
                <Button
                  variant="ghost"
                  disabled={busy}
                  label={t(`${row.title} を戻す`, `Put ${row.title} back`)}
                  onClick={() =>
                    bin === 'archive' ? archive(target, false) : trash(target, false)
                  }
                >
                  {t('戻す', 'Put back')}
                </Button>
                {bin === 'archive' ? (
                  <IconButton
                    disabled={busy}
                    title={t('ゴミ箱に移す', 'Move to trash')}
                    label={t(`${row.title} をゴミ箱に移す`, `Move ${row.title} to trash`)}
                    icon={<Icon name="trash" size={14} />}
                    onClick={() => trash(target, true)}
                  />
                ) : (
                  <IconButton
                    disabled={busy}
                    title={t('完全に削除', 'Delete for good')}
                    label={t(`${row.title} を完全に削除`, `Delete ${row.title} for good`)}
                    icon={<Icon name="trash" size={14} />}
                    onClick={() => setDeleting(target)}
                  />
                )}
              </li>
            );
          })}
          {!put.length && <li className="start-note">{NONE}</li>}
        </ul>
      )}
      <div className="start-bins">
        {bins.map(({ place, icon, label }) => (
          <button
            key={place}
            type="button"
            className="start-bin"
            aria-expanded={bin === place}
            aria-controls={bin === place ? 'start-put' : undefined}
            onClick={() => setBin(bin === place ? undefined : place)}
            {...taking(place, (target) => (place === 'archive' ? archive : trash)(target, true))}
          >
            <Icon name={icon} size={15} />
            <span>{label}</span>
            {rows[place].length > 0 && <small>{rows[place].length}</small>}
          </button>
        ))}
      </div>
      {joining && (
        <AddToTask
          session={joining}
          tasks={tasksFor(joining)}
          tiles={(task) => tiles(rows.list.find((row) => row.task === task)?.vaults ?? [])}
          busy={busy}
          error={error}
          onAdd={(task) => void join(joining, task).then((done) => done && setJoining(undefined))}
          onClose={() => setJoining(undefined)}
        />
      )}
      {deleting && (
        <DeleteForGood
          target={deleting}
          busy={busy}
          error={error}
          onDelete={() => void erase(deleting)}
          onClose={() => setDeleting(undefined)}
        />
      )}
    </>
  );
}

/** The days something has left, the day it goes on being 0. */
const leftWords = (days: number) =>
  days > 0
    ? t(`あと ${days} 日`, days === 1 ? '1 day left' : `${days} days left`)
    : t('今日まで', 'Last day');

/** A session's state mark, as its card on the board has it (ADR 118). */
function Dot({ state, queued }: { state: RunState; queued: number }) {
  return (
    <i className={`session-dot ${state}`} role="img" aria-label={runStateWords(state, queued)} />
  );
}

/** Asks which task a session goes on in: what dragging it onto one does, without a drag. */
function AddToTask({
  session,
  tasks,
  tiles,
  busy,
  error,
  onAdd,
  onClose,
}: {
  session: HomeRow;
  tasks: HomeTask[];
  tiles: (task: HomeTask) => ReactNode;
  busy: boolean;
  error?: string;
  onAdd: (task: HomeTask) => void;
  onClose: () => void;
}) {
  const label = t(`${session.title} をタスクに加える`, `Add ${session.title} to a task`);
  return (
    <Dialog label={label} busy={busy} onClose={onClose}>
      <div className="modal join-task">
        <h2>{label}</h2>
        <ul aria-label={t('タスク', 'Tasks')}>
          {tasks.map((task) => (
            <li key={task.id}>
              <button
                type="button"
                className="join-task-choice"
                disabled={busy}
                onClick={() => onAdd(task)}
              >
                <span className="start-session-name" title={task.title}>
                  {task.title}
                </span>
                {tiles(task)}
              </button>
            </li>
          ))}
        </ul>
        {error && <ErrorMessage text={error} />}
        <div className="actions">
          <Button
            variant="ghost"
            size="md"
            label={t('キャンセル', 'Cancel')}
            disabled={busy}
            onClick={onClose}
          />
        </div>
      </div>
    </Dialog>
  );
}

/** Asks once before what is in the trash goes for good. */
function DeleteForGood({
  target,
  busy,
  error,
  onDelete,
  onClose,
}: {
  target: Target;
  busy: boolean;
  error?: string;
  onDelete: () => void;
  onClose: () => void;
}) {
  const label = t(`${target.title} を完全に削除`, `Delete ${target.title} for good`);
  return (
    <Dialog label={label} busy={busy} onClose={onClose}>
      <form
        className="modal"
        onSubmit={(event) => {
          event.preventDefault();
          onDelete();
        }}
      >
        <h2>{label}</h2>
        <p>
          {target.row?.task
            ? t(
                'Sandbox も一緒に消えます。ログ、取り出した成果物、CLI 側の履歴は残ります。',
                "Its Sandbox goes with it. The log, the results taken out and the CLI's own history stay.",
              )
            : t('CLI 側の履歴は残ります。', "The CLI's own history stays.")}
        </p>
        {error && <ErrorMessage text={error} />}
        <div className="actions">
          <Button
            variant="ghost"
            size="md"
            label={t('キャンセル', 'Cancel')}
            disabled={busy}
            // The answer that keeps everything is the one a stray key gives.
            data-autofocus
            onClick={onClose}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            label={t('削除', 'Delete')}
            disabled={busy}
          />
        </div>
      </form>
    </Dialog>
  );
}
