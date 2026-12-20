import { countLabel } from './display';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Popover } from '@astryxdesign/core/Popover';
import type { NoteComment } from '../domain/comments';
import type { EditorSelection } from '../editor/Editor';
import { displayLocale, t } from '../domain/i18n';
import { clipStart } from '../domain/clip-text';
import { Icon } from './Icon';
import { Button, IconButton } from './controls';
import { useResource } from './useResource';
import { useAction } from './useAction';

const host = window.irori;

/**
 * A comment being written, by file, for this window's session: it is kept when the note
 * changes and comes back, as it is when the popover closes in place.
 */
const unsent = new Map<string, string>();

const clip = (text: string, limit: number) =>
  text.length > limit ? `${clipStart(text, limit - 1)}…` : text;

function when(at: string) {
  const date = new Date(at);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString(displayLocale(), { dateStyle: 'short', timeStyle: 'short' });
}

/** A request from the editor's selection toolbar to comment where the passage is. */
export interface CommentRequest {
  /** The selection's place in the window. */
  rect: DOMRect;
  /** Counts requests, so the same place asked again opens again. */
  sequence: number;
}

/**
 * The comment button in the note's bar: how many comments the file has, and in
 * its popover the comments with a field for a new one. A new comment is about
 * the passage selected when the popover opened, or about the whole file. Asked
 * from the selection toolbar, the popover opens beside the passage instead.
 */
