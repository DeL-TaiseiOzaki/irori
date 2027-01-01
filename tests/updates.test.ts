import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { UpdateState } from '../src/domain/updates';
import { UpdateService, officialReleasesEndpoint, type UpdateInstaller } from '../src/host/updates';

const repository = 'https://github.com/DeL-TaiseiOzaki/irori';
const windowsInstaller = 'windows-x64-Setup.exe';
const macInstaller = 'macos-arm64.dmg';
function installer(tag: string, suffix: string) {
  const name = `irori-${tag.replace(/^v/, '').split('-')[0]}-${suffix}`;
  return {
    name,
    browser_download_url: `${repository}/releases/download/${tag}/${name}`,
    state: 'uploaded',
    size: 300000000,
  };
}
function release(tag = 'v0.1.4-preview.1', overrides: Record<string, unknown> = {}) {
  return {
    tag_name: tag,
    html_url: `${repository}/releases/tag/${tag}`,
    draft: false,
    prerelease: tag.includes('-'),
    assets: [installer(tag, windowsInstaller)],
    ...overrides,
  };
}
function fixture(
  data: unknown,
  options: Partial<ConstructorParameters<typeof UpdateService>[0]> = {},
) {
  const requests: { input: string; options?: RequestInit }[] = [];
  const service = new UpdateService({
    currentVersion: '0.1.3',
    platform: 'win32',
    arch: 'x64',
    fetch: async (input, init) => {
      requests.push({ input: String(input), options: init });
      return Response.json(data);
    },
    ...options,
  });
  return { service, requests };
}

const mustNotOpen = async () => assert.fail('nothing may be opened');
const notOffered = /更新を確認してから公開ページを/;

test('update checks are explicit, fixed to the public endpoint, and include Windows previews', async () => {
  const { service, requests } = fixture([release('v0.1.2'), release()]);
  assert.equal(requests.length, 0);
  const result = await service.check();
  assert.equal(result.status, 'available');
  assert.equal(result.release?.tag, 'v0.1.4-preview.1');
  assert.equal(result.currentVersion, '0.1.3');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].input, officialReleasesEndpoint);
  assert.equal(requests[0].options?.redirect, 'error');
  assert.equal(requests[0].options?.credentials, 'omit');
  assert.equal(new Headers(requests[0].options?.headers).has('authorization'), false);
  const opened: string[] = [];
  await service.open('release', async (url) => {
    opened.push(url);
  });
  await service.open('download', async (url) => {
    opened.push(url);
  });
  assert.deepEqual(opened, [result.release?.releaseUrl, result.release?.downloadUrl]);
  assert.equal(requests.length, 1, 'opening the browser does not fetch or install an artifact');
});

test('only a release newer than the installed irori is offered, by number, and never a draft or another channel', async () => {
  // A preview tag names a delivery of the version it carries: 0.1.4 has v0.1.4-preview.1 already.
  for (const [installed, published, offered] of [
    ['0.1.4', [release('v0.1.4-preview.1')], undefined],
    ['0.1.5', [release('v0.1.4-preview.1')], undefined],
    ['0.2.0', [release('v0.1.4-preview.1')], undefined],
    ['1.0.0', [release('v0.1.4-preview.1')], undefined],
    ['0.1.4-preview.1', [release('v0.1.4-preview.2')], 'v0.1.4-preview.2'],
    [
      '0.1.3',
      [
        release('v0.9.0'),
        release('v0.11.0-preview.1'),
        release('v0.10.0'),
        release('v0.12.0', { draft: true }),
        release('v1.0.0-beta.1'),
        release('v0.13.0', { prerelease: true }),
        release('v0.11.0-preview.2'),
      ],
      'v0.11.0-preview.2',
    ],
    ['0.1.3', [release('v0.11.0-preview.2'), release('v0.11.0')], 'v0.11.0'],
  ] as const) {
    const { service } = fixture(published, { currentVersion: installed });
    const result = await service.check();
    const what = `${installed}: ${published.map((item) => item.tag_name).join()}`;
    assert.equal(result.status, offered ? 'available' : 'current', what);
    if (offered) assert.equal(result.release?.tag, offered, what);
  }
});

