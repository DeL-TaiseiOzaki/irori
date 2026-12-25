import { useEffect, useId, useRef, useState } from 'react';
import type { KnowledgeSearch, SearchHit, SkippedFile } from '../domain/search';
import type { Space } from '../domain/types';
import { Item } from '@astryxdesign/core/Item';
import { Dialog } from './Dialog';
import { Button, IconButton } from './controls';
import { Icon } from './Icon';
import { PageMark } from './PageMark';
import { usePageIndexes } from './page-index';
import { middleButton, tabUse } from './tab-use';
import type { TabUse } from '../domain/stage-columns';
import { BrainTile } from './BrainTile';
import { t } from '../domain/i18n';
import { noteNotSaved } from '../domain/note-operations';
import { errorText } from './ErrorMessage';
import { hostEvents } from './host-events';

const host = window.irori;
/** The chip and `scopeId` value that searches every brain, grouping the results by brain. */
const ALL_BRAINS = 'all';

/** One brain's outcome inside an all-brains search: either a result or its own error. */
interface BrainSearch {
  space: Space;
  result?: KnowledgeSearch;
  error?: string;
}

/**
 * A result's files found by name, first, then its lines found in the body (#938).
 * A file found by name is a hit at line 0: it opens at its top.
 */
const found = (result?: KnowledgeSearch): SearchHit[] => [
  ...(result?.names ?? []).map((path) => ({ path, line: 0, preview: '' })),
  ...(result?.hits ?? []),
];

