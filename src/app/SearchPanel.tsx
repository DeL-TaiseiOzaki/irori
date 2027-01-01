import { useEffect, useId, useRef, useState } from 'react';
import {
  foldedText,
  searchTerms,
  type KnowledgeSearch,
  type SearchFile,
  type SearchHit,
  type SkippedFile,
} from '../domain/search';
import type { Space } from '../domain/types';
import { pageName } from '../domain/note-pages';
import { Item } from '@astryxdesign/core/Item';
import { Dialog } from './Dialog';
import { Button, IconButton, NONE } from './controls';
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

/** A result's rows, one for each file (ADR 107). */
const found = (result?: KnowledgeSearch): SearchFile[] => result?.files ?? [];
/** Where a row opens: its best passage, or the top of a file found by its name. */
const opensAt = (file: SearchFile): SearchHit =>
  file.hit ?? { path: file.path, line: 0, preview: '' };

/** Every row shown, in display order: what the keyboard chooses among. */
const rowsOf = (results: (KnowledgeSearch | undefined)[]) =>
  results.flatMap((result) =>
    found(result).map((file) => ({
      hitScopeId: result!.scopeId,
      hit: opensAt(file),
      query: result!.query,
    })),
  );

/**
 * The last search of this window, there again when the panel is opened: opening one
 * result does not cost the others. It goes with the vaults it was made in.
 */