test('the newest release with the installer for this computer is offered, and nothing where irori is not distributed', async () => {
  const tag = 'v0.2.0-preview.1';
  const windows = installer(tag, windowsInstaller);
  const mac = installer(tag, macInstaller);
  // Published before it, with both installers.
  const old = 'v0.1.4-preview.1';
  const older = release(old, {
    assets: [installer(old, windowsInstaller), installer(old, macInstaller)],
  });
  for (const [what, platform, arch, assets, offered] of [
    ['both installers, on Windows', 'win32', 'x64', [mac, windows], windows],
    ['both installers, on a Mac', 'darwin', 'arm64', [windows, mac], mac],
    ['no installer', 'win32', 'x64', [], undefined],
    ['one still uploading', 'win32', 'x64', [{ ...windows, state: 'new' }], undefined],
    ["a Mac's alone, on Windows", 'win32', 'x64', [mac], undefined],
    ["Windows' alone, on a Mac", 'darwin', 'arm64', [windows], undefined],
  ] as const) {
    const opened: string[] = [];
    const open = async (url: string) => opened.push(url);
    const { service } = fixture([release(tag, { assets }), older], { platform, arch });
    const result = await service.check();
    assert.equal(result.status, 'available', what);
    assert.equal(result.release?.tag, offered ? tag : old, what);
    await service.open('download', open);
    const expected =
      offered ?? installer(old, platform === 'win32' ? windowsInstaller : macInstaller);
    assert.deepEqual(opened, [expected.browser_download_url], what);
    if (offered) continue;
    // With no older one to offer, the check says that none was found.
    const alone = await fixture([release(tag, { assets })], { platform, arch }).service.check();
    assert.deepEqual([alone.status, alone.reason], ['error', 'unavailable'], what);
  }
  for (const [platform, arch] of [
    ['darwin', 'x64'],
    ['linux', 'x64'],
    ['win32', 'arm64'],
  ]) {
    const { service, requests } = fixture([older], { platform, arch });
    const result = await service.check();
    assert.equal(result.status, 'unsupported', `${platform} ${arch}`);
    assert.equal(result.release, undefined);
    assert.equal(requests.length, 0);
    await assert.rejects(service.open('download', mustNotOpen), notOffered);
  }
});

test('release and download URLs must exactly match the official repository, tag and installer', async () => {
  for (const url of [
    'https://example.invalid/installer.exe',
    `${repository}.evil.invalid/releases/tag/v0.1.4-preview.1`,
    'javascript:alert(1)',
    `${release().html_url}?redirect=evil`,
    release().html_url.replace('https://', 'http://'),
    release().html_url.replace('github.com', 'user@github.com'),
  ]) {
    for (const item of [
      release(undefined, { html_url: url }),
      release(undefined, { assets: [{ ...release().assets[0], browser_download_url: url }] }),
    ]) {
      const { service } = fixture([item]);
      assert.equal((await service.check()).reason, 'unavailable');
      await assert.rejects(service.open('download', mustNotOpen), notOffered);
    }
  }
  const { service } = fixture([release()]);
  await assert.rejects(service.open('release', mustNotOpen), notOffered);
  await service.check();
  await assert.rejects(
    service.open('https://example.invalid' as 'release', mustNotOpen),
    notOffered,
  );
});

