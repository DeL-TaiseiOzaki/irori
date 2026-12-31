import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installScripts } from '../website/install';
import { releaseSchema } from '../website/release';

const image = 'the disk image';
const release = releaseSchema.parse({
  version: '1.2.3',
  notes: 'https://example.invalid/notes',
  downloads: {
    'windows-x64': {
      url: 'https://example.invalid/irori-1.2.3-windows-x64-Setup.exe',
      size: '100.0 MiB',
      sha256: 'a'.repeat(64),
    },
    'macos-arm64': {
      url: 'https://example.invalid/irori-1.2.3-macos-arm64.dmg',
      size: '101.0 MiB',
      sha256: createHash('sha256').update(image).digest('hex'),
    },
  },
});

test('Each platform with an installer has a script, which names the release the page offers', () => {
  const scripts = installScripts(release);
  assert.deepEqual(Object.keys(scripts).sort(), ['install.ps1', 'install.sh']);
  for (const [file, platform] of [
    ['install.ps1', 'windows-x64'],
    ['install.sh', 'macos-arm64'],
  ] as const) {
    const item = release.downloads[platform]!;
    for (const value of ['1.2.3', item.url, item.size, item.sha256])
      assert(scripts[file].includes(`'${value}'`), `${file} names ${value}`);
    assert.doesNotMatch(scripts[file], /@[A-Z0-9]+@/);
    // GitHub Pages names no charset for them, so a reader may decode them as anything.
    assert.match(scripts[file], /^[\x09\x0a\x20-\x7e]+$/);
  }
  // Run with `iex`, `exit` would close the person's own window.
  assert.doesNotMatch(scripts['install.ps1'], /^\s*exit\b/m);
  const macOnly = { ...release, downloads: { ...release.downloads, 'windows-x64': null } };
  assert.deepEqual(Object.keys(installScripts(macOnly)), ['install.sh']);
});

test('A release whose value would end its quotes in a script gets no script', () => {
  const item = { ...release.downloads['macos-arm64']!, size: "1'; rm -rf ~; '" };
  assert.throws(
    () => installScripts({ ...release, downloads: { 'windows-x64': null, 'macos-arm64': item } }),
    /cannot carry SIZE/,
  );
});

// The Mac's own tools are stood in for; .github/workflows/install-commands.yml runs both
// scripts for real, on a Mac and on Windows.
const linuxOnly = {
  skip: process.platform !== 'linux' && 'Runs on Linux: on a Mac it would write to /Applications',
};

async function machine(overrides: Record<string, string> = {}) {
  const home = await mkdtemp(path.join(tmpdir(), 'irori-install-'));
  const bin = path.join(home, 'bin');
  await mkdir(bin);
  await mkdir(path.join(home, 'tmp'));
  const tools: Record<string, string> = {
    uname: 'echo Darwin',
    sysctl: 'echo 1',
    pgrep: 'exit 1',
    curl: `while [ "$1" != -o ]; do shift; done; printf '%s' '${image}' > "$2"`,
    hdiutil: `[ "$1" = attach ] || { rm -rf "$2"/*; exit 0; }
while [ "$1" != -mountpoint ]; do shift; done
mkdir -p "$2/irori.app"; echo new > "$2/irori.app/version"`,
    ditto: 'cp -R "$1" "$2"',
    codesign: 'exit 0',
    // Perl's, which a small Linux image may lack.
    shasum: '[ "$*" = "-a 256 -c -" ] && exec sha256sum -c -',
    open: 'echo "$1" >> "$HOME/opened"',
    ...overrides,
  };
  for (const [name, body] of Object.entries(tools)) {
    await writeFile(path.join(bin, name), `#!/bin/sh\n${body}\n`);
    await chmod(path.join(bin, name), 0o755);
  }
  const app = path.join(home, 'Applications', 'irori.app');
  return {
    home,
    app,
    version: () => readFile(path.join(app, 'version'), 'utf8').then((text) => text.trim()),
    install: () =>
      spawnSync('sh', [], {
        input: installScripts(release)['install.sh'],
        encoding: 'utf8',
        env: { HOME: home, TMPDIR: path.join(home, 'tmp'), PATH: `${bin}:${process.env.PATH}` },
      }),
    async clean() {
      assert.deepEqual(await readdir(path.join(home, 'tmp')), [], 'the download is removed');
      if (existsSync(path.dirname(app)))
        assert(!existsSync(path.join(path.dirname(app), '.irori-install')));
      await rm(home, { recursive: true });
    },
  };
}
async function installed(mac: Awaited<ReturnType<typeof machine>>) {
  await mkdir(mac.app, { recursive: true });
  await writeFile(path.join(mac.app, 'version'), 'old');
}

test('The Mac script installs, replaces an older copy and opens irori', linuxOnly, async () => {
  const mac = await machine();
  for (const before of ['nothing', 'an older copy']) {
    if (before !== 'nothing') await installed(mac);
    const result = mac.install();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Installed irori 1\.2\.3/);
    assert.equal(await mac.version(), 'new', before);
  }
  assert.equal(await readFile(path.join(mac.home, 'opened'), 'utf8'), `${mac.app}\n`.repeat(2));
  await mac.clean();
});

const refusals: [string, Record<string, string>, RegExp][] = [
  [
    'a download that does not match',
    { curl: 'while [ "$1" != -o ]; do shift; done; echo other > "$2"' },
    /does not match the published SHA-256/,
  ],
  ['a failed download', { curl: 'exit 22' }, /download failed/],
  ['a broken signature', { codesign: 'exit 1' }, /did not pass verification/],
  ['a running irori', { pgrep: 'exit 0' }, /Quit it/],
  ['an Intel Mac', { sysctl: 'exit 1' }, /Apple silicon/],
  ['another system', { uname: 'echo Linux' }, /This installer is for Mac/],
  [
    'a copy that cannot take its place',
    { mv: 'case "$1" in */.irori-install/irori.app) exit 1 ;; *) exec /bin/mv "$@" ;; esac' },
    /Could not write/,
  ],
  // The terminal closed, Ctrl+C, or a shutdown, right after the installed copy was moved aside.
  // The script then has nothing to say.
  ...['HUP', 'INT', 'TERM'].map((signal): (typeof refusals)[number] => [
    `an interruption between its two moves (${signal})`,
    {
      mv: `/bin/mv "$@" || exit 1
case "$2" in */previous.app) kill -${signal} "$PPID" ;; esac`,
    },
    /^$/,
  ]),
];
test('The Mac script changes nothing when it cannot install safely', linuxOnly, async (t) => {
  for (const [name, overrides, message] of refusals)
    await t.test(name, async () => {
      const mac = await machine(overrides);
      await installed(mac);
      const result = mac.install();
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, message);
      assert.equal(await mac.version(), 'old');
      assert(!existsSync(path.join(mac.home, 'opened')));
      await mac.clean();
    });
});

test('A script cut short by the network runs nothing', linuxOnly, async () => {
  const mac = await machine();
  const script = installScripts(release)['install.sh'];
  const result = spawnSync('sh', [], {
    input: script.slice(0, script.lastIndexOf('main "$@"')),
    encoding: 'utf8',
    env: { HOME: mac.home, PATH: `${path.join(mac.home, 'bin')}:${process.env.PATH}` },
  });
  assert.equal(result.stdout, '');
  assert(!existsSync(mac.app));
  await mac.clean();
});
