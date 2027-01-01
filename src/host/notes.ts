import { z } from 'zod';
import { reachedAsWritten, type FileService } from './files';
import type { Undo } from './put-back';
import { ifPresent, issueSummary, parseJsonText } from './local-json';
import type { Document } from '../domain/types';
import { classify } from '../domain/scopes';
import { unsavedDraft } from '../domain/note-drafts';
import {
  dailyNotePath,
  dateTokens,
  noteFolder,
  expandTokens,
  noteProblems,
  notesDeclaration,
  notesDeclarationFile,
  type NoteSettings,
  type NotesDeclaration,
} from '../domain/notes';
import { t } from '../domain/i18n';
import { hasLayer, movedPath, noLayer, type LayerMove } from '../domain/layers';

async function ownFile(files: FileService, scopeId: string, relative: string) {
  const space = files.get(scopeId);
  if (classify(space, relative) === 'contents')
    throw Error(
      t(
        'contents のファイルはテンプレートに使えません。',
        'Files in contents cannot be used as templates.',
      ),
    );
  const actual = await files.resolve(scopeId, relative);
  if (!reachedAsWritten(space.root, actual, relative))
    throw Error(
      t(
        'テンプレートに alias / シンボリックリンクは使えません。',
        'Templates cannot be aliases or symbolic links.',
      ),
    );
}

// A mistyped path remains editable in settings. Unknown fields survive a save.
const editableNotes = z.looseObject({
  schemaVersion: z.literal(1),
  newNoteDirectory: z.string().optional(),
  daily: z
    .looseObject({ path: z.string().default(''), template: z.string().optional() })
    .optional(),
});

function readFields(text: string) {
  let value: unknown;
  try {
    value = parseJsonText(text);
  } catch {
    throw Error(t('JSON の構文を修正してください。', 'Correct the JSON syntax.'));
  }
  const parsed = editableNotes.safeParse(value);
  if (!parsed.success) {
    const problem = issueSummary(parsed.error.issues);
    throw Error(t(`${notesDeclarationFile} の項目が正しくありません: ${problem}`, problem));
  }
  return parsed.data;
}

export async function readNoteSettings(
  files: FileService,
  scopeId: string,
): Promise<NoteSettings | null> {
  const doc = await ifPresent(files.read(scopeId, notesDeclarationFile));
  if (!doc) return null;
  const { schemaVersion, newNoteDirectory, daily } = readFields(doc.text);
  return {
    hash: doc.hash,
    fields: {
      schemaVersion,
      newNoteDirectory,
      daily: daily && { path: daily.path, template: daily.template },
    },
  };
}

/** Check the location about to be used, independently of the other note action. */
export async function readNotesDeclaration(
  files: FileService,
  scopeId: string,
  action?: 'daily' | 'ordinary',
): Promise<NotesDeclaration | null> {
  const settings = await readNoteSettings(files, scopeId);
  if (!settings) return null;
  const { fields } = settings;
  const issues = noteProblems(files.get(scopeId), fields);
  if (action !== 'daily' && issues.directory) throw Error(issues.directory);
  if (action !== 'ordinary' && (issues.daily || issues.template))
    throw Error(issues.daily || issues.template);
  return fields;
}

/** Refuses a template that daily notes could not be made from. */
export async function checkTemplate(files: FileService, scopeId: string, template: string) {
  try {
    await ownFile(files, scopeId, template);
    await files.read(scopeId, template);
  } catch {
    throw Error(
      t(
        `テンプレート「${template}」を読み込めません。vault 内にある通常の .md ファイルを指定してください。`,
        `Cannot read the template “${template}”. Choose an existing .md file in the vault without aliases.`,
      ),
    );
  }
}

