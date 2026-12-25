import { t } from '../domain/i18n';
import { tabLabels } from '../domain/tab-labels';
import { Icon } from './Icon';
import { PageMark } from './PageMark';
import { usePageIndexes } from './page-index';
import { IconButton } from './controls';
import { useTabInView } from './tab-strip';

/**
 * A stage column's open files (ADR 052), in the agent columns' tab style. The
 * tab on show in the focused column is the file being edited.
 */
export function StageTabs({
  scopeId,
  tabs,
  on,
  preview,
  focused,
  disabled,
  onShow,
  onKeep,
  onClose,
  onCloseColumn,
}: {
  scopeId: string;
  tabs: string[];
  on?: string;
  /** The tab a glance opened, which the next one replaces. */
  preview?: string;
  focused: boolean;
  disabled: boolean;
  onShow: (path: string) => void;
  onKeep: (path: string) => void;
  onClose: (path: string) => void;
  /** Closes the column; absent for the stage's only column. */
  onCloseColumn?: () => void;
}) {
  // Two open files with one name show as much of their folders as tells them apart.
  const labels = tabLabels(tabs);
  const list = useTabInView(on, tabs.join('\n'));
  const pages = usePageIndexes()(scopeId);
  return (
    <div className={`stage-tabs${focused ? ' focused' : ''}`}>
      <div
        ref={list}
        className="stage-tab-list"
        role="tablist"
        aria-label={t('開いているファイル', 'Open files')}
      >
        {tabs.map((path) => {
          const { name: file, folder, tail, lead } = labels.get(path)!;
          // A note reads by its name, as in the tree and the location bar.
          const name = file.replace(/\.md$/i, '');
          const current = path === on;
          const icon = pages?.byPath.get(path.normalize('NFC'))?.icon;
          return (
            <div
              key={path}
              className={`stage-tab${current ? ' current' : ''}${path === preview ? ' preview' : ''}`}
            >
              <button
                role="tab"
                aria-selected={current}
                // The name in two parts still reads as one.
                aria-label={lead ? [name, folder].filter(Boolean).join(' ') : undefined}
                title={path}
                disabled={disabled}
                aria-description={path === preview ? t('プレビュー', 'Preview') : undefined}
                // Pressed twice, a preview is kept.
                onClick={(event) => (event.detail > 1 ? onKeep(path) : onShow(path))}
              >
                {(icon || !/\.md$/i.test(path)) && <PageMark icon={icon} name={path} size={13} />}
                {lead ? (
                  <span className="stage-tab-name">
                    <span>{lead}</span>
                    <span>{name.slice(lead.length)}</span>
                  </span>
                ) : (
                  <span className={tail ? 'stage-tab-tail' : undefined}>
                    <bdi dir="ltr">{name}</bdi>
                  </span>
                )}
                {folder && <small className="stage-tab-folder">{folder}</small>}
              </button>
              <button
                className="stage-tab-close"
                aria-label={t(`${name} のタブを閉じる`, `Close the ${name} tab`)}
                title={t(`${name} のタブを閉じる`, `Close the ${name} tab`)}
                disabled={disabled}
                onClick={() => onClose(path)}
              >
                <Icon name="close" size={11} />
              </button>
            </div>
          );
        })}
      </div>
      {onCloseColumn && (
        <IconButton
          className="stage-column-close"
          label={t('この列を閉じる', 'Close this column')}
          icon={<Icon name="close" size={14} />}
          disabled={disabled}
          onClick={onCloseColumn}
        />
      )}
    </div>
  );
}
