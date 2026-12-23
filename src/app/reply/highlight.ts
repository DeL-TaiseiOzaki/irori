import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { classHighlighter, highlightCode } from '@lezer/highlight';

/** A run of code of one kind; `kind` is empty for plain code. */
export type CodeRun = { text: string; kind: string };

/** Longer code is shown plain: parsing it would hold the window up. */
const highlightLimit = 60_000;

/**
 * Code as runs of one kind each, by the parser the editor uses for the same
 * language, or undefined for a language irori has none for.
 */
export async function highlighted(code: string, name: string): Promise<CodeRun[] | undefined> {
  if (code.length > highlightLimit) return undefined;
  const language =
    LanguageDescription.matchLanguageName(languages, name, false) ??
    LanguageDescription.matchFilename(languages, `code.${name}`);
  if (!language) return undefined;
  const { language: loaded } = await language.load();
  const runs: CodeRun[] = [];
  highlightCode(
    code,
    loaded.parser.parse(code),
    classHighlighter,
    (text, kind) => runs.push({ text, kind }),
    () => runs.push({ text: '\n', kind: '' }),
  );
  return runs;
}
