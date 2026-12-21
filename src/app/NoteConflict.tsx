import { useState } from 'react';
import { t } from '../domain/i18n';

/** The editor remains available below the two versions throughout a manual merge. */
export function NoteConflict({
  buffer,
  disk,
  readOnly,
  onShowDisk,
  onReplace,
}: {
  buffer: string;
  disk: string;
  readOnly: boolean;
  onShowDisk: () => void;
  onReplace: () => Promise<boolean>;
}) {
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  return (
    <div className="conflict" role="alert">
      <strong>
        {t('外部でノートが変更されました。', 'The note changed outside irori.')}
        {reviewing &&
          t(
            ' 自動保存を停止しています。下のエディタで統合し、確認後に上書き保存してください。',
            ' Autosave is paused. Merge your changes in the editor below, then save over the disk version.',
          )}
      </strong>
      <div className="versions">
        <label>
          {t('あなたの編集', 'Your edit')}
          <pre>{buffer}</pre>
        </label>
        <label>
          {t('ディスク版', 'Disk version')}
          <pre>{disk}</pre>
        </label>
      </div>
      <button disabled={saving} onClick={onShowDisk}>
        {t('ディスク版を表示', 'Show the disk version')}
      </button>
      {reviewing ? (
        <button
          disabled={saving || readOnly}
          onClick={async () => {
            setSaving(true);
            try {
              await onReplace();
            } finally {
              setSaving(false);
            }
          }}
        >
          {t('編集内容で上書き保存', 'Save over the disk version')}
        </button>
      ) : (
        <button disabled={readOnly} onClick={() => setReviewing(true)}>
          {t('編集を維持して手動で統合', 'Keep the edit and merge manually')}
        </button>
      )}
    </div>
  );
}
