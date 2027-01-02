import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matches, parts, type PartId } from '../src/app/settings-search';
import { currentLanguage, languages, setLanguage } from '../src/domain/i18n';

/** The parts a search lists, the one it opens first. */
const found = (query: string, now: Partial<Record<PartId, string>> = {}) =>
  matches(parts, (id) => ({ text: now[id] ?? '' }), query).map((part) => part.id);

test('a search opens the part of the settings that holds the control, by its name in either language or another word for it', (t) => {
  const language = currentLanguage();
  t.after(() => setLanguage(language));
  const words: Partial<Record<PartId, string[]>> = {
    notes: [
      '文字の大きさ',
      '左右の余白',
      'コード支援',
      'Fold properties',
      'Side margins',
      '日次ノート',
      '日次ノートの保存パターン',
      'Default folder for new notes',
    ],
    files: ['隠しファイルを表示', 'Show hidden files', '.env', '.gitignore'],
    terminal: ['既定のローカルシェル', 'Default local shell'],
    layout: ['パネル幅', 'Reset layout'],
    account: ['Git の作成者', '環境を復元', 'Restore environment'],
    'irori-agent': ['irori agent の Schema フォルダ', 'irori agent Schema folder'],
    agents: ['新しい会話のアクセス', 'Antigravity', 'Access for new vault agent conversations'],
    // The name itself goes before the settings that mention it, which are listed above it.
    'vault-agent': ['vault agent'],
    sandbox: [
      '最後に使ってから消すまでの日数',
      'サンドボックス',
      '作業ログ',
      'Days kept after last use',
    ],
    updates: ['更新を確認', 'Check for updates automatically'],
    window: [
      'アクセス',
      'モデルと思考量',
      'スキル',
      '人が書いた行を伝える',
      '列を追加',
      'irori mode のセッション一覧',
      'ブランチ',
      'バージョン',
      'Access',
      'Model and effort',
      'thinking level',
      '人の行を伝える',
      'Skill',
      'Share human-written lines',
      'Add a column',
      'Sessions in irori mode',
      'Branch',
      'Version',
    ],
  };
  for (const shown of languages) {
    setLanguage(shown);
    for (const [part, queries] of Object.entries(words))
      for (const query of queries) assert.equal(found(query)[0], part, `${query} (${shown})`);
    // The agent's Schema is separate from a vault's work folder (ADR 097).
    assert(!found('作業フォルダ').includes('irori-agent'), shown);
  }
  // However it is typed: the letters' width, their case and the spaces between them.
  assert.equal(found('ＳＩＤＥ　ｍａｒｇｉｎｓ')[0], 'notes');
  // What a part is set to finds it too; nothing typed lists every part, and no word none.
  assert.deepEqual(found('4 / 8', { window: '4 / 8' }), ['window']);
  assert.deepEqual(
    found(' '),
    parts.map((part) => part.id),
  );
  assert.deepEqual(found('zzzz-nothing'), []);
});