export function SearchPanel({
  spaces,
  initialScopeId,
  beforeSearch,
  onOpen,
  onClose,
}: {
  spaces: Space[];
  initialScopeId?: string;
  beforeSearch: () => Promise<boolean>;
  onOpen: (scopeId: string, hit: SearchHit, query: string, tab: TabUse) => Promise<void>;
  onClose: () => void;
}) {
  const [scopeId, setScopeId] = useState(
    initialScopeId === ALL_BRAINS
      ? ALL_BRAINS
      : (spaces.find((space) => space.scopeId === initialScopeId)?.scopeId ??
          spaces[0]?.scopeId ??
          ''),
  );
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<KnowledgeSearch>();
  const [allResults, setAllResults] = useState<BrainSearch[]>([]);
  const [searching, setSearching] = useState(false);
  const [opening, setOpening] = useState(false);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState('');
  // The result the keyboard has chosen; Enter opens it.
  const [chosen, setChosen] = useState(0);
  const request = useRef(0);
  const queryInput = useRef<HTMLInputElement>(null);
  const allBrains = scopeId === ALL_BRAINS;
  const member = allBrains ? spaces.length > 0 : spaces.some((space) => space.scopeId === scopeId);
  // The latest membership list for the "files changed" listener below, without
  // resubscribing it on every render (the parent passes a fresh array each time).
  const spacesRef = useRef(spaces);
  spacesRef.current = spaces;

  useEffect(() => {
    // Dialog's child effect opens the native modal before this parent effect.
    queryInput.current?.focus();
  }, []);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  useEffect(
    () =>
      hostEvents.onEvent((event) => {
        if (event.type !== 'files') return;
        if (
          allBrains
            ? spacesRef.current.some((space) => space.scopeId === event.scopeId)
            : event.scopeId === scopeId
        )
          setChanged(true);
      }),
    [scopeId, allBrains],
  );

  function invalidate() {
    request.current++;
    setChosen(0);
    setSearching(false);
    setResult(undefined);
    setAllResults([]);
    setError('');
    setChanged(false);
  }

  async function search() {
    if (!member || !query.trim() || searching || opening) return;
    queryInput.current?.focus();
    const id = ++request.current;
    setSearching(true);
    setResult(undefined);
    setAllResults([]);
    setError('');
    setChanged(false);
    try {
      const saved = await beforeSearch();
      if (request.current !== id) return;
      if (!saved) throw Error(noteNotSaved());
      if (allBrains) {
        // Every brain at once: each KB has its own index, and one brain's
        // failure stays inside its own group.
        const settled: BrainSearch[] = await Promise.all(
          spaces.map((space) =>
            host.search(space.scopeId, query).then(
              (result) => ({ space, result }),
              (error: unknown) => ({ space, error: errorText(error) }),
            ),
          ),
        );
        if (request.current === id) setAllResults(settled);
      } else {
        const value = await host.search(scopeId, query);
        if (request.current === id) setResult(value);
      }
    } catch (error) {
      if (request.current === id) setError(errorText(error));
    } finally {
      if (request.current === id) setSearching(false);
    }
  }

  async function open(
    hitScopeId: string,
    hit: SearchHit,
    searchedQuery: string,
    tab: TabUse = 'glance',
  ) {
    if (!member || opening) return;
    setOpening(true);
    setError('');
    try {
      // A line matched only once folded is found again by what it reads (#974).
      await onOpen(hitScopeId, hit, hit.match ?? searchedQuery, tab);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setOpening(false);
    }
  }

  const space = spaces.find((item) => item.scopeId === scopeId);
  const hasResults = allBrains ? allResults.length > 0 : !!result;
  const capped = allBrains
    ? allResults.filter((entry) => entry.result?.hitsTruncated)
    : result?.hitsTruncated
      ? [{ space, result }]
      : [];
  const allTotalScanned = allResults.reduce(
    (sum, entry) => sum + (entry.result?.scannedFiles ?? 0),
    0,
  );
  const allIncomplete = allResults.some((entry) => entry.result?.incomplete);
  const failed = allBrains && allResults.some((entry) => entry.error);
  const allSkipped = allResults.reduce((sum, entry) => sum + (entry.result?.skippedFiles ?? 0), 0);
  // The files left unread, by name and why (#979); a vault's name leads them when there are several.
  const skipped: (SkippedFile & { key: string; vault?: string })[] = allBrains
    ? allResults.flatMap((entry) =>
        (entry.result?.skipped ?? []).map((file) => ({
          ...file,
          key: `${entry.space.scopeId}:${file.path}`,
          vault: entry.space.name,
        })),
      )
    : (result?.skipped ?? []).map((file) => ({ ...file, key: file.path }));
  const totalScanned = allBrains ? allTotalScanned : (result?.scannedFiles ?? 0);
  const incomplete = allBrains ? allIncomplete : !!result?.incomplete;
  const skippedFiles = allBrains ? allSkipped : (result?.skippedFiles ?? 0);
  // Each brain's hits keep their own local index; a running offset makes the
  // choice keyboard-navigable across every group in display order.
  let cursor = 0;
  const baseIndices = allResults.map((entry) => {
    const base = cursor;
    cursor += found(entry.result).length;
    return base;
  });
  const flat: { hitScopeId: string; hit: SearchHit; query: string }[] = allBrains
    ? allResults.flatMap((entry) =>
        found(entry.result).map((hit) => ({
          hitScopeId: entry.space.scopeId,
          hit,
          query: entry.result!.query,
        })),
      )
    : found(result).map((hit) => ({
        hitScopeId: result!.scopeId,
        hit,
        query: result!.query,
      }));
  const totalFound = flat.length;
  const listId = useId();
  const activeId = flat[chosen] ? `${listId}-${chosen}` : undefined;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  return (
    <Dialog
      label={t('KB内を検索', 'Search in KB')}
      className="modal-dialog search-palette"
      busy={opening}
      onClose={onClose}
    >
      <div className="palette chrome">
        <form
          className="palette-query"
          onSubmit={(event) => {
            event.preventDefault();
            // Enter searches a new query and opens the chosen result of the current one.
            const chosenHit = flat[chosen];
            if (hasResults && chosenHit)
              void open(chosenHit.hitScopeId, chosenHit.hit, chosenHit.query);
            else void search();
          }}
        >
          <label className="palette-field field-frame">
            <Icon name="search" size={19} />
            <input
              ref={queryInput}
              type="search"
              role="combobox"
              aria-expanded={totalFound > 0}
              aria-controls={totalFound ? listId : undefined}
              aria-activedescendant={activeId}
              onKeyDown={(event) => {
                if (!totalFound || event.nativeEvent.isComposing || event.keyCode === 229) return;
                const picked = flat[chosen];
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && picked) {
                  event.preventDefault();
                  void open(picked.hitScopeId, picked.hit, picked.query, 'keep');
                }
                if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                event.preventDefault();
                const step = event.key === 'ArrowDown' ? 1 : -1;
                setChosen((value) => Math.max(0, Math.min(totalFound - 1, value + step)));
              }}
              aria-label={t('本文を検索', 'Search body text')}
              maxLength={200}
              value={query}
              disabled={opening}
              placeholder={t('vault の本文を検索…', "Search the vault's notes…")}
              onChange={(event) => {
                invalidate();
                setQuery(event.target.value);
              }}
            />
          </label>
          <Button
            className="palette-submit"
            type="submit"
            variant="primary"
            label={searching ? t('検索中…', 'Searching…') : t('検索', 'Search')}
            disabled={!member || !query.trim() || searching || opening}
          />
          <IconButton
            type="button"
            className="palette-close"
            label={t('閉じる', 'Close')}
            icon={<Icon name="close" size={15} />}
            disabled={opening}
            onClick={onClose}
          />
        </form>
        <div className="palette-scopes">
          <fieldset>
            <legend className="sr-only">{t('検索する vault', 'vault to search')}</legend>
            <label className="palette-scope" data-checked={allBrains}>
              <input
                type="radio"
                name="search-scope"
                value={ALL_BRAINS}
                checked={allBrains}
                disabled={opening}
                onChange={() => {
                  invalidate();
                  setScopeId(ALL_BRAINS);
                }}
              />
              <Icon name="grid" size={16} />
              {t('すべての vault', 'All vaults')}
            </label>
            {spaces.map((item) => (
              <label
                key={item.scopeId}
                className="palette-scope"
                data-checked={item.scopeId === scopeId}
              >
                <input
                  type="radio"
                  name="search-scope"
                  value={item.scopeId}
                  checked={item.scopeId === scopeId}
                  disabled={opening}
                  onChange={() => {
                    invalidate();
                    setScopeId(item.scopeId);
                  }}
                />
                <BrainTile space={item} size={16} />
                {item.name}
              </label>
            ))}
          </fieldset>
        </div>
        {error && (
          <p className="search-error" role="alert">
            {error}
          </p>
        )}
        <div className="palette-status" role="status" aria-live="polite">
          {searching && t('検索中…', 'Searching…')}
          {hasResults &&
            t(
              `検索結果 ${totalFound} 件（${totalScanned} ファイルを検索）`,
              `${totalFound} ${totalFound === 1 ? 'result' : 'results'} · ${totalScanned} ${totalScanned === 1 ? 'file' : 'files'} searched`,
            )}
        </div>
        {hasResults && (
          <section
            className="palette-results"
            aria-label={t('本文の検索結果', 'Body text search results')}
          >
            {capped.map((entry) => {
              const count = entry.result!.hits.length;
              return (
                <p key={entry.space?.scopeId} className="search-notice">
                  {allBrains && `${entry.space?.name}: `}
                  {t(
                    `本文の一致は最初の ${count} 件を表示しています。`,
                    `Showing the first ${count} body text ${count === 1 ? 'match' : 'matches'}.`,
                  )}
                </p>
              );
            })}
            {(incomplete || skippedFiles > 0) && (
              <div className="search-notice">
                {incomplete && t('一部確認できていません。', 'Some notes could not be checked.')}
                {skippedFiles > 0 &&
                  (skipped.length ? (
                    <details>
                      <summary>
                        {t(`${skippedFiles} 件スキップ`, `${skippedFiles} skipped`)}
                      </summary>
                      <ul>
                        {skipped.map((file) => (
                          <li key={file.key}>
                            {file.vault && `${file.vault}: `}
                            {file.path}
                            {' — '}
                            {file.reason === 'large'
                              ? t('大きすぎます（2 MiB 超）', 'Too large (over 2 MiB)')
                              : t('テキストとして読めません', 'Cannot be read as text')}
                          </li>
                        ))}
                        {skippedFiles > skipped.length && (
                          <li>
                            {t(
                              `ほか ${skippedFiles - skipped.length} 件`,
                              `${skippedFiles - skipped.length} more`,
                            )}
                          </li>
                        )}
                      </ul>
                    </details>
                  ) : (
                    ' ' + t(`${skippedFiles} 件スキップ`, `${skippedFiles} skipped`)
                  ))}
              </div>
            )}
            {changed && (
              <p className="search-notice">{t('ファイルが更新されました。', 'Files changed.')}</p>
            )}
            {totalFound === 0 && !failed && (
              <p className="palette-empty">
                {incomplete
                  ? t('検索した範囲に一致なし', 'No matches in the scanned range')
                  : t('一致する本文はありません。', 'No matching body text.')}
              </p>
            )}
            <div
              id={listId}
              role={totalFound ? 'listbox' : undefined}
              aria-label={totalFound ? t('検索結果', 'Search results') : undefined}
            >
              {allBrains
                ? allResults.map((entry, index) => (
                    <section
                      key={entry.space.scopeId}
                      className="palette-brain-group"
                      role="group"
                      aria-label={entry.space.name}
                    >
                      <h3 className="palette-group">
                        <BrainTile space={entry.space} size={18} />
                        {entry.space.name}
                        {!entry.error && <span>{found(entry.result).length}</span>}
                      </h3>
                      {entry.error ? (
                        <p className="search-error" role="alert">
                          {entry.error}
                        </p>
                      ) : entry.result && found(entry.result).length ? (
                        <Hits
                          listId={listId}
                          scopeId={entry.space.scopeId}
                          hits={found(entry.result)}
                          query={entry.result.query}
                          chosen={chosen}
                          baseIndex={baseIndices[index]}
                          disabled={opening || !member}
                          onOpen={(hit, tab) =>
                            open(entry.space.scopeId, hit, entry.result!.query, tab)
                          }
                        />
                      ) : (
                        entry.result &&
                        totalFound > 0 && (
                          <p className="palette-group-empty">{t('該当なし', 'No matches')}</p>
                        )
                      )}
                    </section>
                  ))
                : result && (
                    <>
                      {totalFound > 0 && space && (
                        <h3 className="palette-group">
                          <BrainTile space={space} size={18} />
                          {space.name}
                          <span>{totalFound}</span>
                        </h3>
                      )}
                      <Hits
                        listId={listId}
                        scopeId={result.scopeId}
                        hits={found(result)}
                        query={result.query}
                        chosen={chosen}
                        disabled={opening || !member}
                        onOpen={(hit, tab) => open(result.scopeId, hit, result.query, tab)}
                      />
                    </>
                  )}
            </div>
          </section>
        )}
      </div>
    </Dialog>
  );
}

