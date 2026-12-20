import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ComputerStore, type SecureStorage } from '../mobile/src/core/computers';
import { decoderIsFatal, Utf8Decoder } from '../mobile/src/core/utf8';

// The mobile app's storage of pairings and its stand-in for a TextDecoder that
// ignores `fatal`; both are plain TypeScript, so they run here as the app runs them.

function memoryStorage() {
  const items = new Map<string, string>();
  const storage: SecureStorage = {
    getItemAsync: async (key) => items.get(key) ?? null,
    setItemAsync: async (key, value) => void items.set(key, value),
    deleteItemAsync: async (key) => void items.delete(key),
  };
  return { items, storage };
}

/** A small deterministic generator, so a failure names the bytes it failed on. */
function* random(seed: number) {
  for (;;) {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    yield seed;
  }
}

test('the UTF-8 decoder agrees with the platform decoder, fatal or not, whole or streamed', () => {
  const values = random(7);
  const next = (limit: number) => values.next().value! % limit;
  // Bytes near the edges of UTF-8's ranges, where decoders differ.
  const interesting = [
    0x00, 0x24, 0x7f, 0x80, 0xbf, 0xc0, 0xc1, 0xc2, 0xdf, 0xe0, 0xa0, 0xed, 0x9f, 0xef, 0xf0, 0x90,
    0xf4, 0x8f, 0xf5, 0xff, 0xfe,
  ];
  const samples: Uint8Array[] = [
    new TextEncoder().encode('{"ok":true,"text":"日本語 ✓ 𝄞 emoji 😀"}'),
    Uint8Array.of(0xef, 0xbb, 0xbf, 0x41),
    Uint8Array.of(0xc3, 0x28),
    Uint8Array.of(0xed, 0xa0, 0x80),
    Uint8Array.of(0xf0, 0x9f, 0x98),
  ];
  for (let n = 0; n < 3000; n++)
    samples.push(
      Uint8Array.from({ length: next(12) }, () =>
        next(3) ? interesting[next(interesting.length)] : next(256),
      ),
    );
  for (const bytes of samples) {
    const label = `[${[...bytes].map((byte) => byte.toString(16)).join(' ')}]`;
    assert.equal(new Utf8Decoder().decode(bytes), new TextDecoder().decode(bytes), label);
    let expected: string | undefined;
    try {
      expected = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      expected = undefined;
    }
    let actual: string | undefined;
    try {
      actual = new Utf8Decoder('utf-8', { fatal: true }).decode(bytes);
    } catch (error) {
      assert.ok(error instanceof TypeError, label);
      actual = undefined;
    }
    assert.equal(actual, expected, `fatal ${label}`);
    // Streamed in pieces, as a response body arrives.
    const cut = bytes.length ? next(bytes.length + 1) : 0;
    const streamed = new Utf8Decoder();
    const reference = new TextDecoder();
    assert.equal(
      streamed.decode(bytes.subarray(0, cut), { stream: true }) +
        streamed.decode(bytes.subarray(cut)),
      reference.decode(bytes.subarray(0, cut), { stream: true }) +
        reference.decode(bytes.subarray(cut)),
      `streamed ${label} at ${cut}`,
    );
  }
  assert.throws(() => new Utf8Decoder('latin1'), RangeError);
  assert.equal(decoderIsFatal(TextDecoder), true);
  assert.equal(decoderIsFatal(Utf8Decoder as unknown as typeof TextDecoder), true);
  assert.equal(decoderIsFatal(undefined), false);
});

test('pairings are kept apart from their keys, and one room keeps one pairing', async () => {
  const { items, storage } = memoryStorage();
  const store = new ComputerStore(storage);
  assert.deepEqual(await store.list(), []);
  const room = (id: string) => `wss://relay.irori-ai.com/v1/device/${id.repeat(22)}`;

  const key = 'k'.repeat(43);
  const first = await store.add(
    room('a'),
    { deviceId: '0b0b0b0b-1111-4222-8333-444444444444', key, desktop: 'Desk' },
    new Date('2026-12-18T00:00:00Z'),
  );
  assert.deepEqual(await store.list(), [first]);
  // The list holds no key; each key has an item of its own.
  assert.ok(!items.get('irori.computers')!.includes(key));
  assert.deepEqual(await store.credential(first), { deviceId: first.id, key, desktop: 'Desk' });

  await store.rename(first.id, 'Studio');
  assert.equal((await store.list())[0].name, 'Studio');

  // Pairing again with the same computer replaces the old pairing and its key.
  const again = await store.add(room('a'), {
    deviceId: '0c0c0c0c-1111-4222-8333-444444444444',
    key: 'n'.repeat(43),
    desktop: 'Studio',
  });
  assert.deepEqual(
    (await store.list()).map((item) => item.id),
    [again.id],
  );
  assert.equal(await store.credential(first), undefined);

  const other = await store.add(room('b'), {
    deviceId: '0d0d0d0d-1111-4222-8333-444444444444',
    key: 'o'.repeat(43),
    desktop: 'Laptop',
  });
  assert.deepEqual(
    (await store.list()).map((item) => item.id),
    [other.id, again.id],
  );
  await store.remove(again.id);
  assert.deepEqual(
    (await store.list()).map((item) => item.id),
    [other.id],
  );
  assert.equal(items.has(`irori.key.${again.id}`), false);

  // A device id that cannot name a storage item, or a pairing with no relay room, is refused.
  await assert.rejects(store.add(room('c'), { deviceId: '../x', key, desktop: 'Bad' }));
  await assert.rejects(
    store.add('http://100.64.0.3:47213', { deviceId: 'abc', key, desktop: 'Old' }),
  );
  // A pairing from the version that reached a computer's own address is forgotten, with its key.
  const listed = JSON.parse(items.get('irori.computers')!) as unknown[];
  items.set(
    'irori.computers',
    JSON.stringify([
      ...listed,
      {
        id: 'old-pairing',
        base: 'http://100.64.0.3:47213',
        host: '100.64.0.3:47213',
        name: 'Old',
        pairedAt: '2026-12-17T00:00:00.000Z',
      },
    ]),
  );
  items.set('irori.key.old-pairing', 'p'.repeat(43));
  assert.deepEqual(
    (await store.list()).map((item) => item.id),
    [other.id],
  );
  assert.equal(items.has('irori.key.old-pairing'), false);
  assert.ok(!items.get('irori.computers')!.includes('old-pairing'));
  // A damaged list reads as empty.
  items.set('irori.computers', '{not json');
  assert.deepEqual(await store.list(), []);
});
