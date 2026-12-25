import { useMemo } from 'react';
import { noteChangeHunks, type NoteHunk } from '../domain/line-diff';
import { t } from '../domain/i18n';
import { Button, IconButton } from './controls';
import { Icon } from './Icon';

export function NoteChanges({
  original,
  current,
  onLine,
  onClose,
}: {
  original: string;
  current: string;
  onLine: (line: number) => void;
  onClose: () => void;
}) {
  const hunks = useMemo(() => noteChangeHunks(original, current), [original, current]);
  const title = t('開いてからの変更', 'Changes since opening');
  return (
    <section className="note-changes" aria-label={title}>
      <header>
        <strong>{title}</strong>
        <IconButton
          label={t('変更を閉じる', 'Close changes')}
          icon={<Icon name="close" size={14} />}
          onClick={onClose}
        />
      </header>
      {hunks === null ? (
        <p>
          {t(
            '変更が大きいため、詳細を表示できません。',
            'The changes are too large to display in detail.',
          )}
        </p>
      ) : hunks.length === 0 ? (
        <p>{t('変更はありません。', 'No changes.')}</p>
      ) : (
        hunks.map((hunk) => (
          <div key={hunk.line} className="note-hunk">
            <Button
              variant="ghost"
              label={t(`ソースの ${hunk.line} 行目へ`, `Go to source line ${hunk.line}`)}
              onClick={() => onLine(hunk.line)}
            />
            <HunkRows rows={hunk.rows} />
          </div>
        ))
      )}
    </section>
  );
}

/** A hunk's lines, each marked as kept, removed or added. */
export function HunkRows({ rows }: { rows: NoteHunk['rows'] }) {
  return (
    <pre>
      {rows.map((row, index) => (
        <span
          key={index}
          className={row.kind === '+' ? 'added' : row.kind === '-' ? 'removed' : undefined}
        >
          {row.kind} {row.text}
          {'\n'}
        </span>
      ))}
    </pre>
  );
}
