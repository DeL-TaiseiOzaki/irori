import { htmlPreviewPattern } from './viewers';

/*
 * `![title](chart.html)`: a note's picture syntax naming a web page file of the vault is
 * drawn as the page itself (ADR 103). Remote and absolute addresses stay pictures.
 */

const decoded = (url: string) => {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
};

/** Whether a picture's address is a page file of the vault, relative to its note. */
export function isPageLink(url: string) {
  const path = decoded(url);
  return (
    !/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(path) &&
    !/[\\\0?#]/.test(path) &&
    htmlPreviewPattern.test(path)
  );
}

/** The vault path a note's relative link names. */
export function pagePath(note: string, url: string) {
  const parts: string[] = [];
  for (const part of [...note.split('/').slice(0, -1), ...decoded(url).split('/')]) {
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/** The link from a note to a vault path, as a Markdown destination writes it. */
export function pageLink(note: string, path: string) {
  const from = note.split('/').slice(0, -1);
  const to = path.split('/');
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared++;
  return [...from.slice(shared).map(() => '..'), ...to.slice(shared)]
    .map((part) => part.replace(/[%#?\\]/g, (mark) => encodeURIComponent(mark)))
    .join('/');
}

/** The caption under a page: its title, unless that only names a file. */
export function pageCaption(url: string, title: string) {
  const text = title.trim();
  const name = decoded(url).split('/').at(-1)!;
  if (htmlPreviewPattern.test(text)) return '';
  return text === name.replace(htmlPreviewPattern, '') ? '' : text;
}

/** The ending a page file kept beside a note is saved with. */
export const pageExtension = (name: string) =>
  htmlPreviewPattern.exec(name)?.[1].toLowerCase() as 'html' | 'htm' | 'xhtml' | undefined;
