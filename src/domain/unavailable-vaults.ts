import { t } from './i18n';
import type { UnavailableVault } from './types';

/** Why a vault's folder could not be opened, with the folder irori looked in. */
export function unavailableText(problem: UnavailableVault['problem'], root: string) {
  switch (problem) {
    case 'folder':
      return t(`フォルダが見つかりません: ${root}`, `The folder was not found: ${root}`);
    case 'declaration':
      return t(
        `vault の宣言ファイル（.irori/scope.json）がありません: ${root}`,
        `The vault's declaration file (.irori/scope.json) is missing: ${root}`,
      );
    case 'unreadable':
      return t(
        `vault の宣言ファイル（.irori/scope.json）を読めません: ${root}`,
        `The vault's declaration file (.irori/scope.json) cannot be read: ${root}`,
      );
    case 'identity':
      return t(
        `このフォルダには別の vault があります: ${root}`,
        `This folder now holds another vault: ${root}`,
      );
    case 'access':
      return t(
        `フォルダを開く権限がありません: ${root}`,
        `irori is not allowed to open the folder: ${root}`,
      );
    case 'overlap':
      return t(
        `ほかの vault と重なっています: ${root}`,
        `The folder overlaps another vault: ${root}`,
      );
    default:
      return t(`フォルダを開けません: ${root}`, `The folder cannot be opened: ${root}`);
  }
}
