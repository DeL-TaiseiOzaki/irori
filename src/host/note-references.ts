import { isAlias, isMap, isScalar, isSeq, parseDocument } from 'yaml';
import { frontmatterSpan } from '../domain/bundle';
import {
  linkCount,
  linksTo,
  relativeDestination,
  resolveNoteLink,
  rewriteLinks,
  samePath,
} from '../domain/note-links';
import { defaultContentsFolder, defaultKnowledgeFolder } from '../domain/layers';

/** The layer folders an OKF `sources` path may start from instead of from its page. */
const defaultRoots: readonly string[] = [defaultKnowledgeFolder, defaultContentsFolder];

type Reference = { start: number; end: number; href: string; rooted: boolean };

/** Read scalar locations, not a reserialised YAML document: comments and unrelated bytes stay. */
function metadata(text: string, roots: readonly string[]) {
  const references: Reference[] = [];
  let incomplete = false;
  let unsafe = false;
  const span = frontmatterSpan(text);
  if (!span) return { body: 0, references, incomplete, unsafe };
  const { block, start, body } = span;
  const document = parseDocument(block, { schema: 'failsafe', logLevel: 'silent' });
  // The delimiters still separate the body even if none of the YAML can be trusted.
  if (document.errors.length || !isMap(document.contents))
    return { body, references, incomplete: !!document.errors.length, unsafe };
  for (const [key, field] of [
    ['relations', 'target'],
    ['sources', 'resource'],
  ] as const) {
    const sequence = document.contents.get(key, true);
    if (sequence === undefined) continue;
    if (!isSeq(sequence)) {
      incomplete = true;
      unsafe ||= isAlias(sequence);
      continue;
    }
    for (const item of sequence.items) {
      if (!isMap(item)) {
        incomplete = true;
        unsafe ||= isAlias(item);
        continue;
      }
      const value = item.get(field, true);
      if (value === undefined) continue;
      // Leave unsupported values as written. A known reference that cannot be
      // rebased safely still blocks moving its own page to another folder.
      if (
        !isScalar(value) ||
        typeof value.value !== 'string' ||
        !value.range ||
        value.anchor ||
        /[\r\n]/.test(block.slice(value.range[0], value.range[1]))
      ) {
        incomplete = unsafe = true;
        continue;
      }
      const [from, to] = value.range;
      const href = value.value;
      references.push({
        start: start + from,
        end: start + to,
        href,
        rooted: key === 'sources' && rootedPath(roots, href),
      });
    }
  }
  return { body, references, incomplete, unsafe };
}

const origin = (from: string, reference: Reference) => (reference.rooted ? 'index.md' : from);
function rootedPath(roots: readonly string[], path: string) {
  const prefix = path.normalize('NFC');
  return roots.some((root) => prefix.startsWith(root.normalize('NFC') + '/'));
}

function scalar(value: string, before: string) {
  if (before.startsWith("'")) return "'" + value.replaceAll("'", "''") + "'";
  if (before.startsWith('"')) return JSON.stringify(value);
  // Keep a plain scalar only when its YAML meaning cannot change, including in flow arrays.
  return /^[\p{L}\p{N}_./%~-][\p{L}\p{N}_./%~ -]*$/u.test(value) && !/\s$/.test(value)
    ? value
    : JSON.stringify(value);
}

/** Count actual OKF references and Markdown body links, never a description containing Markdown. */
export function noteReferenceCount(
  text: string,
  from: string,
  target: string,
  foldCase = false,
  roots = defaultRoots,
) {
  const { body, references } = metadata(text, roots);
  return (
    linkCount(text.slice(body), from, target, foldCase) +
    references.filter((reference) => {
      const link = resolveNoteLink(origin(from, reference), reference.href);
      return link.kind === 'internal' && samePath(link.path, target, foldCase);
    }).length
  );
}

/** A line matcher for the existing guarded/indexed scan used by move previews and updates. */
export function referencesTo(
  text: string,
  from: string,
  target: string,
  foldCase = false,
  roots = defaultRoots,
) {
  const { body, references, incomplete } = metadata(text, roots);
  const at = new Set<number>();
  for (const reference of references) {
    const link = resolveNoteLink(origin(from, reference), reference.href);
    if (link.kind === 'internal' && samePath(link.path, target, foldCase)) at.add(reference.start);
  }
  const bodyMatch = linksTo(from, target, foldCase);
  const positions = [...at].sort((a, b) => a - b);
  let referenceIndex = 0;
  const endings = text.match(/\r\n|\n|\r/g) ?? [];
  let offset = 0,
    lineNumber = 0;
  const match = (line: string): RegExpExecArray | null => {
    const start = offset;
    offset += line.length + (endings[lineNumber++]?.length ?? 0);
    if (start >= body) return bodyMatch(line);
    while (positions[referenceIndex] < start) referenceIndex++;
    const position = positions[referenceIndex];
    if (position !== undefined && position < start + line.length) {
      const index = position - start;
      return Object.assign([line.slice(index)] as [string], { index, input: line });
    }
    return null;
  };
  return { match, incomplete };
}

/** Change only supported reference scalars and body destinations; keep BOM, line endings and comments. */
export function rewriteNoteReferences(
  text: string,
  from: string,
  to: string,
  moved: (path: string) => string | undefined,
  roots = defaultRoots,
) {
  const { body, references, incomplete, unsafe } = metadata(text, roots);
  let output = '',
    cursor = 0,
    links = 0;
  for (const reference of references.sort((a, b) => a.start - b.start)) {
    const link = resolveNoteLink(origin(from, reference), reference.href);
    if (link.kind !== 'internal') continue;
    const next = moved(link.path.normalize('NFC'));
    if (next === undefined) continue;
    const current = resolveNoteLink(origin(to, reference), reference.href);
    if (current.kind === 'internal' && samePath(current.path, next)) continue;
    const fragment = reference.href.includes('#')
      ? reference.href.slice(reference.href.indexOf('#'))
      : '';
    // A rooted path stays rooted only while a layer folder still starts it (ADR 035).
    const rooted = reference.rooted && rootedPath(roots, next);
    let value = relativeDestination(rooted ? 'index.md' : to, next, reference.href);
    value = value.replace(/[%#]/g, (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase());
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) value = './' + value;
    output +=
      text.slice(cursor, reference.start) +
      scalar(value + fragment, text.slice(reference.start, reference.end));
    cursor = reference.end;
    links++;
  }
  const rewritten = rewriteLinks(text.slice(body), from, to, moved);
  return {
    text: output + text.slice(cursor, body) + rewritten.text,
    links: links + rewritten.links,
    ...(incomplete && { incomplete: true }),
    ...(unsafe && { unsafe: true }),
  };
}
