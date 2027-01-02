import { _electron as electron } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { chooseJapanese } from '../tests/fixtures/japanese-interface';
import { expect, firstWindow, quit } from '../tests/fixtures/smoke';

// A disposable knowledge base shaped like irori-templete's: a property
// declaration in the schema layer, pages with frontmatter, a page without
// frontmatter and one whose frontmatter does not parse. No provider or model
// process is started.
const base = await mkdtemp(path.join(tmpdir(), 'irori properties UI '));
const root = path.join(base, 'Knowledge');
await mkdir(path.join(root, '.property'), { recursive: true });
execFileSync('git', ['init', '--quiet', root]);
execFileSync('git', ['-C', root, 'config', 'user.email', 'properties.person@example.com']);
await writeFile(
  path.join(root, '.property', 'property.json'),
  JSON.stringify({
    schemaVersion: 1,
    properties: {
      type: { kind: 'type' },
      title: { kind: 'text' },
      description: { kind: 'text' },
      generated: { kind: 'actor-time', auto: 'last-change' },
      status: { kind: 'select', options: ['draft', 'stable', 'deprecated'] },
      resource: { kind: 'link' },
      sources: { kind: 'sources' },
      stale_after: { kind: 'datetime' },
      tags: { kind: 'multi-select' },
      sensitivity: { kind: 'select', options: ['internal', 'confidential', 'restricted'] },
      relations: { kind: 'relations' },
    },
    required: ['type', 'title', 'description', 'generated'],
    types: {
      artifact: { heading: '# Artifacts', required: ['resource', 'sources'] },
      concept: { heading: '# Concepts', required: ['sources'] },
      project: { heading: '# Projects', required: [] },
    },
    // The ontology (ADR 060): what a page may state, from which type, to which.
    relations: {
      about: { description: 'The project this page is about.', from: 'any', to: ['project'] },
      part_of: { description: 'A project inside another.', from: ['project'], to: ['project'] },
      same_as: { description: 'The same project elsewhere.', from: ['project'], to: 'url' },
    },
    avoid: [{ name: 'depends_on', use: 'about' }],
  }),
);
const proposalHead = `---
type: artifact                       # required
title: Proposal for customer A, v2   # required
description: What we sent to customer A.
generated: { by: human:someone, at: 2026-09-17T10:00:00Z }   # who last changed it
status: stable                       # draft | stable | deprecated
sources:
  - { id: rfp, resource: contents/drive/source/rfp.pdf, title: Customer A RFP }
tags: [pricing]
x-team: keep me
---
`;
const proposalBody = '\n# 提案書\n\n本文はそのまま残ります。\n';
await writeFile(path.join(root, 'proposal.md'), proposalHead + proposalBody);
const sourcePage = '---\r\ntitle: Source test\r\n---\r\n\r\nFirst draft\r\n';
await writeFile(path.join(root, 'source-test.md'), sourcePage);
await writeFile(path.join(root, 'bare.md'), '# 素のページ\n');
// Two pages inside the knowledge folder: a relation is picked among the pages of the bundle.
await mkdir(path.join(root, 'Knowledge_Base', 'wiki'), { recursive: true });
await writeFile(
  path.join(root, 'Knowledge_Base', 'wiki', 'alpha.md'),
  '---\ntype: project\ntitle: アルファ計画\ndescription: The first project.\n---\n\n# アルファ\n',
);
await writeFile(
  path.join(root, 'Knowledge_Base', 'wiki', 'claim.md'),
  '---\ntype: concept\ntitle: Claim\ndescription: One claim.\ngenerated: { by: codex/0.154.0, at: 2025-03-04T10:00:00+09:00 }\nsources:\n  - { id: s, resource: https://example.com/s }\n---\n\n# Claim\n',
);
await writeFile(path.join(root, 'broken.md'), '---\ntitle: [unclosed\n---\n# 壊れた frontmatter\n');

