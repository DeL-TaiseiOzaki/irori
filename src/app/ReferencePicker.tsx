import { useEffect, useId, useRef, useState } from 'react';
import type { Document, Space } from '../domain/types';
import type { SourceRef } from '../domain/knowledge';
import { referencePreview } from '../domain/reference-preview';
import { t } from '../domain/i18n';
import { Dialog } from './Dialog';
import { Button, IconButton } from './controls';
import { Icon } from './Icon';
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
  const current = doc;
  const previewId = useId();
  const [query, setQuery] = useState('');
  const [paths, setPaths] = useState<string[]>([]);
  const [selected, setSelected] = useState(current ? refKey(current) : '');
  const [preview, setPreview] = useState<{
    key: string;
    note: ReturnType<typeof referencePreview>;
  }>();
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [partial, setPartial] = useState(false);
  const [error, setError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const searchVersion = useRef(0);
  const cache = useRef(new Map<string, Promise<ReturnType<typeof referencePreview>>>());
  const input = useRef<HTMLInputElement>(null);
  const candidates: SourceRef[] = [
    ...(current ? [{ scopeId: current.scopeId, path: current.path }] : []),
    ...paths
      .filter((path) => !current || current.scopeId !== space.scopeId || current.path !== path)
      .map((path) => ({ scopeId: space.scopeId, path })),
  ];
  const selection = candidates.find((ref) => refKey(ref) === selected);
  const referenced = sources.some(
    (ref) => selection && ref.scopeId === selection.scopeId && ref.path === selection.path,
  );

  useEffect(() => {
    input.current?.focus();
    return () => {
      searchVersion.current++;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setPreview(undefined);
    setPreviewError('');
    if (!selection) {
      setLoading(false);
      return;
    }
    // An unsaved note is already in memory: preview it without a host read or save.
    if (current && refKey(current) === selected) {
      setPreview({ key: selected, note: referencePreview(current) });
      setLoading(false);
      return;
    }
    setLoading(true);
    // Mouse movement across rows must not read every note. Reuse in-flight reads
    // as well as completed ones; late results cannot replace a newer preview.
    const timer = setTimeout(
      () => {
        let read = cache.current.get(selected);
        if (!read) {
          read = host.read(selection.scopeId, selection.path).then((note) => {
            if (note.scopeId !== selection.scopeId || note.path !== selection.path)
              throw Error(t('参照先を確認できませんでした。', 'Could not verify the reference.'));
            return referencePreview(note);
          });
          cache.current.set(selected, read);
          // Keep the projection cache bounded even across many searches.
          if (cache.current.size > resultLimit)
            cache.current.delete(cache.current.keys().next().value!);
        }
        void read
          .then((note) => {
            if (!cancelled) setPreview({ key: selected, note });
          })
          .catch((reason) => {
            cache.current.delete(selected);
            if (!cancelled) setPreviewError(errorText(reason));
          })
          .finally(() => {
            if (!cancelled) setLoading(false);
          });
      },
      cache.current.has(selected) ? 0 : 180,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [selected, current?.scopeId, current?.path, current?.text, current?.viewer, space.scopeId]);

  async function search() {
    if (!query.trim() || searching || attaching) return;
    const version = ++searchVersion.current;
    setSearching(true);
    setError('');
    setPaths([]);
    setSelected(current ? refKey(current) : '');
    setSearched(false);
    setPartial(false);
    try {
      const result = await host.search(space.scopeId, query.trim());
      if (version !== searchVersion.current) return;
      if (result.scopeId !== space.scopeId)
        throw Error(
          t('検索する vault を確認できませんでした。', 'Could not verify the searched vault.'),
        );
      // The KB search is bounded by the host. Exclude Contents so previewing never
      // resolves a cloud document or fetches an external asset.
      const matches = [...new Set(result.hits.map((hit) => hit.path))].filter(
        (path) => !space.contents.some((root) => path === root || path.startsWith(root + '/')),
      );
      const found = matches.slice(0, resultLimit);
      setPaths(found);
      setSearched(true);
      setPartial(result.incomplete || result.skippedFiles > 0 || matches.length > resultLimit);
      setSelected(
        found[0]
          ? refKey({ scopeId: space.scopeId, path: found[0] })
          : current
            ? refKey(current)
            : '',
      );
    } catch (reason) {
      if (version === searchVersion.current) setError(errorText(reason));
    } finally {
      if (version === searchVersion.current) setSearching(false);
    }
  }

  async function attach() {
    if (
      !preview ||
      preview.key !== selected ||
      referenced ||
      sources.length >= 20 ||
      attaching ||
      searching ||
      loading
    )
      return;
    setAttaching(true);
    setError('');
    try {
      if (!selection) return;
      await onAttach(selection);
      onClose();
    } catch (reason) {
      setError(errorText(reason));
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
            void search();
          }}
        >
          <Icon name="search" size={16} />
          <input
            ref={input}
            type="search"
            aria-label={t('参照するノートを検索', 'Search reference notes')}
            placeholder={t(`${space.name} の本文を検索…`, `Search notes in ${space.name}…`)}
            maxLength={200}
            value={query}
            disabled={attaching}
            onChange={(event) => {
              searchVersion.current++;
              setSearching(false);
              setQuery(event.target.value);
            }}
          />
          <Button
            label={searching ? t('検索中…', 'Searching…') : t('検索', 'Search')}
            type="submit"
            disabled={!query.trim() || searching || attaching}
          />
        </form>
        {error && (
          <p className="reference-error" role="alert">
            {error}
          </p>
        )}
        {partial && (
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
            {candidates.map((ref) => (
              <Button
                key={refKey(ref)}
                variant="ghost"
                label={`${ref.path}${current && refKey(current) === refKey(ref) ? t('・開いているノート', ' · Open note') : ''}`}
                icon={<Icon name="book" size={14} />}
                type="button"
                className="reference-candidate"
                aria-pressed={selected === refKey(ref)}
                aria-controls={previewId}
                disabled={attaching}
                onFocus={() => setSelected(refKey(ref))}
                onMouseEnter={() => {
                  if (!attaching) setSelected(refKey(ref));
                }}
                onClick={() => setSelected(refKey(ref))}
              >
                <span>{ref.path}</span>
                {current && refKey(current) === refKey(ref) && (
                  <small>{t('開いているノート', 'Open note')}</small>
                )}
              </Button>
            ))}
            {searched && !paths.length && (
              <p>{t('一致するノートはありません。', 'No matching notes.')}</p>
            )}
          </div>
          <section
            id={previewId}
            className="reference-preview"
            aria-label={t('参照ノートのプレビュー', 'Reference note preview')}
            aria-live="polite"
            aria-busy={loading}
          >
            {loading && <p role="status">{t('読み込み中…', 'Loading…')}</p>}
            {previewError && (
              <p className="reference-error" role="alert">
                {previewError}
              </p>
            )}
            {preview && (
              <>
                <h3>{preview.note.title}</h3>
                {preview.note.unavailable ? (
                  <p>
                    {t(
                      'この形式は本文をプレビューできません。',
                      'A text preview is not available for this format.',
                    )}
                  </p>
                ) : (
                  <p className="reference-excerpt">
                    {preview.note.excerpt || t('本文はありません。', 'This note has no body text.')}
                  </p>
                )}
                {preview.note.truncated && <small>{t('本文の一部', 'Excerpt')}</small>}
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
            disabled={
              !preview ||
              preview.key !== selected ||
              !!previewError ||
              searching ||
              loading ||
              referenced ||
              sources.length >= 20 ||
              attaching
            }
            onClick={() => void attach()}
          />
        </footer>
      </div>
    </Dialog>
  );
}
