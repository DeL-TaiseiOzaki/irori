import { build } from 'esbuild';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as buildApp } from 'vite';
import { thirdPartyNotices } from '../../scripts/third-party-notices';
import { pagePolicy } from './view/page-policy';

/*
 * The page a paired phone or tablet opens for remote control (ADR 092, ADR 096),
 * at irori-ai.com/remote/: one script and one stylesheet with everything they use.
 * The script bundles @noble/ciphers and @noble/hashes, whose licences go beside it.
 * Its policy lets it reach its own files and irori's relay; a development build
 * names another relay with `relays`. Beside it stands the page that shows a file of a
 * conversation, for it and the Android app (ADR 111).
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const irori = path.resolve(here, '../..');
export const remoteRelayPolicy = 'wss://relay.irori-ai.com';

export async function buildRemotePage(out: string, relays: string[] = [remoteRelayPolicy]) {
  await mkdir(out, { recursive: true });
  await build({
    entryPoints: [path.join(here, 'client.ts')],
    outfile: path.join(out, 'app.js'),
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: ['es2022', 'safari15', 'chrome100'],
    minify: true,
    legalComments: 'none',
    logLevel: 'warning',
  });
  await build({
    entryPoints: [path.join(here, 'app.css')],
    outfile: path.join(out, 'app.css'),
    bundle: true,
    minify: true,
    external: ['icon.png'],
    logLevel: 'warning',
  });
  const page = await readFile(path.join(here, 'index.html'), 'utf8');
  const policy = `connect-src ${remoteRelayPolicy};`;
  if (!page.includes(policy)) throw new Error('The remote page has no relay in its policy.');
  await writeFile(
    path.join(out, 'index.html'),
    page.replace(policy, `connect-src ${relays.join(' ')};`),
  );
  await copyFile(path.join(here, 'manifest.webmanifest'), path.join(out, 'manifest.webmanifest'));
  await copyFile(path.join(irori, 'assets/irori-icon-256.png'), path.join(out, 'icon.png'));
  await copyFile(path.join(here, 'app-icon.png'), path.join(out, 'app-icon.png'));
  const notices = [];
  for (const name of ['@noble/ciphers', '@noble/hashes']) {
    const folder = path.join(irori, 'node_modules', name);
    const { version, license } = JSON.parse(
      await readFile(path.join(folder, 'package.json'), 'utf8'),
    ) as { version: string; license: string };
    const text = await readFile(path.join(folder, 'LICENSE'), 'utf8');
    notices.push(`${name} ${version} (${license})\n\n${text.trim()}\n`);
  }
  await writeFile(path.join(out, 'licenses.txt'), notices.join('\n---\n\n'));
  await buildFileView(path.join(out, 'view'));
}

/** The page that shows a file, with the window's viewers, and the frame a web page runs in. */
async function buildFileView(out: string) {
  const root = path.join(here, 'view');
  await buildApp({
    configFile: false,
    root,
    base: './',
    logLevel: 'error',
    // As the window's own build (vite.config.ts): pdf.js's data comes with its viewer.
    assetsInclude: ['**/*.bcmap', '**/*.pfb', '**/*.wasm'],
    build: { outDir: out, emptyOutDir: true, chunkSizeWarningLimit: 4000 },
    plugins: [thirdPartyNotices('licenses.txt')],
  });
  const script = await build({
    entryPoints: [path.join(root, 'page.ts')],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: ['es2022', 'safari15', 'chrome100'],
    minify: true,
    write: false,
    logLevel: 'warning',
  });
  const page = await readFile(path.join(root, 'page.html'), 'utf8');
  const source = script.outputFiles[0].text.replaceAll('</script', '<\\/script');
  await writeFile(
    path.join(out, 'page.html'),
    page
      .replace(
        '<!-- PAGE-POLICY -->',
        () => `<meta http-equiv="Content-Security-Policy" content="${pagePolicy}" />`,
      )
      .replace('<!-- PAGE-SCRIPT -->', () => `<script>${source}</script>`),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await buildRemotePage(path.join(irori, 'dist-website/remote'));