/** Edit only the known keys, using the version the settings sheet was opened with. */
export async function saveNoteSettings(
  files: FileService,
  scopeId: string,
  input: NotesDeclaration,
  expected: string | null,
  done?: Undo[],
) {
  const text = await noteSettingsText(files, scopeId, input, expected);
  await files.writeNotesFile(scopeId, text, expected, done);
}
/** The declaration those settings make, or why they cannot be saved. */
export async function noteSettingsText(
  files: FileService,
  scopeId: string,
  input: NotesDeclaration,
  expected: string | null,
) {
  const space = files.get(scopeId);
  if (!hasLayer(space, 'Knowledge_Base')) throw noLayer(space, 'Knowledge_Base');
  const fields = notesDeclaration.parse(input);
  const problem = Object.values(noteProblems(space, fields))[0];
  if (problem) throw Error(problem);
  if (fields.daily?.template) await checkTemplate(files, scopeId, fields.daily.template);
  const doc = await ifPresent(files.read(scopeId, notesDeclarationFile));
  if ((doc?.hash ?? null) !== expected)
    throw Error(
      t(
        'ノート設定が変更されました。設定を開き直してください。',
        'Note settings changed. Reopen settings.',
      ),
    );
  const raw: z.infer<typeof editableNotes> = doc ? readFields(doc.text) : { schemaVersion: 1 };
  raw.newNoteDirectory = fields.newNoteDirectory;
  raw.daily = fields.daily && {
    ...raw.daily,
    path: fields.daily.path,
    template: fields.daily.template,
  };
  const text = JSON.stringify(raw, null, 2) + '\n';
  await files.notesFile(scopeId, text);
  return text;
}

/**
 * Keeps `.irori/notes.json` pointing at the same places after the knowledge
 * folder is renamed (ADR 024) or moved to or from the vault's root (ADR 035).
 * Only the paths change; the rest of the file stays as written, except a
 * new-note folder that became the root itself, which returns to irori's
 * default. Returns whether the file was rewritten.
 */
export async function renameInNotesDeclaration(
  files: FileService,
  scopeId: string,
  move: LayerMove,
) {
  const doc = await ifPresent(files.read(scopeId, notesDeclarationFile));
  if (!doc) return false;
  const raw = parseJsonText(doc.text) as {
    newNoteDirectory?: unknown;
    daily?: { path?: unknown; template?: unknown };
  };
  let changed = false;
  const carry = (value: unknown) => {
    const next = typeof value === 'string' ? movedPath(move, value) : undefined;
    if (next !== undefined) changed = true;
    return next ?? value;
  };
  if (raw.newNoteDirectory !== undefined) raw.newNoteDirectory = carry(raw.newNoteDirectory);
  if (raw.newNoteDirectory === '') delete raw.newNoteDirectory;
  if (raw.daily && typeof raw.daily === 'object') {
    if (raw.daily.path !== undefined) raw.daily.path = carry(raw.daily.path);
    if (raw.daily.template !== undefined) raw.daily.template = carry(raw.daily.template);
  }
  if (!changed) return false;
  const text = JSON.stringify(raw, null, 2) + '\n';
  await files.save({ ...doc, text }, 'editor', unsavedDraft(doc.draft, doc.text));
  return true;
}

/** The directory the new-note dialog offers for this KB. */
export async function noteDirectory(files: FileService, scopeId: string): Promise<string> {
  return noteFolder(
    files.get(scopeId),
    (await readNotesDeclaration(files, scopeId, 'ordinary'))?.newNoteDirectory,
  );
}

/**
 * Opens today's note at the declared path, creating it from the declared
 * template on first use. An existing note is returned as it is: the template is
 * only ever read for a note that does not exist yet.
 */
export async function openDailyNote(
  files: FileService,
  scopeId: string,
  at = new Date(),
): Promise<Document> {
  const declaration = await readNotesDeclaration(files, scopeId, 'daily');
  if (!declaration?.daily)
    throw Error(
      t(
        'この KB は日次ノートの場所を宣言していません。',
        'This KB does not declare where daily notes go.',
      ),
    );
  const relative = dailyNotePath(declaration, at);
  const existing = await ifPresent(files.read(scopeId, relative));
  if (existing) return existing;
  const tokens = dateTokens(at);
  let text = `# ${tokens.date}\n\n`;
  if (declaration.daily.template) {
    await ownFile(files, scopeId, declaration.daily.template);
    text = expandTokens((await files.read(scopeId, declaration.daily.template)).text, tokens);
  }
  return files.createNoteAt(scopeId, relative, text);
}
