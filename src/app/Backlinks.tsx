import { countLabel } from './display';
import { useState } from 'react';
import { Popover } from '@astryxdesign/core/Popover';
import type { KnowledgeSearch, SearchHit } from '../domain/search';
import { t } from '../domain/i18n';
import { Icon } from './Icon';
import { PageMark } from './PageMark';
import { usePageIndexes } from './page-index';
import { middleButton, tabUse } from './tab-use';
import type { TabUse } from '../domain/stage-columns';
import { Button, IconButton } from './controls';
import { useResource } from './useResource';
import { errorText } from './ErrorMessage';

const host = window.irori;

/**
 * The notes of this KB whose links lead to the note. The list shows the same
 * scan as the count on the button: one look at the KB, so neither answer
 * cancels the other, and it follows the KB's changes with the count.
 */
function BacklinksList({
  scopeId,
  result,
  error: failure,
  onOpen,
}: {
  scopeId: string;
  result?: KnowledgeSearch;
  error?: string;
  onOpen: (hit: SearchHit, tab: TabUse) => Promise<void>;
}) {
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState('');
  const error = openError || (result ? '' : (failure ?? ''));
  const finding = !result && !error;
  async function open(hit: SearchHit, tab: TabUse) {
    if (opening) return;
    setOpening(true);
    setOpenError('');
    try {
      await onOpen(hit, tab);
    } catch (error) {
      setOpenError(errorText(error));
    } finally {
      setOpening(false);
    }
  }
  const pages = usePageIndexes()(scopeId);
  return (
    <>
      {error && (
        <p className="search-error" role="alert">
          {error}
        </p>
      )}
      <div role="status" aria-live="polite" className="backlinks-status">
        {finding && t('リンク元を調べています…', 'Looking for backlinks…')}
        {result &&
          `${t(`${result.hits.length} 件のリンク`, `${result.hits.length} links`)} · ${t(
            `${result.scannedFiles} ノートを確認`,
            `${result.scannedFiles} notes checked`,
          )}`}
      </div>
      {result && (
        <section aria-label={t('リンク元の一覧', 'List of backlinks')}>
          {result.incomplete && (
            <p className="search-notice">
              {t('一部確認できていません。', 'Some notes could not be checked.')}
            </p>
          )}
          {!result.hits.length && (
            <p className="backlinks-empty">
              {result.incomplete
                ? t('確認できた範囲にリンクなし', 'No links in the checked range')
                : t('このノートへのリンクはありません。', 'No links to this note.')}
            </p>
          )}
          <ul className="backlinks-hits">
            {result.hits.map((hit) => (
              <li key={`${hit.path}:${hit.line}`}>
                <button
                  disabled={opening}
                  onClick={(event) => void open(hit, tabUse(event))}
                  {...middleButton(() => void open(hit, 'keep'))}
                >
                  <span className="backlink-location">
                    <PageMark
                      icon={pages?.byPath.get(hit.path.normalize('NFC'))?.icon}
                      name={hit.path}
                    />
                    <strong>{hit.path}</strong>
                    <small>{t(`${hit.line} 行目`, `Line ${hit.line}`)}</small>
                  </span>
                  <span className="backlink-preview">{hit.preview}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** The link button in the note's bar: how many notes lead here, and the list of them. */
export function Backlinks({
  scopeId,
  path,
  revision,
  onOpen,
}: {
  scopeId: string;
  path: string;
  /** Changes when the KB's files change, so the count follows them. */
  revision: number;
  onOpen: (hit: SearchHit, tab: TabUse) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const read = useResource(() => host.backlinks(scopeId, path), [scopeId, path], {
    refresh: revision,
    delay: 300,
  });
  const count = read.data?.hits.length;
  const label =
    count === undefined
      ? t('リンク元', 'Backlinks')
      : t(`リンク元 ${count} 件`, `${count} backlinks`);
  return (
    <Popover
      isOpen={open}
      onOpenChange={setOpen}
      label={t('リンク元', 'Backlinks')}
      placement="below"
      alignment="end"
      width={380}
      className="backlinks-popover"
      hasCloseButton={false}
      content={
        <>
          <div className="backlinks-heading">
            <h3>{t('リンク元', 'Backlinks')}</h3>
            <IconButton
              label={t('閉じる', 'Close')}
              icon={<Icon name="close" size={15} />}
              onClick={() => setOpen(false)}
            />
          </div>
          <BacklinksList
            scopeId={scopeId}
            result={read.data}
            error={read.error}
            onOpen={async (hit, tab) => {
              await onOpen(hit, tab);
              setOpen(false);
            }}
          />
        </>
      }
    >
      {(trigger) =>
        count ? (
          <Button
            {...trigger}
            className="backlinks-trigger"
            variant="ghost"
            label={label}
            icon={<Icon name="link" size={16} />}
          >
            <span className="backlinks-count">{countLabel(count)}</span>
          </Button>
        ) : (
          <IconButton
            {...trigger}
            className="backlinks-trigger"
            label={label}
            icon={<Icon name="link" size={16} />}
          />
        )
      }
    </Popover>
  );
}
