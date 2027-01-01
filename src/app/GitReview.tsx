import { Fragment, useMemo, useRef, useState } from 'react';
import type { GitDiff } from '../domain/git';
import { parsePatch, unchanged, type PatchRow } from '../domain/git-patch';
import { diffReviewNote, readReviewNotes, type DiffReviewNote } from '../domain/git-review';
import type { Space } from '../domain/types';
import { t } from '../domain/i18n';
import { diffReviewFeedback } from '../../prompts';
import { Button, IconButton, NONE } from './controls';
import { ErrorMessage } from './ErrorMessage';
import { Icon } from './Icon';
import { useDraft } from './useDraft';

/** A diff keeps its text selectable; only its gutter buttons add a review note. */
export function Patch({
  text,
  path,
  added = false,
  commit = false,
  onComment,
  commentDisabled = false,
}: {
  text: string;
  path?: string;
  added?: boolean;
  /** The text is a commit's: its header is who made it, when and why, not what it changed. */
  commit?: boolean;
  onComment?: (path: string, row: PatchRow) => void;
  commentDisabled?: boolean;
}) {
  const { header, files } = useMemo(
    () => parsePatch(text, added ? path : undefined),
    [text, path, added],
  );
  return (
    <div
      className={`git-patch${onComment ? ' reviewable' : ''}`}
      tabIndex={0}
      aria-label={t('差分', 'Diff')}
    >
      {header && <pre className="git-commit-header">{header}</pre>}
      {!files.length && (!header || (commit && unchanged(header))) && (
        <p className="git-empty">{NONE}</p>
      )}
      {files.map((file, index) => (
        <section className="diff-card" key={index}>
          <header>
            <Icon name="file" size={14} />
            <span className="diff-path">{path || file.path}</span>
            <span className="diff-count added">+{file.added}</span>
            <span className="diff-count removed">−{file.removed}</span>
          </header>
          <div className="diff-rows">
            {file.rows.map((row, i) => (
              <div key={i} className={`diff-row ${row.kind}`}>
                {onComment &&
                  (row.old !== undefined || row.new !== undefined ? (
                    <IconButton
                      className="diff-comment-button"
                      disabled={commentDisabled}
                      label={
                        row.new !== undefined
                          ? t(
                              `${path || file.path} の新しい行 ${row.new} に指摘`,
                              `Comment on ${path || file.path}, new line ${row.new}`,
                            )
                          : t(
                              `${path || file.path} の削除前の行 ${row.old} に指摘`,
                              `Comment on ${path || file.path}, old line ${row.old}`,
                            )
                      }
                      icon={<Icon name="comment" size={13} />}
                      onClick={() => onComment(path || file.path || '', row)}
                    />
                  ) : (
                    <span />
                  ))}
                <span className="diff-number">{row.old ?? ''}</span>
                <span className="diff-number">{row.new ?? ''}</span>
                <span className="diff-mark">
                  {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}
                </span>
                <span className="diff-text">{row.text}</span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function location(note: DiffReviewNote) {
  return `${note.path} · ${note.staged ? t('ステージ済み', 'Staged') : t('作業差分', 'Working')} · ${note.side === 'before' ? t('旧', 'Old') : t('新', 'New')} ${note.line}`;
}

/** Kept feedback stays reachable after a revision removes the last changed file. */
export function ReviewNotesButton({
  space,
  repository,
  disabled,
  onOpen,
}: {
  space: Space;
  repository: string;
  disabled: boolean;
  onOpen: () => void;
}) {
  const draft = useDraft(
    { kind: 'git-review', scopeId: space.scopeId, ...(repository ? { repository } : {}) },
    space.root,
  );
  let count: number;
  try {
    count = readReviewNotes(draft.text).length;
  } catch {
    count = -1;
  }
  if (!draft.error && (!draft.text || count === 0)) return null;
  return (
    <Button
      className="git-review-open"
      label={
        count < 0 || draft.error
          ? t('保存された指摘', 'Saved review notes')
          : t(`指摘 ${count} 件を開く`, `Open ${count} review note${count === 1 ? '' : 's'}`)
      }
      icon={<Icon name="comment" size={14} />}
      disabled={disabled}
      onClick={onOpen}
    />
  );
}

/** Device-local notes belong to this checkout and repository, across selected files. */
export function ReviewPatch({
  space,
  repository,
  diff,
  staged,
  added,
  disabled,
  onDraft,
}: {
  space: Space;
  repository: string;
  diff?: GitDiff;
  staged: boolean;
  added: boolean;
  disabled: boolean;
  onDraft: (text: string) => Promise<boolean>;
}) {
  const draft = useDraft(
    { kind: 'git-review', scopeId: space.scopeId, ...(repository ? { repository } : {}) },
    space.root,
  );
  const parsed = useMemo(() => {
    try {
      return { notes: readReviewNotes(draft.text), error: '' };
    } catch {
      return {
        notes: [] as DiffReviewNote[],
        error: t('保存された指摘を読み込めません。', 'Could not read the saved review notes.'),
      };
    }
  }, [draft.text]);
  const { notes } = parsed;
  const [editing, setEditing] = useState<DiffReviewNote>();
  const [drafting, setDrafting] = useState(false);
  const inFlight = useRef(false);
  const [message, setMessage] = useState('');
  const [deliveryError, setDeliveryError] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const blocked = !draft.ready || !!draft.error || !!parsed.error || drafting;
  function write(next: DiffReviewNote[]) {
    draft.setText(JSON.stringify(next));
    setMessage('');
  }
  function edit(note: DiffReviewNote) {
    setEditing(note);
    requestAnimationFrame(() => field.current?.focus());
  }
  async function deliver() {
    if (blocked || !notes.length || inFlight.current) return;
    inFlight.current = true;
    setDrafting(true);
    setDeliveryError('');
    setMessage('');
    try {
      if (!(await draft.flush())) return;
      const saved = await onDraft(diffReviewFeedback(space, repository, notes));
      if (saved) setMessage(t('入力欄に追加しました。', 'Added to the composer.'));
      else
        setDeliveryError(
          t(
            '入力欄に追加できませんでした。指摘は保持されています。',
            'Could not add to the composer. Your review notes are kept.',
          ),
        );
    } catch {
      setDeliveryError(
        t(
          '入力欄に追加できませんでした。指摘は保持されています。',
          'Could not add to the composer. Your review notes are kept.',
        ),
      );
    } finally {
      inFlight.current = false;
      setDrafting(false);
    }
  }
  return (
    <div className="git-review">
      {diff && (
        <Patch
          text={diff.patch}
          path={diff.path}
          added={added}
          commentDisabled={blocked || disabled || !!editing || notes.length >= 100}
          onComment={(_path, row) =>
            edit({
              id: crypto.randomUUID(),
              path: diff.path,
              side: row.new === undefined ? 'before' : 'after',
              line: (row.new ?? row.old)!,
              excerpt: row.text.slice(0, 2000),
              body: '',
              version: diff.version,
              staged,
            })
          }
        />
      )}
      {editing && (
        <form
          className="git-review-editor"
          aria-label={t('差分への指摘', 'Diff review note')}
          onSubmit={(event) => {
            event.preventDefault();
            if (blocked || !diffReviewNote.safeParse(editing).success) return;
            const previous = notes.findIndex((note) => note.id === editing.id);
            if (previous < 0 && notes.length >= 100) return;
            write(
              previous < 0
                ? [...notes, editing]
                : notes.map((note) => (note.id === editing.id ? editing : note)),
            );
            setEditing(undefined);
          }}
        >
          <strong>{location(editing)}</strong>
          <pre>{editing.excerpt}</pre>
          <textarea
            ref={field}
            aria-label={t('指摘の内容', 'Review feedback')}
            value={editing.body}
            maxLength={4000}
            rows={3}
            onChange={(event) => setEditing({ ...editing, body: event.target.value })}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === 'Escape') {
                event.preventDefault();
                setEditing(undefined);
              } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <div className="actions">
            <Button
              type="button"
              variant="ghost"
              label={t('戻る', 'Back')}
              onClick={() => setEditing(undefined)}
            />
            <Button
              type="submit"
              variant="primary"
              label={t('指摘を保存', 'Save review note')}
              disabled={blocked || !editing.body.trim()}
            />
          </div>
        </form>
      )}
      <section className="git-review-notes" aria-label={t('レビューの指摘', 'Review notes')}>
        {!diff && draft.ready && !parsed.error && !notes.length && <p>{NONE}</p>}
        {!!notes.length && (
          <Fragment>
            <header>
              <h3>
                {t(
                  `指摘 ${notes.length} 件`,
                  `${notes.length} review note${notes.length === 1 ? '' : 's'}`,
                )}
              </h3>
              <Button
                label={t('指摘を入力欄へ', 'Add review notes to composer')}
                icon={<Icon name="comment" size={14} />}
                disabled={blocked || !!editing}
                onClick={() => void deliver()}
              />
            </header>
            <ul>
              {notes.map((note) => (
                <li key={note.id}>
                  <div className="git-review-note-heading">
                    <span>{location(note)}</span>
                    <IconButton
                      label={t('指摘を編集', 'Edit review note')}
                      icon={<Icon name="penLine" size={14} />}
                      disabled={blocked || !!editing}
                      onClick={() => edit(note)}
                    />
                    <IconButton
                      label={t('指摘を解決', 'Resolve review note')}
                      icon={<Icon name="check" size={14} />}
                      disabled={blocked || !!editing}
                      onClick={() => write(notes.filter((item) => item.id !== note.id))}
                    />
                  </div>
                  {diff &&
                    note.path === diff.path &&
                    note.staged === staged &&
                    note.version !== diff.version && (
                      <small>
                        {t(
                          '差分が更新されています。引用は指摘した時点の内容です。',
                          'The diff has changed. The excerpt is from the reviewed version.',
                        )}
                      </small>
                    )}
                  <pre>{note.excerpt}</pre>
                  <p>{note.body}</p>
                </li>
              ))}
            </ul>
          </Fragment>
        )}
        {notes.length >= 100 && (
          <p role="status">
            {t(
              '指摘は100件までです。確認済みの指摘を解決すると追加できます。',
              'Up to 100 review notes are kept. Resolve reviewed notes to add more.',
            )}
          </p>
        )}
        {(draft.error || parsed.error || deliveryError) && (
          <ErrorMessage text={draft.error || parsed.error || deliveryError} />
        )}
        {draft.error && <Button label={t('再試行', 'Retry')} onClick={() => void draft.retry()} />}
        {message && <p role="status">{message}</p>}
      </section>
    </div>
  );
}