test('a check that fails says why, never waits or reads without end, and can be tried again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // Read to its end, it would be a list like any other.
  const oversize = '[]'.padEnd(2 * 1024 * 1024 + 1);
  const status = (code: number) => async () => new Response('', { status: code });
  for (const [what, fetch, reason] of [
    ['no list', async () => Response.json({}), 'invalid'],
    [
      'a release without its fields',
      async () => Response.json([{ tag_name: 'v0.1.4' }]),
      'invalid',
    ],
    [
      'more releases than a page holds',
      async () => Response.json(Array.from({ length: 101 }, () => release())),
      'invalid',
    ],
    ['no JSON', async () => new Response('{'), 'invalid'],
    [
      'an answer said to be too large',
      async () => new Response('[]', { headers: { 'content-length': String(oversize.length) } }),
      'invalid',
    ],
    ['an answer that grows too large', async () => new Response(oversize), 'invalid'],
    ['refused', status(403), 'rate-limited'],
    ['too many requests', status(429), 'rate-limited'],
    ['a fault of the server', status(500), 'offline'],
  ] as const)
    assert.equal((await fixture([], { fetch }).service.check()).reason, reason, what);

  // No answer at all, and one whose body never comes: ten seconds for the two together.
  let abandoned = false;
  for (const [what, answer] of [
    ['no answer', (reached: () => void) => (reached(), new Promise<Response>(() => {}))],
    [
      'a body that stops',
      (reached: () => void) =>
        new Response(
          new ReadableStream<Uint8Array>(
            { pull: () => reached(), cancel: () => void (abandoned = true) },
            { highWaterMark: 0 },
          ),
        ),
    ],
  ] as const) {
    let checked = false;
    let checking!: Promise<unknown>;
    await new Promise<void>((reached) => {
      const { service } = fixture([], { fetch: async () => answer(reached) });
      checking = service.check().then((result) => {
        checked = true;
        assert.equal(result.reason, 'timeout', what);
      });
    });
    t.mock.timers.tick(9_999);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(checked, false, `${what}: not before its time`);
    t.mock.timers.tick(1);
    await checking;
  }
  assert(abandoned, 'a body that stopped is let go');

  // An irori that does not know its own version asks for nothing.
  const unversioned = fixture([release()], { currentVersion: 'development' });
  assert.equal((await unversioned.service.check()).reason, 'invalid');
  assert.equal(unversioned.requests.length, 0);

  let online = false;
  const { service } = fixture([], {
    fetch: async () => {
      if (!online) throw Error('private proxy detail must not reach UI');
      return Response.json([release()]);
    },
  });
  const failed = await service.check();
  assert.equal(failed.reason, 'offline');
  assert(!failed.detail.includes('proxy'));
  online = true;
  assert.equal((await service.check()).status, 'available');
  online = false;
  await service.check();
  // What an earlier check offered may be out of date.
  await assert.rejects(service.open('download', mustNotOpen), notOffered);
});

// Applying a release from inside the application.
const publishedBytes = Buffer.from(
  Array.from({ length: 300_000 }, (_value, index) => (index * 7919) % 251),
);
const digest = (algorithm: 'sha256' | 'sha1', bytes: Buffer) =>
  createHash(algorithm).update(bytes).digest('hex');
const download = (tag: string, name: string) => `${repository}/releases/download/${tag}/${name}`;
function uploaded(tag: string, name: string, size: number) {
  return { name, browser_download_url: download(tag, name), state: 'uploaded', size };
}
const windowsPackage = (tag: string) => `irori-${tag.slice(1).split('-')[0]}-full.nupkg`;
function releaseWith(tag: string, names: string[], packageSize = publishedBytes.length) {
  return release(tag, {
    assets: names.map((name) => uploaded(tag, name, name.endsWith('.txt') ? 200 : packageSize)),
  });
}
const fullWindowsRelease = (tag = 'v0.1.4-preview.1') =>
  releaseWith(tag, [
    `irori-${tag.slice(1).split('-')[0]}-${windowsInstaller}`,
    windowsPackage(tag),
    'SHA256SUMS.txt',
  ]);
