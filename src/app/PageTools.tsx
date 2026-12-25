import { t } from '../domain/i18n';
import { IconButton, Segmented } from './controls';
import { Icon } from './Icon';

/** A page file's tools in the note bar, where a note has its own (ADR 105). */
export function PageTools({
  view,
  onView,
  onReload,
  onFull,
  onExternal,
}: {
  view: 'preview' | 'source';
  onView: (view: 'preview' | 'source') => void;
  onReload: () => void;
  onFull: () => void;
  onExternal: () => void;
}) {
  return (
    <>
      <Segmented
        className="page-view"
        label={t('表示', 'View')}
        value={view}
        onValueChange={onView}
        options={[
          {
            value: 'preview',
            label: t('ページ', 'Page'),
            icon: <Icon name="file" size={14} />,
            labelHidden: true,
          },
          {
            value: 'source',
            label: t('ソース', 'Source'),
            icon: <Icon name="code" size={14} />,
            labelHidden: true,
          },
        ]}
      />
      {/* Kept in place in the source view, so that nothing moves when the view changes. */}
      <IconButton
        className="page-reload"
        label={t('再読み込み', 'Reload')}
        icon={<Icon name="refresh" size={15} />}
        disabled={view !== 'preview'}
        onClick={onReload}
      />
      <IconButton
        label={t('全画面', 'Full window')}
        icon={<Icon name="expand" size={15} />}
        disabled={view !== 'preview'}
        onClick={onFull}
      />
      <IconButton
        className="page-external"
        label={t('ブラウザで開く', 'Open in the browser')}
        icon={<Icon name="external" size={15} />}
        onClick={onExternal}
      />
    </>
  );
}
