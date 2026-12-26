import { entryNameError } from './connections';
import { t } from './i18n';
import { knowledgeFolder } from './layers';
import { noteFolder } from './notes';
import { parentPath } from './paths';
import { classify } from './scopes';
import type { Space } from './types';

/**
 * Where a page an agent wrote inside its reply is kept as a file (ADR 105): beside the note
 * the reply is about, as an agent is told to put its own pages, else where the vault's new
 * notes go. The folders are in the order to try: the vault may not have made one yet.
 */
export function pageFolders(space: Space, note?: string, newNotes?: string) {
  const beside = note && classify(space, note) === 'Knowledge_Base' ? [parentPath(note)] : [];
  return [...new Set([...beside, noteFolder(space, newNotes), knowledgeFolder(space)])];
}

/** A file name from a page's title, in characters every system takes. */
export function pageFileName(title: string) {
  const words = [...title.replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ')]
    .slice(0, 60)
    .join('')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  const name = `${words}.html`;
  return !words || entryNameError(name) ? `${t('ページ', 'Page')}.html` : name;
}
