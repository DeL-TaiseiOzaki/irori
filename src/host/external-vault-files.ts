import { stat } from 'node:fs/promises';
import {
  externalFilePath,
  externalFileTextLimit,
  type ExternalDocument,
  type ExternalFileListInput,
  type ExternalFileListing,
  type ExternalFileReadInput,
  type ExternalFileSearch,
  type ExternalFileSearchInput,
  type ExternalFileWriteInput,
  type ExternalVaultDetails,
} from '../domain/external-access';
import { hasLayer, knowledgeFolder, shownFolder, vaultLayers } from '../domain/layers';
import { unsavedDraft } from '../domain/note-drafts';
import { classify, inContentsFolder, ownLayer } from '../domain/scopes';
import type { Document } from '../domain/types';
import { binaryFilePattern, viewerKind } from '../domain/viewers';
import { ExternalAccessError } from './external-access';
import { FileService, reachedAsWritten } from './files';
import type { SearchService } from './search';

export interface ExternalVaultFileHost {
  vaults(): ExternalVaultDetails[];
  list(input: ExternalFileListInput): Promise<ExternalFileListing>;
  read(input: ExternalFileReadInput): Promise<ExternalDocument>;
  search(input: ExternalFileSearchInput): Promise<ExternalFileSearch>;
  write(input: ExternalFileWriteInput, authorize: () => Promise<void>): Promise<ExternalDocument>;
}

function fail(code: string, status: number, message: string): never {
  throw new ExternalAccessError(code, status, message);
}

