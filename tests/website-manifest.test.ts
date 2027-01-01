import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
