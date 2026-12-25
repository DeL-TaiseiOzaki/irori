import { useContext } from 'react';
import type { AboutFile } from '../domain/conversation';
import { t } from '../domain/i18n';
import { baseName } from '../domain/paths';
import { imageMimeType } from '../domain/viewers';
import { Icon } from './Icon';
import { PathBase, PathOpenerContext } from './path-links';
import { useLanguage } from './useLanguage';
import './message-about.css';

/** The note and references a message was sent about (ADR 105), small under it. */
export function MessageAbout({ about }: { about: AboutFile[] }) {
  useLanguage();
  const opener = useContext(PathOpenerContext);
  const base = useContext(PathBase);
  return (
    <ul className="message-about" aria-label={t('この指示の対象', 'What this was about')}>
      {about.map((file) => {
        const vault = file.scopeId === base ? undefined : opener?.name(file.scopeId);
        const where = vault ? `${vault}/${file.path}` : file.path;
        return (
          <li key={`${file.scopeId}/${file.path}`}>
            <button
              type="button"
              title={t(`${where} を開く`, `Open ${where}`)}
              disabled={!opener?.roots.some((root) => root.scopeId === file.scopeId)}
              onClick={() => opener!.open(file)}
            >
              <Icon name={imageMimeType(file.path) ? 'image' : 'file'} size={12} />
              <span>{baseName(file.path)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
