export type PatchRow = {
  kind: 'hunk' | 'add' | 'del' | 'context' | 'note';
  old?: number;
  new?: number;
  text: string;
};

export type PatchFile = { path: string; rows: PatchRow[]; added: number; removed: number };

/** A path as Git writes it: optionally C-quoted, with non-ASCII bytes in octal. */
function gitPath(written: string) {
  if (written === '/dev/null') return '';
  let value = written;
  if (value.startsWith('"') && value.endsWith('"')) {
    const bytes: number[] = [];
    const encoder = new TextEncoder();
    const inner = value.slice(1, -1);
    for (let i = 0; i < inner.length; i++) {
      if (inner[i] !== '\\') {
        const character = String.fromCodePoint(inner.codePointAt(i)!);
        bytes.push(...encoder.encode(character));
        i += character.length - 1;
        continue;
      }
      const octal = /^[0-7]{3}/.exec(inner.slice(i + 1));
      if (octal) {
        bytes.push(parseInt(octal[0], 8));
        i += 3;
      } else {
        const next = inner[++i];
        if (next === undefined) {
          bytes.push(92);
          break;
        }
        const escaped: Record<string, number> = {
          a: 7,
          b: 8,
          t: 9,
          n: 10,
          v: 11,
          f: 12,
          r: 13,
          '"': 34,
          '\\': 92,
        };
        bytes.push(escaped[next] ?? next.charCodeAt(0));
      }
    }
    value = new TextDecoder().decode(new Uint8Array(bytes));
  }
  return value.replace(/^[ab]\//, '');
}

/** The destination in a diff header, also useful for binary and mode-only changes. */
function headerPath(header: string) {
  const quoted = /(?:^| )("b\/(?:[^"\\]|\\.)*")$/.exec(header);
  if (quoted) return gitPath(quoted[1]);
  // Git leaves spaces unquoted. Match equal old/new spellings before looking
  // for a separator, since a literal " b/" may also occur inside either name.
  const middle = (header.length - 1) / 2;
  if (
    Number.isInteger(middle) &&
    header.startsWith('a/') &&
    header[middle] === ' ' &&
    header.slice(middle + 1).startsWith('b/') &&
    header.slice(2, middle) === header.slice(middle + 3)
  )
    return gitPath(header.slice(middle + 1));
  const separator = header.lastIndexOf(' b/');
  return separator < 0 ? '' : gitPath(header.slice(separator + 1));
}

/**
 * Splits a unified patch into files and old/new line coordinates. `addedPath`
 * is only for the host's untracked-text display: a heading and + prefixed lines.
 * Binary and metadata-only changes never gain invented, commentable lines.
 */
export function parsePatch(text: string, addedPath?: string) {
  const lines = text.split('\n');
  if (addedPath !== undefined && lines.length > 1) {
    // A literal filename may itself contain a newline. The known path marks
    // the end of the host's heading without interpreting any of its content.
    const pathEnd = text.indexOf(addedPath + '\n');
    const added =
      pathEnd < 0 ? lines.slice(1) : text.slice(pathEnd + addedPath.length + 1).split('\n');
    if (added.every((line) => line.startsWith('+'))) {
      // The host splits the original text on newlines before adding '+'. Its
      // final empty segment is a terminator, not another line in the file.
      if (added.at(-1) === '+') added.pop();
      return {
        header: '',
        files: [
          {
            path: addedPath,
            rows: added.map((line, index): PatchRow => ({
              kind: 'add',
              new: index + 1,
              text: line.slice(1),
            })),
            added: added.length,
            removed: 0,
          },
        ],
      };
    }
  }

  const header: string[] = [];
  const files: PatchFile[] = [];
  let file: PatchFile | undefined;
  let before = 0;
  let after = 0;
  let inHunk = false;
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      file = { path: headerPath(line.slice(11)), rows: [], added: 0, removed: 0 };
      files.push(file);
      inHunk = false;
      continue;
    }
    // Before any file, `git show` writes the commit it describes.
    if (!file) {
      header.push(line);
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      before = Number(hunk[1]);
      after = Number(hunk[2]);
      inHunk = true;
      file.rows.push({ kind: 'hunk', text: line });
      continue;
    }
    // A removed line beginning '-- ' is written '--- ' inside a hunk. It
    // remains content; only the file preamble can name the old/new path.
    if (!inHunk) {
      if (line.startsWith('--- ') || line.startsWith('+++ ')) {
        // Git appends a literal tab delimiter to unquoted names with spaces.
        // Embedded filename tabs are C-quoted as \\t and must survive decoding.
        const named = gitPath(line.slice(4).split('\t', 1)[0]);
        if (named && (line.startsWith('+++ ') || !file.path)) file.path = named;
        continue;
      }
      if (/^(index |new file|deleted file|similarity|rename |old mode|new mode)/.test(line))
        continue;
      if (line) file.rows.push({ kind: 'note', text: line });
      continue;
    }
    if (line.startsWith('+')) {
      file.rows.push({ kind: 'add', new: after++, text: line.slice(1) });
      file.added++;
    } else if (line.startsWith('-')) {
      file.rows.push({ kind: 'del', old: before++, text: line.slice(1) });
      file.removed++;
    } else if (line.startsWith(' ')) {
      file.rows.push({ kind: 'context', old: before++, new: after++, text: line.slice(1) });
    } else if (line) file.rows.push({ kind: 'note', text: line });
  }
  return { header: header.join('\n').trim(), files };
}

/**
 * Whether a commit's header is all there is to say of it. Git set to `diff.submodule=log`
 * writes a moved submodule after the message, which it indents, and no diff of a file.
 */
export const unchanged = (header: string) => !/^Submodule /m.test(header);
