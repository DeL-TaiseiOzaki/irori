import path from 'node:path';
import { t } from '../domain/i18n';
import type { DamagedRecord } from './local-json';

/** What each of irori's device records holds, and what the person can do once it was set aside. */
const records: Record<string, () => { what: string; next: string }> = {
  'device-settings.json': () => ({
    what: t('この端末の設定', "this device's settings"),
    next: t(
      '読めなかった設定は既定に戻りました。設定画面で選び直せます。',
      'The preferences that could not be read are back to their defaults; choose them again in Settings.',
    ),
  }),
  'spaces.json': () => ({
    what: t('vault の一覧', 'the list of vaults'),
    next: t(
      'vault のフォルダはそのままです。「KBフォルダを開く」で開き直すと、同じ vault として戻ります。',
      'The vaults’ folders are untouched: open each again with “Open a KB folder” and it comes back as the same vault.',
    ),
  }),
  'workspaces.json': () => ({
    what: t('ワークスペースの一覧', 'the list of workspaces'),
    next: t(
      '読めなかったワークスペースは、スタート画面で作り直してください。',
      'Make the workspaces that could not be read again on the start screen.',
    ),
  }),
  'remote-hosts.json': () => ({
    what: t('SSH ホストの一覧', 'the list of SSH hosts'),
    next: t(
      '読めなかった SSH ホストは、設定の「SSH ホスト」で追加し直してください。',
      'Add the SSH hosts that could not be read again in Settings → SSH hosts.',
    ),
  }),
  'remote-control/state.json': () => ({
    what: t('リモート操作の設定', 'the remote control settings'),
    next: t(
      '読めなかったデバイスは、設定の「リモート操作」でペアリングし直してください。',
      'Pair the devices that could not be read again in Settings → Remote control.',
    ),
  }),
  'your-ai.json': () => ({
    what: t('irori エージェントの記録', "the irori agent's record"),
    next: t(
      'このファイルを直すか別の場所へ移してから、irori を再起動してください。それまで irori エージェントは使えません。',
      'Fix this file or move it elsewhere, then restart irori. Until then the irori agent cannot be used.',
    ),
  }),
};

/** A record's file as the person sees it: its place in irori's data folder. */
export const recordName = (dataDir: string, file: string) => {
  const relative = path.relative(dataDir, file);
  return !relative || relative.startsWith('..') || path.isAbsolute(relative)
    ? path.basename(file)
    : relative.split(path.sep).join('/');
};

/**
 * A few sentences saying which of irori's records could not be read, what irori
 * did instead, where the damaged file was kept and what the person can do.
 */
export function damagedRecordText(record: DamagedRecord, dataDir: string) {
  const name = recordName(dataDir, record.file);
  const known = record.what ? { what: record.what, next: record.next ?? '' } : records[name]?.();
  const what = known?.what ?? t('irori の記録', "irori's record");
  const file = t(`${what}（${name}）`, `${what} (${name})`);
  const lines = [
    record.dropped?.length
      ? t(
          `${file}のうち ${record.dropped.join('、')} を読めなかったため、それを除いて続けます。`,
          `irori could not read ${record.dropped.join(', ')} in ${file}, and goes on without ${record.dropped.length > 1 ? 'them' : 'it'}.`,
        )
      : t(`${file}を読めません。`, `irori cannot read ${file}.`),
  ];
  if (record.backup) {
    const backup = path.basename(record.backup);
    lines.push(
      t(
        `元のファイルは ${backup} として同じフォルダに残してあります。`,
        `The original file is kept beside it as ${backup}.`,
      ),
    );
  }
  if (known?.next && (record.backup || name === 'your-ai.json')) lines.push(known.next);
  return lines.join('\n');
}
