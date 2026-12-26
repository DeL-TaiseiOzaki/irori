import { binaryFilePattern, htmlPreviewPattern, viewerKind, type ViewerKind } from './viewers';

/**
 * How a client shows a file (ADR 111): a note, a web page, a table of values, text as it is
 * written, or one of the viewers' formats. Absent for what only the computer opens.
 */
export type FileView = 'note' | 'page' | 'table' | 'text' | Exclude<ViewerKind, 'video'>;

export function fileView(path: string): FileView | undefined {
  if (/\.(md|markdown|mdx)$/i.test(path)) return 'note';
  if (htmlPreviewPattern.test(path)) return 'page';
  if (/\.(csv|tsv)$/i.test(path)) return 'table';
  const kind = viewerKind(path);
  if (kind) return kind === 'video' ? undefined : kind;
  return binaryFilePattern.test(path) ? undefined : 'text';
}

/** A file kept out of the way: settings, caches and what a conversation's work folder holds. */
export const hiddenPath = (path: string) => path.split('/').some((part) => part.startsWith('.'));
