import { useMemo, useState } from 'react';
import { noteChangeHunks } from '../domain/line-diff';
import { t } from '../domain/i18n';
import { Button } from './controls';
import { HunkRows } from './NoteChanges';

/**
 * Where the disk version and the edit differ, kept in view through a manual merge in
 * the editor below.
 */
export function NoteConflict({
  buffer,
  disk,
  readOnly,
  onUseDisk,
  onReplace,
}: {
  buffer: string;
  disk: string;
  readOnly: boolean;
  onUseDisk: () => void;
  onReplace: () => Promise<boolean>;
}) {
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const hunks = useMemo(() => noteChangeHunks(disk, buffer), [disk, buffer]);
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
      {hunks?.length !== 0 && (
        <div className="conflict-changes">
          <p className="conflict-legend">
            <span className="removed">- {t('ディスク版', 'Disk version')}</span>{' '}
            <span className="added">+ {t('あなたの編集', 'Your edit')}</span>
          </p>
          {hunks ? (
            hunks.map((hunk) => (
              <div key={hunk.line} className="note-hunk">
                <HunkRows rows={hunk.rows} />
              </div>
            ))
          ) : (
            <p>
              {t(
                '違いが大きいため、詳細を表示できません。',
                'The versions differ too much to display in detail.',
              )}
            </p>
          )}
        </div>
      )}
      <Button
        label={t('ディスク版を使う', 'Use the disk version')}
        disabled={saving}
        onClick={onUseDisk}
      />
      {reviewing ? (
        <Button
          label={t('編集内容で上書き保存', 'Save over the disk version')}
          disabled={saving || readOnly}
          onClick={async () => {
            setSaving(true);
            try {
              await onReplace();
            } finally {
              setSaving(false);
            }
          }}
        />
      ) : (
        <Button
          label={t('編集を維持して手動で統合', 'Keep the edit and merge manually')}
          disabled={readOnly}
          onClick={() => setReviewing(true)}
        />
      )}
    </div>
  );
}