// GitHub answers a release download with a redirect to its download host.
function chunked(bytes: Buffer, size = 65_536) {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(new Uint8Array(bytes.subarray(offset, offset + size)));
      offset += size;
    },
  });
}
function publication(options: {
  releases?: unknown[];
  sums?: string;
  body?: () => Response;
  redirect?: (url: string) => string;
}) {
  const tag = 'v0.1.4-preview.1';
  const name = windowsPackage(tag);
  const requests: { url: string; init?: RequestInit }[] = [];
  const hosted = new Map<string, () => Response>([
    [
      'https://objects.example.test/sums',
      () => new Response(options.sums ?? `${digest('sha256', publishedBytes)}  ${name}\n`),
    ],
    [
      'https://objects.example.test/package',
      options.body ??
        (() =>
          new Response(chunked(publishedBytes), {
            headers: { 'content-length': String(publishedBytes.length) },
          })),
    ],
  ]);
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, init });
    if (url === officialReleasesEndpoint)
      return Response.json(options.releases ?? [fullWindowsRelease(tag)]);
    const redirect = options.redirect ?? ((to: string) => to);
    if (url === download(tag, 'SHA256SUMS.txt'))
      return new Response(null, {
        status: 302,
        headers: { location: redirect('https://objects.example.test/sums') },
      });
    if (url === download(tag, name))
      return new Response(null, {
        status: 302,
        headers: { location: redirect('https://objects.example.test/package') },
      });
    const target = hosted.get(url);
    return target ? target() : new Response('', { status: 404 });
  }) as typeof globalThis.fetch;
  return { fetch, requests, name, tag };
}
async function installation(
  options: Partial<ConstructorParameters<typeof UpdateService>[0]> & {
    unavailable?: string;
    prepare?: (update: { file: string; version: string; size: number; sha1: string }) => void;
  } = {},
) {
  const root = await mkdtemp(path.join(tmpdir(), 'irori-update-test-'));
  const directory = path.join(root, 'updates');
  const staged: { file: string; version: string; size: number; sha1: string; bytes: Buffer }[] = [];
  const calls: string[] = [];
  const states: UpdateState[] = [];
  const installer: UpdateInstaller = {
    unavailable: async () => options.unavailable,
    cleanup: async () => {
      calls.push('cleanup');
    },
    prepare: async (update) => {
      calls.push('prepare');
      staged.push({ ...update, bytes: await readFile(update.file) });
      options.prepare?.(update);
    },
    restart: async () => {
      calls.push('restart');
    },
  };
  const service = new UpdateService({
    currentVersion: '0.1.3',
    platform: 'win32',
    arch: 'x64',
    installer,
    directory,
    onState: (state) => states.push(structuredClone(state)),
    ...options,
  });
  return { service, directory, staged, calls, states, root };
}

test('an available release says whether this installation can apply it itself', async () => {
  const offered = async (releases: unknown[], options: Parameters<typeof installation>[0] = {}) => {
    const { fetch } = publication({ releases });
    const { service } = await installation({ fetch, ...options });
    const result = await service.check();
    assert.equal(result.status, 'available');
    return result.install;
  };
  assert.deepEqual(await offered([fullWindowsRelease()]), { available: true });
  const tag = 'v0.1.4-preview.1';
  for (const names of [
    [`irori-0.1.4-${windowsInstaller}`, 'SHA256SUMS.txt'],
    [`irori-0.1.4-${windowsInstaller}`, windowsPackage(tag)],
  ]) {
    const install = await offered([releaseWith(tag, names)]);
    assert.equal(install?.available, false);
    assert.match(install?.available === false ? install.detail : '', /インストーラーを取得/);
  }
  const refused = await offered([fullWindowsRelease()], {
    unavailable: 'この場所では更新できません。',
  });
  assert.deepEqual(refused, { available: false, detail: 'この場所では更新できません。' });
  const browserOnly = await offered([fullWindowsRelease()], { installer: undefined });
  assert.equal(browserOnly?.available, false);
  // A Mac applies the same disk image a person would download.
  const mac = await offered([releaseWith(tag, [`irori-0.1.4-${macInstaller}`, 'SHA256SUMS.txt'])], {
    platform: 'darwin',
    arch: 'arm64',
  });
  assert.deepEqual(mac, { available: true });
  const current = await installation({ fetch: publication({}).fetch, currentVersion: '0.1.4' });
  assert.equal((await current.service.check()).install, undefined);
});

