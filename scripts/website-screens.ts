import { _electron as electron, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { YourAiService } from '../src/host/you';

// The published screenshots, retaken from the built app: `tsx scripts/website-screens.ts`
// after `npm run build`, in the hearth theme, with placeholder notes, not anyone's data.
// - English: the download website's four screens (WebP at twice the window's size, in
//   website/public/screens/), its og-image.png (the note screen, 1200 wide, cut to 630) and
//   the English README's two images (PNG, 1440 wide, in docs/images/readme/).
// - Japanese: the Japanese documentation's note screen (screens/ja/note.webp) and the
//   Japanese README's two images. Japanese needs a Japanese font on the machine.
// Not part of `test:ui`.
type Language = 'en' | 'ja';
const screens = path.resolve('website', 'public', 'screens');
const readme = path.resolve('docs', 'images', 'readme');
await mkdir(path.join(screens, 'ja'), { recursive: true });
await mkdir(readme, { recursive: true });

const decisionText = {
  en: [
    '# Onboarding decision',
    '',
    'We keep one vault per team and link across vaults, so each agent starts with the right context.',
    '',
    '## Why',
    '',
    '- Each vault keeps its own Schema: instructions and skills for its agent.',
    '- Notes stay plain Markdown in folders we already own.',
    '- Links carry the context from one team to the next.',
    '',
    '## Next',
    '',
    '1. Move the interview notes into Product.',
    '2. Ask the Product agent to draft a first-week checklist.',
  ],
  ja: [
    '# オンボーディングの決定',
    '',
    'チームごとに 1 つの vault を持ち、vault どうしをリンクでつなぐ。各エージェントが最初から正しい文脈で動けるようにする。',
    '',
    '## 理由',
    '',
    '- vault ごとに Schema（エージェントへの指示とスキル）を持てる。',
    '- ノートは手元のフォルダにある普通の Markdown のまま。',
    '- リンクがチームからチームへ文脈を運ぶ。',
    '',
    '## 次にやること',
    '',
    '1. インタビューのノートを Product に移す。',
    '2. Product のエージェントに初週のチェックリストを下書きさせる。',
  ],
};
const lastStep = {
  en: '3. Review the diff together on Friday.',
  ja: '3. 金曜日に差分を一緒に確認する。',
};

async function fixture(base: string, language: Language) {
  const home = path.join(base, 'home');
  await mkdir(home);
  const files = new FileService(path.join(base, 'device'));
  await files.init();
  const roots: Record<string, string> = {};
  for (const name of ['Product', 'Research', 'Handbook']) {
    const root = path.join(base, name);
    await mkdir(path.join(root, 'Knowledge_Base', 'wiki'), { recursive: true });
    await writeFile(path.join(root, 'AGENTS.md'), `# ${name}\n\nThis vault's working agreement.\n`);
    await mkdir(path.join(root, '.agents', 'skills', 'weekly-review'), { recursive: true });
    await writeFile(
      path.join(root, '.agents', 'skills', 'weekly-review', 'SKILL.md'),
      '---\nname: weekly-review\ndescription: Summarise the week.\n---\nCollect the week’s notes.\n',
    );
    roots[name] = root;
  }
  const decision = ['---', 'type: decision', '---', ...decisionText[language], ''];
  const notes: Record<string, string> = {
    'Knowledge_Base/wiki/onboarding-decision.md': decision.join('\n'),
    'Knowledge_Base/wiki/interviews.md':
      '---\ntype: interview\n---\n# Interviews\n\nThree conversations this week.\n',
    'Knowledge_Base/wiki/pricing-decision.md':
      '---\ntype: decision\n---\n# Pricing decision\n\nOne price per seat.\n',
    'Knowledge_Base/wiki/personas.md':
      '---\ntype: persona\n---\n# Personas\n\nWho we design for.\n',
  };
  for (const [relative, text] of Object.entries(notes))
    await writeFile(path.join(roots.Product, relative), text);
  await writeFile(
    path.join(roots.Research, 'Knowledge_Base', 'wiki', 'personas.md'),
    '# Personas\n',
  );
  await writeFile(path.join(roots.Handbook, 'Knowledge_Base', 'wiki', 'policy.md'), '# Policy\n');
  const product = await files.register(roots.Product, 'Product', 'team');
  const research = await files.register(roots.Research, 'Research', 'team');
  const handbook = await files.register(roots.Handbook, 'Handbook', 'organization');
  await new WorkspaceService(files).save('Lab', [
    product.scopeId,
    research.scopeId,
    handbook.scopeId,
  ]);
  await mkdir(path.join(roots.Product, '.property'), { recursive: true });
  await writeFile(
    path.join(roots.Product, '.property', 'property.json'),
    JSON.stringify({
      schemaVersion: 1,
      types: {
        decision: { description: 'What was decided, why, and what was rejected.' },
        interview: { description: 'What a customer said in their words.' },
        persona: { description: 'A kind of customer we design for.' },
        product: { description: 'The record of a product.' },
      },
      relations: {
        about: { description: 'The product this page is about.', from: 'any', to: ['product'] },
        informs: {
          description: 'What was said bears on the decision.',
          from: ['interview'],
          to: ['decision'],
        },
        shapes: {
          description: 'The persona the decision is made for.',
          from: ['persona'],
          to: ['decision'],
        },
      },
    }),
  );
  // One commit, then an edit to the decision, for Changes.
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: roots.Product,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'irori',
        GIT_AUTHOR_EMAIL: 'irori@example.invalid',
        GIT_COMMITTER_NAME: 'irori',
        GIT_COMMITTER_EMAIL: 'irori@example.invalid',
      },
    });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'Start the product vault');
  await writeFile(
    path.join(roots.Product, 'Knowledge_Base', 'wiki', 'onboarding-decision.md'),
    [...decision.slice(0, -1), lastStep[language], ''].join('\n'),
  );
  const you = new YourAiService(files.dataDir, home);
  await you.create();
  return { files, home };
}

