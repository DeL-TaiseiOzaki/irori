import { promises as fs, type Stats } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import { rewriteNoteReferences } from './note-references';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { SerialQueue } from './serial-queue';
import { sessionWorkNamespace } from '../agents/session-work';
import writeFileAtomic from 'write-file-atomic';
import type { FSWatcher } from 'chokidar';
import {
  entryName,
  ifPresent,
  isMissing,
  issueSummary,
  jsonProblem,
  ordinaryFolders,
  parseJsonText,
  readableEntries,
  readRecord,
  replaceChecked,
  stableHash,
  writeExclusive,
  writeLocalFile,
  writeLocalJson,
} from './local-json';
import { classify, inContentsFolder, owner, within } from '../domain/scopes';
import type {
  Category,
  Document,
  Entry,
  NewEntry,
  RepositoryInfo,
  Space,
  SpaceChange,
  UnavailableVault,
  WorkFolder,
} from '../domain/types';
import { entryNameError } from '../domain/connections';
import {
  destinationError,
  folderRefused,
  nameConflict,
  namedError,
  noteNotDeleted,
  noteNotMoved,
  vaultFolderMissing,
} from './file-errors';
import {
  copyEntryInto,
  freeName,
  holdsCopy,
  isNewEmptyFile,
  isNewRootSchemaFile,
  removeCopy,
  renameEntry,
  writeAgain,
  writeNewEntry,
} from './entries';
import { eachFew, pageHead } from './page-heads';
import {
  changeFields,
  foldersTo,
  moveBack,
  moveNew,
  newFile,
  replaceFrom,
  restoreFile,
  whole,
  type Undo,
} from './put-back';
import { carriedImage } from '../domain/vault-move';
import { internalLinks } from '../domain/note-links';
import { brainLook, categoryText, iconImagePath } from '../domain/brains';
import {
  imagesForNoteMove,
  newNoteFilename,
  noteFilename,
  noteRef,
  trashedNote,
  type DamagedTrashRecord,
  type NoteRef,
  type TrashedNote,
} from '../domain/note-operations';
import { noteDraft, overOthers, unsavedDraft, type NoteDraft } from '../domain/note-drafts';
import { defaultNoteDirectory, notesDeclarationFile } from '../domain/notes';
import {
  defaultKnowledgeFolder,
  knowledgeFolder,
  knowledgeFolderName,
  declaredLayers,
  hasLayer,
  layerFolderProblem,
  layerLabel,
  layerLabels,
  layerRoots,
  storedLayers,
  movedPath,
  noLayer,
  renamedPath,
  reversedMove,
  rootKnowledgeFolder,
  type LayerMove,
  type NamedLayer,
} from '../domain/layers';
import { frontmatterBlock } from '../domain/bundle';
import { missingValue } from '../domain/git';
import { t } from '../domain/i18n';
import { unavailableText } from '../domain/unavailable-vaults';
import {
  binaryFilePattern,
  textFileByteLimit,
  textFilePattern,
  viewerByteLimit,
  viewerKind,
} from '../domain/viewers';
const relative = z
  .string()
  .min(1)
  .refine(
    (p) =>
      !path.isAbsolute(p) &&
      !p.includes('\\') &&
      // A Windows name never holds `:`; with one it names a drive or a hidden stream.
      !(process.platform === 'win32' && p.includes(':')) &&
      p.split('/').every((x) => x && x !== '..' && x !== '.'),
  );
/** Refuses a path `relative` does not take, in words rather than a schema's issues (#914). */
function pathInside(rel: string) {
  if (!relative.safeParse(rel).success)
    throw Error(
      t(`「${rel}」は irori で扱えるパスではありません。`, `"${rel}" is not a path irori can use.`),
    );
}
/** A name the explorer lists but `relative` refuses: `\` is a separator on Windows (#914). */
const unsupportedName = (name: string) => name.includes('\\');
/** The most entries one folder lists; past it the explorer says how many more there are (#916). */
export const entryLimit = 4000;
const declaration = z.object({
  schemaVersion: z.literal(1),
  scopeId: z.uuid(),
  name: z.string().min(1).max(120),
  category: categoryText.optional(),
  contents: z.array(relative).min(1),
  knowledge: knowledgeFolderName.optional(),
  labels: layerLabels.optional(),
  layers: storedLayers.optional(),
  rootLayer: z.literal('contents').optional(),
  appearance: brainLook.optional(),
});
/** Why the vault's root cannot be both its knowledge folder and its own files in Contents (ADR 071). */
const rootTaken = (space: Pick<Space, 'labels'>) =>
  t(
    `vault のルートが ${layerLabel(space, 'Knowledge_Base')} のフォルダのあいだは、vault 直下のファイルを ${layerLabel(space, 'contents')} にできません。先に ${layerLabel(space, 'Knowledge_Base')} のフォルダに名前を付けてください。`,
    `The vault's own files cannot be ${layerLabel(space, 'contents')} while its root is the ${layerLabel(space, 'Knowledge_Base')} folder. Give the ${layerLabel(space, 'Knowledge_Base')} folder a name first.`,
  );
/** Why a vault cannot be Schema alone (ADR 078). */
const noNamedLayer = () =>
  t(
    'vault には Knowledge か Contents のどちらかの層が要ります。',
    'A vault needs the Knowledge layer, the Contents layer or both.',
  );
/** One vault this device lists: its folder and its id. */
const spaceBinding = z.object({ root: z.string(), scopeId: z.uuid() });
/** A vault's `.irori/scope.json` that holds something other than its declaration. */
class UnreadableDeclaration extends Error {}
/** A vault's folder that now declares another vault. */
class IdentityChanged extends Error {
  constructor() {
    super(t('宣言ファイルの vault の ID が変わっています。', 'Scope identity changed'));
  }
}
/** A vault's `.irori/scope.json` as JSON, or an error naming the file and what is wrong. */
function declarationJson(text: string): unknown {
  try {
    return parseJsonText(text);
  } catch (error) {
    throw new UnreadableDeclaration(
      t(
        `vault の宣言ファイル（.irori/scope.json）を読めません: ${jsonProblem(text, error)}。ファイルを直してから、もう一度お試しください。`,
        `The vault's declaration file (.irori/scope.json) cannot be read: ${jsonProblem(text, error)}. Fix the file, then try again.`,
      ),
    );
  }
}
const declarationText = (raw: Record<string, unknown>) => JSON.stringify(raw, null, 2) + '\n';
/** Refuses a change of a vault whose file or folder this process may not write to. */
async function writable(root: string, relative: string) {
  await fs.access(path.join(root, relative), fs.constants.W_OK).catch((error) => {
    if (!folderRefused(error)) throw error;
    const name = relative === '.' ? path.basename(root) : relative;
    throw Object.assign(error, {
      message: t(`「${name}」に書き込めません。`, `"${name}" cannot be written to.`),
    });
  });
}
/** What a save of a vault's settings does to its declaration and its folders. */
export interface SettingsSteps {
  update(change: SpaceChange): Promise<unknown>;
  rename(layer: NamedLayer, name: string): Promise<unknown>;
}
/** A folder that is a vault already, or that another vault or its contents take in. */
class VaultOverlap extends Error {}
/** A vault's own contents, as declared, take in the folder of another vault. */
const vaultInContents = () =>
  new VaultOverlap(
    t(
      'このフォルダの Contents の中に別の vault があります。',
      'Another vault is inside the Contents of this folder.',
    ),
  );
/** Why a listed vault's folder could not be opened. */
function unavailableProblem(error: unknown): UnavailableVault['problem'] {
  const { code, path: where } = error as NodeJS.ErrnoException;
  if (code === 'ENOENT' || code === 'ENOTDIR')
    return where && path.basename(where) === 'scope.json' ? 'declaration' : 'folder';
  if (code === 'EACCES' || code === 'EPERM') return 'access';
  if (error instanceof UnreadableDeclaration) return 'unreadable';
  if (error instanceof IdentityChanged) return 'identity';
  if (error instanceof VaultOverlap) return 'overlap';
  return 'other';
}
export const hash = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');
/** A document's text as a draft on the version it was read at, over those that wait. */
const draftOn = (doc: Document, earlier?: NoteDraft): NoteDraft => ({
  text: doc.text,
  baseHash: doc.hash,
  ...(earlier && { earlier }),
});
/** Whether a document's text is that of its version; a file that is gone holds none. */
const ownText = ({ text, hash: version }: Document) => (version ? hash(text) === version : !text);
/** Where the unsaved text of one document is kept on this device. */
export const draftFile = (dataDir: string, scopeId: string, rel: string) =>
  path.join(dataDir, `draft-${hash(scopeId + '\0' + rel)}.json`);
export { textFilePattern };
/** Strict UTF-8 without NUL as text, else undefined; `keepBOM` false drops a leading BOM. */
export function utf8Text(bytes: Uint8Array, keepBOM = true) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: keepBOM }).decode(bytes);
    return text.includes('\0') ? undefined : text;
  } catch {
    return undefined;
  }
}
/** Whether a resolved file is `relative` under `root` as written, with no alias on the way. */
export const reachedAsWritten = (root: string, actual: string, relative: string) =>
  path.relative(root, actual).split(path.sep).join('/') === relative;
export const overTextLimit = () =>
  Error(
    t('エディタで扱えるファイルは 2 MiB までです。', 'The text editor supports files up to 2 MiB'),
  );
/** Not text, by the code Node gives such bytes: who answers a program tells it by that. */
const notText = (ja: string, en: string) =>
  Object.assign(Error(t(ja, en)), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' });
const binary = () =>
  notText(
    'バイナリファイルはテキストとして編集できません。',
    'Binary files cannot be edited as text',
  );
/** Refuses text the editor would not write: over its limit, or holding NUL. */
export function editableText(text: string) {
  if (Buffer.byteLength(text, 'utf8') > textFileByteLimit) throw overTextLimit();
  if (text.includes('\0')) throw binary();
}
/**
 * A file's bytes. A file that opened but failed to read was there a moment ago: a
 * sync client such as Google Drive for desktop answers ENOENT while it fetches or
 * replaces the file, so the read is tried again before the error is shown.
 */
export async function readSettled(
  filename: string,
  read: (filename: string) => Promise<Buffer> = fs.readFile,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read(filename);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).syscall !== 'read' || attempt >= 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** attempt));
    }
  }
}
export async function readTextDocument(
  filename: string,
  scopeId: string,
  rel: string,
): Promise<Document> {
  // Any file but a known binary format may be text; its bytes decide (ADR 041).
  if (viewerKind(rel) || binaryFilePattern.test(rel))
    throw Error('Use the external application for this file format');
  const stat = await fs.stat(filename);
  // Opening a named pipe waits for a writer and holds a thread of the pool meanwhile (#882).
  if (!stat.isFile()) throw notAFile();
  if (stat.size > textFileByteLimit) throw overTextLimit();
  const bytes = await readSettled(filename);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw notText(
      'このファイルは UTF-8 のテキストではありません。',
      'This file is not UTF-8 text.',
    );
  }
  if (text.includes('\0')) throw binary();
  return { scopeId, path: rel, text, hash: hash(bytes) };
}
const notAFile = () => Error(t('ファイルではありません。', 'This is not a file.'));
/**
 * A file the person protected outside irori: no one may write it, as `chmod a-w`
 * or Windows' read-only attribute leaves it, or this process may not (#911).
 * Replacing it through a new file would go around that protection.
 */
export async function writeProtected(filename: string) {
  if (((await fs.stat(filename)).mode & 0o222) === 0) return true;
  return fs.access(filename, fs.constants.W_OK).then(
    () => false,
    () => true,
  );
}
const readOnlyNote = (draft = true) =>
  Error(
    draft
      ? t(
          'このファイルは読み取り専用のため保存できません。下書きは保持されています。',
          'This file is read-only, so it cannot be saved. Your draft is kept.',
        )
      : t(
          'このノートは読み取り専用のため変更できません。',
          'This note is read-only, so it cannot be changed.',
        ),
  );
const tooLarge = () =>
  Error(
    t(
      '100 MiB を超えるファイルは外部アプリで開いてください。',
      'Open files larger than 100 MiB in an external app.',
    ),
  );
/**
 * A file the renderer opens: text for the editor, or, for a format irori shows with a
 * viewer, an empty text whose version is the file's size and modification time. The
 * viewer reads the bytes itself; reading them here as well would only be discarded.
 */
export async function readDocument(filename: string, scopeId: string, rel: string) {
  const viewer = viewerKind(rel);
  if (!viewer) return readTextDocument(filename, scopeId, rel);
  const stat = await fs.stat(filename);
  if (!stat.isFile()) throw notAFile();
  if (stat.size > viewerByteLimit) throw tooLarge();
  const version = hash(`${stat.size}:${stat.mtimeMs}`);
  return { scopeId, path: rel, text: '', hash: version, viewer } satisfies Document;
}
/** The bytes of a file irori shows with a viewer, under the same limit as its document. */
export async function readViewerBytes(filename: string, rel: string) {
  if (!viewerKind(rel)) throw Error('Use the external application for this file format');
  const stat = await fs.stat(filename);
  if (!stat.isFile()) throw notAFile();
  if (stat.size > viewerByteLimit) throw tooLarge();
  return new Uint8Array(await readSettled(filename));
}
/** Any file of a vault a page preview refers to, within the viewer's size limit. */
export async function readPreviewBytes(filename: string) {
  const stat = await fs.stat(filename);
  if (!stat.isFile()) throw notAFile();
  if (stat.size > viewerByteLimit) throw tooLarge();
  return new Uint8Array(await readSettled(filename));
}
const unwatchedNames = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  '.next',
  '.turbo',
  '.cache',
  '.DS_Store',
]);

