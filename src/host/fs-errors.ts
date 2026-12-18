import path from 'node:path';
import { t } from '../domain/i18n';
import { within } from '../domain/scopes';

/** irori's own temporary file beside a file it saves (`replaceChecked`). */
const temporary = /^\.irori-save-[^/\\]*\.tmp$/;
/** Calls that change a folder's entries: a refusal is the folder's. */
const folderChanges = new Set(['mkdir', 'rename', 'unlink', 'rmdir', 'rm', 'link', 'symlink']);

/**
 * A file or folder as the person finds it: its path inside the vault that holds
 * it, else its name alone. irori's temporary save file is its folder.
 */
function shownPath(filename: string, vaults: readonly { root: string }[]) {
  const vault = vaults
    .filter((item) => within(item.root, filename))
    .sort((a, b) => b.root.length - a.root.length)[0];
  if (!vault) return path.basename(filename);
  const relative = path.relative(vault.root, filename).split(path.sep).join('/');
  return relative || path.basename(vault.root);
}

/**
 * A file-system refusal (no permission, a read-only disk, a socket or device
 * where a file was expected) as a short sentence naming the file or folder
 * inside its vault and what to check. Node's own words follow a blank line,
 * without the absolute path, for the 詳細 fold. Any other error is returned as it is.
 */
export function friendlyFsError(error: unknown, vaults: readonly { root: string }[]): unknown {
  const { code, syscall, path: where } = (error ?? {}) as NodeJS.ErrnoException;
  if (!code || !where || !['EACCES', 'EPERM', 'EROFS', 'ENXIO'].includes(code)) return error;
  const ownTemporary = temporary.test(path.basename(where));
  const folder = ownTemporary || (syscall !== undefined && folderChanges.has(syscall));
  const target = ownTemporary || syscall === 'mkdir' ? path.dirname(where) : where;
  const shown = shownPath(target, vaults);
  let sentence: string;
  if (code === 'ENXIO')
    sentence = t(
      `通常のファイルではないため開けません: ${shown}`,
      `This is not an ordinary file, so it cannot be opened: ${shown}`,
    );
  else if (code === 'EROFS')
    sentence = t(
      `読み取り専用の場所なので書き込めません: ${shown}`,
      `This place is read-only, so nothing can be written: ${shown}`,
    );
  else if (syscall === 'scandir' || syscall === 'opendir')
    sentence = t(
      `このフォルダの中を見る権限がありません: ${shown}`,
      `irori is not allowed to look inside this folder: ${shown}`,
    );
  else if (ownTemporary || syscall === 'mkdir')
    sentence = t(
      `このフォルダには書き込めません: ${shown}`,
      `irori cannot write to this folder: ${shown}`,
    );
  else if (folder)
    sentence = t(
      `権限がないため、変更できません: ${shown}`,
      `irori is not allowed to change this: ${shown}`,
    );
  else
    sentence = t(
      `このファイルを開く権限がありません: ${shown}`,
      `irori is not allowed to open this file: ${shown}`,
    );
  const advice =
    code === 'ENXIO'
      ? ''
      : t(
          'フォルダのアクセス権や、同期ツールがファイルを使っていないかを確認してください。',
          'Check the folder’s permissions, and whether a sync tool is holding the file.',
        );
  const technical = `${code}${syscall ? ` (${syscall})` : ''}`;
  const ending = advice ? t(`。${advice}`, `. ${advice}`) : t('。', '.');
  return Error(`${sentence}${ending}\n\n${technical}`, {
    cause: error,
  });
}
