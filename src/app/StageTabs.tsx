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
  return (
    <div className={`stage-tabs${focused ? ' focused' : ''}`}>
      <div
        className="stage-tab-list"
        role="tablist"
        aria-label={t('開いているファイル', 'Open files')}
      >
        {tabs.map((path) => {
          const { name, folder } = labels.get(path)!;
          const current = path === on;
          return (
            <div key={path} className={`stage-tab${current ? ' current' : ''}`}>
              <button
                role="tab"
                aria-selected={current}
                title={path}
                disabled={disabled}
                onClick={() => onShow(path)}
              >
                <span>{name}</span>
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
