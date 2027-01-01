import { z } from 'zod';

export const searchQuery = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\r\n\0]+$/);

export interface SearchHit {
  path: string;
  line: number;
  preview: string;
  /** A link's visible text as written and where it starts on the line; text search has neither. */
  label?: string;
  column?: number;
  /**
   * The text on the line as written that the query matched, when only folding
   * made it match: decomposed, full-width or half-width forms (#974).
   */
  match?: string;
  /** On the last hit shown for a note: how many more of its lines match (#973). */
  more?: number;
}

/** A file a search left unread, and why (#979). */
export interface SkippedFile {
  path: string;
  /** Over the text limit, not readable as UTF-8 text, or changed or gone during the search. */
  reason: 'large' | 'unreadable' | 'changed';
}

export interface KnowledgeSearch {
  scopeId: string;
  query: string;
  hits: SearchHit[];
  scannedFiles: number;
  skippedFiles: number;
  incomplete: boolean;
  /** Additional body matches were omitted by the display limit, independently of unread files. */
  hitsTruncated?: boolean;
  /** The first of the files the search left unread, with the reason. */
  skipped?: SkippedFile[];
  /** A text search's files whose names hold every word, closest first (#938). */
  names?: string[];
  /** A text search's files, one row each: those whose titles match first (ADR 107). */
  files?: SearchFile[];
}

export interface SearchFile {
  path: string;
  /** What the note's front matter calls it, where it does; the row's name then. */
  title?: string;
  /**
   * The best passage's line, to open the file at; absent when only its name matched, or
   * lines that say its title again.
   */
  hit?: SearchHit;
  /** That passage as plain text, without Markdown's marks. */
  passage?: string;
}

/**
 * The words a text search asks for, all of them, in any place of a file: what spaces (also
 * the full-width one) separate, with `"…"` keeping a phrase together (ADR 107).
 */
export function searchTerms(query: string) {
  const terms = [...query.matchAll(/["＂]([^"＂]+)["＂]|(\S+)/g)]
    .map((match) => (match[1] ?? match[2]).trim())
    .filter(Boolean);
  return terms.length ? [...new Set(terms)] : [query];
}

/** A line of Markdown as it reads, without its marks. For showing only. */
export function plainLine(line: string) {
  let text = line
    .replace(/^\s*(?:>\s*)+/, '')
    .replace(/^\[![\w-]+\][-+]?\s*/, '')
    .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s*)?|\d+[.)]\s+)/, '')
    .replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/!?\[((?:[^[\]]|\[[^\]]*\])*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    .replace(/!?\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/\[\^[^\]]*\]:?/g, '')
    .replace(/<((?:https?|mailto):[^>\s]*)>/g, '$1')
    .replace(/<!--(.*?)-->/g, '$1')
    .replace(/<\/?[A-Za-z][^<>]*>/g, '')
    .replace(/(\*\*|~~|==)(?=\S)(.*?\S)\1/g, '$2')
    .replace(/(?<![\w*\\])\*(?=[^\s*])([^*]*?[^\s*\\])\*(?![\w*])/g, '$1')
    .replace(/(?<![\p{L}\p{N}_\\])(__?)(?=[^\s_])(.*?[^\s_\\])\1(?![\p{L}\p{N}_])/gu, '$2')
    .replace(/(`+)\s?(.*?)\s?\1/g, '$2');
  // A table's row reads as its cells.
  if (/^\s*\|/.test(text)) text = text.replace(/(?<!\\)\|/g, ' ').replace(/\s{2,}/g, ' ');
  return text.replace(/\\([\\`*_{}[\]()#+\-.!|<>~=])/g, '$1').trim();
}

/**
 * Text as the body search compares it: compatibility-normalized, so decomposed,
 * full-width and half-width forms read as what is typed (#974).
 */
export const foldedText = (text: string) => text.normalize('NFKC');

const unspacedScript = '[\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}ー]';
const cjk = new RegExp(`^${unspacedScript}$`, 'u');
const innerSpace = new RegExp(`(?<=${unspacedScript}) +(?=${unspacedScript})`, 'gu');
/** The longest word looked for with a space inside: names and compounds, not sentences. */
const spacedLimit = 12;

/**
 * A word as a text may space it: 山田花子 also stands as 山田 花子. One space, between
 * two characters of Japanese or Chinese, which are written without any.
 */
export function spacedForms(word: string): string[] {
  const chars = Array.from(word);
  if (chars.length > spacedLimit) return [];
  return chars.flatMap((char, at) =>
    at && cjk.test(chars[at - 1]) && cjk.test(char)
      ? [`${chars.slice(0, at).join('')} ${chars.slice(at).join('')}`]
      : [],
  );
}

/** A name without the spaces between such characters, for comparing two of them. */
export const unspaced = (text: string) => text.replace(innerSpace, '');

/** Finds a word as it is written, whatever its case, regex punctuation as itself. */
export function wordPattern(word: string, spaced = false) {
  const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const forms = spaced ? spacedForms(word) : [];
  return new RegExp([word, ...forms].map(escaped).join('|'), 'iu');
}
const ascii = /^[\x00-\x7f]*$/;
let graphemes: Intl.Segmenter | undefined;

/**
 * Finds `query` in a line as the body search does: literally, ignoring case, with
 * both folded, and with a space in it (`spacedForms`). Says where the match stands in
 * the line as written and what it reads there; `folded` when the query as typed does
 * not read so.
 */
export function textFinder(query: string) {
  const exact = wordPattern(query);
  const folded = foldedText(query);
  const pattern =
    folded === query && !spacedForms(folded).length ? exact : wordPattern(folded, true);
  return (line: string): { index: number; text: string; folded: boolean } | undefined => {
    const direct = exact.exec(line);
    if (direct) return { index: direct.index, text: direct[0], folded: false };
    const near = pattern === exact ? null : pattern.exec(line);
    if (near) return { index: near.index, text: near[0], folded: true };
    // ASCII reads the same folded.
    if (ascii.test(line)) return undefined;
    const whole = foldedText(line);
    if (whole === line || !pattern.test(whole)) return undefined;
    // Each character as written, folded on its own, says where a match in the
    // folded line starts and ends in the line as written.
    graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    let mapped = '';
    const starts: number[] = [];
    const ends: number[] = [];
    for (const { segment, index } of graphemes.segment(line)) {
      const piece = foldedText(segment);
      for (let at = 0; at < piece.length; at++) {
        starts.push(index);
        ends.push(index + segment.length);
      }
      mapped += piece;
    }
    const at = pattern.exec(mapped);
    // Folding piece by piece can differ from folding the whole line; the line stands then.
    if (!at || !at[0].length) return { index: 0, text: line, folded: true };
    const start = starts[at.index];
    return {
      index: start,
      text: line.slice(start, ends[at.index + at[0].length - 1]),
      folded: true,
    };
  };
}