// Chromium encodes the images (and scales them) in the page itself.
interface Outputs {
  webp?: string;
  og?: boolean;
  readme?: string;
}
async function save(page: Page, outputs: Outputs) {
  await page.mouse.move(720, 450);
  await page.waitForTimeout(900);
  const png = (await page.screenshot()).toString('base64');
  const encoded = await page.evaluate(
    async ({ png, og, readme }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      // Each size is drawn by an anonymous function: tsx names named ones with a helper the
      // page does not have.
      const [webp, card, small] = (
        [
          [image.naturalWidth, image.naturalHeight, 'image/webp', 0.9, true],
          [1200, 630, 'image/png', undefined, og],
          [image.naturalWidth / 2, image.naturalHeight / 2, 'image/png', undefined, readme],
        ] as const
      ).map(([width, height, type, quality, wanted]) => {
        if (!wanted) return '';
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(width);
        canvas.height = Math.round(height);
        const context = canvas.getContext('2d')!;
        context.imageSmoothingQuality = 'high';
        context.drawImage(image, 0, 0, width, (image.naturalHeight * width) / image.naturalWidth);
        return canvas.toDataURL(type, quality);
      });
      return {
        webp,
        card,
        readme: small,
        size: [image.naturalWidth, image.naturalHeight],
      };
    },
    { png, og: !!outputs.og, readme: !!outputs.readme },
  );
  const bytes = (url: string) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  const written: string[] = [];
  if (outputs.webp) {
    await writeFile(path.join(screens, `${outputs.webp}.webp`), bytes(encoded.webp));
    written.push(`screens/${outputs.webp}.webp`);
  }
  if (outputs.og) {
    await writeFile(path.resolve('website', 'public', 'og-image.png'), bytes(encoded.card));
    written.push('og-image.png');
  }
  if (outputs.readme) {
    await writeFile(path.join(readme, `${outputs.readme}.png`), bytes(encoded.readme));
    written.push(`readme/${outputs.readme}.png`);
  }
  console.log(`${written.join(', ')} from ${encoded.size.join('x')}`);
}

async function take(language: Language) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori website screens '));
  const { files, home } = await fixture(base, language);
  const L = (ja: string, en: string) => (language === 'ja' ? ja : en);
  await writeFile(
    path.join(files.dataDir, 'device-settings.json'),
    JSON.stringify({ theme: 'hearth', language, vaultAgent: true }),
  );
  // Stand-ins for the CLIs answer only `--version`, so the panel shows them installed but no
  // model or account this machine happens to have; the machine's own CLIs leave the PATH.
  const bin = path.join(base, 'bin');
  await mkdir(bin);
  for (const command of ['claude', 'codex'])
    await writeFile(
      path.join(bin, command),
      '#!/bin/sh\n[ "$1" = "--version" ] && { echo 1.0.0; exit 0; }\nexit 1\n',
      { mode: 0o755 },
    );
  const env = {
    ...process.env,
    HOME: home,
    IRORI_DATA_DIR: files.dataDir,
    PATH: [
      bin,
      ...(process.env.PATH ?? '')
        .split(path.delimiter)
        .filter((dir) => /node_modules|chromium-libs|^\/usr\/bin$|^\/bin$/.test(dir)),
    ].join(path.delimiter),
  } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '--force-device-scale-factor=2',
      '.',
    ],
    env,
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => {
      const [window] = BrowserWindow.getAllWindows();
      window.setSize(1440, 900);
    });
    page.setDefaultTimeout(10000);
    await page.locator('.workspace-card').filter({ hasText: 'Lab' }).click();
    await page.getByRole('button', { name: 'wiki', exact: true }).click();
    await page.getByRole('button', { name: 'onboarding-decision', exact: true }).click();
    await page.getByRole('button', { name: L('エージェント', 'Agents'), exact: true }).click();
    await page.locator('.composer textarea').first().waitFor();
    // The note's properties fold to their heading, so the hero shows the writing.
    await page.getByRole('button', { name: L('プロパティ', 'Properties'), exact: true }).click();
    if (language === 'en') await save(page, { webp: 'note', og: true, readme: 'en-note-and-ai' });
    else await save(page, { webp: 'ja/note', readme: 'ja-note-and-ai' });

    if (language === 'en') {
      await page.getByRole('button', { name: 'Ontology', exact: true }).first().click();
      await save(page, { webp: 'ontology' });

      await page
        .getByRole('radiogroup', { name: 'vault view' })
        .getByRole('radio', { name: /^Changes/ })
        .click();
      await page.locator('.git-file').filter({ hasText: 'onboarding-decision' }).click();
      await page
        .getByRole('region', { name: 'Git diff' })
        .or(page.locator('.git-patch'))
        .first()
        .waitFor();
      await save(page, { webp: 'changes' });
      await page
        .getByRole('radiogroup', { name: 'vault view' })
        .getByRole('radio', { name: 'Files', exact: true })
        .click();
    }

    await page
      .getByRole('navigation', { name: L('vault', 'vaults') })
      .getByRole('button', { name: 'irori mode', exact: true })
      .click();
    // The rail button keeps focus, and its tooltip with it.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    if (language === 'en') await save(page, { webp: 'irori-mode', readme: 'en-overview' });
    else await save(page, { readme: 'ja-overview' });
  } finally {
    await app.close();
    await rm(base, { recursive: true, force: true });
  }
}

for (const language of ['en', 'ja'] as const) await take(language);