test('an update is downloaded through the redirect, verified, staged and then removed', async () => {
  const { fetch, requests, name } = publication({});
  const { service, directory, staged, calls, states } = await installation({ fetch });
  assert.equal((await service.check()).install?.available, true);
  assert.equal(await service.install(), true);
  assert.equal(staged.length, 1);
  assert.equal(path.basename(staged[0].file), name);
  assert.equal(staged[0].version, '0.1.4');
  assert.equal(staged[0].size, publishedBytes.length);
  assert.equal(staged[0].sha1, digest('sha1', publishedBytes));
  assert(staged[0].bytes.equals(publishedBytes));
  await assert.rejects(stat(directory), 'the downloaded bytes are not kept once staged');
  const phases = states.map((state) => state.install.phase);
  assert.deepEqual([...new Set(phases)], ['idle', 'downloading', 'preparing', 'ready']);
  const progress = states.flatMap((state) =>
    state.install.phase === 'downloading' ? [state.install.received] : [],
  );
  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), publishedBytes.length);
  assert.deepEqual(service.state().install, { phase: 'ready', version: '0.1.4' });
  for (const request of requests.slice(1)) {
    assert.equal(request.init?.redirect, 'manual');
    assert.equal(request.init?.credentials, 'omit');
    assert.equal(new Headers(request.init?.headers).has('authorization'), false);
  }
  assert.equal(await service.install(), true, 'a prepared update is not downloaded again');
  assert.equal(staged.length, 1);
  await service.restart();
  assert.deepEqual(calls, ['prepare', 'restart']);
  // A shutdown that stopped after the switch is retried without switching again.
  await service.restart();
  assert.equal(await service.install(), true);
  assert.deepEqual(calls, ['prepare', 'restart']);
});

test('bytes that are not exactly what was published are never staged, and too many are not read to the end', async () => {
  const tag = 'v0.1.4-preview.1';
  const name = windowsPackage(tag);
  const altered = Buffer.from(publishedBytes);
  altered[1000] ^= 1;
  let sent = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent > publishedBytes.length * 50) return controller.close();
      const chunk = new Uint8Array(65_536);
      sent += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });
  const cases: [string, Parameters<typeof publication>[0]][] = [
    ['another checksum', { sums: `${digest('sha256', altered)}  ${name}\n` }],
    ['altered bytes', { body: () => new Response(chunked(altered)) }],
    [
      'no checksum of the package',
      { sums: `${digest('sha256', publishedBytes)}  another.nupkg\n` },
    ],
    ['no checksums', { sums: 'not a checksum line\n' }],
    [
      'one byte more',
      { body: () => new Response(chunked(Buffer.concat([publishedBytes, Buffer.from([1])]))) },
    ],
    ['one byte less', { body: () => new Response(chunked(publishedBytes.subarray(1))) }],
    [
      'another length announced',
      {
        body: () =>
          new Response(chunked(publishedBytes), {
            headers: { 'content-length': String(publishedBytes.length + 1) },
          }),
      },
    ],
    ['a server that keeps sending', { body: () => new Response(endless) }],
    ['a refused download', { body: () => new Response('', { status: 500 }) }],
  ];
  for (const [what, options] of cases) {
    const { fetch } = publication(options);
    const { service, staged, directory } = await installation({ fetch });
    await service.check();
    assert.equal(await service.install(), false, what);
    const state = service.state().install;
    assert.equal(state.phase, 'failed', what);
    assert.match(state.phase === 'failed' ? state.detail : '', /。/, what);
    assert.equal(staged.length, 0, what);
    await assert.rejects(stat(directory), what);
    await assert.rejects(service.restart(), `a failed update cannot restart: ${what}`);
  }
  assert(sent > 0 && sent < publishedBytes.length * 2, `read ${sent} bytes`);
});

test('downloads follow HTTPS redirects only, and not endlessly', async () => {
  for (const redirect of [
    (to: string) => to.replace('https://', 'http://'),
    (to: string) => to.replace('https://', 'https://user:secret@'),
  ]) {
    const { fetch, requests } = publication({ redirect });
    const { service, staged } = await installation({ fetch });
    await service.check();
    assert.equal(await service.install(), false);
    assert.equal(staged.length, 0);
    assert(!requests.some((request) => request.url.startsWith('http://')));
  }
  let hops = 0;
  const looping = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url === officialReleasesEndpoint) return Response.json([fullWindowsRelease()]);
    hops++;
    return new Response(null, { status: 302, headers: { location: `${url}?again` } });
  }) as typeof globalThis.fetch;
  const { service } = await installation({ fetch: looping });
  await service.check();
  assert.equal(await service.install(), false);
  assert(hops <= 6, `followed ${hops} redirects`);
});