/** Saved, visible vault files; all locations remain behind the desktop file service. */
export function externalVaultFiles(options: {
  files: FileService;
  search: SearchService;
  change?<T>(scopeId: string, operation: () => Promise<T>): Promise<T>;
}): ExternalVaultFileHost {
  const { files, search } = options;
  const space = (scopeId: string) => {
    const result = files.get(scopeId);
    if (result.host) fail('FORBIDDEN', 403, 'Only vaults on this device are available.');
    return result;
  };
  const checkedPath = async (scopeId: string, relative: string) => {
    const vault = space(scopeId);
    if (!externalFilePath.safeParse(relative).success)
      fail('INVALID_REQUEST', 400, 'Choose a visible relative vault path.');
    const actual = await files.resolve(scopeId, relative, true);
    // Verified connection roots may be links. CloudService validates those roots
    // and refuses aliases below them; ordinary vault paths must have no aliases.
    if (!inContentsFolder(vault, relative) && !reachedAsWritten(vault.root, actual, relative))
      fail('FORBIDDEN', 403, 'File aliases are not available to external tools.');
    return actual;
  };
  const document = (doc: Document): ExternalDocument => {
    if (doc.viewer) fail('UNSUPPORTED_FILE', 415, 'This operation supports UTF-8 text files only.');
    if (Buffer.byteLength(doc.text, 'utf8') > externalFileTextLimit)
      fail('FILE_TOO_LARGE', 413, 'External text files are limited to 128 KiB.');
    const layer = classify(space(doc.scopeId), doc.path);
    return {
      scopeId: doc.scopeId,
      path: doc.path,
      text: doc.text,
      hash: doc.hash,
      layer,
      readOnly: layer !== 'Knowledge_Base' || !/\.md$/i.test(doc.path),
      hasDraft: !!unsavedDraft(doc.draft, doc.text),
    };
  };
  const safe = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof ExternalAccessError) throw error;
      const code = (error as NodeJS.ErrnoException).code;
      const message = error instanceof Error ? error.message : '';
      if (code === 'ENOENT') fail('NOT_FOUND', 404, 'No such available vault file.');
      if (code === 'EEXIST' || message.startsWith('CONFLICT:'))
        fail(
          'CONFLICT',
          409,
          'The file already exists or its saved version changed. Read it again before writing.',
        );
      if (/DRAFT_CONFLICT:|unsaved draft|未保存の下書き/.test(message))
        fail(
          'DRAFT_CONFLICT',
          409,
          'The person has an unsaved draft in irori. Ask them to save or discard it first.',
        );
      if (code === 'ERR_ENCODING_INVALID_ENCODED_DATA' || /Binary files/.test(message))
        fail('UNSUPPORTED_FILE', 415, 'This operation supports UTF-8 text files only.');
      fail(
        'FILE_UNAVAILABLE',
        403,
        'The file is unavailable under this vault’s file and connection rules.',
      );
    }
  };
  return {
    vaults: () =>
      files
        .list()
        .filter((item) => !item.host)
        .map((item) => ({
          scopeId: item.scopeId,
          name: item.name,
          layers: vaultLayers(item),
          ...(hasLayer(item, 'Knowledge_Base')
            ? { knowledgeRoot: shownFolder(knowledgeFolder(item)) }
            : {}),
          contentRoots: hasLayer(item, 'contents')
            ? [...(ownLayer(item) === 'contents' ? ['.'] : []), ...item.contents]
            : [],
        })),
    list: (input) =>
      safe(async () => {
        const vault = space(input.scopeId);
        // A Contents collection is a logical list of verified connections, rather
        // than a mounted folder itself. FileService owns that special listing.
        const filename = !vault.contents.includes(input.path)
          ? await checkedPath(input.scopeId, input.path)
          : undefined;
        const entries = (await files.entries(input.scopeId, input.path, false)).filter(
          (entry) => externalFilePath.safeParse(entry.path).success,
        );
        if (filename !== undefined && (await checkedPath(input.scopeId, input.path)) !== filename)
          fail('CONFLICT', 409, 'The directory location changed while listing.');
        const end = input.offset + input.limit;
        return {
          scopeId: input.scopeId,
          path: input.path,
          entries: entries.slice(input.offset, end).map((entry) => ({
            ...entry,
            ...(entry.blocked
              ? { blocked: 'Unavailable under this vault’s connection rules.' }
              : {}),
            writable:
              !entry.directory &&
              !entry.blocked &&
              entry.layer === 'Knowledge_Base' &&
              /\.md$/i.test(entry.path),
          })),
          ...(end < entries.length ? { nextOffset: end } : {}),
        };
      }),
    read: (input) =>
      safe(async () => {
        if (viewerKind(input.path) || binaryFilePattern.test(input.path))
          fail('UNSUPPORTED_FILE', 415, 'This operation supports UTF-8 text files only.');
        const filename = await checkedPath(input.scopeId, input.path);
        const info = await stat(filename);
        if (!info.isFile()) fail('UNSUPPORTED_FILE', 415, 'Choose an ordinary UTF-8 text file.');
        if (info.size > externalFileTextLimit)
          fail('FILE_TOO_LARGE', 413, 'External text files are limited to 128 KiB.');
        const doc = await files.read(input.scopeId, input.path);
        // Revalidate after reading so changing an alias cannot yield a reply.
        if ((await checkedPath(input.scopeId, input.path)) !== filename)
          fail('CONFLICT', 409, 'The file location changed while reading.');
        return document(doc);
      }),
    search: (input) =>
      safe(async () => {
        const vault = space(input.scopeId);
        if (!hasLayer(vault, 'Knowledge_Base'))
          return {
            scopeId: input.scopeId,
            query: input.query,
            layer: 'Knowledge_Base',
            hits: [],
            scannedFiles: 0,
            skippedFiles: 0,
            incomplete: false,
          };
        // The rows are the window's; a connected program is given the lines.
        const { files: _, ...result } = await search.searchDetached(input.scopeId, input.query);
        const visible = result.hits.filter((hit) => externalFilePath.safeParse(hit.path).success);
        return {
          ...result,
          layer: 'Knowledge_Base',
          hits: visible.slice(0, input.limit),
          names: result.names?.filter((name) => externalFilePath.safeParse(name).success),
          skipped: result.skipped?.filter((file) => externalFilePath.safeParse(file.path).success),
          incomplete:
            result.incomplete ||
            !!result.hitsTruncated ||
            visible.length !== result.hits.length ||
            visible.length > input.limit,
        };
      }),
    write: (input, authorize) =>
      safe(async () => {
        const vault = space(input.scopeId);
        if (
          !hasLayer(vault, 'Knowledge_Base') ||
          classify(vault, input.path) !== 'Knowledge_Base' ||
          !/\.md$/i.test(input.path)
        )
          fail('FORBIDDEN', 403, 'External writes support Markdown files in Knowledge only.');
        if (Buffer.byteLength(input.text, 'utf8') > externalFileTextLimit)
          fail('FILE_TOO_LARGE', 413, 'External text files are limited to 128 KiB.');
        const operation = () =>
          files.writeExternalNote(
            input.scopeId,
            input.path,
            input.text,
            input.expectedHash,
            authorize,
          );
        const doc = options.change
          ? await options.change(input.scopeId, operation)
          : await operation();
        return document(doc);
      }),
  };
}