/** Mark the same literal, Unicode case-insensitive matches as the host search. */
function Marked({ text, query }: { text: string; query: string }) {
  const parts: { text: string; match: boolean }[] = [];
  let from = 0;
  if (query) {
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
    for (const match of text.matchAll(pattern)) {
      if (match.index > from) parts.push({ text: text.slice(from, match.index), match: false });
      parts.push({ text: match[0], match: true });
      from = match.index + match[0].length;
    }
  }
  parts.push({ text: text.slice(from), match: false });
  return (
    <>
      {parts.map((part, index) => (part.match ? <mark key={index}>{part.text}</mark> : part.text))}
    </>
  );
}

function Hits({
  listId,
  scopeId,
  hits,
  query,
  chosen,
  baseIndex = 0,
  disabled,
  onOpen,
}: {
  listId: string;
  scopeId: string;
  hits: SearchHit[];
  query: string;
  chosen: number;
  baseIndex?: number;
  disabled: boolean;
  onOpen: (hit: SearchHit, tab: TabUse) => Promise<void>;
}) {
  const pages = usePageIndexes()(scopeId);
  return (
    <ul className="search-results" role="presentation">
      {hits.map((hit, index) => {
        const slash = hit.path.lastIndexOf('/') + 1;
        const current = index + baseIndex === chosen;
        return (
          <Item
            key={`${hit.path}:${hit.line}`}
            as="li"
            density="compact"
            layout="stacked"
            isHighlighted={current}
            isDisabled={disabled}
            id={`${listId}-${index + baseIndex}`}
            role="option"
            isSelected={current}
            onClick={(event) => {
              if (!disabled) void onOpen(hit, tabUse(event));
            }}
            {...middleButton(() => {
              if (!disabled) void onOpen(hit, 'keep');
            })}
            startContent={
              <PageMark icon={pages?.byPath.get(hit.path.normalize('NFC'))?.icon} name={hit.path} />
            }
            label={
              <span className="search-result-path">
                <span className="search-result-folder">{hit.path.slice(0, slash)}</span>
                <strong>{hit.path.slice(slash)}</strong>
              </span>
            }
            endContent={
              <small>
                {hit.line
                  ? t(`${hit.line} 行目`, `Line ${hit.line}`)
                  : t('ファイル名', 'File name')}
                {!!hit.more && t(`・ほか ${hit.more} 行`, ` · ${hit.more} more lines`)}
              </small>
            }
            description={
              hit.line ? (
                <span className="search-result-preview">
                  <Marked text={hit.preview} query={hit.match ?? query} />
                </span>
              ) : undefined
            }
          />
        );
      })}
    </ul>
  );
}
