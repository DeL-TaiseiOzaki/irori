// The Node an SSH host is sent (ADR 061 D5), from a download that is stood in for here.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { hostNode, shippedPayload } from '../src/host/remote-payload';

const official = Buffer.from('the official Node, as its release pins it');
const name = 'node-fixture-linux.tar.gz';

/** The payload of a packaged irori, with a small release pinned beside the real ones. */
async function shipped(t: TestContext, served: () => Response) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'irori remote payload '));
  hostNode.archives.fixture = {
    name,
    size: official.length,
    sha256: createHash('sha256').update(official).digest('hex'),
  };
  t.after(async () => {
    delete hostNode.archives.fixture;
    await rm(dataDir, { recursive: true, force: true });
  });
  const requested: string[] = [];
  const payload = shippedPayload({
    dataDir,
    bundle: path.join(dataDir, 'vault-host.cjs'),
    packaged: true,
    fetch: async (url) => {
      requested.push(String(url));
      return served();
    },
  });
  const kept = path.join(dataDir, 'vault-host');
  return { payload, requested, kept, archive: path.join(kept, name) };
}
const altered = Buffer.from(official.map((byte, at) => (at === 5 ? byte ^ 1 : byte)));

test('a download that is not the pinned Node is given to no SSH host, and nothing of it is kept', async (t) => {
  const cases: [says: string, body: Buffer, status?: number][] = [
    ['altered', altered],
    ['cut short', official.subarray(0, -1)],
    ['longer', Buffer.concat([official, Buffer.from('!')])],
    ['empty', Buffer.alloc(0)],
    ['an error page', official, 404],
  ];
  for (const [says, body, status = 200] of cases) {
    const { payload, kept } = await shipped(
      t,
      () => new Response(new Uint8Array(body), { status }),
    );
    await assert.rejects(
      payload.node('fixture'),
      /一致しませんでした|ダウンロードできませんでした/,
      says,
    );
    assert.deepEqual(await readdir(kept).catch(() => []), [], says);
  }
});

test('the Node kept from before is sent only while it is still the pinned one', async (t) => {
  let served = altered;
  const { payload, requested, kept, archive } = await shipped(
    t,
    () => new Response(new Uint8Array(served)),
  );
  await mkdir(kept);
  await writeFile(archive, altered);
  await assert.rejects(payload.node('fixture'), /一致しませんでした/);
  // Fetched again, it takes the damaged one's place.
  served = official;
  const sent = await payload.node('fixture');
  assert.deepEqual(sent, { archive, member: 'node-fixture-linux/bin/node' });
  assert.deepEqual(await readFile(archive), official);
  // Whole, it is not fetched again.
  await payload.node('fixture');
  assert.deepEqual(requested, Array(2).fill(`https://nodejs.org/dist/${hostNode.version}/${name}`));
  // Damaged after it was used, it is not sent as it is.
  await writeFile(archive, altered);
  await payload.node('fixture');
  assert.deepEqual(await readFile(archive), official);
  assert.equal(requested.length, 3);
});
