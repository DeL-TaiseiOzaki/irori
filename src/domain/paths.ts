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

/** The folder a vault's or a device's Sandboxes stand in, one folder for each task. */
export const sessionWorkNamespace = '.irori-sessions';
/** What a path holds from a Sandbox's own folder on, when it goes through one. */
export function insideSandbox(path: string) {
  const parts = path.split('/');
  const at = parts.indexOf(sessionWorkNamespace);
  return at < 0 || parts.length < at + 3 ? undefined : parts.slice(at + 2).join('/');
}

/** The name of a folder on this computer, whose path is written as its system writes one. */
export function folderName(path: string) {
  return path.split(/[/\\]/).filter(Boolean).at(-1) ?? '';
}
