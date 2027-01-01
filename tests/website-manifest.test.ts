import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { manifestFor, type PublishedAsset } from '../website/manifest';

const base = 'https://github.com/DeL-TaiseiOzaki/irori/releases';
const release = {
  tag_name: 'v0.2.1-preview.1',
  html_url: `${base}/tag/v0.2.1-preview.1`,
  draft: false,
  prerelease: true,
};
const digest = (name: string) => createHash('sha256').update(name).digest('hex');
const asset = (name: string, size: number, state = 'uploaded'): PublishedAsset => ({
  name,
  size,
  state,
  browser_download_url: `${base}/download/v0.2.1-preview.1/${name}`,
  digest: `sha256:${digest(name)}`,
});
// The files v0.2.1-preview.1 was published with.
const published = [
  asset('irori-0.2.1-full.nupkg', 175376329),
  asset('irori-0.2.1-macos-arm64.dmg', 141844720),
  asset('irori-0.2.1-windows-x64-Setup.exe', 176206848),
  asset('SHA256SUMS.txt', 283),
];

test('The download page offers a preview’s own installers, with their links, sizes and SHA-256, and its notes', () => {
  assert.deepEqual(manifestFor(release, published), {
    version: '0.2.1',
    notes: `${base}/tag/v0.2.1-preview.1`,
    downloads: {
      'windows-x64': {
        url: `${base}/download/v0.2.1-preview.1/irori-0.2.1-windows-x64-Setup.exe`,
        size: '168.0 MiB',
        sha256: digest('irori-0.2.1-windows-x64-Setup.exe'),
      },
      'macos-arm64': {
        url: `${base}/download/v0.2.1-preview.1/irori-0.2.1-macos-arm64.dmg`,
        size: '135.3 MiB',
        sha256: digest('irori-0.2.1-macos-arm64.dmg'),
      },
    },
  });
});

test('Only what a published preview really holds, with a SHA-256 to check it by, is offered', () => {
  const half = published.map((item) =>
    item.name.endsWith('.dmg') ? { ...item, state: 'starter' } : item,
  );
  const { downloads } = manifestFor(release, half);
  assert.equal(downloads['macos-arm64'], null, 'still uploading');
  assert(downloads['windows-x64'], 'uploaded beside it');
  const noInstaller = published.filter((item) => !/\.(dmg|exe)$/.test(item.name));
  const noDigest = published.map((item) => ({ ...item, digest: null }));
  for (const [changes, assets, message] of [
    [{}, noInstaller, /no uploaded installer/],
    [{}, noDigest, /no SHA-256/],
    [{ draft: true }, published, /not a published/],
    [{ prerelease: false }, published, /not a published/],
    [{ tag_name: 'v0.2.1' }, published, /not a preview tag/],
  ] as const)
    assert.throws(() => manifestFor({ ...release, ...changes }, [...assets]), message);
});

test('A page built with no release named offers the newest published preview, with the files that release itself lists', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'irori website manifest '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // The command writes beside itself, so it runs from a copy; GitHub's answers are the test's.
  for (const folder of ['website', 'scripts']) mkdirSync(path.join(root, folder));
  for (const file of [
    'website/manifest.ts',
    'website/release.ts',
    'website/releases.json',
    'scripts/release-policy.ts',
    'package.json',
  ])
    cpSync(file, path.join(root, file));
  symlinkSync(path.resolve('node_modules'), path.join(root, 'node_modules'), 'junction');
  writeFileSync(
    path.join(root, 'github.mjs'),
    `import fs from 'node:fs';
const answers = JSON.parse(fs.readFileSync(new URL('answers.json', import.meta.url), 'utf8'));
globalThis.fetch = async (url) => {
  const answer = answers[String(url).replace('https://api.github.com/repos/example/irori/', '')];
  return answer ? Response.json(answer) : new Response('', { status: 404 });
};
`,
  );
  const manifest = path.join(root, 'website', 'releases.json');
  const run = (answers: Record<string, unknown>, ...tag: string[]) => {
    writeFileSync(path.join(root, 'answers.json'), JSON.stringify(answers));
    const args = [
      ...['--import', import.meta.resolve('tsx')],
      ...['--import', pathToFileURL(path.join(root, 'github.mjs')).href],
      path.join(root, 'website', 'manifest.ts'),
      ...tag,
    ];
    return spawnSync(process.execPath, args, {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_REPOSITORY: 'example/irori', GH_TOKEN: '' },
    });
  };
  const of = (version: string, id: number, draft = false) => ({
    ...release,
    id,
    draft,
    tag_name: `v${version}-preview.1`,
    html_url: `${base}/tag/v${version}-preview.1`,
    // The list GitHub serves can name a new release before its files.
    assets: [],
  });
  const assets = (version: string) => [asset(`irori-${version}-macos-arm64.dmg`, 1048576)];
  const releases = [of('0.2.9', 9), of('0.3.0', 30, true), of('0.2.10', 10), of('0.2.8', 8)];
  const answers = {
    'releases?per_page=100': releases,
    ...Object.fromEntries(releases.map((item) => [`releases/tags/${item.tag_name}`, item])),
    ...Object.fromEntries(
      ['0.2.9', '0.2.10', '0.3.0'].map((version, index) => [
        `releases/${[9, 10, 30][index]}/assets?per_page=100`,
        assets(version),
      ]),
    ),
  };
  const offered = () => {
    const { version, notes, downloads } = JSON.parse(readFileSync(manifest, 'utf8'));
    return [version, notes, downloads['macos-arm64']?.sha256, downloads['windows-x64']];
  };
  const expected = (version: string) => [
    version,
    `${base}/tag/v${version}-preview.1`,
    digest(`irori-${version}-macos-arm64.dmg`),
    null,
  ];
  const newest = run(answers);
  assert.equal(newest.status, 0, newest.stderr);
  assert.deepEqual(offered(), expected('0.2.10'));
  const named = run(answers, 'v0.2.9-preview.1');
  assert.equal(named.status, 0, named.stderr);
  assert.deepEqual(offered(), expected('0.2.9'));
  // With nothing published, or no files yet, the page keeps what it offered.
  for (const [less, problem] of [
    [{ 'releases?per_page=100': [of('0.3.0', 30, true)] }, /No published preview exists/],
    [{ 'releases/10/assets?per_page=100': [] }, /v0\.2\.10-preview\.1 has no uploaded installer/],
    [{ 'releases?per_page=100': undefined }, /GitHub answered 404/],
  ] as const) {
    const refused = run({ ...answers, ...less });
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, problem);
    assert.deepEqual(offered(), expected('0.2.9'));
  }
});
