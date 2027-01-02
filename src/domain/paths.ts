/** The last part of a slash-separated path: a file's or folder's name. */
export function baseName(path: string) {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** A note's name as it is shown: its file name without `.md`. */
export const noteLabel = (path: string) => baseName(path).replace(/\.md$/i, '');

/** The folder a slash-separated path is in; '' at the top. */
export function parentPath(path: string) {
  return path.slice(0, Math.max(path.lastIndexOf('/'), 0));
}

/** The name of a folder on this computer, whose path is written as its system writes one. */
export function folderName(path: string) {
  return path.split(/[/\\]/).filter(Boolean).at(-1) ?? '';
}
