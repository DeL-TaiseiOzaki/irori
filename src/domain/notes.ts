import { z } from 'zod';
import { t } from './i18n';
import { defaultKnowledgeFolder, inFolder, knowledgeFolder, layerLabel } from './layers';
import { classify } from './scopes';
import type { Space } from './types';

/** Where a KB asks irori to put notes: `.irori/notes.json`, tracked with the KB. */
export const notesDeclarationFile = '.irori/notes.json';
export const defaultNoteDirectory = `${defaultKnowledgeFolder}/Notes`;
/** Where a vault without a declaration puts new notes: `Notes` in its knowledge folder. */
export const defaultNoteDirectoryOf = (space: { knowledge?: string }) =>
  inFolder(knowledgeFolder(space), 'Notes');

/** A path relative to the owning KB, as a declaration may write it. */
export const kbPath = z
  .string()
  .min(1)
  .max(4096)
  .refine(
    (value) =>
      !/^[\\/]|[:\\\0]/.test(value) &&
      value.split('/').every((part) => part && part !== '.' && part !== '..'),
    {
      error: () =>
        t('vault からの相対パスで指定してください', 'Use a path relative to the owning KB'),
    },
  );

const tokenPattern = /\{\{(yyyy|MM|dd|date|datetime)\}\}/g;
const notePath = kbPath.refine((value) => /\.md$/i.test(value), {
  error: () => t('.md ファイルを指定してください', 'A Markdown note is required'),
});
const dailyPath = notePath.refine(
  (value) =>
    /\{\{(yyyy|MM|dd|date)\}\}/.test(value) &&
    !/\{\{|\}\}/.test(value.replace(/\{\{(yyyy|MM|dd|date)\}\}/g, '')),
  {
    error: () =>
      t(
        '{{date}} または {{yyyy}}・{{MM}}・{{dd}} を使って指定してください',
        'Use {{date}}, {{yyyy}}, {{MM}} or {{dd}} in the daily path',
      ),
  },
);

export const notesDeclaration = z.object({
  schemaVersion: z.literal(1),
  /** Directory offered by the new-note dialog instead of `Notes` in the knowledge folder. */
  newNoteDirectory: z.union([z.literal('.'), kbPath]).optional(),
  /** Today's note: a path with date tokens, filled from an optional template note. */
  daily: z
    .object({
      path: dailyPath,
      template: notePath.optional(),
    })
    .optional(),
});
export type NotesDeclaration = z.infer<typeof notesDeclaration>;

/** Keep editable strings even when a path is wrong. Each destination works independently. */
export interface NoteSettings {
  hash: string;
  fields: NotesDeclaration;
}

/** An explicit dot names the vault root, as for the Knowledge folder. */
export function noteFolder(space: Pick<Space, 'knowledge'>, directory?: string) {
  return directory === '.' ? '' : (directory ?? defaultNoteDirectoryOf(space));
}

/**
 * Checked in the form as well as on the host, each said for the field it is written in and
 * naming the rule its value breaks, in the layer names the vault's form shows. A template
 * may live in Schema.
 */
export function noteFieldProblems(space: Space, { newNoteDirectory, daily }: NotesDeclaration) {
  const problems: { directory?: string; daily?: string; template?: string } = {};
  const knowledge = (value: string) =>
    classify(space, value) === 'Knowledge_Base' &&
    !/[\u0000-\u001f\\:*?"<>|]/.test(value) &&
    value.split('/').every((part) => !part.startsWith('.') && !/[. ]$/.test(part));
  const known = layerLabel(space, 'Knowledge_Base');
  const destination = t(
    `${known} の中の場所を vault からの相対パスで指定してください。`,
    `Use a path from the vault root to a location in ${known}.`,
  );
  if (
    newNoteDirectory !== undefined &&
    (!notesDeclaration.shape.newNoteDirectory.safeParse(newNoteDirectory).success ||
      !knowledge(noteFolder(space, newNoteDirectory)))
  )
    problems.directory = destination;
  if (daily) {
    // Not a path from the vault root: that is what to fix, whatever its tokens.
    if (!kbPath.safeParse(daily.path).success) problems.daily = destination;
    else if (!dailyPath.safeParse(daily.path).success)
      problems.daily = t(
        '{{date}} または {{yyyy}}・{{MM}}・{{dd}} を使って .md ファイルを指定してください。',
        'Specify a .md file using {{date}} or {{yyyy}}, {{MM}} and {{dd}}.',
      );
    else if (
      !knowledge(daily.path) ||
      !knowledge(dailyNotePath({ schemaVersion: 1, daily }, new Date()))
    )
      problems.daily = destination;
    const template = daily.template;
    if (template !== undefined && !notePath.safeParse(template).success)
      problems.template = t(
        `${known} か Schema の .md ファイルを vault からの相対パスで指定してください。`,
        `Use a path from the vault root to a .md file in ${known} or Schema.`,
      );
    else if (template !== undefined && classify(space, template) === 'contents') {
      const contents = layerLabel(space, 'contents');
      problems.template = t(
        `${contents} は使えません。${known} か Schema の .md ファイルを指定してください。`,
        `Choose a .md file in ${known} or Schema, outside ${contents}.`,
      );
    }
  }
  return problems;
}

/** The same problems said of the file, where each names its key. */
export function noteProblems(space: Space, fields: NotesDeclaration) {
  const { directory, daily, template } = noteFieldProblems(space, fields);
  const problems: { directory?: string; daily?: string; template?: string } = {};
  if (directory) problems.directory = 'newNoteDirectory — ' + directory;
  if (daily) problems.daily = 'daily.path — ' + daily;
  if (template) problems.template = 'daily.template — ' + template;
  return problems;
}

const two = (value: number) => String(value).padStart(2, '0');

/** Local-time tokens for a moment; `datetime` carries the local UTC offset. */
export function dateTokens(at: Date): Record<string, string> {
  const yyyy = String(at.getFullYear()),
    MM = two(at.getMonth() + 1),
    dd = two(at.getDate());
  const offset = -at.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const zone = `${sign}${two(Math.floor(Math.abs(offset) / 60))}:${two(Math.abs(offset) % 60)}`;
  return {
    yyyy,
    MM,
    dd,
    date: `${yyyy}-${MM}-${dd}`,
    datetime: `${yyyy}-${MM}-${dd}T${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}${zone}`,
  };
}

/** Replaces the known `{{token}}` forms; anything else is left as written. */
export function expandTokens(text: string, tokens: Record<string, string>): string {
  return text.replace(tokenPattern, (whole, name: string) => tokens[name] ?? whole);
}

export function dailyNotePath(declaration: NotesDeclaration, at: Date): string {
  if (!declaration.daily)
    throw Error(
      t(
        'この KB は日次ノートの場所を宣言していません。',
        'This KB does not declare where daily notes go.',
      ),
    );
  return expandTokens(declaration.daily.path, dateTokens(at));
}