interface Kept {
  vaults: string;
  scopeId: string;
  query: string;
  result?: KnowledgeSearch;
  allResults: BrainSearch[];
  chosen: number;
}
let kept: Kept | undefined;
const vaultsOf = (spaces: Space[]) => spaces.map((space) => space.scopeId).join('\n');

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
  const [last] = useState(() => (kept?.vaults === vaultsOf(spaces) ? kept : undefined));
  // A search of one vault opens on the vault on show, as the first one does.
  const [scopeId, setScopeId] = useState(
    initialScopeId === ALL_BRAINS || last?.scopeId === ALL_BRAINS
      ? ALL_BRAINS
      : (spaces.find((space) => space.scopeId === initialScopeId)?.scopeId ??
          spaces[0]?.scopeId ??
          ''),
  );
  const [again] = useState(last?.scopeId === scopeId ? last : undefined);
  const [query, setQuery] = useState(last?.query ?? '');
  const [result, setResult] = useState(again?.result);
  const [allResults, setAllResults] = useState(again?.allResults ?? []);
  const [searching, setSearching] = useState(false);
  const [opening, setOpening] = useState(false);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState('');
  // The result the keyboard has chosen; Enter opens it.
  const [chosen, setChosen] = useState(again?.chosen ?? 0);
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
    // The words kept are read at a glance, and typing puts others in their place.
    queryInput.current?.select();
    // What is shown again may have changed on disk since.
    if (again?.result || again?.allResults.length) void search(true);
  }, []);
  useEffect(() => {
    kept = { vaults: vaultsOf(spacesRef.current), scopeId, query, result, allResults, chosen };
  }, [scopeId, query, result, allResults, chosen]);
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

  /** The file that was chosen stays so where new results have it, else the first is. */
  function keepChoice(results: (KnowledgeSearch | undefined)[]) {
    setChosen((value) => {
      const was = flat[value];
      const at = rowsOf(results).findIndex(
        (row) => row.hitScopeId === was?.hitScopeId && row.hit.path === was.hit.path,
      );
      return Math.max(0, at);
    });
  }

  /** `quiet` leaves what is shown until the new results are there. */
  async function search(quiet = false) {
    if (!member || !query.trim() || searching || opening) return;
    const id = ++request.current;
    if (!quiet) {
      queryInput.current?.focus();
      setSearching(true);
      setResult(undefined);
      setAllResults([]);
      setError('');
      setChanged(false);
    }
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
        if (request.current === id) {
          setAllResults(settled);
          if (quiet) keepChoice(settled.map((entry) => entry.result));
        }
      } else {
        const value = await host.search(scopeId, query);
        if (request.current === id) {
          setResult(value);
          if (quiet) keepChoice([value]);
        }
      }
    } catch (error) {
      if (request.current === id && !quiet) setError(errorText(error));
    } finally {
      if (request.current === id && !quiet) setSearching(false);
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
  const flat = rowsOf(allBrains ? allResults.map((entry) => entry.result) : [result]);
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
        {/* Read out only: the rows' headings and the empty line show the same. */}
        <div className="sr-only" role="status" aria-live="polite">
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
              const count = found(entry.result).length;
              return (
                <p key={entry.space?.scopeId} className="search-notice">
                  {allBrains && `${entry.space?.name}: `}
                  {t(
                    `最初の ${count} 件を表示しています。`,
                    `Showing the first ${count} ${count === 1 ? 'file' : 'files'}.`,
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
                              : file.reason === 'changed'
                                ? t(
                                    '検索中に変更・削除されました',
                                    'Changed or removed during the search',
                                  )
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
                {incomplete ? t('検索した範囲に一致なし', 'No matches in the scanned range') : NONE}
              </p>
            )}
            <div
              id={listId}
              role={totalFound ? 'listbox' : undefined}
              aria-label={totalFound ? t('検索結果', 'Search results') : undefined}
            >
              {allBrains
                ? allResults.map((entry, index) =>
                    totalFound === 0 && !entry.error ? null : (
                      <section
                        key={entry.space.scopeId}
                        className="palette-brain-group"
                        role="group"
                        aria-label={entry.space.name}
                      >
                        <h3 className="palette-group">
                          <BrainTile space={entry.space} size={18} />
                          {entry.space.name}
                          {!entry.error && totalFound > 0 && (
                            <span>{found(entry.result).length}</span>
                          )}
                        </h3>
                        {entry.error ? (
                          <p className="search-error" role="alert">
                            {entry.error}
                          </p>
                        ) : entry.result && found(entry.result).length ? (
                          <Hits
                            listId={listId}
                            scopeId={entry.space.scopeId}
                            files={found(entry.result)}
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
                          totalFound > 0 && <p className="palette-group-empty">{NONE}</p>
                        )}
                      </section>
                    ),
                  )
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
                        files={found(result)}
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

/** Mark the words of the query, literally and ignoring case, as the host search does. */
function Marked({ text, words }: { text: string; words: string[] }) {
  const parts: { text: string; match: boolean }[] = [];
  let from = 0;
  // The longest first, so a word inside another does not cut it short.
  const pattern = new RegExp(
    [...new Set(words.flatMap((word) => [word, foldedText(word)]))]
      .sort((a, b) => b.length - a.length)
      .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|'),
    'giu',
  );
  for (const match of text.matchAll(pattern)) {
    if (match.index > from) parts.push({ text: text.slice(from, match.index), match: false });
    parts.push({ text: match[0], match: true });
    from = match.index + match[0].length;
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
  files,
  query,
  chosen,
  baseIndex = 0,
  disabled,
  onOpen,
}: {
  listId: string;
  scopeId: string;
  files: SearchFile[];
  query: string;
  chosen: number;
  baseIndex?: number;
  disabled: boolean;
  onOpen: (hit: SearchHit, tab: TabUse) => Promise<void>;
}) {
  const pages = usePageIndexes()(scopeId);
  const words = searchTerms(query);
  return (
    <ul className="search-results" role="presentation">
      {files.map((file, index) => {
        const slash = file.path.lastIndexOf('/');
        const current = index + baseIndex === chosen;
        return (
          <Item
            key={file.path}
            as="li"
            density="compact"
            layout="stacked"
            isHighlighted={current}
            isDisabled={disabled}
            id={`${listId}-${index + baseIndex}`}
            role="option"
            isSelected={current}
            onClick={(event) => {
              if (!disabled) void onOpen(opensAt(file), tabUse(event));
            }}
            {...middleButton(() => {
              if (!disabled) void onOpen(opensAt(file), 'keep');
            })}
            startContent={
              <PageMark
                icon={pages?.byPath.get(file.path.normalize('NFC'))?.icon}
                name={file.path}
              />
            }
            label={
              <span className="search-result-path" title={file.path}>
                <strong>{pageName(file)}</strong>
                {slash > 0 && (
                  <span className="search-result-folder">{file.path.slice(0, slash)}</span>
                )}
              </span>
            }
            description={
              file.passage ? (
                <span className="search-result-preview">
                  <Marked
                    text={file.passage}
                    words={file.hit?.match ? [...words, file.hit.match] : words}
                  />
                </span>
              ) : undefined
            }
          />
        );
      })}
    </ul>
  );
}
