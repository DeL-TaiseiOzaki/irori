import { useLayoutEffect, useRef } from 'react';
import { t } from '../domain/i18n';
import { tabLabels } from '../domain/tab-labels';
import { Icon } from './Icon';
import { IconButton } from './controls';

/**
 * A stage column's open files (ADR 052), in the agent columns' tab style. The
 * tab on show in the focused column is the file being edited.
 */
export function StageTabs({
  tabs,
  on,
  focused,
  disabled,
  onShow,
  onClose,
  onCloseColumn,
}: {
  tabs: string[];
  on?: string;
  focused: boolean;
  disabled: boolean;
  onShow: (path: string) => void;
  onClose: (path: string) => void;
  /** Closes the column; absent for the stage's only column. */
  onCloseColumn?: () => void;
}) {
  // Two open files with one name show as much of their folders as tells them apart.
  const labels = tabLabels(tabs);
  // The tab on show comes into the strip's view when it or the tabs change, however
  // it was opened, and when the strip narrows (a column opening beside it, a smaller
  // window); a strip the person scrolled stays where it is until then.
  const list = useRef<HTMLDivElement>(null);
  const order = tabs.join('\n');
  useLayoutEffect(() => {
    const strip = list.current;
    if (!strip) return;
    const reveal = () => {
      const tab = strip.querySelector('.stage-tab.current');
      if (!tab) return;
      const shown = strip.getBoundingClientRect();
      const box = tab.getBoundingClientRect();
      if (box.left < shown.left) strip.scrollLeft -= shown.left - box.left;
      else if (box.right > shown.right) strip.scrollLeft += box.right - shown.right;
    };
    reveal();
    const resized = new ResizeObserver(reveal);
    resized.observe(strip);
    return () => resized.disconnect();
  }, [on, order]);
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
          return (
            <div key={path} className={`stage-tab${current ? ' current' : ''}`}>
              <button
                role="tab"
                aria-selected={current}
                // The name in two parts still reads as one.
                aria-label={lead ? [name, folder].filter(Boolean).join(' ') : undefined}
                title={path}
                disabled={disabled}
                onClick={() => onShow(path)}
              >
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
