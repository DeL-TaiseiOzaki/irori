import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { PythonRuntime, uvRelease, uvVersion, type UvRelease } from '../src/host/python-runtime';

async function folder(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'irori python '));
  t.after(() => rm(base, { recursive: true, force: true }));
  return base;
}

/**
 * A gzipped tar laid out as uv's, `<folder>/uv` beside `<folder>/uvx`, as GNU tar made it
 * (`tar --format=ustar`), so that no `tar` is needed here. Its `uv` prints "uv".
 */
const tarball = Buffer.from(
  'H4sIAAAAAAACA+3UzQqCQBSG4Vl7FUbrwR+csbuJikgpjpAe9fKTVmHgygak99mc2Q2Hj+9ob8eDP/rCqtylGcQ+atHR3kQTs5J0Ujr3npP5/H5nRZ4VJnYmAG2703P6fo0lP5fbCF3IX/sxUP7lPP/SZyZOyf/npOli7SOD/7Tc/0D3P8/n/Xfe0/8Q9rvkXEvSVtH1UjWcAgAAAAAAAAAAAAAAtugFLt3W8QAoAAA=',
  'base64',
);

function described(name: string, bytes: Buffer): UvRelease {
  return { name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

/** GitHub's answer: a redirect from the release to its download host, then the bytes. */
function github(bytes: Buffer, download = 'https://objects.example/uv') {
  const asked: string[] = [];
  const fetch = (async (url: string | URL | Request) => {
    asked.push(String(url));
    if (String(url).startsWith('https://github.com/'))
      return new Response(null, { status: 302, headers: { location: download } });
    return new Response(new Uint8Array(bytes));
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}

test('Python is added once: uv from its release, taken out of the archive of the system, into irori data and nowhere else', async (t) => {
  const zip = new JSZip();
  zip.file('uv.exe', 'MZ uv');
  zip.file('uvx.exe', 'MZ uvx');
  for (const { platform, name, bytes, file, text } of [
    {
      platform: 'linux',
      name: 'uv-x86_64-unknown-linux-gnu.tar.gz',
      bytes: tarball,
      file: 'uv',
      text: '#!/bin/sh\necho uv\n',
    },
    {
      platform: 'win32',
      name: 'uv-x86_64-pc-windows-msvc.zip',
      bytes: await zip.generateAsync({ type: 'nodebuffer' }),
      file: 'uv.exe',
      text: 'MZ uv',
    },
  ]) {
    const { fetch, asked } = github(bytes);
    const dataDir = path.join(await folder(t), 'data');
    const python = new PythonRuntime({ dataDir, fetch, release: described(name, bytes), platform });
    assert.equal(await python.uv(), undefined, platform);
    const [first, second] = await Promise.all([python.install(), python.install()]);
    assert.equal(first, second);
    assert.equal(first, path.join(dataDir, 'runtimes', 'uv', uvVersion, file));
    assert.deepEqual(asked, [
      `https://github.com/astral-sh/uv/releases/download/${uvVersion}/${name}`,
      'https://objects.example/uv',
    ]);
    assert.equal(await readFile(first, 'utf8'), text);
    // Windows keeps no executable bit.
    if (process.platform !== 'win32') assert.ok((await stat(first)).mode & 0o100, platform);
    assert.equal(await python.uv(), first);
    // Already here: nothing is fetched again.
    await python.install();
    assert.equal(asked.length, 2);
    for (const value of Object.values(python.env()))
      if (path.isAbsolute(value))
        assert.ok(value.startsWith(path.join(dataDir, 'runtimes')), value);
    assert.equal(python.env().UV_NO_CONFIG, '1');
    assert.equal(python.env().UV_PYTHON_PREFERENCE, 'only-managed');
  }
  // Every system irori ships to has a uv pinned.
  for (const platform of ['darwin', 'linux', 'win32'])
    for (const arch of ['arm64', 'x64'])
      assert.ok(uvRelease(platform, arch), `${platform}-${arch}`);
});

test('a download that differs from the pinned uv is refused and leaves nothing', async (t) => {
  const base = await folder(t);
  const bytes = tarball;
  const dataDir = path.join(base, 'data');
  const release = described('uv.tar.gz', bytes);
  const changed = new PythonRuntime({
    dataDir,
    fetch: github(bytes).fetch,
    release: { ...release, sha256: '0'.repeat(64) },
    platform: 'linux',
  });
  await assert.rejects(changed.install(), /一致しません|did not match/);
  const longer = new PythonRuntime({
    dataDir,
    fetch: github(Buffer.concat([bytes, Buffer.from('x')])).fetch,
    release,
    platform: 'linux',
  });
  await assert.rejects(longer.install(), /一致しません|did not match/);
  // A redirect away from HTTPS is not followed.
  const plain = new PythonRuntime({
    dataDir,
    fetch: github(bytes, 'http://objects.example/uv').fetch,
    release,
    platform: 'linux',
  });
  await assert.rejects(plain.install(), /ダウンロードできません|Could not download/);
  const offline = new PythonRuntime({
    dataDir,
    fetch: (async () => {
      throw TypeError('fetch failed');
    }) as typeof fetch,
    release,
    platform: 'linux',
  });
  await assert.rejects(offline.install(), /ダウンロードできません|Could not download/);
  assert.equal(existsSync(path.join(dataDir, 'runtimes')), false);
});
