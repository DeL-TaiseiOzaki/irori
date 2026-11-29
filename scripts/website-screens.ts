import { _electron as electron, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileService } from '../src/host/files';
import { WorkspaceService } from '../src/host/workspaces';
import { YourAiService } from '../src/host/you';

// The download website's screenshots and its Open Graph image, retaken from the built app:
// `tsx scripts/website-screens.ts` after `npm run build`. It writes WebP at twice the
// window's size to website/public/screens/ and og-image.png (the note screen, 1200 wide,
// cut to 630) to website/public/. The hearth theme in English, with placeholder notes,
// not anyone's data. Not part of `test:ui`.
const screens = path.resolve('website', 'public', 'screens');
await mkdir(screens, { recursive: true });

async function fixture(base: string) {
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
  const decision = [
    '---',
    'type: decision',
    '---',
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
    '',
  ];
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
    [...decision.slice(0, -1), '3. Review the diff together on Friday.', ''].join('\n'),
  );
  const you = new YourAiService(files.dataDir, home);
  await you.create();
  return { files, home };
}

// Chromium encodes the WebP (and scales the Open Graph image) in the page itself.
async function save(page: Page, name: string, og = false) {
  await page.mouse.move(720, 450);
  await page.waitForTimeout(900);
  const png = (await page.screenshot()).toString('base64');
  const encoded = await page.evaluate(
    async ({ png, og }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext('2d')!.drawImage(image, 0, 0);
      const webp = canvas.toDataURL('image/webp', 0.9);
      let card = '';
      if (og) {
        const scale = 1200 / image.naturalWidth;
        const cut = document.createElement('canvas');
        cut.width = 1200;
        cut.height = 630;
        const context = cut.getContext('2d')!;
        context.imageSmoothingQuality = 'high';
        context.drawImage(image, 0, 0, 1200, image.naturalHeight * scale);
        card = cut.toDataURL('image/png');
      }
      return { webp, card, size: [image.naturalWidth, image.naturalHeight] };
    },
    { png, og },
  );
  const bytes = (url: string) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  await writeFile(path.join(screens, `${name}.webp`), bytes(encoded.webp));
  if (og) await writeFile(path.resolve('website', 'public', 'og-image.png'), bytes(encoded.card));
  console.log(`${name}.webp ${encoded.size.join('x')}${og ? ' and og-image.png' : ''}`);
}

const base = await mkdtemp(path.join(tmpdir(), 'irori website screens '));
const { files, home } = await fixture(base);
await writeFile(
  path.join(files.dataDir, 'device-settings.json'),
  JSON.stringify({ theme: 'hearth', language: 'en', vaultAgent: true }),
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
  await page.getByRole('button', { name: 'vault agent', exact: true }).click();
  await page.locator('.composer textarea').first().waitFor();
  // The note's properties fold to their heading, so the hero shows the writing.
  await page.getByRole('button', { name: 'Properties', exact: true }).click();
  await save(page, 'note', true);

  await page.getByRole('button', { name: 'Ontology', exact: true }).first().click();
  await save(page, 'ontology');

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
  await save(page, 'changes');
  await page
    .getByRole('radiogroup', { name: 'vault view' })
    .getByRole('radio', { name: 'Files', exact: true })
    .click();

  await page
    .getByRole('navigation', { name: 'vaults' })
    .getByRole('button', { name: 'irori mode', exact: true })
    .click();
  // The rail button keeps focus, and its tooltip with it.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await save(page, 'irori-mode');
} finally {
  await app.close();
  await rm(base, { recursive: true, force: true });
}