test('a download that failed can be tried again, and then finishes', async () => {
  const altered = Buffer.from(publishedBytes);
  altered[1000] ^= 1;
  // The connection damages the first download; the second arrives as it was published.
  const arriving = [altered, publishedBytes];
  const { fetch } = publication({ body: () => new Response(chunked(arriving.shift()!)) });
  const { service, staged } = await installation({ fetch });
  await service.check();
  assert.equal(await service.install(), false);
  assert.equal(service.state().install.phase, 'failed');
  assert.equal(await service.install(), true);
  assert.deepEqual(service.state().install, { phase: 'ready', version: '0.1.4' });
  assert.equal(staged.length, 1);
  assert(staged[0].bytes.equals(publishedBytes));
});

test('a download can be cancelled, and one that stops receiving is abandoned', async (t) => {
  const stalled = () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(publishedBytes.subarray(0, 1000)));
        },
      }),
    );
  /** An installation whose download has received its first bytes and gets no more. */
  const receiving = async () => {
    let arrived = () => {};
    const received = new Promise<void>((resolve) => (arrived = resolve));
    const { service, staged, directory } = await installation({
      fetch: publication({ body: stalled }).fetch,
      onState: ({ install }) => {
        if (install.phase === 'downloading' && install.received > 0) arrived();
      },
    });
    await service.check();
    const pending = service.install();
    assert.equal(service.install(), pending, 'one download at a time');
    await received;
    return { service, staged, directory, pending };
  };
  const cancelled = await receiving();
  await cancelled.service.cancel();
  assert.equal(await cancelled.pending, false);
  assert.deepEqual(cancelled.service.state().install, { phase: 'idle' });
  assert.equal(cancelled.staged.length, 0);
  await assert.rejects(stat(cancelled.directory));

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const idle = await receiving();
  t.mock.timers.tick(59_999);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(idle.service.state().install.phase, 'downloading', 'a slow connection is no error');
  t.mock.timers.tick(1);
  assert.equal(await idle.pending, false);
  const state = idle.service.state().install;
  assert.equal(state.phase, 'failed');
  assert.match(state.phase === 'failed' ? state.detail : '', /ダウンロードが進まなく/);
  assert.equal(idle.staged.length, 0);
});

test('installing needs a check that offered an update this installation can apply', async () => {
  const { fetch } = publication({});
  const unchecked = await installation({ fetch });
  await assert.rejects(unchecked.service.install(), /更新を確認/);
  await assert.rejects(unchecked.service.restart(), /準備ができていません/);
  const current = await installation({ fetch, currentVersion: '0.1.4' });
  await current.service.check();
  await assert.rejects(current.service.install(), /更新を確認/);
  const refused = await installation({ fetch, unavailable: '更新できません。' });
  await refused.service.check();
  await assert.rejects(refused.service.install(), /更新を確認/);
  const failing = await installation({
    fetch,
    prepare: () => {
      throw Error('Squirrel が失敗しました。');
    },
  });
  await failing.service.check();
  assert.equal(await failing.service.install(), false);
  assert.deepEqual(failing.service.state().install, {
    phase: 'failed',
    version: '0.1.4',
    detail: 'Squirrel が失敗しました。',
  });
  await assert.rejects(failing.service.restart());
});