/** Files that only keep a folder or its look, which go with a knowledge folder emptied into the root. */
const placeholders = ['.DS_Store', '.gitkeep'];
/** A layer folder's rename, checked and not made yet. */
interface LayerPlan {
  layer: NamedLayer;
  previous: string;
  next: string;
  /** The vault and its declaration once it is made. */
  space: Space;
  raw: Record<string, unknown>;
  /** What moves, from where to where: the folder, or the entries that are at the vault's root. */
  moves: [string, string][];
  /** Those entries, by their names at the root (ADR 035). */
  entries?: string[];
  /** The knowledge files that move, by their previous paths. */
  files: string[];
  /** The root's entries go into a folder made for them, or leave one that goes. */
  made?: boolean;
  emptied?: boolean;
}
/** A layer folder's rename, made. */
type MovedLayer = Pick<LayerPlan, 'space' | 'previous' | 'files' | 'entries'>;

/**
 * The vault's own `.git` entries that a commit, a checkout or a staging made
 * elsewhere rewrites, so the changes shown follow them (#268). The rest of the
 * repository's metadata, its objects above all, stays unwatched. irori's own
 * status reads take no optional locks and so never write these.
 */
const gitState = [
  '.git',
  '.git/index',
  '.git/HEAD',
  '.git/packed-refs',
  '.git/refs',
  '.git/refs/heads',
];
function watchedGitEntry(relative: string) {
  return gitState.includes(relative) || relative.startsWith('.git/refs/heads/');
}

/** One registration's watcher boundaries, computed outside chokidar's path callback. */
export function watcherIgnored(space: Space, spaces: Space[]) {
  const excluded = [
    ...space.contents,
    ...spaces
      .filter((other) => other.scopeId !== space.scopeId && within(space.root, other.root))
      .map((other) => path.relative(space.root, other.root).replaceAll('\\', '/')),
  ];
  const knowledge = knowledgeFolder(space);
  return (filename: string) => {
    const relative = path.relative(space.root, filename).replaceAll('\\', '/');
    if (relative === '.git' || relative.startsWith('.git/')) return !watchedGitEntry(relative);
    return (
      relative
        .split('/')
        .some((part, index) => unwatchedNames.has(part) && !(index === 0 && part === knowledge)) ||
      excluded.some((folder) => relative === folder || relative.startsWith(folder + '/'))
    );
  };
}

/** Reconcile only watchers whose registration boundaries changed. */
export function watchRegistrationChanges(
  files: FileService,
  handlers: {
    watchers: Map<string, FSWatcher>;
    watch(space: Space, spaces: Space[]): FSWatcher;
    refreshed(scopeId: string): void;
    closing(): boolean;
    error(error: unknown): void;
  },
) {
  let previous = files.list();
  let refreshing = Promise.resolve();
  let stopped = false;
  const boundary = (space: Space) =>
    JSON.stringify([space.root, [...space.contents].sort(), knowledgeFolder(space)]);
  const unsubscribe = files.onRegistrationsChanged(() => {
    const spaces = files.list();
    const before = new Map(previous.map((space) => [space.scopeId, boundary(space)]));
    const after = new Map(spaces.map((space) => [space.scopeId, boundary(space)]));
    const changed = [...previous, ...spaces].filter(
      (space) => before.get(space.scopeId) !== after.get(space.scopeId),
    );
    const affected = new Set(
      [...previous, ...spaces]
        .filter((space) =>
          changed.some((other) => within(space.root, other.root) || within(other.root, space.root)),
        )
        .map((space) => space.scopeId),
    );
    previous = spaces;
    if (!affected.size) return;
    refreshing = refreshing
      .then(async () => {
        if (stopped || handlers.closing()) return;
        const removed: FSWatcher[] = [];
        for (const id of affected) {
          const watcher = handlers.watchers.get(id);
          if (!watcher) continue;
          handlers.watchers.delete(id);
          removed.push(watcher);
        }
        await Promise.all(removed.map((watcher) => watcher.close()));
        if (stopped || handlers.closing()) return;
        const current = files.list();
        for (const space of current) {
          if (!affected.has(space.scopeId)) continue;
          const watcher = handlers.watch(space, current);
          // ignoreInitial hides writes between closing the old watcher and the
          // new one's initial scan. One ready notification covers that gap.
          watcher.once('ready', () => {
            if (!stopped && !handlers.closing() && handlers.watchers.get(space.scopeId) === watcher)
              handlers.refreshed(space.scopeId);
          });
        }
      })
      .catch(handlers.error);
  });
  return () => {
    stopped = true;
    unsubscribe();
  };
}

