import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseSchema } from '../website/release';

test('The download page is built only from installers and release notes a visitor can be sent to safely', () => {
  const sha256 = 'a'.repeat(64);
  const windows = (item: object) => ({
    'windows-x64': { url: 'https://example.invalid/windows.exe', size: '100 MB', sha256, ...item },
    'macos-arm64': null,
  });
  const none = { 'windows-x64': null, 'macos-arm64': null };
  const release = {
    version: '0.1.0',
    notes: 'https://example.invalid/releases/tag/v0.1.0',
    downloads: windows({}),
  };
  for (const manifest of [release, { version: null, notes: null, downloads: none }])
    assert(releaseSchema.safeParse(manifest).success, JSON.stringify(manifest));
  for (const wrong of [
    ...[
      'http://example.invalid/windows.exe',
      'https://user:pass@example.invalid/windows.exe',
      'javascript:alert(1)',
      'https://example.invalid/mac.dmg',
    ].map((url) => ({ downloads: windows({ url }) })),
    // The install commands check the file against it, so it must be a whole SHA-256.
    ...['', 'a'.repeat(63), 'A'.repeat(64)].map((sha256) => ({ downloads: windows({ sha256 }) })),
    { version: null, notes: null },
    // A version without notes would leave the published page linking an older release.
    { notes: null },
    { version: null, downloads: none },
    ...['http://example.invalid/releases', 'javascript:alert(1)', 'not-a-url'].map((notes) => ({
      notes,
    })),
  ])
    assert.equal(
      releaseSchema.safeParse({ ...release, ...wrong }).success,
      false,
      JSON.stringify(wrong),
    );
});