export function NoteComments({
  scopeId,
  path,
  revision,
  selection,
  onReveal,
  request,
  onDraft,
}: {
  scopeId: string;
  path: string;
  /** Changes when the KB's files change, so an agent's or a pull's edits show. */
  revision: number;
  /** What the editor has selected, read when the popover opens. */
  selection: () => EditorSelection | undefined;
  /** Selects a comment's passage in the editor; false when the text no longer has it. */
  onReveal: (comment: NoteComment) => boolean;
  request?: CommentRequest;
  /** Adds saved comments to the owning vault's composer without sending. */
  onDraft: (comments: NoteComment[]) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  // Where the popover opens: beside the passage when the toolbar asked, else under the button.
  // Astryx anchors a popover to an element, so the passage gets an unseen one where it is.
  const [anchor, setAnchor] = useState<DOMRect>();
  const button = useRef<HTMLButtonElement>(null);
  const spot = useRef<HTMLSpanElement>(null);
  const [bump, setBump] = useState(0);
  const read = useResource(() => host.noteComments(scopeId, path), [scopeId, path], {
    refresh: revision + bump,
  });
  const [written, setWritten] = useState<NoteComment[]>();
  useEffect(() => setWritten(undefined), [read.data]);
  const comments = written ?? read.data;
  const [quote, setQuote] = useState<EditorSelection>();
  const draftKey = `${scopeId}\0${path}`;
  const [body, setBodyState] = useState(() => unsent.get(draftKey) ?? '');
  const setBody = (text: string) => {
    if (text) unsent.set(draftKey, text);
    else unsent.delete(draftKey);
    setBodyState(text);
  };
  const { busy, error, setError, run } = useAction();
  const [drafting, setDrafting] = useState(false);
  const delivering = useRef(false);
  const [missing, setMissing] = useState<string>();
  const count = comments?.length ?? 0;
  const label = count ? t(`コメント ${count} 件`, `${count} comments`) : t('コメント', 'Comments');

  const field = useRef<HTMLTextAreaElement>(null);
  // Both entry points need the field after the anchored popover becomes visible.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => field.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, anchor]);
  const handled = useRef(request?.sequence);
  useEffect(() => {
    if (!request || request.sequence === handled.current) return;
    handled.current = request.sequence;
    setAnchor(request.rect);
    setQuote(selection());
    setMissing(undefined);
    setError('');
    setOpen(true);
  }, [request, selection, setError]);

  async function change(action: () => Promise<NoteComment[]>) {
    if (busy) return;
    return run(async () => {
      setWritten(await action());
      setBump((value) => value + 1);
    });
  }
  async function add() {
    if (!body.trim()) return;
    const added = await change(() =>
      host.addNoteComment(scopeId, path, {
        body,
        ...(quote ? { quote: clip(quote.quote, 2000), line: quote.line } : {}),
      }),
    );
    if (added) {
      setBody('');
      setQuote(undefined);
    }
  }

  function openChange(next: boolean) {
    if (next) {
      setQuote(selection());
      setMissing(undefined);
      setError('');
    } else setAnchor(undefined);
    setOpen(next);
  }

  async function draftComments() {
    if (!comments?.length || busy || delivering.current) return;
    delivering.current = true;
    setDrafting(true);
    try {
      const saved = await onDraft(comments);
      if (saved) setOpen(false);
      else
        setError(
          t(
            '入力欄に追加できませんでした。コメントは保持されています。',
            'Could not add to the composer. Your comments are kept.',
          ),
        );
    } catch {
      setError(
        t(
          '入力欄に追加できませんでした。コメントは保持されています。',
          'Could not add to the composer. Your comments are kept.',
        ),
      );
    } finally {
      delivering.current = false;
      setDrafting(false);
    }
  }

  return (
    <>
      {count ? (
        <Button
          ref={button}
          className="comments-trigger"
          variant="ghost"
          label={label}
          icon={<Icon name="comment" size={16} />}
        >
          <span className="backlinks-count">{countLabel(count)}</span>
        </Button>
      ) : (
        <IconButton
          ref={button}
          className="comments-trigger"
          label={label}
          icon={<Icon name="comment" size={16} />}
        />
      )}
      {anchor && (
        <span
          ref={spot}
          role="button"
          tabIndex={-1}
          aria-hidden="true"
          className="comments-spot"
          style={{
            left: anchor.left,
            top: anchor.top,
            width: anchor.width,
            height: anchor.height,
          }}
        />
      )}
      <Popover
        className="comments-popover"
        anchorRef={(anchor ? spot : button) as RefObject<HTMLElement>}
        isOpen={open}
        onOpenChange={openChange}
        label={t('コメント', 'Comments')}
        placement="below"
        alignment={anchor ? 'start' : 'end'}
        width={380}
        hasCloseButton={false}
        hasAutoFocus={false}
        content={
          <>
            <div className="backlinks-heading">
              <h3>{t('コメント', 'Comments')}</h3>
              <IconButton
                label={t('閉じる', 'Close')}
                icon={<Icon name="close" size={15} />}
                onClick={() => setOpen(false)}
              />
            </div>
            <form
              className="comment-composer"
              onSubmit={(event) => {
                event.preventDefault();
                void add();
              }}
            >
              {quote && (
                <div className="comment-quote selected">
                  <span>{clip(quote.quote, 240)}</span>
                  <IconButton
                    type="button"
                    label={t('引用を外す', 'Remove the quote')}
                    icon={<Icon name="close" size={13} />}
                    onClick={() => setQuote(undefined)}
                  />
                </div>
              )}
              <textarea
                ref={field}
                aria-label={t('新しいコメント', 'New comment')}
                placeholder={
                  quote
                    ? t('選択箇所へのコメント', 'On the selection')
                    : t('ノートへのコメント', 'On the note')
                }
                value={body}
                maxLength={4000}
                rows={3}
                data-autofocus
                onChange={(event) => setBody(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    (event.metaKey || event.ctrlKey) &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    void add();
                  }
                }}
              />
              <Button
                type="submit"
                variant="primary"
                label={t('追加', 'Add')}
                disabled={busy || !body.trim()}
              />
            </form>
            {(error || (!comments && read.error)) && (
              <p className="search-error" role="alert">
                {error || read.error}
              </p>
            )}
            {!!comments?.length && (
              <Button
                label={t('コメントを入力欄へ', 'Add comments to composer')}
                icon={<Icon name="comment" size={14} />}
                disabled={busy || drafting}
                onClick={() => void draftComments()}
              />
            )}
            {!!comments?.length && (
              <ul className="comment-list" aria-label={t('コメントの一覧', 'List of comments')}>
                {comments.map((comment) => (
                  <li key={comment.id}>
                    {comment.quote && (
                      <button
                        type="button"
                        className="comment-quote"
                        title={t('本文で表示', 'Show in the note')}
                        onClick={() => {
                          if (onReveal(comment)) setOpen(false);
                          else setMissing(comment.id);
                        }}
                      >
                        {clip(comment.quote, 240)}
                      </button>
                    )}
                    {missing === comment.id && (
                      <small className="comment-missing" role="status">
                        {t('本文に見当たりません', 'Not found in the note')}
                      </small>
                    )}
                    <p className="comment-body">{comment.body}</p>
                    <div className="comment-meta">
                      <small>
                        {[comment.by?.replace(/^human:/, ''), when(comment.at)]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                      <IconButton
                        type="button"
                        disabled={busy || drafting}
                        label={t('解決', 'Resolve')}
                        icon={<Icon name="check" size={14} />}
                        onClick={() => {
                          // Resolve disables the button immediately and may remove the entire list.
                          field.current?.focus();
                          void change(() => host.removeNoteComment(scopeId, path, comment.id));
                        }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        }
      />
    </>
  );
}
