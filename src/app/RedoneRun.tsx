import type { ReactNode } from 'react';
import { t } from '../domain/i18n';
import { Icon } from './Icon';
import { LogFold } from './LogFold';
import { useLanguage } from './useLanguage';

/**
 * What a rewind replaced and yet stays, because its runs changed files (ADR 106): one
 * quiet line, opening to the old exchange. Nothing in it can be acted on.
 */
export function RedoneRun({ files, children }: { files: number; children: ReactNode }) {
  useLanguage();
  const count = t(
    `変更したファイル ${files} 件`,
    `${files} ${files === 1 ? 'file' : 'files'} changed`,
  );
  return (
    <LogFold
      className="redone-run"
      label={t('やり直し前', 'Before redo')}
      name={t(`やり直し前、${count}`, `Before redo, ${count}`)}
      title={count}
      marks={
        files > 0 && (
          <span className="redone-files">
            <Icon name="file" size={11} />
            {files}
          </span>
        )
      }
    >
      {children}
    </LogFold>
  );
}
