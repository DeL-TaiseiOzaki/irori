import { useMemo, useState } from 'react';
import { noteChangeHunks } from '../domain/line-diff';
import { t } from '../domain/i18n';
import { Button } from './controls';
import { HunkRows } from './NoteChanges';

/** The file of the note being edited is gone: the words are saved at its place again, or given up. */
export function NoteGone({
  onSave,
  onDiscard,
}: {
  onSave: () => Promise<unknown>;
  onDiscard: () => Promise<unknown>;
}) {
  const [answering, setAnswering] = useState(false);
  const answer = (take: () => Promise<unknown>) => async () => {
    setAnswering(true);
    try {
      await take();
    } finally {
      setAnswering(false);
    }
  };
  return (
    <div className="conflict" role="alert">
      <strong>
        {t(
          '外部でノートが移動または削除されました。',
          'The note was moved or deleted outside irori.',
        )}
      </strong>
      <Button
        label={t('元の場所に保存し直す', 'Save it where it was')}
        disabled={answering}
        onClick={answer(onSave)}
      />
      <Button
        label={t('編集を破棄して閉じる', 'Discard the edit and close')}
        disabled={answering}
        onClick={answer(onDiscard)}
      />
    </div>
  );
}

/**
 * What changed on disk and what the edit changed, each from the version the edit
 * started from (`base`), kept in view through a manual merge in the editor below.
 * Without that version the bar can only say where the two differ.
 */
export function NoteConflict({
  base,
  buffer,
  disk,
  readOnly,
  onUseDisk,
  onReplace,
}: {
  base?: string;
  buffer: string;
  disk: string;
  readOnly: boolean;
  onUseDisk: () => void;
  onReplace: () => Promise<boolean>;
}) {
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const outside = useMemo(
    () => (base === undefined ? undefined : noteChangeHunks(base, disk, 0)),
    [base, disk],
  );
  const yours = useMemo(() => noteChangeHunks(base ?? disk, buffer, 0), [base, disk, buffer]);
  const sides =
    outside === undefined
      ? [{ label: t('ディスク版との違い', 'Differences from the disk version'), hunks: yours }]
      : [
          { label: t('外部の変更', 'Changes outside irori'), hunks: outside },
          { label: t('あなたの編集', 'Your edit'), hunks: yours },
        ];
  const shown = sides.filter((side) => side.hunks?.length !== 0);
  return (
    <div className="conflict" role="alert">
      <strong>{t('外部でノートが変更されました。', 'The note changed outside irori.')}</strong>
      <Button
        label={t('ディスク版を使う', 'Use the disk version')}
        disabled={saving}
        onClick={onUseDisk}
      />
      {/* Once pressed it stays under the pointer and keeps the focus, and the step it opens
          comes after it: a second press at the same place overwrites nothing. */}
      <Button
        label={t('編集を維持して手動で統合', 'Keep the edit and merge manually')}
        disabled={readOnly || reviewing}
        onClick={() => setReviewing(true)}
      />
      {reviewing && (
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
      )}
      {shown.length > 0 && (
        <div className="conflict-changes">
          {shown.map(({ label, hunks }) => (
            <section key={label} aria-label={label}>
              <p className="conflict-side">{label}</p>
              {hunks ? (
                hunks.map((hunk, index) => (
                  <div key={index} className="note-hunk">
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
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