export class FileService {
  cloud?: {
    resolve(scopeId: string, rel: string): Promise<string>;
    rootEntries(scopeId: string, rel: string): Promise<Entry[] | undefined>;
    /** A connected folder's file with its editability and kept draft. */
    document?(scopeId: string, rel: string): Promise<Document>;
    /** Writes an edited file of a connected folder in place, hash checked. */
    write?(doc: Document): Promise<void>;
    writable?(scopeId: string, rel: string): boolean;
    /**
     * The connected folders on this device that a vault's contents shows through links;
     * with `writable`, only the read-write or (with the links) the read-only ones.
     */
    localFolders?(scopeId: string, writable?: boolean): string[];
    /** Where those folders appear, as paths inside the vault. */
    linkedPaths?(scopeId: string, writable?: boolean): string[];
    /** Both at once: each folder's path inside the vault and its real place. */
    linkedFolders?(scopeId: string): { path: string; target: string }[];
    /** The work folder may be a folder in this vault or one of its connections. */
    workFolder?(scopeId: string): Promise<WorkFolder>;
    /** The vault's work folder, as earlier links name it and where it is (ADR 045). */
    workPlace?(scopeId: string): Promise<{ path: string; target: string } | undefined>;
    /** The folders and repositories the vault's records connect, linked on this device or not. */
    localDeclarations?(scopeId: string): Promise<unknown[]>;
    /** Disconnect links under roots that an incoming Git declaration retires. */
    suspend?(scopeId: string, removedRoots: string[]): Promise<string[]>;
  };
  private spaces: Space[] = [];
  private bindings: { root: string; scopeId: string }[] = [];
  /** Listed vaults whose folders could not be opened, and why. */
  private missing: UnavailableVault[] = [];
  private queue = new SerialQueue();
  private registrationListeners = new Set<() => void>();
  constructor(readonly dataDir: string) {}
  /** Registration and layer changes require watcher boundaries to be rebuilt. */
  onRegistrationsChanged(listener: () => void) {
    this.registrationListeners.add(listener);
    return () => this.registrationListeners.delete(listener);
  }
  private registrationsChanged() {
    for (const listener of this.registrationListeners) listener();
  }
  async init() {
    await fs.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    // A damaged list is set aside: irori starts with the vaults it could read.
    const bindings = await readRecord(path.join(this.dataDir, 'spaces.json'), [], (value) =>
      readableEntries(value, spaceBinding, (raw, index) => entryName(raw, index, 'root')),
    );
    this.bindings = bindings;
    // Each space's contents are resolved once for the whole startup, not once per pair.
    const contents = new Map<Space, Promise<string[]>>();
    for (const b of bindings) {
      try {
        this.spaces.push(await this.open(b, contents));
      } catch (error) {
        console.warn('Space unavailable:', b.root, String(error));
        this.missing.push({ ...b, problem: unavailableProblem(error) });
      }
    }
  }
  /** A listed vault's folder, checked as irori starts. */
  private async open(
    b: { root: string; scopeId: string },
    contents?: Map<Space, Promise<string[]>>,
  ) {
    const s = await this.inspect(b.root);
    if (s.scopeId !== b.scopeId) throw new IdentityChanged();
    await this.validateRoot(s, contents);
    return s;
  }
  list() {
    return [...this.spaces];
  }
  /** The vaults this device lists whose folders could not be opened, with why. */
  unavailable(): UnavailableVault[] {
    return this.missing.map((item) => ({ ...item }));
  }
  /** Opens an unavailable vault's folder again, once it is back where it was. */
  retry(scopeId: string): Promise<Space> {
    return this.queue.run(async () => {
      const found = this.spaces.find((space) => space.scopeId === scopeId);
      if (found) return found;
      const binding = this.bindings.find((item) => item.scopeId === scopeId);
      if (!binding)
        throw Error(
          t('この vault はこの端末に登録されていません。', 'This vault is not on this device.'),
        );
      let s: Space;
      try {
        s = await this.open(binding);
      } catch (error) {
        const problem = unavailableProblem(error);
        this.missing = this.missing.map((item) =>
          item.scopeId === scopeId ? { ...item, problem } : item,
        );
        throw Error(unavailableText(problem, binding.root));
      }
      this.spaces.push(s);
      this.missing = this.missing.filter((item) => item.scopeId !== scopeId);
      this.registrationsChanged();
      return s;
    });
  }
  get(id: string) {
    const s = this.spaces.find((s) => s.scopeId === id);
    if (!s) throw Error(t('vault が見つかりません。', 'Unknown space'));
    return s;
  }
  private async inspect(root: string): Promise<Space> {
    root = await fs.realpath(root);
    const meta = path.join(root, '.irori', 'scope.json');
    if (!within(root, await fs.realpath(meta)))
      throw Error(
        t(
          'vault の宣言ファイル（.irori/scope.json）が vault の外を指しています。',
          'Metadata must stay inside the KB',
        ),
      );
    const value = declarationJson(await fs.readFile(meta, 'utf8'));
    const parsed = declaration.safeParse(value);
    if (!parsed.success)
      throw new UnreadableDeclaration(
        t(
          `vault の宣言ファイル（.irori/scope.json）を読めません: ${issueSummary(parsed.error.issues)}`,
          `The vault's declaration file (.irori/scope.json) cannot be read: ${issueSummary(parsed.error.issues)}`,
        ),
      );
    return { ...parsed.data, root };
  }
  /** The vault a folder declares itself to be, if it does, as listed here when it is. */
  async declared(folder: string): Promise<RepositoryInfo['vault']> {
    const space = await this.inspect(folder).catch(() => undefined);
    if (!space) return;
    const listed = this.spaces.find((s) => s.root === space.root && s.scopeId === space.scopeId);
    return { space: listed ?? space, registered: !!listed };
  }
  private async contentsPaths(s: Space) {
    const paths: string[] = [];
    for (const c of s.contents) {
      const p = path.join(s.root, c);
      paths.push(p);
      try {
        paths.push(await fs.realpath(p));
        // Attachment aliases can point outside contents itself.
        for (const child of await fs.readdir(p)) {
          try {
            paths.push(await fs.realpath(path.join(p, child)));
          } catch {
            /* disconnected */
          }
        }
      } catch {
        /* absent declaration remains a boundary */
      }
    }
    return paths;
  }
  /** `contents` keeps the spaces' resolved contents for the checks of one pass. */
  private async validateRoot(candidate: Space, contents = new Map<Space, Promise<string[]>>()) {
    const contentsOf = (space: Space) => {
      let paths = contents.get(space);
      if (!paths) contents.set(space, (paths = this.contentsPaths(space)));
      return paths;
    };
    for (const s of this.spaces) {
      if (s.root === candidate.root || s.scopeId === candidate.scopeId)
        throw new VaultOverlap(
          t('この vault はすでに登録されています。', 'This vault is already registered.'),
        );
      if ((await contentsOf(s)).some((c) => within(c, candidate.root)))
        throw new VaultOverlap(
          t(
            '別の vault の Contents の中にあるフォルダは vault にできません。',
            "A folder inside another vault's Contents cannot be a vault.",
          ),
        );
      if ((await contentsOf(candidate)).some((c) => within(c, s.root))) throw vaultInContents();
    }
  }
  /**
   * Registers a folder as a vault. One that declares itself already is taken as
   * it is; otherwise irori writes its declaration with the name and, when given,
   * a category and the layers it has (ADR 072).
   */
  async register(
    root: string,
    name: string,
    category?: Category,
    layers?: readonly NamedLayer[],
  ): Promise<Space> {
    // One that fails leaves the folder as it was, to be registered by the next try.
    const work = async (done: Undo[]) => {
      if (layers && !layers.length) throw Error(noNamedLayer());
      root = await fs.realpath(root);
      if (!(await fs.stat(root)).isDirectory()) throw Error(missingValue('folder'));
      let s: Space;
      let fresh = false;
      try {
        s = await this.inspect(root);
      } catch (error) {
        if (!isMissing(error)) throw error;
        s = {
          ...declaration.parse({
            schemaVersion: 1,
            scopeId: randomUUID(),
            name,
            category,
            contents: ['contents'],
            ...(declaredLayers(layers) && { layers: declaredLayers(layers) }),
            ...((await bundleAtRoot(root)) && { knowledge: rootKnowledgeFolder }),
          }),
          root,
        };
        fresh = true;
      }
      await this.validateRoot(s);
      if (fresh) {
        // The declaration is written last: a folder that has one is taken as it is.
        await this.ignoreContents(root, done);
        const dir = path.join(root, '.irori');
        await foldersTo(dir, done);
        if (!within(root, await fs.realpath(dir)))
          throw Error(
            t('.irori フォルダが vault の外にあります。', 'Metadata alias escapes the KB'),
          );
        const { root: _, ...portable } = s;
        const text = JSON.stringify(portable, null, 2) + '\n';
        await newFile(path.join(dir, 'scope.json'), text, done);
      }
      const bindings = [
        ...this.bindings.filter((b) => b.scopeId !== s.scopeId),
        { root: s.root, scopeId: s.scopeId },
      ];
      await writeLocalJson(path.join(this.dataDir, 'spaces.json'), bindings);
      this.bindings = bindings;
      this.spaces.push(s);
      // A vault whose folder moved comes back once its new place is chosen.
      this.missing = this.missing.filter((item) => item.scopeId !== s.scopeId);
      this.registrationsChanged();
      return s;
    };
    return this.queue.run(() => whole(work));
  }
  /** Keeps a new vault's contents out of Git, with what its `.gitignore` already says. */
  private async ignoreContents(root: string, done: Undo[]) {
    const ignore = path.join(root, '.gitignore');
    // Do not follow a user-created ignore-file alias.
    if ((await ifPresent(fs.lstat(ignore)))?.isSymbolicLink())
      throw Error(
        t(
          '.gitignore に alias / シンボリックリンクは使えません。',
          '.gitignore must not be a symlink',
        ),
      );
    const was = await ifPresent(fs.readFile(ignore));
    const lines = was?.toString('utf8') ?? '';
    if (lines.split(/\r?\n/).includes('/contents/')) return;
    const line = `${lines && !lines.endsWith('\n') ? '\n' : ''}/contents/\n`;
    if (!was) return newFile(ignore, line, done);
    const wrote = Buffer.concat([was, Buffer.from(line)]);
    await replaceFrom(ignore, was, wrote);
    done.push({ name: '.gitignore', back: () => restoreFile(ignore, was, wrote) });
  }
  /**
   * Takes a vault off this device's list. Its folder and `.irori/scope.json`
   * stay as they are, so registering the folder again brings the same vault back.
   */
  async unregister(id: string): Promise<Space> {
    return this.queue.run(async () => {
      const s = this.get(id);
      const bindings = this.bindings.filter((b) => b.scopeId !== id);
      await writeLocalJson(path.join(this.dataDir, 'spaces.json'), bindings);
      this.bindings = bindings;
      this.spaces = this.spaces.filter((item) => item.scopeId !== id);
      this.registrationsChanged();
      return s;
    });
  }
  /**
   * Changes a brain's name, category, look or layers in its `.irori/scope.json`, keeping
   * every other field of the file as written — another tool's or a later
   * version's included. The write replaces the file atomically.
   */
  async update(id: string, change: SpaceChange, done: Undo[] = []): Promise<Space> {
    return this.queue.run(async () => {
      const s = this.get(id);
      const { text, raw } = await this.readDeclaration(s);
      const wrote = declarationText((await this.changed(s, raw, change)).raw);
      done.push({
        name: '.irori/scope.json',
        back: () => this.declare(s, wrote, text).then(() => true),
      });
      const next = await this.declare(s, text, wrote);
      // Only the icon the declaration names stays beside it.
      const icon = next.appearance?.icon?.kind === 'image' ? next.appearance.icon.path : '';
      for (const name of await fs.readdir(path.join(s.root, '.irori')))
        if (iconImagePath.test(`.irori/${name}`) && `.irori/${name}` !== icon) {
          const filename = path.join(s.root, '.irori', name);
          const was = await ifPresent(fs.readFile(filename));
          done.push({ name: `.irori/${name}`, back: () => restoreFile(filename, was, undefined) });
          await fs.rm(filename, { force: true });
        }
      return next;
    });
  }
  /** A vault's declaration as its file holds it, with the fields irori does not know. */
  private async readDeclaration(s: Space) {
    const text = await fs.readFile(await this.metadata(s.root), 'utf8');
    const raw = declarationJson(text) as Record<string, unknown>;
    if (raw.scopeId !== s.scopeId)
      throw Error(t('宣言ファイルの vault の ID が変わっています。', 'Scope identity changed'));
    return { text, raw };
  }
  /** Writes what differs between two texts of a vault's declaration, and takes it in. */
  private async declare(s: Space, from: string, to: string): Promise<Space> {
    const text = await changeFields(await this.metadata(s.root), from, to);
    const next: Space = { ...declaration.parse(parseJsonText(text)), root: s.root };
    this.spaces = this.spaces.map((item) => (item.scopeId === s.scopeId ? next : item));
    this.registrationsChanged();
    return next;
  }
  /** A vault and its declaration with a change made to them, or why it cannot be. */
  private async changed(s: Space, before: Record<string, unknown>, change: SpaceChange) {
    const raw = { ...before };
    if (change.name !== undefined) raw.name = change.name.trim();
    for (const key of ['category', 'appearance'] as const) {
      if (change[key] === null) delete raw[key];
      else if (change[key] !== undefined) raw[key] = change[key];
    }
    if (change.labels !== undefined) {
      const labels: Record<string, string> =
        change.labels === null ? {} : { ...(raw.labels as Record<string, string>) };
      for (const [layer, label] of Object.entries(change.labels ?? {})) {
        if (label?.trim()) labels[layer] = label.trim();
        else if (label !== undefined) delete labels[layer];
      }
      if (Object.keys(labels).length) raw.labels = labels;
      else delete raw.labels;
    }
    if (change.layers !== undefined) {
      if (change.layers && !change.layers.length) throw Error(noNamedLayer());
      const layers = declaredLayers(change.layers);
      // Connected folders are disconnected first: a vault without Contents shows none (ADR 070).
      if (
        hasLayer(s, 'contents') &&
        !hasLayer({ layers }, 'contents') &&
        (await this.cloud?.localDeclarations?.(s.scopeId))?.length
      )
        throw Error(
          t(
            `${layerLabel(s, 'contents')} 層を外す前に、接続しているフォルダとリポジトリの接続を解除してください。`,
            `Disconnect the connected folders and repositories before leaving out the ${layerLabel(s, 'contents')} layer.`,
          ),
        );
      if (layers) raw.layers = layers;
      else delete raw.layers;
    }
    if (change.rootLayer !== undefined) {
      if (change.rootLayer) raw.rootLayer = change.rootLayer;
      else delete raw.rootLayer;
    }
    // The vault's own files are Contents beside a Knowledge folder, never in place of one (ADR 071).
    if (
      raw.rootLayer === 'contents' &&
      raw.knowledge === rootKnowledgeFolder &&
      (change.rootLayer || change.layers !== undefined) &&
      hasLayer(raw as { layers?: NamedLayer[] }, 'Knowledge_Base') &&
      hasLayer(raw as { layers?: NamedLayer[] }, 'contents')
    )
      throw Error(rootTaken(s));
    const space: Space = { ...declaration.parse(raw), root: s.root };
    return { raw, space };
  }
  /**
   * Tries a save of a vault's settings on the declaration and the folders as they are, each
   * step after the one before it, so that what can be known is refused before anything is
   * written or moved.
   */
  async trial(id: string): Promise<SettingsSteps> {
    let space = this.get(id);
    let { raw } = await this.readDeclaration(space);
    let before: LayerPlan | undefined;
    await writable(space.root, '.irori');
    return {
      update: async (change) => void ({ space, raw } = await this.changed(space, raw, change)),
      rename: async (layer, name) =>
        void ({ space, raw } = before = await this.planLayer(space, raw, layer, name, before)),
    };
  }
  /** Changes to a vault that are made whole or not at all: refused part way, each goes back. */
  whole<T>(work: (done: Undo[]) => Promise<T>) {
    return whole(work, (back) => this.queue.run(back));
  }
  /**
   * Why a `.irori/scope.json` that a pull brings may not replace this vault's,
   * or undefined when it may (ADR 028): it parses as a declaration, keeps the
   * same `scopeId`, and passes the checks a local layer rename and registration
   * apply — ordinary folder names, layers that do not overlap, no layer inside
   * another vault, and no other vault inside its contents.
   */
  async incomingDeclarationProblem(id: string, text: string): Promise<string | undefined> {
    const s = this.get(id);
    let next: Space;
    try {
      next = { ...declaration.parse(JSON.parse(text.replace(/^\uFEFF/, ''))), root: s.root };
    } catch {
      return 'The incoming declaration does not parse';
    }
    if (next.scopeId !== s.scopeId) return 'The incoming declaration changes the identity';
    // A knowledge folder at the vault's root overlaps nothing and needs no name check.
    const folders = [knowledgeFolder(next), ...next.contents].filter(Boolean);
    for (const folder of folders) {
      if (folder === knowledgeFolder(s) || s.contents.includes(folder)) continue;
      const problem = folder.split('/').map(layerFolderProblem).find(Boolean);
      if (problem) return problem;
    }
    const overlaps = (a: string, b: string) =>
      a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
    if (folders.some((a, i) => folders.some((b, j) => i < j && overlaps(a, b))))
      return 'The incoming declaration overlaps its layers';
    if (folders.some((folder) => owner(this.spaces, path.join(s.root, folder))?.scopeId !== id))
      return 'The incoming declaration puts a layer in another vault';
    const others = this.spaces.filter((other) => other.scopeId !== id);
    const contents = await this.contentsPaths(next);
    if (others.some((other) => contents.some((c) => within(c, other.root))))
      return vaultInContents().message;
  }
  /**
   * Reads this vault's `.irori/scope.json` again after a pull changed it, so
   * its layers, names and look follow without a restart. The identity must stay.
   */
  async reloadDeclaration(id: string): Promise<Space> {
    return this.queue.run(async () => {
      const s = this.get(id);
      const next = await this.inspect(s.root);
      if (next.scopeId !== s.scopeId)
        throw Error(t('宣言ファイルの vault の ID が変わっています。', 'Scope identity changed'));
      const others = this.spaces.filter((other) => other.scopeId !== id);
      const contents = await this.contentsPaths(next);
      if (others.some((other) => contents.some((c) => within(c, other.root))))
        throw vaultInContents();
      // Remove our links while their old roots are still declared. Folders renamed
      // on another device stay disconnected until this device reconnects (ADR 024).
      const removed = s.contents.filter((root) => !next.contents.includes(root));
      if (removed.length) await this.cloud?.suspend?.(id, removed);
      this.spaces = this.spaces.map((item) => (item.scopeId === id ? next : item));
      this.registrationsChanged();
      return next;
    });
  }
  /** Keeps an image as the brain's icon in `.irori/`; the declaration names it on save. */
  async saveIcon(id: string, bytes: Uint8Array, type: string, done: Undo[] = []) {
    return this.queue.run(async () => {
      const s = this.get(id);
      const directory = path.dirname(await this.metadata(s.root));
      const relative = `.irori/icon-${hash(Buffer.from(bytes)).slice(0, 12)}.${type}`;
      const filename = path.join(directory, path.basename(relative));
      const was = await ifPresent(fs.readFile(filename));
      const wrote = Buffer.from(bytes);
      done.push({ name: relative, back: () => restoreFile(filename, was, wrote) });
      await writeFileAtomic(filename, wrote);
      return relative;
    });
  }
  /**
   * Renames the knowledge or contents folder (ADR 024). A folder that exists moves
   * to the new name, which must be free; one not there yet changes only in the
   * declaration, so a KB can name a folder it already has. The connection records
   * that name the contents folder follow it, and so do the kept drafts of the
   * files in the folder. Returns the knowledge files that moved, by their previous
   * paths; links, comments and device records are the caller's to carry. Refused part
   * way it takes itself back; `done` hears how, for a caller refused after it.
   */
  async renameLayerFolder(
    id: string,
    layer: NamedLayer,
    name: string,
    done?: Undo[],
  ): Promise<MovedLayer> {
    return this.queue.run(() =>
      whole(async (own) => {
        const s = this.get(id);
        const { text, raw } = await this.readDeclaration(s);
        const plan = await this.planLayer(s, raw, layer, name);
        const { previous, files, entries } = plan;
        if (plan.next !== previous) await this.moveLayer(s, text, plan, own);
        done?.push(...own);
        return { space: this.get(id), previous, files, ...(entries && { entries }) };
      }),
    );
  }
  /**
   * Checks a layer folder's rename, and says what it moves. The vault's root may be the
   * knowledge folder (ADR 035). To the root, the knowledge folder's children move up beside
   * Schema and contents, and the emptied folder goes; refused when one of them would land on
   * a name the root already has, or on one that is Schema or contents there. From the root,
   * every top-level knowledge entry moves into the named folder, unless that folder exists,
   * which is then taken as it is. `before` is a rename that will have been made by then.
   */
  private async planLayer(
    s: Space,
    before: Record<string, unknown>,
    layer: NamedLayer,
    name: string,
    earlier?: LayerPlan,
  ): Promise<LayerPlan> {
    const atRoot = layer === 'Knowledge_Base' && (name === rootKnowledgeFolder || name === '');
    const problem = atRoot ? undefined : layerFolderProblem(name);
    if (problem) throw Error(problem);
    // A layer the vault left out keeps the folder it declared until it is back (ADR 070).
    if (!hasLayer(s, layer)) throw noLayer(s, layer);
    const previous = layer === 'contents' ? s.contents[0] : knowledgeFolder(s);
    if (atRoot && s.rootLayer === 'contents' && hasLayer(s, 'contents'))
      throw Error(
        t(
          `vault 直下のファイルが ${layerLabel(s, 'contents')} のあいだは、vault のルートを ${layerLabel(s, 'Knowledge_Base')} のフォルダにできません。`,
          `The vault's root cannot be the ${layerLabel(s, 'Knowledge_Base')} folder while the vault's own files are ${layerLabel(s, 'contents')}.`,
        ),
      );
    // A contents folder declared inside another folder keeps its place.
    const parent = layer === 'contents' ? path.posix.dirname(previous) : '.';
    const next = atRoot ? '' : path.posix.join(parent, name);
    const entries = previous && next ? undefined : ([] as string[]);
    const plan = { layer, previous, next, files: [] as string[], ...(entries && { entries }) };
    if (next === previous) return { ...plan, space: s, raw: before, moves: [] };
    const raw = { ...before };
    if (layer === 'contents') raw.contents = [next, ...s.contents.slice(1)];
    else if (next === defaultKnowledgeFolder) delete raw.knowledge;
    else raw.knowledge = next || rootKnowledgeFolder;
    const space: Space = { ...declaration.parse(raw), root: s.root };
    const at = (relative: string) => path.join(s.root, relative);
    const own = (relative: string) => owner(this.spaces, at(relative))?.scopeId === s.scopeId;
    const overlaps = (a: string, b: string) =>
      a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
    const others = layer === 'contents' ? [knowledgeFolder(s), ...s.contents.slice(1)] : s.contents;
    if (next && (others.some((other) => overlaps(other, next)) || !own(next)))
      throw Error(
        t(
          'その名前は別の層か別の vault のフォルダです。',
          "That name is another layer's or another vault's folder.",
        ),
      );
    const onDisk = (relative: string) => ifPresent(fs.lstat(at(relative)));
    // On a case-insensitive volume a change of case finds the folder itself.
    const same = (a?: Stats, b?: Stats) => !!a && !!b && a.ino === b.ino && a.dev === b.dev;
    const gone = (earlier?.moves ?? []).map(([from]) => from);
    if (earlier?.emptied) gone.push(earlier.previous);
    const stat = async (relative: string) => {
      const come = earlier?.moves.find(([, to]) => to === relative);
      if (come) return onDisk(come[0]);
      const there = await onDisk(relative);
      if (there) for (const from of gone) if (same(there, await onDisk(from))) return undefined;
      return there;
    };
    const from = previous ? await stat(previous) : undefined;
    const to = next ? await stat(next) : undefined;
    const folder = from ?? to;
    if (folder && !folder.isDirectory())
      throw Error(
        t(
          'フォルダの alias / シンボリックリンクは名前を変えられません。',
          'Folder aliases and symbolic links cannot be renamed.',
        ),
      );
    if (from && to && !same(from, to)) throw nameConflict();
    const [made, emptied] = [!previous && !to, !next && !!from];
    const moves: [string, string][] = [];
    if (from && next) moves.push([previous, next]);
    else if (from) {
      const refused: string[] = [];
      for (const entry of await fs.readdir(at(previous))) {
        if (placeholders.includes(entry)) continue;
        if (
          classify(space, entry) !== 'Knowledge_Base' ||
          (await stat(entry)) ||
          !own(`${previous}/${entry}`)
        )
          refused.push(entry);
        else moves.push([`${previous}/${entry}`, entry]);
      }
      if (refused.length)
        throw Error(
          t(
            `vault のルートに同じ名前があるか、Schema か contents になる名前のため移せません: ${refused.join(', ')}`,
            `These cannot move to the vault's root, which has the same name or keeps it for Schema or contents: ${refused.join(', ')}`,
          ),
        );
    } else if (made) {
      for (const entry of await fs.readdir(s.root))
        if (
          classify(s, entry) === 'Knowledge_Base' &&
          entry !== 'node_modules' &&
          // A folder holding a contents folder stays, and so does another vault.
          !s.contents.some((root) => root.startsWith(`${entry}/`)) &&
          own(entry)
        )
          moves.push([entry, `${next}/${entry}`]);
    }
    entries?.push(...moves.map(([from, to]) => (next ? from : to)));
    // What the rename writes and what it moves can be written, as far as can be seen now.
    await writable(s.root, '.irori');
    for (const [from, to] of moves) {
      const info = await onDisk(from);
      const parent = path.posix.dirname(from);
      await writable(s.root, parent);
      // A folder that changes its parent is written to itself.
      if (parent !== path.posix.dirname(to) && info?.isDirectory()) await writable(s.root, from);
      if (layer === 'contents') continue;
      if (info?.isDirectory()) plan.files.push(...(await this.walk(at(from), from)));
      else if (info?.isFile()) plan.files.push(from);
    }
    if (moves.length || made || emptied) await writable(s.root, '.');
    if (layer === 'contents') {
      await this.contentsRecords(at('.irori'), previous, next);
      if (await this.ignoring(s.root, previous, next)) await writable(s.root, '.gitignore');
    }
    return { ...plan, space, raw, moves, made, emptied };
  }
  /**
   * Makes a layer folder's rename. The entries and the declaration change together or not at
   * all: `done` takes the way back, which moves everything the folder holds by then.
   */
  private async moveLayer(s: Space, text: string, plan: LayerPlan, done: Undo[]) {
    const { layer, previous, next, moves } = plan;
    const id = s.scopeId;
    const at = (relative: string) => path.join(s.root, relative);
    const relative = (filename: string) =>
      path.relative(s.root, filename).split(path.sep).join('/');
    const move: LayerMove = { from: previous, to: next, entries: plan.entries };
    const wrote = declarationText(plan.raw);
    // Drafts of files that are gone, under a name the folder takes, are not its own.
    const stood = new Set(
      (await this.draftedFiles(id)).filter((file) => movedPath(reversedMove(move), file)),
    );
    const moved: [string, string][] = [];
    let declared = false;
    const cleared = new Map<string, Buffer>();
    const records =
      layer === 'contents' ? await this.contentsRecords(at('.irori'), previous, next) : [];
    // Written before anything moves, as a registration does: a disk with no room for it
    // leaves the vault untouched, and a renamed folder is never without its line.
    const ignored = layer === 'contents' ? await this.ignoring(s.root, previous, next) : undefined;
    if (ignored) await replaceFrom(ignored.filename, ignored.was, ignored.wrote);
    type Attempt = (name: string, work: () => Promise<unknown>) => Promise<unknown>;
    const draftOf = (place: string) => t(`${place} の下書き`, `the unsaved draft of ${place}`);
    // What names the folder goes with it: refused at the first that cannot, or each by itself.
    const follow = async (attempt: Attempt = (_, work) => work()) => {
      if (layer === 'contents')
        await attempt('.irori', () => this.moveRecords(s.root, previous, next));
      for (const file of layer === 'contents' ? await this.draftedFiles(id) : plan.files) {
        const to = movedPath(move, file);
        if (!to) continue;
        await attempt(draftOf(to), async () => {
          if (await this.moveDraft(id, file, to)) stood.delete(to);
        });
      }
    };
    const back = async () => {
      const beside: [string, string][] = [];
      const left: string[] = [];
      const attempt: Attempt = async (name, work) => {
        const done = await work().catch(() => false);
        if (done === false) left.push(name);
        return done !== false;
      };
      // The declaration goes first: where it cannot be written, the folder keeps its name too.
      let returned = await this.declare(s, wrote, text).then(
        () => true,
        () => !declared,
      );
      if (!returned) left.push(next || previous);
      else if (moved.length) {
        returned = false;
        for (const [from, to] of [...moved].reverse())
          if (
            await attempt(to, async () => {
              if (plan.emptied) await fs.mkdir(at(previous), { recursive: true });
              await moveBack(
                at(to),
                at(from),
                (place, name) => beside.push([relative(place), relative(name)]),
                (stays) => left.push(relative(stays)),
              );
            })
          )
            returned = true;
      }
      if (!returned) {
        // What the rename wrote stays with the folder that stays.
        if (plan.emptied) await fs.rmdir(at(previous)).catch(() => {});
        await this.declare(s, text, wrote).catch(() => {});
        await attempt(next || previous, () => follow(attempt));
        return left;
      }
      if (plan.made) await fs.rmdir(at(next)).catch(() => {});
      if (plan.emptied) await fs.mkdir(at(previous), { recursive: true }).catch(() => {});
      for (const [filename, bytes] of cleared)
        await restoreFile(filename, bytes, undefined).catch(() => {});
      if (layer === 'contents')
        await attempt('.irori', () => this.moveRecords(s.root, next, previous, records));
      const stays = [...left];
      for (const file of layer === 'contents'
        ? await this.draftedFiles(id)
        : plan.files.map((file) => movedPath(move, file)!)) {
        if (stood.has(file) || stays.some((entry) => renamedPath(file, entry, entry))) continue;
        const from = movedPath(reversedMove(move), file);
        const place = beside.reduce(
          (to, [taken, free]) => to && (renamedPath(to, taken, free) ?? to),
          from,
        );
        if (!place) continue;
        await attempt(draftOf(place), async () => void (await this.moveDraft(id, file, place)));
      }
      if (ignored)
        await attempt('.gitignore', () =>
          restoreFile(ignored.filename, ignored.was, ignored.wrote),
        );
      return [...left, ...beside.map(([, name]) => name)];
    };
    done.push({ name: next || path.basename(s.root), back });
    if (plan.made) await fs.mkdir(at(next));
    for (const [from, to] of moves) {
      await moveNew(at(from), at(to));
      moved.push([from, to]);
    }
    if (plan.emptied) {
      for (const placeholder of placeholders) {
        const filename = at(`${previous}/${placeholder}`);
        const bytes = await ifPresent(fs.readFile(filename));
        if (bytes) cleared.set(filename, bytes);
        await fs.rm(filename, { force: true });
      }
      await fs.rmdir(at(previous));
    }
    await this.declare(s, text, wrote);
    declared = true;
    await follow();
  }
  /**
   * Declares a folder the vault already has as contents beside its contents
   * folder (ADR 030), as a person moving an Obsidian vault or a project in may
   * want for its attachments or code. The folder stays where it is and Git
   * keeps tracking it; it is checked as an incoming declaration's would be.
   */
  async declareContents(id: string, folder: string): Promise<Space> {
    return this.queue.run(async () => {
      const s = this.get(id);
      if (!hasLayer(s, 'contents')) throw noLayer(s, 'contents');
      const next = folder.replace(/\\/g, '/').replace(/^\.\/|\/+$/g, '');
      const problem = next.split('/').map(layerFolderProblem).find(Boolean);
      if (problem) throw Error(problem);
      if (s.contents.includes(next)) return s;
      const overlaps = (a: string, b: string) =>
        a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
      if ([knowledgeFolder(s), ...s.contents].some((other) => overlaps(other, next)))
        throw Error(
          t(
            'そのフォルダは別の層と重なっています。',
            "That folder is another layer's or overlaps one.",
          ),
        );
      const absolute = path.join(s.root, next);
      const stat = await fs.lstat(absolute).catch((error) => {
        if (!isMissing(error)) throw error;
      });
      if (!stat?.isDirectory())
        throw Error(
          t(
            `${next} は vault の中のフォルダではありません。`,
            `${next} is not a folder in the vault.`,
          ),
        );
      const real = await fs.realpath(absolute);
      if (!within(s.root, real))
        throw Error(
          t(
            `${next} は vault の中のフォルダではありません。`,
            `${next} is not a folder in the vault.`,
          ),
        );
      if (owner(this.spaces, real)?.scopeId !== id)
        throw Error(t('そのフォルダは別の vault です。', "That folder is another vault's."));
      const meta = await this.metadata(s.root);
      const raw = declarationJson(await fs.readFile(meta, 'utf8')) as Record<string, unknown>;
      if (raw.scopeId !== s.scopeId)
        throw Error(t('宣言ファイルの vault の ID が変わっています。', 'Scope identity changed'));
      raw.contents = [...s.contents, next];
      const space: Space = { ...declaration.parse(raw), root: s.root };
      const contents = await this.contentsPaths(space);
      if (
        this.spaces.some(
          (other) => other.scopeId !== id && contents.some((c) => within(c, other.root)),
        )
      )
        throw vaultInContents();
      await writeFileAtomic(meta, JSON.stringify(raw, null, 2) + '\n');
      this.spaces = this.spaces.map((item) => (item.scopeId === id ? space : item));
      this.registrationsChanged();
      return space;
    });
  }
  /** The files under a folder, by their paths in the vault; links are not followed. */
  private async walk(directory: string, rel: string) {
    const out: string[] = [];
    const visit = async (dir: string, prefix: string) => {
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        if (out.length > 100_000)
          throw Error(
            t(
              'ファイルが多すぎるため、このフォルダは名前を変えられません。',
              'This folder holds too many files to be renamed.',
            ),
          );
        const p = `${prefix}/${entry.name}`;
        if (entry.isDirectory() && !['.git', 'node_modules'].includes(entry.name))
          await visit(path.join(dir, entry.name), p);
        else if (entry.isFile()) out.push(p);
      }
    };
    await visit(directory, rel);
    return out;
  }
  /** The connection records whose folders appear in `previous`, rewritten to appear in `next`. */
  private async contentsRecords(directory: string, previous: string, next: string) {
    const out: { filename: string; original: string; next: string }[] = [];
    for (const name of ['local-folders.json', 'repositories.json']) {
      const filename = path.join(directory, name);
      const stat = await fs.lstat(filename).catch((error) => {
        if (!isMissing(error)) throw error;
      });
      if (!stat) continue;
      if (stat.isSymbolicLink())
        throw Error(
          t(
            'クラウド接続の記録に alias / シンボリックリンクは使えません。',
            'Cloud metadata must not be a symlink',
          ),
        );
      const original = await fs.readFile(filename, 'utf8');
      const records = JSON.parse(original) as unknown;
      if (!Array.isArray(records)) continue;
      let changed = false;
      for (const record of records)
        if (record && typeof record === 'object' && record.contentsRoot === previous) {
          record.contentsRoot = next;
          changed = true;
        }
      if (changed) out.push({ filename, original, next: JSON.stringify(records, null, 2) + '\n' });
    }
    return out;
  }
  /** Rewrites those records; one that is as it `was` again is written as it was. */
  private async moveRecords(
    root: string,
    previous: string,
    next: string,
    was: Awaited<ReturnType<FileService['contentsRecords']>> = [],
  ) {
    for (const record of await this.contentsRecords(path.join(root, '.irori'), previous, next)) {
      const kept = was.find(({ filename }) => filename === record.filename)?.original;
      const text = kept && isDeepStrictEqual(JSON.parse(kept), JSON.parse(record.next));
      await replaceFrom(record.filename, record.original, text ? kept : record.next);
    }
  }
  /**
   * The line that ignores the renamed contents folder as the previous name was, or
   * undefined when `.gitignore` needs none. The previous line stays: another device keeps
   * its own folder of links under that name until it follows, and those links must not
   * reach the KB's history.
   */
  private async ignoring(root: string, previous: string, next: string) {
    const filename = path.join(root, '.gitignore');
    const stat = await fs.lstat(filename).catch(() => undefined);
    if (!stat?.isFile()) return;
    const was = await fs.readFile(filename);
    const before = was.toString('utf8');
    const lines = before.split(/\r?\n/);
    if (!lines.includes(`/${previous}/`) || lines.includes(`/${next}/`)) return;
    const line = `${before && !before.endsWith('\n') ? '\n' : ''}/${next}/\n`;
    return { filename, was, wrote: Buffer.concat([was, Buffer.from(line)]) };
  }
  /** The KB's own `.irori/scope.json`, refusing a link that leads out of it. */
  private async metadata(root: string) {
    const meta = path.join(root, '.irori', 'scope.json');
    if ((await fs.lstat(meta)).isSymbolicLink() || !within(root, await fs.realpath(meta)))
      throw Error(
        t(
          'vault の宣言ファイル（.irori/scope.json）が vault の外を指しています。',
          'Metadata must stay inside the KB',
        ),
      );
    return meta;
  }
  async resolve(id: string, rel: string, allowRoot = false) {
    const s = this.get(id);
    if (!(allowRoot && rel === '')) pathInside(rel);
    const requested = path.resolve(s.root, rel);
    if (!within(s.root, requested) || owner(this.spaces, requested)?.scopeId !== id)
      throw Error(
        t('この場所は vault の外か、別の vault の中です。', 'Path belongs to another space'),
      );
    // A contents folder holds connections, which the cloud service verifies; the
    // vault's own files in Contents (ADR 071) are reached as any file of the vault.
    if (inContentsFolder(s, rel) && this.cloud) return this.cloud.resolve(id, rel);
    const actual = await fs.realpath(requested).catch(async (error) => {
      // A vault folder renamed or unmounted while irori runs says so once, in words (#966).
      if (isMissing(error) && (await fs.stat(s.root).then(() => false, isMissing)))
        throw vaultFolderMissing(s.root);
      throw error;
    });
    if (!within(s.root, actual) || owner(this.spaces, actual)?.scopeId !== id)
      throw Error(
        t('リンク先がこの vault の中にありません。', 'Path alias crosses a space boundary'),
      );
    if (inContentsFolder(s, rel) || inContentsFolder(s, path.relative(s.root, actual)))
      throw Error(
        t(
          'クラウド接続を確認できないため、Contents を開けません。',
          'Cloud connection is unverified; contents access is not enabled in this milestone',
        ),
      );
    return actual;
  }
  /**
   * The same for what a drawn page asks (ADR 105): a link in the vault gives it no hidden
   * file, such as Git's settings, that it could not have by that file's own name.
   */
  async resolveOpen(id: string, rel: string) {
    const actual = await this.resolve(id, rel);
    const named = rel.split('/');
    const parts = path.relative(this.get(id).root, actual).split(path.sep);
    if (parts[0] !== '..' && parts.some((part) => part.startsWith('.') && !named.includes(part)))
      throw Error('A hidden file is not shown in a page');
    return actual;
  }
  /** A folder's entries; `heads` reads each note's icon with them. */
  async entries(id: string, rel: string, heads = true): Promise<Entry[]> {
    const s = this.get(id);
    const cloudEntries = await this.cloud?.rootEntries(id, rel);
    if (cloudEntries) return cloudEntries;
    const dir = await this.resolve(id, rel, true);
    let files = (await fs.readdir(dir, { withFileTypes: true })).filter(
      (f) => !['.git', 'node_modules'].includes(f.name),
    );
    // A chosen folder may also hold the person's files. Hide only its session
    // area, leaving unrelated folders with the same name visible elsewhere.
    if (
      files.some((f) => f.isDirectory() && f.name === sessionWorkNamespace) &&
      (await this.cloud?.workFolder?.(id))?.path === dir
    )
      files = files.filter((f) => f.name !== sessionWorkNamespace);
    // A folder past the limit lists its first entries in the explorer's order, and
    // says how many more it holds, rather than nothing at all (#916).
    const more = Math.max(0, files.length - entryLimit);
    if (more) {
      const collator = new Intl.Collator();
      files = files
        .sort(
          (a, b) =>
            Number(b.isDirectory()) - Number(a.isDirectory()) || collator.compare(a.name, b.name),
        )
        .slice(0, entryLimit);
    }
    const out: Entry[] = [];
    for (const f of files) {
      const p = rel ? `${rel}/${f.name}` : f.name;
      if (owner(this.spaces, path.join(s.root, p))?.scopeId !== id) continue;
      const layer = classify(s, p);
      // A named pipe, socket or device is listed, never opened as a note (#882).
      const special = !f.isFile() && !f.isDirectory() && !f.isSymbolicLink();
      out.push({
        path: p,
        name: f.name,
        directory: f.isDirectory(),
        layer,
        note: !special && /\.md$/i.test(f.name),
        blocked:
          layer === 'contents' &&
          !(this.cloud && (s.contents.includes(p) || classify(s, rel) === 'contents'))
            ? t(
                '接続未検証・ローカル保存先としては使用できません',
                'Connection not verified; cannot be used as local storage',
              )
            : f.isSymbolicLink()
              ? t('リンク先はこの版では開けません', 'Link targets cannot be opened in this version')
              : special
                ? t(
                    '通常のファイルではないため開けません',
                    'Not an ordinary file, so it cannot be opened',
                  )
                : unsupportedName(f.name)
                  ? t(
                      '名前に「\\」を含む項目はこの版では開けません',
                      'Items whose names contain "\\" cannot be opened in this version',
                    )
                  : undefined,
        ...(layer === 'contents' && !f.isSymbolicLink() && this.cloud?.writable?.(id, p)
          ? { writable: true }
          : {}),
      });
    }
    if (!rel)
      for (const c of s.contents)
        if (!out.some((e) => e.path === c))
          out.push({
            path: c,
            name: c,
            directory: true,
            layer: 'contents',
            note: false,
            blocked: this.cloud ? undefined : t('未接続', 'Not connected'),
          });
    // With the listing, so no icon comes in after its row. A connected folder's notes
    // are left alone: reading one may fetch it from the cloud.
    if (heads)
      await eachFew(
        out.filter((e) => e.note && !e.blocked && !inContentsFolder(s, e.path)),
        async (entry) => {
          const { icon } = await pageHead(path.join(s.root, entry.path));
          if (icon) entry.icon = icon;
        },
      );
    out.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
    if (more && out.length) out[out.length - 1].more = more;
    return out;
  }
  async read(id: string, rel: string): Promise<Document> {
    if (classify(this.get(id), rel) === 'contents' && this.cloud?.document)
      return this.cloud.document(id, rel);
    const filename = await this.resolve(id, rel);
    const doc = await readDocument(filename, id, rel);
    if (classify(this.get(id), rel) === 'contents') return { ...doc, readOnly: true };
    if (doc.viewer) return doc;
    // A file protected outside irori opens read-only, as contents do (#911).
    if (await writeProtected(filename)) doc.readOnly = true;
    // A draft that cannot be read is set aside and the note opens as saved on disk.
    const draft = await this.readDraft(doc);
    if (draft) doc.draft = draft;
    return doc;
  }
  /** Runs a change to files that is not one of these methods after those under way. */
  inTurn<T>(change: () => Promise<T>) {
    return this.queue.run(change);
  }
  /** What this device keeps of a document beside its file. */
  readDraft(doc: Pick<Document, 'scopeId' | 'path'>): Promise<NoteDraft | undefined> {
    const rel = doc.path;
    return readRecord(
      this.draftPath(doc),
      undefined,
      (value) => {
        const parsed = noteDraft.safeParse(value);
        return parsed.success ? { value: parsed.data } : undefined;
      },
      {
        // Texts of up to 2 MiB with JSON's escapes: the last one and those set aside before.
        limit: 64 * 1024 * 1024,
        about: () => ({
          what: t(`${rel} の下書き`, `the unsaved draft of ${rel}`),
          next: t(
            '下書きを読み込めなかったため、ノートはディスクに保存された内容で開きます。',
            'The draft could not be read, so the note opens as it is saved on disk.',
          ),
        }),
      },
    );
  }
  private draftPath(doc: Pick<Document, 'scopeId' | 'path'>) {
    return draftFile(this.dataDir, doc.scopeId, doc.path);
  }
  /**
   * Keeps the editor's text on this device, over the drafts that wait to be restored or
   * discarded (`waiting`); text back to the version it is on leaves only those. Drafts
   * beyond what the sender says it `known`ly kept before are another window's, and stay.
   */
  async draft(doc: Document, waiting?: NoteDraft, known?: NoteDraft[]) {
    await this.queue.run(() =>
      this.keepDraft(doc, ownText(doc) ? waiting : draftOn(doc, waiting), known),
    );
  }
  /** What is kept is returned: `draft`, over another window's. */
  private async keepDraft(doc: Document, draft: NoteDraft | undefined, known?: NoteDraft[]) {
    this.get(doc.scopeId);
    pathInside(doc.path);
    const kept = known ? overOthers(draft, await this.readDraft(doc), known) : draft;
    const { scopeId, path } = doc;
    if (kept) await writeLocalJson(this.draftPath(doc), { ...kept, scopeId, path });
    else await fs.rm(this.draftPath(doc), { force: true });
    return kept;
  }
  /**
   * The draft kept for a file goes with it to its new path, here or in another vault. Where
   * one is kept already, the newer lies over the other.
   */
  private async moveDraft(id: string, from: string, to: string, toId = id) {
    const draft = await this.readDraft({ scopeId: id, path: from });
    // Most files have none.
    if (!draft) return false;
    const there = await this.readDraft({ scopeId: toId, path: to });
    const [source, kept] = [draftFile(this.dataDir, id, from), draftFile(this.dataDir, toId, to)];
    const newer = there && (await fs.stat(kept)).mtimeMs > (await fs.stat(source)).mtimeMs;
    const both = newer ? overOthers(there, draft, []) : overOthers(draft, there, []);
    await writeLocalJson(kept, { ...both, scopeId: toId, path: to });
    await fs.rm(source);
    return true;
  }
  /** As far as they can be: a file that moved stays moved. */
  private async carryDrafts(id: string, files: string[], move: LayerMove, toId = id) {
    for (const file of files)
      await this.moveDraft(id, file, movedPath(move, file)!, toId).catch(() => {});
  }
  /**
   * The drafts kept for a file, or for the files in a folder, that moved go with them. They
   * are found by the place they name: a connected folder may be too large to look through.
   */
  async moveDrafts(id: string, from: string, to: string) {
    const move = { from, to };
    await this.carryDrafts(
      id,
      (await this.draftedFiles(id)).filter((file) => movedPath(move, file)),
      move,
    );
  }
  /** The files of a vault that have a draft on this device. */
  async draftedFiles(id: string) {
    const files: string[] = [];
    for (const name of await fs.readdir(this.dataDir)) {
      if (!/^draft-[0-9a-f]+\.json$/.test(name)) continue;
      const { scopeId, path: file }: Partial<Document> = await fs
        .readFile(path.join(this.dataDir, name), 'utf8')
        .then(JSON.parse)
        .catch(() => ({}));
      if (file && scopeId === id) files.push(file);
    }
    return files;
  }
  /**
   * Writes a document over the version it was read at. Its text is a draft until the file
   * holds it; the drafts that wait beside it (`waiting`) stay after that too, and so do
   * another window's, as in `draft`. The answer is the version it wrote: one another
   * program wrote since is an outside version, which the next look at the file finds.
   */
  async save(
    doc: Document,
    source: 'editor' | 'relink' = 'editor',
    waiting?: NoteDraft,
    known?: NoteDraft[],
  ): Promise<Document> {
    return this.queue.run(async () => {
      editableText(doc.text);
      const words = draftOn(doc, waiting);
      const saved = async (): Promise<Document> => {
        const draft = await this.keepDraft(doc, waiting, known && [...known, words]);
        const { scopeId, path, text } = doc;
        return { scopeId, path, text, hash: hash(text), ...(draft && { draft }) };
      };
      if (classify(this.get(doc.scopeId), doc.path) === 'contents') {
        if (source === 'relink') throw readOnlyNote(false);
        if (!this.cloud?.write)
          throw Error(
            t('このクラウド接続は読み取り専用です。', 'This cloud connection is read-only.'),
          );
        // A Drive file is written in place by the cloud service; the draft stays
        // until the file holds the text.
        await this.keepDraft(doc, words, known);
        await this.cloud.write(doc);
        return { ...(await saved()), readOnly: false, cloud: true };
      }
      // Automatic rewrites must never create a recovery draft or replace one
      // the editor queued between the link scan and this save.
      if (source === 'editor') await this.keepDraft(doc, words, known);
      else
        for (let draft = await this.readDraft(doc); draft; draft = draft.earlier)
          if (hash(draft.text) !== doc.hash) throw Error('Unsaved text');
      if (!doc.hash) {
        await writeAgain(doc.path, doc.text, (at) => this.resolve(doc.scopeId, at, true));
        return saved();
      }
      const filename = await this.resolve(doc.scopeId, doc.path);
      const before = await fs.readFile(filename);
      const checkHash = (bytes: Buffer, message: string) => {
        if (hash(bytes) === doc.hash) return;
        if (source === 'relink') throw Error('CONFLICT: The file changed during the link update.');
        throw Error(message);
      };
      checkHash(
        before,
        t(
          'CONFLICT: ディスク上でファイルが変更されました。下書きは保持されています。',
          'CONFLICT: The file changed on disk. Your draft is kept.',
        ),
      );
      if (hash(doc.text) !== doc.hash) {
        if (await writeProtected(filename)) throw readOnlyNote(source === 'editor');
        // Retain the previous observed version against a racing external writer.
        await writeLocalFile(
          path.join(this.dataDir, `backup-${hash(before)}.txt`),
          before.toString('utf8'),
        );
        const mode = (await fs.stat(filename)).mode;
        await replaceChecked(filename, doc.text, mode, async () => {
          checkHash(
            await fs.readFile(filename),
            t(
              'CONFLICT: 保存中にファイルが変更されました。下書きは保持されています。',
              'CONFLICT: The file changed during the save. Your draft is kept.',
            ),
          );
        });
      }
      return saved();
    });
  }
  private noteLocation(id: string, rel: string, directory = false) {
    const space = this.get(id);
    if (!(directory && rel === '')) pathInside(rel);
    if (!hasLayer(space, 'Knowledge_Base')) throw noLayer(space, 'Knowledge_Base');
    if (
      /[\u0000-\u001f\\:*?"<>|]/.test(rel) ||
      rel.split('/').some((part) => part.startsWith('.') || /[. ]$/.test(part)) ||
      classify(space, rel) !== 'Knowledge_Base' ||
      owner(this.spaces, path.join(space.root, rel))?.scopeId !== id ||
      (!directory &&
        (!/\.md$/i.test(rel) ||
          noteFilename(path.posix.basename(rel)).toLowerCase() !==
            path.posix.basename(rel).toLowerCase()))
    )
      throw Error(
        t(
          '同じスペースのナレッジ内にある Markdown ノートを指定してください。',
          'Choose a Markdown note in the Knowledge of the same space.',
        ),
      );
    return path.join(space.root, rel);
  }
  /** The real folder at `rel`; the way back of those made on the way goes into `done`. */
  private async noteDirectory(id: string, rel: string, create = false, done: Undo[] = []) {
    this.noteLocation(id, rel, true);
    const made = await ordinaryFolders(rel, create, {
      location: (prefix) => this.noteLocation(id, prefix, true),
      resolve: (prefix) => this.resolve(id, prefix),
      notFolder: () =>
        Error(
          t(
            'フォルダの alias / シンボリックリンクは操作できません。',
            'Folder aliases and symbolic links cannot be changed.',
          ),
        ),
      moved: () =>
        Error(t('フォルダの alias が変更されています。', 'The folder alias has changed.')),
    });
    for (const folder of made)
      done.push({
        name: path.basename(folder),
        // One that holds something by now is another program's as well.
        back: () =>
          fs.rmdir(folder).then(
            () => true,
            () => true,
          ),
      });
    return this.resolve(id, rel, true);
  }
  private async existingNote(ref: NoteRef) {
    noteRef.parse(ref);
    const filename = this.noteLocation(ref.scopeId, ref.path);
    await this.noteDirectory(
      ref.scopeId,
      path.posix.dirname(ref.path) === '.' ? '' : path.posix.dirname(ref.path),
    );
    const stat = await fs.lstat(filename);
    if (!stat.isFile() || stat.isSymbolicLink())
      throw Error(
        t('通常の Markdown ノートを選択してください。', 'Choose an ordinary Markdown note.'),
      );
    const doc = await this.read(ref.scopeId, ref.path);
    if (doc.hash !== ref.hash)
      throw Error(t('CONFLICT: ノートが変更されています。', 'CONFLICT: The note has changed.'));
    if (unsavedDraft(doc.draft, doc.text))
      throw Error(t('未保存の下書きがあります。', 'There is an unsaved draft.'));
    return { filename, doc, stat };
  }
  /** A new note named `name`; `text` gives its first bytes from its title, a heading by default. */
  async createNote(
    id: string,
    name: string,
    directory = defaultNoteDirectory,
    text: (title: string) => string = (title) => `# ${title}\n\n`,
  ) {
    const filename = newNoteFilename(name);
    return this.createNoteAt(
      id,
      directory ? `${directory}/${filename}` : filename,
      text(filename.slice(0, -3)),
    );
  }
  /** Publishes a new note at a full relative path; an existing file is never replaced. */
  async createNoteAt(id: string, rel: string, text: string) {
    return this.queue.run(async () => {
      const destination = this.noteLocation(id, rel);
      newNoteFilename(path.posix.basename(rel));
      const directory = path.posix.dirname(rel);
      await whole(async (done) => {
        await this.noteDirectory(id, directory === '.' ? '' : directory, true, done);
        await writeExclusive(destination, text);
      }).catch((error) => {
        // A path longer than the file system takes is said in words, without the path (#917).
        throw namedError(error);
      });
      return this.read(id, rel);
    });
  }
  /** A guarded external write never borrows or replaces the editor's draft. */
  async writeExternalNote(
    id: string,
    rel: string,
    text: string,
    expectedHash: string | null,
    authorize: () => Promise<void>,
  ): Promise<Document> {
    return this.queue.run(async () => {
      editableText(text);
      const filename = this.noteLocation(id, rel);
      if (expectedHash === null) {
        // A deleted file can still have the person's unsaved text on this device.
        try {
          await fs.stat(this.draftPath({ scopeId: id, path: rel }));
          throw Error('DRAFT_CONFLICT: There is an unsaved draft.');
        } catch (error) {
          if (!isMissing(error)) throw error;
        }
        await authorize();
        const directory = path.posix.dirname(rel);
        await whole(async (done) => {
          await this.noteDirectory(id, directory === '.' ? '' : directory, true, done);
          await authorize();
          await this.noteDirectory(id, directory === '.' ? '' : directory);
          await writeExclusive(filename, text);
        });
      } else {
        const ref = { scopeId: id, path: rel, hash: expectedHash };
        const { doc, stat } = await this.existingNote(ref);
        if (doc.text !== text) {
          if (doc.readOnly) throw readOnlyNote(false);
          await authorize();
          await writeLocalFile(path.join(this.dataDir, `backup-${expectedHash}.txt`), doc.text);
          await replaceChecked(filename, text, stat.mode, async () => {
            // Recheck the path, version, draft and grant after asynchronous preparation.
            await authorize();
            await this.existingNote(ref);
          });
          // An unchanged draft is just a cached copy of the old saved file.
          if (doc.draft) await fs.rm(this.draftPath(doc), { force: true });
        } else await authorize();
      }
      return this.read(id, rel);
    });
  }
  /**
   * A file or folder of this vault's knowledge that the explorer changes: inside
   * knowledge and this vault, and not the knowledge folder itself, whose name
   * belongs to the vault's settings (ADR 024).
   */
  private knowledgeEntry(id: string, rel: string) {
    const space = this.get(id);
    pathInside(rel);
    if (!hasLayer(space, 'Knowledge_Base')) throw noLayer(space, 'Knowledge_Base');
    if (
      classify(space, rel) !== 'Knowledge_Base' ||
      owner(this.spaces, path.join(space.root, rel))?.scopeId !== id
    )
      throw Error(
        t(
          'この vault のナレッジの中を指定してください。',
          "Choose a place in this vault's knowledge.",
        ),
      );
    if (rel === knowledgeFolder(space))
      throw Error(
        t(
          'ナレッジのフォルダ名は vault の設定で変更してください。',
          "Change the knowledge folder's name in the vault settings.",
        ),
      );
    return space;
  }
  /** A dotfile below the root stays in Knowledge. Hidden folders and imports
   * still follow the explorer's restrictions. */
  private entryName(name: string, file = false) {
    const problem =
      entryNameError(name) ??
      (name.startsWith('.') && (!file || /^\.(git|irori)$/i.test(name))
        ? t(
            'この操作では「.」で始まる名前は使えません。',
            'Names starting with "." are not allowed for this operation.',
          )
        : undefined);
    if (problem) throw Error(problem);
  }
  /**
   * The real folder of `directory` in knowledge, an ordinary folder all the way
   * down. A vault may not have its knowledge folder yet; it is made on first use.
   */
  private knowledgeFolderOf(id: string, directory: string, done?: Undo[]) {
    if (!directory) return this.resolve(id, '', true);
    return this.noteDirectory(id, directory, directory === knowledgeFolder(this.get(id)), done);
  }
  /** Refuses a folder whose move or deletion would take another vault or contents with it. */
  private holdsNoBoundary(space: Space, rel: string) {
    const folder = path.join(space.root, rel);
    if (
      this.spaces.some((other) => other.scopeId !== space.scopeId && within(folder, other.root)) ||
      space.contents.some((root) => root.startsWith(`${rel}/`))
    )
      throw Error(
        t(
          'このフォルダには別の vault かコンテンツが入っています。',
          'This folder holds another vault or contents.',
        ),
      );
  }
  /** Adds an entry to Knowledge or an empty Schema file at the root, never over an existing name. */
  async createEntry(id: string, directory: string, entry: NewEntry): Promise<Entry> {
    return this.queue.run(async () => {
      this.entryName(entry.name, isNewEmptyFile(entry));
      const schema = isNewRootSchemaFile(directory, entry);
      if (!schema) this.knowledgeEntry(id, directory ? `${directory}/${entry.name}` : entry.name);
      const { name, upload } = await writeNewEntry(
        await this.knowledgeFolderOf(id, directory),
        entry,
      );
      return {
        path: directory ? `${directory}/${name}` : name,
        name,
        directory: entry.kind === 'folder',
        layer: schema ? 'schema' : 'Knowledge_Base',
        note: entry.kind === 'file' && /\.md$/i.test(name),
        ...(upload && { upload }),
      };
    });
  }
  /**
   * Renames or moves a file or folder within knowledge. The caller carries what
   * names its paths, from the files returned: their paths before the move.
   */
  async moveEntry(
    id: string,
    from: string,
    to: string,
  ): Promise<{ entry: Entry; files: string[] }> {
    return this.queue.run(async () => {
      const space = this.knowledgeEntry(id, from);
      this.knowledgeEntry(id, to);
      const name = path.posix.basename(to);
      const parentOf = (rel: string) => {
        const directory = path.posix.dirname(rel);
        return this.knowledgeFolderOf(id, directory === '.' ? '' : directory);
      };
      const actual = path.join(await parentOf(from), path.posix.basename(from));
      const info = await fs.lstat(actual);
      this.entryName(name, info.isFile());
      if (info.isSymbolicLink())
        throw Error(
          t(
            'alias / シンボリックリンクは移動できません。',
            'Aliases and symbolic links cannot be moved.',
          ),
        );
      if (info.isDirectory()) {
        if (to === from || to.startsWith(`${from}/`))
          throw Error(
            t(
              'フォルダを自分自身やその中のフォルダには移動できません。',
              'A folder cannot be moved into itself or into one of its own folders.',
            ),
          );
        this.holdsNoBoundary(space, from);
      }
      const destination = path.join(await parentOf(to).catch(destinationError), name);
      const moved = info.isDirectory() ? await this.walk(actual, from) : [from];
      await renameEntry(actual, destination);
      // A kept draft follows its file.
      if (from !== to) await this.carryDrafts(id, moved, { from, to });
      return {
        entry: {
          path: to,
          name,
          directory: info.isDirectory(),
          layer: 'Knowledge_Base',
          note: info.isFile() && /\.md$/i.test(name),
        },
        files: moved,
      };
    });
  }
  /**
   * Renames a file or folder of the Schema layer within its folder, as the
   * explorer does. irori's `.irori` and Git's `.git` keep their names and those
   * of everything in them, and a name that would take the entry out of the
   * Schema layer is refused. Returns the renamed files by their old paths.
   */
  async renameSchemaEntry(
    id: string,
    from: string,
    to: string,
  ): Promise<{ entry: Entry; files: string[] }> {
    return this.queue.run(async () => {
      const space = this.get(id);
      pathInside(from);
      pathInside(to);
      if (path.posix.dirname(to) !== path.posix.dirname(from))
        throw Error(
          t(
            'Schema の項目は同じフォルダの中で名前だけ変えられます。',
            'A Schema item can only be renamed within its folder.',
          ),
        );
      const name = path.posix.basename(to);
      const problem = entryNameError(name);
      if (problem) throw Error(problem);
      for (const rel of [from, to]) {
        const top = rel.split('/')[0];
        if (top === '.irori' || top === '.git')
          throw Error(t(`${top} の中の名前は変えられません。`, `Names in ${top} cannot change.`));
        if (classify(space, rel) !== 'schema')
          throw Error(
            t(
              'この名前では Schema の外に出てしまいます。',
              'That name would take it out of the Schema layer.',
            ),
          );
      }
      const folder = path.posix.dirname(from);
      const parent = await this.resolve(id, folder === '.' ? '' : folder, true);
      const actual = path.join(parent, path.posix.basename(from));
      const info = await fs.lstat(actual);
      if (info.isSymbolicLink())
        throw Error(t('リンクの名前は変えられません。', 'Symbolic links cannot be renamed here.'));
      if (info.isDirectory()) {
        this.holdsNoBoundary(space, from);
        if (knowledgeFolder(space).startsWith(`${from}/`))
          throw Error(
            t(
              'このフォルダにはナレッジのフォルダが入っています。',
              'This folder holds the knowledge folder.',
            ),
          );
      }
      const moved = info.isDirectory() ? await this.walk(actual, from) : [from];
      await renameEntry(actual, path.join(parent, name));
      // A kept draft follows its file.
      if (from !== to) await this.carryDrafts(id, moved, { from, to });
      return {
        entry: {
          path: to,
          name,
          directory: info.isDirectory(),
          layer: 'schema',
          note: info.isFile() && /\.md$/i.test(name),
        },
        files: moved,
      };
    });
  }
  /**
   * Hands a file or folder of the Schema layer to `trash`, the system trash.
   * irori's `.irori` and Git's `.git` stay with everything in them, and so does a
   * folder holding the knowledge folder, contents or another vault.
   */
  async trashSchemaEntry(id: string, rel: string, trash: (filename: string) => Promise<void>) {
    return this.queue.run(async () => {
      const space = this.get(id);
      pathInside(rel);
      const top = rel.split('/')[0];
      if (top === '.irori' || top === '.git')
        throw Error(t(`${top} の中は削除できません。`, `Nothing in ${top} can be deleted.`));
      if (classify(space, rel) !== 'schema')
        throw Error(t('Schema の項目を指定してください。', 'Choose an item of the Schema layer.'));
      const folder = path.posix.dirname(rel);
      const parent = await this.resolve(id, folder === '.' ? '' : folder, true);
      const actual = path.join(parent, path.posix.basename(rel));
      const info = await fs.lstat(actual);
      if (info.isDirectory()) {
        this.holdsNoBoundary(space, rel);
        if (knowledgeFolder(space).startsWith(`${rel}/`))
          throw Error(
            t(
              'このフォルダにはナレッジのフォルダが入っています。',
              'This folder holds the knowledge folder.',
            ),
          );
      }
      await trash(actual);
      if (info.isFile()) await fs.rm(draftFile(this.dataDir, id, rel), { force: true });
    });
  }
  /**
   * Moves a file or folder of one vault's knowledge into `directory` of another
   * vault's knowledge (ADR 038). It keeps its name, or takes the first free one;
   * nothing is replaced. A note's managed images are copied beside it. Between
   * volumes the entry is copied and the original goes to `trash`. A move that
   * fails leaves the original, and nothing of its own in the other vault.
   * Returns the moved files by their paths before the move, for the caller to
   * carry what names them.
   */
  async moveAcross(
    id: string,
    from: string,
    toId: string,
    directory: string,
    trash: (filename: string) => Promise<void>,
  ): Promise<{ entry: Entry; files: string[] }> {
    return this.queue.run(() =>
      whole(async (done) => {
        if (id === toId) throw Error('The same vault');
        const space = this.knowledgeEntry(id, from);
        const parentOf = (scope: string, rel: string) => {
          const folder = path.posix.dirname(rel);
          return this.knowledgeFolderOf(scope, folder === '.' ? '' : folder);
        };
        const actual = path.join(await parentOf(id, from), path.posix.basename(from));
        const info = await fs.lstat(actual);
        if (info.isSymbolicLink())
          throw Error(
            t(
              'alias / シンボリックリンクは移動できません。',
              'Aliases and symbolic links cannot be moved.',
            ),
          );
        if (info.isDirectory()) this.holdsNoBoundary(space, from);
        const target = await this.knowledgeFolderOf(toId, directory, done);
        const name = await freeName(target, path.posix.basename(from), info.isDirectory());
        const to = directory ? `${directory}/${name}` : name;
        this.knowledgeEntry(toId, to);
        const destination = path.join(target, name);
        const moved = info.isDirectory() ? await this.walk(actual, from) : [from];
        // The managed images a note shows go with it; a missing one was broken already.
        if (info.isFile() && /\.md$/i.test(from))
          await this.carryImages(id, from, toId, directory, target, done);
        try {
          await fs.rename(actual, destination);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw namedError(error);
          const copy: Undo = { name: to, back: () => removeCopy(destination).then(() => true) };
          try {
            await fs.cp(actual, destination, {
              recursive: true,
              errorOnExist: true,
              force: false,
              verbatimSymlinks: true,
            });
          } catch (error) {
            // A name taken meanwhile holds someone else's entry; anything else is this move's.
            if ((error as NodeJS.ErrnoException).code !== 'ERR_FS_CP_EEXIST') done.push(copy);
            throw namedError(error);
          }
          done.push(copy);
          try {
            await trash(actual);
          } catch (error) {
            // What a trash took in spite of its refusal is in the copy alone now: everything stays.
            if (!(await holdsCopy(actual, destination).catch(() => false))) done.length = 0;
            throw error;
          }
        }
        // The entry is in the other vault now: nothing is taken back from here on.
        done.length = 0;
        // A kept draft follows its file.
        await this.carryDrafts(id, moved, { from, to }, toId);
        return {
          entry: {
            path: to,
            name,
            directory: info.isDirectory(),
            layer: 'Knowledge_Base',
            note: info.isFile() && /\.md$/i.test(name),
          },
          files: moved,
        };
      }),
    );
  }
  /**
   * Copies the managed images the note at `from` shows into the same places beside
   * `directory` of another vault's knowledge, whose real folder is `target`. Their
   * way back goes into `done`.
   */
  private async carryImages(
    id: string,
    from: string,
    toId: string,
    directory: string,
    target: string,
    done: Undo[] = [],
  ) {
    const parentOf = (rel: string) => {
      const folder = path.posix.dirname(rel);
      return this.knowledgeFolderOf(id, folder === '.' ? '' : folder);
    };
    const text = await fs.readFile(
      path.join(await parentOf(from), path.posix.basename(from)),
      'utf8',
    );
    const folder = path.posix.dirname(from) === '.' ? '' : path.posix.dirname(from);
    const images = [
      ...new Set(internalLinks(text, from).filter((link) => carriedImage(from, link))),
    ];
    for (const image of images) {
      const asset = image.slice(folder ? folder.length + 1 : 0);
      const source = path.join(await parentOf(image), path.posix.basename(image));
      // A link could carry a file from outside the vault into another one: only a file goes.
      if (!(await fs.lstat(source).catch(() => undefined))?.isFile()) continue;
      const bytes = await fs.readFile(source).catch(() => undefined);
      if (!bytes) continue;
      const assets = path.posix.dirname(directory ? `${directory}/${asset}` : asset);
      await this.noteDirectory(toId, assets, true, done);
      const copy = path.join(target, asset);
      try {
        await writeExclusive(copy, bytes);
        done.push({ name: image, back: () => restoreFile(copy, undefined, bytes) });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw namedError(error);
        // Managed images are named by their contents, so the one there is the same.
        if (hash(await fs.readFile(copy)) !== hash(bytes))
          throw Error(
            t(
              '移動先の画像と内容が一致しません。',
              'The image at the destination has different contents.',
            ),
          );
      }
    }
  }
  /**
   * The real file or folder a copy reads: in this vault's knowledge, except a
   * folder holding another vault or contents, or in one of its connected folders.
   */
  async copySource(id: string, rel: string) {
    const space = this.get(id);
    pathInside(rel);
    const layer = classify(space, rel);
    if (layer === 'Knowledge_Base') {
      this.knowledgeEntry(id, rel);
      this.holdsNoBoundary(space, rel);
    } else if (layer !== 'contents')
      throw Error(
        t(
          'ナレッジかコンテンツの中の項目を指定してください。',
          'Choose an item in knowledge or contents.',
        ),
      );
    return this.resolve(id, rel);
  }
  /**
   * Copies the file or folder at `source`, named `name`, into `directory` of this
   * vault's knowledge under a free name; nothing is replaced, and hidden entries
   * and aliases stay behind. A copy from knowledge (`from`) keeps leading where
   * the original's links led: within the vault its links are rewritten for where
   * the copy is, and into another vault a note's managed images come with it.
   */
  async copyEntry(
    id: string,
    directory: string,
    source: string,
    name: string,
    from?: { scopeId: string; path: string },
  ): Promise<Entry> {
    return this.queue.run(async () => {
      this.entryName(name);
      this.knowledgeEntry(id, directory ? `${directory}/${name}` : name);
      const target = await this.knowledgeFolderOf(id, directory);
      const copied = await copyEntryInto(source, target, name, false);
      const to = directory ? `${directory}/${copied.name}` : copied.name;
      this.knowledgeEntry(id, to);
      if (from && from.scopeId !== id && !copied.directory && /\.md$/i.test(name))
        await this.carryImages(from.scopeId, from.path, id, directory, target);
      if (from?.scopeId === id && from.path !== to) {
        const notes = (
          copied.directory ? await this.walk(path.join(target, copied.name), to) : [to]
        ).filter((file) => /\.md$/i.test(file));
        for (const note of notes) {
          const filename = path.join(
            target,
            ...(directory ? note.slice(directory.length + 1) : note).split('/'),
          );
          const text = await fs.readFile(filename, 'utf8');
          const original = movedPath({ from: to, to: from.path }, note)!;
          // A link into what was copied leads into the copy; any other to where it led.
          const update = rewriteNoteReferences(
            text,
            original,
            note,
            (link) => movedPath({ from: from.path, to }, link) ?? link,
            layerRoots(this.get(id)),
          );
          if (update.links) await fs.writeFile(filename, update.text);
        }
      }
      return {
        path: to,
        name: copied.name,
        directory: copied.directory,
        layer: 'Knowledge_Base',
        note: !copied.directory && /\.md$/i.test(copied.name),
      };
    });
  }
  /** Hands a file or folder of knowledge to `trash`, the system trash. */
  async trashEntry(id: string, rel: string, trash: (filename: string) => Promise<void>) {
    return this.queue.run(async () => {
      const space = this.knowledgeEntry(id, rel);
      const directory = path.posix.dirname(rel);
      const actual = path.join(
        await this.knowledgeFolderOf(id, directory === '.' ? '' : directory),
        path.posix.basename(rel),
      );
      const info = await fs.lstat(actual);
      if (info.isDirectory()) this.holdsNoBoundary(space, rel);
      await trash(actual);
      if (info.isFile()) await fs.rm(draftFile(this.dataDir, id, rel), { force: true });
    });
  }
  /**
   * Publishes a file irori generated in the knowledge layer — a folder index —
   * atomically: `expected` is the hash of the bytes being replaced, or null when
   * the file must not exist yet, so a file changed meanwhile is never overwritten.
   * Missing folders are created; an alias anywhere on the path is refused.
   */
  async writeGenerated(id: string, rel: string, text: string, expected: string | null) {
    return this.queue.run(async () => {
      editableText(text);
      const space = this.get(id);
      pathInside(rel);
      if (
        classify(space, rel) !== 'Knowledge_Base' ||
        owner(this.spaces, path.join(space.root, rel))?.scopeId !== id ||
        rel.split('/').some((part) => part.startsWith('.')) ||
        !textFilePattern.test(rel)
      )
        throw Error(
          t(
            '生成したファイルはこの KB のナレッジ層にだけ書き込めます。',
            "Generated files can be written only to this KB's Knowledge layer.",
          ),
        );
      const directory = path.posix.dirname(rel);
      const parent = await this.noteDirectory(id, directory === '.' ? '' : directory, true);
      const filename = path.join(parent, path.posix.basename(rel));
      return this.writeCheckedFile(id, rel, filename, text, expected);
    });
  }
  /** A vault's own declaration, alongside scope.json. Never replace a draft or follow a link. */
  async writeNotesFile(id: string, text: string, expected: string | null, done: Undo[] = []) {
    return this.queue.run(async () => {
      const filename = await this.notesFile(id, text);
      const was = await ifPresent(fs.readFile(filename));
      const wrote = Buffer.from(text);
      done.push({ name: notesDeclarationFile, back: () => restoreFile(filename, was, wrote) });
      await this.writeCheckedFile(id, notesDeclarationFile, filename, text, expected);
    });
  }
  /** Where that declaration goes, or why it cannot be written. */
  async notesFile(id: string, text: string) {
    editableText(text);
    const space = this.get(id);
    if (!hasLayer(space, 'Knowledge_Base')) throw noLayer(space, 'Knowledge_Base');
    const folder = await this.resolve(id, '.irori');
    const filename = path.join(folder, 'notes.json');
    if (
      !reachedAsWritten(space.root, folder, '.irori') ||
      owner(this.spaces, filename)?.scopeId !== id
    )
      throw Error(
        t(
          'この宣言は、vault の .irori フォルダの中にだけ置けます。',
          'The declaration must be inside this vault’s .irori folder.',
        ),
      );
    const draft = await fs
      .lstat(draftFile(this.dataDir, id, notesDeclarationFile))
      .catch((error) => {
        if (!isMissing(error)) throw error;
      });
    if (draft)
      throw Error(
        t(
          '.irori/notes.json の下書きを先に保存してください。',
          'Save the .irori/notes.json draft first.',
        ),
      );
    return filename;
  }
  /** The caller has checked the parent directory and holds the file mutation queue. */
  private async writeCheckedFile(
    id: string,
    rel: string,
    filename: string,
    text: string,
    expected: string | null,
  ) {
    const existing = await fs.lstat(filename).catch((error) => {
      if (!isMissing(error)) throw error;
    });
    if (existing && (!existing.isFile() || existing.isSymbolicLink()))
      throw Error(
        t('生成先が通常のファイルではありません。', 'The output is not an ordinary file.'),
      );
    const changed = () =>
      Error(
        t(
          'CONFLICT: 生成先のファイルが変更されています。',
          'CONFLICT: The output file has changed.',
        ),
      );
    // A previous version may have generated an oversized file. Hash it without
    // loading its bytes into memory, retaining the ordinary replacement guard.
    const unchanged = async () => {
      if ((await stableHash(filename, changed)).hash !== expected) throw changed();
    };
    if (expected === null) {
      if (existing)
        throw Error(
          t(
            'CONFLICT: 生成先にファイルが作られています。',
            'CONFLICT: A file was created at the output location.',
          ),
        );
      await writeExclusive(filename, text);
    } else {
      if (!existing) throw changed();
      await unchanged();
      await replaceChecked(filename, text, existing.mode, unchanged);
    }
    return this.read(id, rel);
  }
  /** Moves the note's bytes as they are; `rewriting` says its links will be rewritten after. */
  async moveNote(ref: NoteRef, destinationPath: string, rewriting = false): Promise<Document> {
    return this.queue.run(async () => {
      const source = await this.existingNote(ref);
      const destination = this.noteLocation(ref.scopeId, destinationPath);
      if (ref.path === destinationPath) return source.doc;
      // A new name keeps to the length new names do; a note keeping its name moves as it is.
      if (path.posix.basename(destinationPath) !== path.posix.basename(ref.path))
        newNoteFilename(path.posix.basename(destinationPath));
      const from = path.posix.dirname(ref.path);
      const to = path.posix.dirname(destinationPath);
      const assets = from === to ? [] : imagesForNoteMove(source.doc.text, rewriting);
      if (from !== to) {
        const copied = new Map(
          assets.map((asset) => [
            path.posix.join(from, asset).normalize('NFC'),
            path.posix.join(to, asset),
          ]),
        );
        const references = rewriteNoteReferences(
          source.doc.text,
          ref.path,
          destinationPath,
          (p) => copied.get(p) ?? p,
          layerRoots(this.get(ref.scopeId)),
        );
        if (references.unsafe)
          throw Error(
            t(
              'frontmatter の参照には単一行の文字列を指定してください。',
              'Frontmatter references must be single-line strings.',
            ),
          );
        if (!rewriting && references.links)
          throw Error(
            t(
              '相対参照を含むノートはリンクを更新せずに移動できません。',
              'A note with relative references cannot be moved without updating links.',
            ),
          );
      }
      await this.noteDirectory(ref.scopeId, to === '.' ? '' : to).catch(destinationError);
      // Exclusive publication must reject existing files, directories and aliases.
      if (
        await fs.lstat(destination).then(
          () => true,
          (error) => {
            if (!isMissing(error)) throw namedError(error);
            return false;
          },
        )
      )
        throw nameConflict();
      for (const asset of assets) {
        const oldRel = path.posix.join(from, asset);
        const newRel = path.posix.join(to, asset);
        await this.noteDirectory(ref.scopeId, path.posix.dirname(oldRel));
        const oldFile = await this.resolve(ref.scopeId, oldRel);
        const stat = await fs.lstat(path.join(this.get(ref.scopeId).root, oldRel));
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 20 * 1024 * 1024)
          throw Error(t('画像ファイルを確認してください。', 'Check the image file.'));
        const bytes = await fs.readFile(oldFile);
        if (hash(bytes) !== /-([a-f0-9]{64})\./.exec(asset)?.[1])
          throw Error(t('ノートの画像が変更されています。', "The note's image has changed."));
        await this.noteDirectory(ref.scopeId, path.posix.dirname(newRel), true);
        const newFile = path.join(this.get(ref.scopeId).root, newRel);
        try {
          await writeExclusive(newFile, bytes);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw namedError(error);
          const existing = await fs.lstat(newFile);
          if (
            !existing.isFile() ||
            existing.isSymbolicLink() ||
            hash(await fs.readFile(newFile)) !== hash(bytes)
          )
            throw Error(
              t(
                '移動先の画像と内容が一致しません。',
                'The image at the destination has different contents.',
              ),
            );
        }
      }
      await this.existingNote(ref);
      await this.noteDirectory(ref.scopeId, to === '.' ? '' : to).catch(destinationError);
      // Flush copied bytes before removing the source. Directory-entry durability
      // still depends on the host filesystem; this is not a power-loss transaction.
      await writeExclusive(destination, source.doc.text, source.stat.mode).catch((error) => {
        throw namedError(error);
      });
      try {
        const latest = await this.existingNote(ref);
        if (
          latest.stat.ino !== source.stat.ino ||
          hash(await fs.readFile(destination)) !== ref.hash
        )
          throw Error(
            t(
              'CONFLICT: 移動中にノートが変更されました。',
              'CONFLICT: The note changed during the move.',
            ),
          );
        await fs.unlink(source.filename);
      } catch (error) {
        // A move that cannot finish takes back the copy it made, while that holds
        // what it wrote, so the note is not left twice (#902).
        const copy = await fs.lstat(destination).catch(() => undefined);
        if (copy?.isFile() && hash(await fs.readFile(destination)) === ref.hash)
          await fs.unlink(destination).catch(() => {});
        throw folderRefused(error) ? noteNotMoved() : error;
      }
      return this.read(ref.scopeId, destinationPath);
    });
  }
  private trashPath(id: string) {
    z.uuid().parse(id);
    return path.join(this.dataDir, 'note-trash', `${id}.json`);
  }
  private async trashRecord(id: string) {
    if ((await fs.stat(this.trashPath(id))).size > 16 * 1024 * 1024)
      throw Error(
        t('削除したノートの記録が大きすぎます。', 'The record of the deleted note is too large.'),
      );
    const value = JSON.parse(await fs.readFile(this.trashPath(id), 'utf8'));
    const record = trashedNote
      .extend({
        text: z.string().max(textFileByteLimit),
        restored: z.boolean(),
        checkoutRootHash: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .parse(value);
    if (record.id !== id || hash(record.text) !== record.hash)
      throw Error(
        t(
          '削除したノートの保存内容が一致しません。',
          'The saved contents of the deleted note do not match.',
        ),
      );
    return record;
  }
  async trashNote(ref: NoteRef): Promise<TrashedNote> {
    return this.queue.run(async () => {
      const source = await this.existingNote(ref);
      const record = {
        ...noteRef.parse(ref),
        id: randomUUID(),
        deletedAt: new Date().toISOString(),
        text: source.doc.text,
        restored: false,
        checkoutRootHash: hash(this.get(ref.scopeId).root),
      };
      // Retain bytes first. A failure or interruption never removes the recovery copy.
      await writeLocalJson(this.trashPath(record.id), record);
      try {
        const latest = await this.existingNote(ref);
        if (latest.stat.ino !== source.stat.ino)
          throw Error(
            t('CONFLICT: ノートが置き換えられています。', 'CONFLICT: The note has been replaced.'),
          );
        await fs.unlink(source.filename);
      } catch (error) {
        // While the note itself is still there its copy is not needed, and the
        // deleted notes list only notes that are gone (#903).
        const still = await fs.lstat(source.filename).catch(() => undefined);
        if (still?.isFile() && still.ino === source.stat.ino)
          await fs.rm(this.trashPath(record.id), { force: true });
        throw folderRefused(error) ? noteNotDeleted() : error;
      }
      return trashedNote.parse(record);
    });
  }
  /**
   * The vault's deleted notes, newest first, then the records on this device that
   * cannot be read, by name: one damaged record hides no other (#904).
   */
  async trashedNotes(scopeId: string): Promise<(TrashedNote | DamagedTrashRecord)[]> {
    this.get(scopeId);
    const names = await fs.readdir(path.join(this.dataDir, 'note-trash')).catch((error) => {
      if (!isMissing(error)) throw error;
      return [];
    });
    const result: TrashedNote[] = [];
    const damaged: DamagedTrashRecord[] = [];
    for (const name of names) {
      if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
      let record;
      try {
        record = await this.trashRecord(name.slice(0, -5));
      } catch (error) {
        if (!isMissing(error)) damaged.push({ id: name.slice(0, -5), file: name, damaged: true });
        continue;
      }
      if (
        record.scopeId === scopeId &&
        record.checkoutRootHash === hash(this.get(scopeId).root) &&
        !record.restored
      )
        result.push(trashedNote.parse(record));
    }
    return [...result.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)), ...damaged];
  }
  async restoreNote(scopeId: string, trashId: string): Promise<Document & { notice?: string }> {
    return this.queue.run(async () => {
      const check = () =>
        Error(t('復元するノートを確認してください。', 'Check the note to restore.'));
      // A restored note's record is removed, so it is gone as an unknown one is.
      const record = await this.trashRecord(trashId).catch((error) => {
        throw isMissing(error) ? check() : error;
      });
      if (
        record.scopeId !== scopeId ||
        record.checkoutRootHash !== hash(this.get(scopeId).root) ||
        record.restored
      )
        throw Error(t('復元するノートを確認してください。', 'Check the note to restore.'));
      const destination = this.noteLocation(scopeId, record.path);
      const directory = path.posix.dirname(record.path);
      await whole(async (done) => {
        await this.noteDirectory(scopeId, directory === '.' ? '' : directory, true, done);
        await writeExclusive(destination, record.text);
      }).catch((error) => {
        throw namedError(error);
      });
      const doc = await this.read(scopeId, record.path);
      try {
        // The note is back in the vault; irori keeps no second copy of its text.
        await fs.rm(this.trashPath(trashId));
        return doc;
      } catch {
        return {
          ...doc,
          notice: t(
            'ノートは復元しましたが、削除済み一覧を更新できませんでした。再度の復元は不要です。',
            'The note was restored, but the list of deleted notes could not be updated. No need to restore it again.',
          ),
        };
      }
    });
  }
}

/**
 * Whether a folder irori registers for the first time keeps its OKF bundle at
 * its root (ADR 035): no `Knowledge_Base/`, and a root `index.md` whose
 * frontmatter names `okf_version`.
 */
async function bundleAtRoot(root: string) {
  try {
    if (await fs.lstat(path.join(root, defaultKnowledgeFolder)).then(Boolean, () => false))
      return false;
    const index = path.join(root, 'index.md');
    const stat = await fs.lstat(index);
    if (!stat.isFile() || stat.size > textFileByteLimit) return false;
    const block = frontmatterBlock(await fs.readFile(index, 'utf8'));
    return block !== undefined && /^okf_version[ \t]*:/m.test(block);
  } catch {
    return false;
  }
}