test('automatic checks run shortly after the start and then hourly, stop with their switch, and leave a prepared update alone', async (t) => {
  let requests = 0;
  const { fetch } = publication({});
  const { service, states } = await installation({
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) === officialReleasesEndpoint) requests++;
      return fetch(input, init);
    }) as typeof globalThis.fetch,
  });
  const hour = 60 * 60_000;
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  service.setAutomaticChecks(false);
  t.mock.timers.tick(hour);
  assert.equal(requests, 0);
  assert.equal((await service.check()).status, 'available');
  assert.equal(requests, 1, 'a check the person asks for still runs');
  service.setAutomaticChecks(true);
  t.mock.timers.tick(5000);
  service.setAutomaticChecks(false);
  t.mock.timers.tick(hour);
  assert.equal(requests, 1, 'opting out cancels the startup timer and the interval');

  service.setAutomaticChecks(true);
  t.mock.timers.tick(5000);
  service.setAutomaticChecks(true); // An unrelated preference was saved.
  assert.equal(requests, 1, 'nothing is requested before the delay');
  const told = states.length;
  t.mock.timers.tick(5000);
  assert.equal(requests, 2, 'the first timer was not delayed');
  await service.check(); // Join the pending request.
  assert.equal(requests, 2, 'two checks at once make one request');
  assert.equal(states.length, told + 1);
  assert.equal(states.at(-1)?.check?.status, 'available', 'the window is told the result');
  t.mock.timers.tick(5000);
  assert.equal(requests, 2, 'there is no second timer');
  t.mock.timers.tick(hour - 15_000);
  assert.equal(requests, 3);
  await service.check();
  service.setAutomaticChecks(false);
  t.mock.timers.tick(hour);
  assert.equal(requests, 3);

  // A prepared update keeps the release it was prepared for.
  assert.equal(await service.install(), true);
  service.setAutomaticChecks(true);
  t.mock.timers.tick(2 * hour);
  assert.equal(requests, 3);
  service.setAutomaticChecks(false);
});

test('cleanup removes an unfinished download and what the installer left behind', async () => {
  const { service, directory, calls } = await installation({});
  await mkdir(path.join(directory, '0.1.4'), { recursive: true });
  await writeFile(path.join(directory, '0.1.4', 'partial'), 'x');
  await service.cleanup();
  await assert.rejects(stat(directory));
  assert.deepEqual(calls, ['cleanup']);
});

test('a newer release listed without files is read again from its own assets endpoint', async () => {
  const tag = 'v0.1.4-preview.1';
  const complete = fullWindowsRelease(tag);
  const assetsUrl = (id: number) =>
    `https://api.github.com/repos/DeL-TaiseiOzaki/irori/releases/${id}/assets?per_page=100`;
  const requests: { url: string; init?: RequestInit }[] = [];
  const listed = [
    { ...complete, id: 44, assets: [] },
    { ...release('v0.1.3-preview.1'), id: 43, assets: [] },
    { ...release('v0.1.2-preview.1'), id: 42, assets: [] },
  ];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, init });
    if (url === officialReleasesEndpoint) return Response.json(listed);
    if (url === assetsUrl(44)) return Response.json(complete.assets);
    return new Response('', { status: 404 });
  }) as typeof globalThis.fetch;
  const { service } = await installation({ fetch });
  const result = await service.check();
  assert.equal(result.status, 'available');
  assert.equal(result.release?.tag, tag);
  assert.deepEqual(result.install, { available: true });
  // Only the release that could be offered is looked up; the installed and older ones are not.
  assert.deepEqual(
    requests.map((request) => request.url),
    [officialReleasesEndpoint, assetsUrl(44)],
  );
  assert.equal(requests[1].init?.redirect, 'error');
  assert.equal(requests[1].init?.credentials, 'omit');

  // At most three lookups per check, and a list without ids is taken as it is.
  const many = Array.from({ length: 6 }, (_value, index) => ({
    ...release(`v0.2.${index}-preview.1`),
    id: 100 + index,
    assets: [],
  }));
  let lookups = 0;
  const bounded = await installation({
    fetch: (async (input: string | URL | Request) => {
      if (String(input) === officialReleasesEndpoint) return Response.json(many);
      lookups++;
      return Response.json([]);
    }) as typeof globalThis.fetch,
  });
  assert.equal((await bounded.service.check()).reason, 'unavailable');
  assert.equal(lookups, 3);
  const anonymous = fixture([release('v0.2.0', { assets: [] })]);
  await anonymous.service.check();
  assert.equal(anonymous.requests.length, 1);
});
