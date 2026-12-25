import { useState, type ReactNode } from 'react';
import { t } from '../domain/i18n';
import { Icon } from './Icon';
import { useLanguage } from './useLanguage';
import './redone-run.css';

/**
 * What a rewind replaced and yet stays, because its runs changed files (ADR 106): one
 * quiet line, opening to the old exchange. Nothing in it can be acted on.
 */
export function RedoneRun({ files, children }: { files: number; children: ReactNode }) {
  useLanguage();
  const [open, setOpen] = useState(false);
  const count = t(
    `変更したファイル ${files} 件`,
    `${files} ${files === 1 ? 'file' : 'files'} changed`,
  );
  return (
    <details className="redone-run" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary aria-label={t(`やり直し前、${count}`, `Before redo, ${count}`)} title={count}>
        <Icon name="chevron" size={11} className="redone-chevron" />
        {t('やり直し前', 'Before redo')}
        {files > 0 && (
          <span className="redone-files">
            <Icon name="file" size={11} />
            {files}
          </span>
        )}
      </summary>
      {open && <div className="redone-log">{children}</div>}
    </details>
  );
}
