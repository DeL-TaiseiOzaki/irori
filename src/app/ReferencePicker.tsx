import { useId, useMemo, useRef, useState } from 'react';
import type { Document, Space } from '../domain/types';
import type { SourceRef } from '../domain/knowledge';
import { referencePreview } from '../domain/reference-preview';
import { t } from '../domain/i18n';
import { Dialog } from './Dialog';
import { Button, IconButton } from './controls';
import { Icon } from './Icon';
import { useResource } from './useResource';
import { errorText } from './ErrorMessage';
import './reference-picker.css';

const host = window.irori;
const resultLimit = 30;
const refKey = (ref: SourceRef) => `${ref.scopeId}:${ref.path}`;

/** Inspect a reference without changing the stage, saving, or adding it to a request. */
export function ReferencePicker({
  space,
  doc,
  sources,
  onAttach,
  onClose,
}: {
  space: Space;
  doc?: Document;
  sources: SourceRef[];
  onAttach: (source: SourceRef) => Promise<void>;
  onClose: () => void;
}) {
  const previewId = useId();
  const [query, setQuery] = useState('');
  // Each submit, including a retry of the same text, starts a fresh request.
  const [submitted, setSubmitted] = useState<{ query: string }>();
  const [picked, setPicked] = useState<string>();
  const [attaching, setAttaching] = useState(false);
  const [attachError, setAttachError] = useState('');
  const cache = useRef(new Map<string, Promise<ReturnType<typeof referencePreview>>>());

  const search = useResource(
    async () => {
      const result = await host.search(space.scopeId, submitted!.query);
      if (result.scopeId !== space.scopeId)
        throw Error(
          t('検索する vault を確認できませんでした。', 'Could not verify the searched vault.'),
        );
      // Only local notes are searchable. The open file can also be a connected document.
      // Notes found by name come before those found in their text (#938).
      const matches = [
        ...new Set([...(result.names ?? []), ...result.hits.map((hit) => hit.path)]),
      ].filter(
        (path) => !space.contents.some((root) => path === root || path.startsWith(root + '/')),
      );
      return {
        sources: matches.slice(0, resultLimit).map((path) => ({ scopeId: space.scopeId, path })),
        partial:
          result.incomplete ||
          !!result.hitsTruncated ||
          result.skippedFiles > 0 ||
          matches.length > resultLimit,
      };
    },
    [space.scopeId, submitted],
    { enabled: !!submitted },
  );
  const currentKey = doc ? refKey(doc) : '';
  const found = search.data?.sources ?? [];
  const candidates = [
    ...(doc ? [{ scopeId: doc.scopeId, path: doc.path }] : []),
    ...found.filter((ref) => refKey(ref) !== currentKey),
  ];
  const selected = picked ?? (found.length ? refKey(found[0]) : currentKey);
  const selection = candidates.find((ref) => refKey(ref) === selected);
  const openDoc = selected === currentKey ? doc : undefined;
  // Decide the hover delay once per selection so filling the cache does not start another read.
  const delay = useMemo(() => (cache.current.has(selected) ? 0 : 180), [selected]);
  const preview = useResource(
    async () => {
      if (openDoc) return referencePreview(openDoc);
      const known = cache.current.get(selected);
      if (known) return known;
      const { scopeId, path } = selection!;
      const read = host.read(scopeId, path).then((note) => {
        if (note.scopeId !== scopeId || note.path !== path)
          throw Error(t('参照先を確認できませんでした。', 'Could not verify the reference.'));
        return referencePreview(note);
      });
      cache.current.set(selected, read);
      if (cache.current.size > resultLimit)
        cache.current.delete(cache.current.keys().next().value!);
      try {
        return await read;
      } catch (reason) {
        if (cache.current.get(selected) === read) cache.current.delete(selected);
        throw reason;
      }
    },
    [selected, openDoc],
    { enabled: !!selection, delay: openDoc ? 0 : delay },
  );
  const referenced = sources.some((ref) => refKey(ref) === selected);
  const canSearch = !!query.trim() && !search.loading && !attaching;
  const canAttach =
    !!selection &&
    !!preview.data &&
    !referenced &&
    sources.length < 20 &&
    !attaching &&
    !search.loading;
  const error = attaching ? '' : attachError || search.error;

  async function attach() {
    if (!canAttach) return;
    setAttaching(true);
    setAttachError('');
    try {
      await onAttach(selection);
      onClose();
    } catch (reason) {
      setAttachError(errorText(reason));
    } finally {
      setAttaching(false);
    }
  }

  return (
    <Dialog
      label={t('参照するノート', 'Choose a reference note')}
      className="modal-dialog reference-picker"
      busy={attaching}
      onClose={onClose}
    >
      <div className="reference-picker-body on-stage">
        <header>
          <h2>{t('参照するノート', 'Choose a reference note')}</h2>
          <IconButton
            label={t('閉じる', 'Close')}
            icon={<Icon name="close" size={16} />}
            disabled={attaching}
            onClick={onClose}
          />
        </header>
        <form
          className="reference-query"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSearch) return;
            setPicked(undefined);
            setAttachError('');
            setSubmitted({ query: query.trim() });
          }}
        >
          <Icon name="search" size={16} />
          <input
            data-autofocus
            type="search"
            aria-label={t('参照するノートを検索', 'Search reference notes')}
            placeholder={t(
              `${space.name} のノートを名前か本文で検索…`,
              `Search notes in ${space.name} by name or text…`,
            )}
            maxLength={200}
            value={query}
            disabled={attaching}
            onChange={(event) => {
              if (search.loading) setSubmitted(undefined);
              setQuery(event.target.value);
            }}
          />
          <Button
            label={search.loading ? t('検索中…', 'Searching…') : t('検索', 'Search')}
            type="submit"
            disabled={!canSearch}
          />
        </form>
        {error && (
          <p className="reference-error" role="alert">
            {error}
          </p>
        )}
        {search.data?.partial && (
          <p className="reference-notice">
            {t('検索結果の一部を表示しています。', 'Showing part of the search results.')}
          </p>
        )}
        <div className="reference-picker-content">
          <div
            className="reference-candidates"
            role="group"
            aria-label={t('参照の候補', 'Reference candidates')}
          >
            {candidates.map((ref) => {
              const key = refKey(ref);
              const isOpen = key === currentKey;
              const pick = () => {
                if (!attaching && !search.loading) setPicked(key);
              };
              return (
                <Button
                  key={key}
                  variant="ghost"
                  label={`${ref.path}${isOpen ? t('・開いているノート', ' · Open note') : ''}`}
                  icon={<Icon name="book" size={14} />}
                  type="button"
                  className="reference-candidate"
                  title={ref.path}
                  aria-pressed={selected === key}
                  aria-controls={previewId}
                  disabled={attaching}
                  onFocus={pick}
                  onMouseEnter={pick}
                  onClick={pick}
                >
                  <span className="reference-label">
                    <span className="reference-path">{ref.path}</span>
                    {isOpen && <small>{t('開いているノート', 'Open note')}</small>}
                  </span>
                </Button>
              );
            })}
            {search.data && !found.length && (
              <p>{t('一致するノートはありません。', 'No matching notes.')}</p>
            )}
          </div>
          <section
            id={previewId}
            className="reference-preview"
            aria-label={t('参照ノートのプレビュー', 'Reference note preview')}
            aria-live="polite"
            aria-busy={preview.loading}
          >
            {preview.loading && <p role="status">{t('読み込み中…', 'Loading…')}</p>}
            {preview.error && (
              <p className="reference-error" role="alert">
                {preview.error}
              </p>
            )}
            {preview.data && (
              <>
                <h3>{preview.data.title}</h3>
                {preview.data.unavailable ? (
                  <p>
                    {t(
                      'この形式は本文をプレビューできません。',
                      'A text preview is not available for this format.',
                    )}
                  </p>
                ) : (
                  <p className="reference-excerpt">
                    {preview.data.excerpt || t('本文はありません。', 'This note has no body text.')}
                  </p>
                )}
                {preview.data.truncated && <small>{t('本文の一部', 'Excerpt')}</small>}
              </>
            )}
            {!selected && (
              <p>
                {t('ノートを選ぶと内容を確認できます。', 'Choose a note to inspect its contents.')}
              </p>
            )}
          </section>
        </div>
        <footer>
          <span role="status">{referenced ? t('参照に追加済み', 'Already a reference') : ''}</span>
          <Button
            label={t('参照に追加', 'Add as reference')}
            variant="primary"
            disabled={!canAttach}
            onClick={() => void attach()}
          />
        </footer>
      </div>
    </Dialog>
  );
}
