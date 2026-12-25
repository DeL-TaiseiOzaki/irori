// Writes src/app/emoji-data.json: every emoji a page's icon and a note's `:` offer, with its
// Japanese and English names and the words it is found by, from emojibase-data (MIT), whose
// names are Unicode CLDR's. The package is not a dependency: unpack its tarball anywhere and
// run `tsx scripts/emoji-data.ts <folder of the unpacked package>` to move to a newer one.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface Entry {
  hexcode: string;
  unicode: string;
  label: string;
  tags?: string[];
  group?: number;
  order?: number;
}

const from = process.argv[2];
if (!from) throw Error('Give the folder of an unpacked emojibase-data package');
const read = async <T>(file: string) =>
  JSON.parse(await readFile(path.join(from, file), 'utf8')) as T;

const [ja, en, shortcodes, groups] = await Promise.all([
  read<Entry[]>('ja/compact.json'),
  read<Entry[]>('en/compact.json'),
  read<Record<string, string | string[]>>('en/shortcodes/github.json'),
  read<{ groups: { key: string; order: number }[] }>('en/messages.json'),
]);
/**
 * Words people look for at work that CLDR's Japanese names and words do not have. A word
 * goes with the few emoji a page or a line about it would carry.
 */
const everyday: Record<string, string> = {
  '📅': '会議 ミーティング 打ち合わせ 打合せ 定例 締め切り 締切 〆切 期限 計画 休み',
  '📆': '締め切り 締切 期限',
  '👥': '会議 ミーティング 打ち合わせ 打合せ 定例 チーム 担当 顧客 面接',
  '🤝': '会議 打ち合わせ 打合せ 顧客 お客様 商談 採用 依頼 協力',
  '💬': '会議 ミーティング 相談 連絡 面談',
  '📝': '議事録 日報 週報 日記 まとめ 記録 課題',
  '📋': '議事録 確認 課題 報告 タスク やること 一覧',
  '🗒️': '議事録 日報 記録',
  '📔': '日記 記録',
  '📄': '資料 論文 契約 報告書 レポート',
  '📑': '資料 論文 参考',
  '📚': '資料 参考 授業 調査',
  '📊': '資料 報告 レポート 発表 分析 比較 予算 進捗 プレゼン',
  '📈': '進捗 分析 売上 成長',
  '📉': '分析',
  '🎤': '発表 講演 セミナー プレゼン',
  '🧑‍🏫': '授業 講演 セミナー 発表 研修',
  '✅': '完了 済み 確認 承認 決定 タスク やること',
  '☑️': '完了 済み 確認 タスク やること',
  '🏁': '完了',
  '🎯': '目標 目的 結論',
  '📌': '重要 課題 決定',
  '❗': '重要',
  '⭐': '重要',
  '⚖️': '比較 決定',
  '🔍': '確認 調査 分析 検討',
  '🔎': '調査 検討',
  '🔬': '調査',
  '📢': 'お知らせ 連絡 周知 公開 リリース',
  '📣': 'お知らせ 連絡 周知',
  '🔔': 'お知らせ 通知 リマインダー',
  '📧': '連絡',
  '📞': '連絡',
  '🗺️': '計画',
  '📐': '設計',
  '🏗️': '設計 構築 作業中',
  '🚧': '作業中 対応中',
  '⏸️': '保留 休憩',
  '⏳': '保留 待ち 期限 作業中',
  '⏰': '締め切り 締切 〆切 期限 遅れ リマインダー',
  '🧳': '出張',
  '✈️': '出張',
  '🚄': '出張',
  '🏖️': '休暇 休み',
  '🌴': '休暇 休み',
  '☕': '休憩',
  '✍️': '契約 署名',
  '💰': '予算 費用',
  '💴': '予算 費用 経費',
  '💡': 'アイデア 提案 ひらめき',
  '💼': '仕事 業務 出張',
  '🙏': '依頼 お願い',
  '⚙️': '設定',
  '🔧': '設定 修正',
  '🛠️': '設定 開発 修正',
  '🐛': 'バグ 不具合',
  '🚀': 'リリース 公開 開始',
  '🔄': '振り返り 更新',
  '🪞': '振り返り',
  '❓': '質問 疑問',
  '💭': '振り返り',
};
const unused = new Set(Object.keys(everyday));
const wordsAtWork = (emoji: string) => {
  unused.delete(emoji);
  return everyday[emoji]?.split(' ') ?? [];
};
const english = new Map(en.map((entry) => [entry.hexcode, entry]));
const data = groups.groups
  // Skin tones and hair are parts of other emoji.
  .filter((group) => group.key !== 'component')
  .map((group) => ({
    group: group.key,
    emoji: ja
      .filter((entry) => entry.group === group.order)
      .sort((a, b) => a.order! - b.order!)
      .map((entry) => {
        const other = english.get(entry.hexcode);
        const names = [entry.label, other?.label ?? ''];
        const words = [
          ...(entry.tags ?? []),
          ...(other?.tags ?? []),
          ...[shortcodes[entry.hexcode] ?? []].flat(),
          ...wordsAtWork(entry.unicode),
        ].filter((word) => !names.includes(word));
        return [entry.unicode, ...names, [...new Set(words)].join(' ')];
      }),
  }));

if (unused.size) throw Error(`Not an emoji of this version: ${[...unused].join(' ')}`);

const output = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../src/app/emoji-data.json',
);
// One emoji to a line, so that a newer Unicode shows as the lines it adds.
await writeFile(
  output,
  `[${data
    .map(
      ({ group, emoji }) =>
        `\n{"group":${JSON.stringify(group)},"emoji":[\n${emoji.map((entry) => JSON.stringify(entry)).join(',\n')}\n]}`,
    )
    .join(',')}\n]\n`,
);