// A second knowledge base with no declaration: its rows follow the values, except a
// key irori knows to hold a list.
const plainRoot = path.join(base, 'Plain');
await mkdir(plainRoot, { recursive: true });
const longKey = 'customer_contract_renewal_notice_deadline_internal';
await writeFile(
  path.join(plainRoot, 'plain.md'),
  `---\ntitle: Plain\n${longKey}: soon\n---\n\n# 宣言のないページ\n`,
);

const files = new FileService(path.join(base, 'device'));
await files.init();
await files.register(root, 'プロパティのKB', 'personal');
await files.register(plainRoot, '宣言のないKB', 'personal');
await chooseJapanese(files.dataDir);
const env = { ...process.env, IRORI_DATA_DIR: files.dataDir } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  args: [...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), '.'],
  env,
});
const errors: string[] = [];
const onDisk = (name: string) => readFile(path.join(root, name), 'utf8');
try {
  const page = await firstWindow(app);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.getByRole('checkbox', { name: /プロパティのKB/ }).check();
  await page.getByRole('checkbox', { name: /宣言のないKB/ }).check();
  await page.getByLabel('ワークスペース名').fill('Properties workspace');
  await page.getByRole('button', { name: 'ワークスペースを作成', exact: true }).click();

  // The page opens with its properties above the body, not a YAML block.
  await page.getByRole('button', { name: 'proposal', exact: true }).click();
  const properties = page.getByRole('region', { name: 'プロパティ', exact: true });
  const editYaml = async () => {
    await page.getByRole('button', { name: 'その他', exact: true }).click();
    await page.getByRole('menuitem', { name: 'YAML で編集' }).click();
  };
  const editor = page.locator('.ProseMirror');
  await expect(editor).toContainText('本文はそのまま残ります。');
  await expect(editor).not.toContainText('x-team');
  await expect(properties.getByLabel('タイトル')).toHaveValue('Proposal for customer A, v2');
  await expect(properties.getByLabel('説明')).toHaveValue('What we sent to customer A.');
  await expect(properties.getByLabel('種類', { exact: true })).toHaveValue('artifact');
  await expect(properties.getByLabel('状態', { exact: true })).toHaveValue('stable');
  await expect(properties.locator('.properties-chip')).toHaveText(['pricing×']);
  await expect(properties.getByText('x-team')).toBeVisible();
  // The focus ring stays visible on text fields and drop-downs alike (#725).
  for (const name of ['タイトル', '状態']) {
    const field = properties.getByLabel(name, { exact: true });
    await field.focus();
    await expect(field).toHaveCSS('outline-width', '2px');
  }
  // The type requires a file the page does not name yet.
  await expect(properties.locator('.properties-row[data-missing]')).toContainText('ファイル');

  // Follow an external change into source. Only the subsequent human edit stamps it (#545).
  await page.getByRole('button', { name: 'source-test', exact: true }).click();
  await expect(editor).toContainText('First draft');
  await writeFile(path.join(root, 'source-test.md'), sourcePage.replace('First', 'Second'));
  const more = page.getByRole('button', { name: 'その他', exact: true });
  await more.click();
  await page.getByRole('menuitem', { name: '再読み込み', exact: true }).click();
  await expect(editor).toContainText('Second draft');
  await more.click();
  await page.getByRole('menuitemcheckbox', { name: '開いてからの変更' }).click();
  await page.keyboard.press('Escape');
  const review = page.getByRole('region', { name: '開いてからの変更', exact: true });
  await review.getByRole('button', { name: 'ソースの 5 行目へ' }).click();
  const source = page.locator('.document-editor.source .cm-content');
  await expect(source).toBeFocused();
  expect(await onDisk('source-test.md')).toBe(sourcePage.replace('First', 'Second'));
  await page.keyboard.press('End');
  await page.keyboard.insertText(' reviewed');
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(() => onDisk('source-test.md'))
    .toMatch(
      /^---\r\ntitle: Source test\r\ngenerated: \{ by: human:properties\.person, at: [^}]+ \}\r\n---\r\n\r\nSecond draft reviewed\r\n$/,
    );
  await expect(source).toContainText('human:properties.person');
  await page.keyboard.insertText('!');
  await expect(source).toContainText('Second draft reviewed!');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(source).not.toContainText('reviewed!');
  await expect(source).toContainText('human:properties.person');
  await more.click();
  await page.getByRole('menuitemcheckbox', { name: '開いてからの変更' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'proposal', exact: true }).click();
  await expect(editor).toContainText('本文はそのまま残ります。');

  // Smaller side margins widen the page; the properties stay aligned with the body.
  const pageEdges = () =>
    page.evaluate(() => {
      // Where each one's content starts: its box plus its own left padding.
      const [text, properties] = ['.ProseMirror', '.page-properties'].map((selector) => {
        const element = document.querySelector(selector)!;
        return (
          element.getBoundingClientRect().left + parseFloat(getComputedStyle(element).paddingLeft)
        );
      });
      return {
        stage: document.querySelector('.document-scroll')!.clientWidth,
        width: document.querySelector('.document-editor')!.getBoundingClientRect().width,
        text,
        properties,
      };
    });
  const openNoteSettings = async () => {
    await page.getByRole('button', { name: /^設定（/ }).click();
    await page
      .getByRole('navigation', { name: '設定の項目' })
      .getByRole('button', { name: 'ノートの表示', exact: true })
      .click();
  };
  const chooseMargins = async (name: string) => {
    await openNoteSettings();
    await page.getByRole('group', { name: '左右の余白' }).getByRole('radio', { name }).check();
    await page.keyboard.press('Escape');
  };
  // A side margin shows where the page is wider than its text: the agents' column gives way.
  await page.getByRole('button', { name: 'エージェント', exact: true }).click();
  const standard = await pageEdges();
  expect(standard.width).toBeLessThanOrEqual(696);
  await chooseMargins('最小');
  await expect(async () => {
    const minimal = await pageEdges();
    expect(minimal.width).toBeCloseTo(minimal.stage, 0);
    expect(minimal.text).toBeLessThan(standard.text);
    expect(minimal.properties - minimal.text).toBeCloseTo(standard.properties - standard.text, 0);
  }).toPass({ timeout: 10000 });
  await chooseMargins('標準');
  await expect.poll(async () => (await pageEdges()).width).toBeCloseTo(standard.width, 0);

  // A select and a tag are written to the note, and the save names the person.
  await properties.getByLabel('状態', { exact: true }).selectOption('draft');
  const tagInput = properties.locator('.properties-chips input');
  await tagInput.fill('q3');
  await tagInput.press('Enter');
  await expect.poll(() => onDisk('proposal.md')).toContain('tags: [pricing, q3]');
  const saved = await onDisk('proposal.md');
  expect(saved).toContain('status: draft ');
  expect(saved).toContain('generated: { by: human:properties.person, ');
  // The stamp reads as the person's name and a short time; the value as written is its title.
  const stamp = properties.getByText(/^properties\.person · /);
  await expect(stamp).toHaveText(/^properties\.person · \d{1,2}\/\d{1,2} \d\d:\d\d$/);
  await expect(stamp).toHaveAttribute('title', /^human:properties\.person · \d{4}-\d\d-\d\dT/);

  // The raw view is the same YAML, and an edit there is kept as typed. The page's menu
  // opens it, with the keyboard in it.
  await editYaml();
  const raw = properties.getByLabel('frontmatter（YAML）');
  await expect(raw).toBeFocused();
  await expect(raw).toHaveValue(/status: draft/);
  await raw.press('ControlOrMeta+End');
  await expect(raw).toHaveCSS('outline-width', '2px');
  await raw.pressSequentially('\nsensitivity: internal');
  await expect.poll(() => onDisk('proposal.md')).toContain('sensitivity: internal\n---\n');
  // A save meanwhile, which stamps the page, leaves the cursor where the person writes. The
  // stamp is given another name first, so that the save's own is seen to arrive above the cursor.
  await raw.evaluate((field: HTMLTextAreaElement) => {
    const at = field.value.indexOf('keep me') + 'keep me'.length;
    field.setSelectionRange(at, at);
    const name = 'human:properties.person';
    const from = field.value.indexOf(name);
    field.setRangeText('human:someone', from, from + name.length, 'preserve');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(raw).toHaveValue(/by: human:properties\.person/);
  await raw.pressSequentially(' too');
  await expect.poll(() => onDisk('proposal.md')).toContain('x-team: keep me too');
  await properties.getByRole('button', { name: 'プロパティで編集' }).click();
  await expect(properties.getByLabel('公開範囲', { exact: true })).toHaveValue('internal');

  // A relation is picked, not typed (ADR 015 stage 2): the names a page of this type may
  // state, and the pages of the types that name points at.
  const claim = 'Knowledge_Base/wiki/claim.md';
  // The knowledge folder is open already; its `wiki` folder is not.
  await page.getByRole('button', { name: 'wiki', exact: true }).click();
  await page.getByRole('button', { name: 'claim', exact: true }).click();
  await expect(properties.getByLabel('タイトル')).toHaveValue('Claim');
  // An agent's stamp reads by its name after the agent mark, an earlier year's time with the year.
  const agentStamp = properties.getByText(/^Codex · /);
  await expect(agentStamp).toHaveText(/^Codex · 2025\/3\/\d{1,2} \d\d:\d\d$/);
  await expect(agentStamp.locator('svg')).toHaveCount(1);
  await expect(agentStamp).toHaveAttribute('title', 'codex/0.154.0 · 2025-03-04T10:00:00+09:00');
  await properties.getByLabel('プロパティを追加').selectOption({ label: '関係' });
  await properties.getByRole('button', { name: '＋ 関係を追加' }).click();
  const relation = properties.locator('.properties-relation');
  // A concept may say what it is about; only a project may be part of one or the same as one.
  await expect(relation.getByLabel('関係', { exact: true }).locator('option')).toHaveText([
    'about',
  ]);
  const target = relation.getByLabel('関係の相手');
  await target.focus();
  // `about` points at projects: the one project is offered, the concept itself is not.
  await expect(relation.locator('datalist option')).toHaveCount(1);
  await expect(relation.locator('datalist option')).toHaveAttribute('value', 'alpha.md');
  await expect(relation.locator('datalist option')).toHaveAttribute(
    'label',
    'アルファ計画 · project',
  );
  await target.fill('alpha.md');
  await expect
    .poll(() => onDisk(claim))
    .toContain('relations: [{ rel: about, target: alpha.md }]\n');
  // A name the declaration lacks stays as written and is marked, never dropped.
  await editYaml();
  await raw.fill((await raw.inputValue()).replace('rel: about', 'rel: depends_on'));
  await properties.getByRole('button', { name: 'プロパティで編集' }).click();
  await expect(relation.getByLabel('関係', { exact: true })).toHaveValue('depends_on');
  await expect(relation.getByLabel('関係', { exact: true }).locator('option').first()).toHaveText(
    'depends_on（宣言にない値）',
  );
  await relation.getByLabel('関係', { exact: true }).selectOption('about');
  await expect
    .poll(() => onDisk(claim))
    .toContain('relations: [{ rel: about, target: alpha.md }]\n');
  // Another type brings the keys it requires, empty, and takes away none of the page's: those
  // of the type before, and one both types have with its value.
  const type = properties.getByLabel('種類', { exact: true });
  const unstamped = async () => (await onDisk(claim)).replace(/^(generated: ).*$/m, '$1');
  const concept = await unstamped();
  const artifact = concept
    .replace('type: concept', 'type: artifact')
    .replace('\n---\n\n# Claim', '\nresource: ""\n---\n\n# Claim');
  await type.selectOption('artifact');
  await expect.poll(unstamped).toBe(artifact);
  await type.selectOption('project');
  await expect.poll(unstamped).toBe(artifact.replace('type: artifact', 'type: project'));
  await page.getByRole('button', { name: 'proposal', exact: true }).click();
  await expect(properties.getByLabel('タイトル')).toHaveValue('Proposal for customer A, v2');

  // Folded, the title and description stay and the rows give way to their count. The setting
  // and the button over the rows are one switch.
  const fold = properties.locator('.properties-fold');
  const folded = page.getByRole('switch', { name: 'プロパティを折りたたむ' });
  await openNoteSettings();
  await folded.check();
  await page.keyboard.press('Escape');
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(properties.locator('.properties-rows')).toHaveCount(0);
  await expect(properties.getByLabel('タイトル')).toHaveValue('Proposal for customer A, v2');
  await expect(properties.getByLabel('説明')).toHaveValue('What we sent to customer A.');
  await expect(properties.locator('.properties-count')).toHaveText(/^\d+$/);
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await openNoteSettings();
  await expect(folded).not.toBeChecked();
  await page.keyboard.press('Escape');
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');

  // A page without frontmatter offers to start one with the declared keys.
  await page.getByRole('button', { name: 'bare', exact: true }).click();
  await expect(editor).toContainText('素のページ');
  await properties.getByRole('button', { name: 'プロパティを追加' }).click();
  await expect(properties.getByLabel('タイトル')).toHaveValue('bare');
  // The fold holds on the next page too.
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(properties.locator('.properties-rows')).toHaveCount(0);
  await expect
    .poll(() => onDisk('bare.md'))
    .toMatch(
      /^---\ntype: ""\ntitle: bare\ndescription: ""\ngenerated: \{ by: human:properties\.person, at: [^}]+ \}\n---\n# 素のページ\n$/,
    );

  // Frontmatter that does not parse opens as YAML with the reason.
  await page.getByRole('button', { name: 'broken', exact: true }).click();
  await expect(editor).toContainText('壊れた frontmatter');
  await expect(properties.getByRole('alert')).toContainText('frontmatter を読めません');
  await expect(properties.getByLabel('frontmatter（YAML）')).toHaveValue('title: [unclosed');
  await expect(fold).toHaveAttribute('aria-expanded', 'true');

  // A new page starts from a type (ADR 015 D6): its frontmatter is there before the first word.
  await page.getByRole('button', { name: / に新規作成$/ }).click();
  await page.getByRole('menuitem', { name: '新しいノート', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'ノートを作成', exact: true });
  await create.getByLabel('ノート名').fill('案件 B');
  const folder = await create.getByLabel('保存先フォルダー').inputValue();
  await expect(create.getByLabel('種類', { exact: true }).locator('option')).toHaveText([
    'artifact',
    'concept',
    'project',
    '種類なし',
  ]);
  await create.getByLabel('種類', { exact: true }).selectOption('project');
  await create.getByRole('button', { name: '作成', exact: true }).click();
  await expect(properties.getByLabel('タイトル')).toHaveValue('案件 B');
  expect(await onDisk(`${folder}/案件 B.md`)).toMatch(/^---\ntype: project\n/);

  // An edit of the body leaves the blank line under the frontmatter where it was.
  await page.getByRole('button', { name: 'alpha', exact: true }).click();
  await expect(properties.getByLabel('タイトル')).toHaveValue('アルファ計画');
  await editor.getByText('アルファ', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect
    .poll(() => onDisk('Knowledge_Base/wiki/alpha.md'))
    .toMatch(/\n---\n\n# アルファ!\n$/);
  // The page that could not be read was left as it is, saves of other pages later.
  expect(await onDisk('broken.md')).toBe('---\ntitle: [unclosed\n---\n# 壊れた frontmatter\n');

  // Without a declaration, `tags` added by name starts as a list: each word is its own tag.
  await page
    .getByRole('navigation', { name: 'vault' })
    .getByRole('button', { name: /^宣言のないKB/ })
    .click();
  await page.getByRole('button', { name: 'plain', exact: true }).click();
  await expect(editor).toContainText('宣言のないページ');
  await expect(properties.getByLabel('タイトル')).toHaveValue('Plain');
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await properties.getByLabel('プロパティを追加').selectOption({ label: 'その他の名前…' });
  await properties.getByLabel('プロパティ名').fill('tags');
  await properties.getByLabel('プロパティ名').press('Enter');
  const plainTags = properties.locator('.properties-chips input');
  // Named, its value is written next, with no press on it.
  await expect(plainTags).toBeFocused();
  await page.keyboard.type('idea');
  await plainTags.press('Enter');
  await plainTags.fill('draft');
  await plainTags.press('Enter');
  await expect(properties.locator('.properties-chip')).toHaveText(['idea×', 'draft×']);
  await expect
    .poll(() => readFile(path.join(plainRoot, 'plain.md'), 'utf8'))
    .toBe(`---\ntitle: Plain\n${longKey}: soon\ntags: [idea, draft]\n---\n\n# 宣言のないページ\n`);
  // A long key and a long tag end in an ellipsis inside the block, with the whole text on hover;
  // the note does not scroll sideways.
  const key = properties.locator('.properties-key', { hasText: longKey });
  await expect(key).toHaveAttribute('title', longKey);
  expect(await key.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  const longTag = `https://example.com/${'long-identifier-'.repeat(9)}end`;
  await plainTags.fill(longTag);
  await plainTags.press('Enter');
  await expect(properties.locator('.properties-chip').last()).toHaveAttribute('title', longTag);
  const sideways = () =>
    page.evaluate(() => {
      const scroll = document.querySelector('.document-scroll')!;
      return scroll.scrollWidth - scroll.clientWidth;
    });
  await expect.poll(sideways).toBeLessThanOrEqual(0);
  await expect(
    properties.getByRole('button', { name: `${longTag} を外す`, exact: true }),
  ).toBeInViewport();

  // A search result in the frontmatter is selected in its property, which opens for it when
  // the properties are folded; a value shown in another form is marked by its name.
  await writeFile(
    path.join(plainRoot, 'found.md'),
    '---\ntitle: 縞の ZEBRA\n# The ZEBRA note\nowner: two ZEBRA words, ZEBRA\ndue: 2026-08-01\ntags: [idea, zebra]\n---\n\n# 縞\n',
  );
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  const search = page.getByRole('dialog', { name: 'KB内を検索', exact: true });
  const marked = () =>
    page.evaluate(() => {
      const field = document.activeElement;
      const inField = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
      return inField
        ? `${field.getAttribute('aria-label')}: ${field.value.slice(field.selectionStart!, field.selectionEnd!)}`
        : String(getSelection());
    });
  const notice = page.getByRole('contentinfo').getByRole('status');
  const goTo = async (query: string) => {
    await page.keyboard.press('ControlOrMeta+k');
    // The last search is there again with its results, and Enter would open one of them:
    // the words are written anew, so that Enter searches.
    await search.getByRole('combobox').fill('');
    await search.getByRole('combobox').fill(query);
    await page.keyboard.press('Enter');
    await search.getByRole('option').first().click();
    await expect(search).toHaveCount(0);
  };
  for (const [query, selection, line] of [
    // One row a file, at its best passage: a second word picks the line. A comment is only in
    // the YAML, a value stands in its field or its chip, a date is shown in another form.
    ['ZEBRA note', 'frontmatter（YAML）: ZEBRA', '3 行目の一致箇所を選択しました。'],
    ['ZEBRA words', 'owner: ZEBRA', '4 行目の一致箇所を選択しました。'],
    ['zebra ]', 'zebra', '6 行目の一致箇所を選択しました。'],
    ['2026-08', 'due', '5 行目に移動しました。'],
  ] as const) {
    await goTo(query);
    await expect.poll(marked).toBe(selection);
    await expect(notice).toHaveText(line);
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
  }
  // The notice goes once the person leaves what was selected: a property for the text, and
  // the text for another field.
  await editor.click();
  await expect(notice).toHaveText('');
  // The body comes before the front matter.
  await goTo('縞');
  await expect(notice).toHaveText('9 行目の一致箇所を選択しました。');
  await properties.getByLabel('タイトル').click();
  await expect(notice).toHaveText('');
  // Opened for a result, they are still folded on the next page, as the reader chose.
  await page.getByRole('button', { name: 'plain', exact: true }).click();
  await expect(editor).toContainText('宣言のないページ');
  await expect(fold).toHaveAttribute('aria-expanded', 'false');

  // A page's icon (ADR 104): offered above the title, chosen by name, written as one line of
  // the frontmatter, and taken out again.
  const plainText = () => readFile(path.join(plainRoot, 'plain.md'), 'utf8');
  const unmarked = await plainText();
  const offer = properties.getByRole('button', { name: 'アイコン', exact: true });
  await offer.click();
  const emojiSearch = page.getByRole('textbox', { name: '絵文字を検索', exact: true });
  await expect(emojiSearch).toBeFocused();
  // The grid is walked with the arrows from the search, once it is drawn.
  await expect(page.getByRole('grid', { name: '絵文字' }).locator('button').first()).toBeVisible();
  await emojiSearch.press('ArrowDown');
  await expect(page.getByRole('grid', { name: '絵文字' }).locator('button:focus')).toHaveCount(1);
  await page.keyboard.press('ArrowUp');
  await expect(emojiSearch).toBeFocused();
  await emojiSearch.fill('電球');
  await emojiSearch.press('Enter');
  const chosen = properties.getByRole('button', { name: 'アイコンを変更', exact: true });
  await expect(chosen).toHaveText('💡');
  await expect.poll(plainText).toBe(unmarked.replace('\n---\n', '\nicon: 💡\n---\n'));
  // It goes where the page goes: the tree, the tab, and a link that names the page.
  await expect(page.locator('[data-entry="plain.md"] .page-mark')).toHaveText('💡');
  await expect(page.getByRole('tab', { name: 'plain' }).locator('.page-mark')).toHaveText('💡');
  await writeFile(path.join(plainRoot, 'mention.md'), '[素](plain.md) と [[plain]]\n');
  await page.getByRole('button', { name: 'mention', exact: true }).click();
  await expect(page.locator('.ProseMirror [data-page-icon="💡"]')).toHaveCount(2);
  await page.getByRole('button', { name: 'plain', exact: true }).click();
  await chosen.click();
  await page.getByRole('button', { name: '削除', exact: true }).click();
  await expect(offer).toHaveCount(1);
  await expect.poll(plainText).toBe(unmarked);

  // A page whose last change irori writes says why it does not, for want of a Git email. The
  // vault's own setting is emptied: one of the machine's would stand in for a missing one.
  const unnamed = properties.getByText('Git user.email が未設定です。', { exact: true });
  const toFirstVault = async () => {
    await page
      .getByRole('navigation', { name: 'vault' })
      .getByRole('button', { name: /^プロパティのKB/ })
      .click();
    await page.getByRole('button', { name: 'claim', exact: true }).click();
    await expect(properties.getByLabel('タイトル')).toHaveValue('Claim');
  };
  await expect(unnamed).toHaveCount(0);
  execFileSync('git', ['-C', root, 'config', 'user.email', '']);
  await toFirstVault();
  await expect(unnamed).toBeVisible();
  const stampOf = async () => /^generated: .*$/m.exec(await onDisk(claim))![0];
  const stamped = await stampOf();
  await properties.getByLabel('タイトル').fill('Claim, edited');
  await expect.poll(() => onDisk(claim)).toContain('title: Claim, edited\n');
  expect(await stampOf()).toBe(stamped);

  if (errors.length) throw Error(`Renderer errors: ${errors.join('\n')}`);
  console.log(
    'Properties UI smoke passed: declared properties shown above the body, a select and a tag written in place with the person named as the last change, the raw YAML view, folding kept across pages, a relation picked from the declared names and pages, another type that adds its keys and removes none, a page given frontmatter, a new page started from a type, a body edit that keeps the blank line under the frontmatter, broken frontmatter left untouched, tags entered one by one without a declaration, a page icon chosen, carried to the tree, tab and links, and removed, search results selected in their properties, and a page that says its last change stays for want of a Git email.',
  );
} finally {
  await quit(app);
  await rm(base, { recursive: true, force: true });
}
