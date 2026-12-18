import { t } from '../domain/i18n';

/**
 * Words for the file system refusals a note operation meets, in place of Node's
 * message, which is in English and holds the full path on disk.
 */
const code = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;

/** The folder would not let an entry be removed or added: read-only, or not the person's. */
export const folderRefused = (error: unknown) =>
  ['EACCES', 'EPERM', 'EROFS'].includes(code(error) ?? '');

/** A note that stayed where it was because its folder refused to let it go. */
export const noteNotMoved = () =>
  Error(
    t(
      'ノートのフォルダが読み取り専用のため、移動できませんでした。',
      'The note could not be moved because its folder is read-only.',
    ),
  );
export const noteNotDeleted = () =>
  Error(
    t(
      'ノートのフォルダが読み取り専用のため、削除できませんでした。',
      'The note could not be deleted because its folder is read-only.',
    ),
  );

/** A name, or the path it makes, longer than the file system takes. */
export const nameTooLong = () =>
  Error(
    t(
      '名前が長すぎます。UTF-8で200バイト以内にしてください。',
      'The name is too long. Keep it within 200 bytes in UTF-8.',
    ),
  );

/** `error`, or the words above when it is a name the file system found too long. */
export const namedError = (error: unknown) =>
  code(error) === 'ENAMETOOLONG' ? nameTooLong() : error;

/** The folder of a vault that is gone from where it was registered: renamed, moved or unmounted. */
export const vaultFolderMissing = (root: string) =>
  Object.assign(
    Error(
      t(`vault のフォルダが見つかりません: ${root}`, `The vault's folder cannot be found: ${root}`),
    ),
    // Callers that take a missing file as absent still do.
    { code: 'ENOENT' },
  );
