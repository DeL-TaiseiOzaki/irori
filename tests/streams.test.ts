import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from '../src/host/http';

function fragmented(text: string) {
  const bytes = new TextEncoder().encode(text);
  let index = 0;
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (index === bytes.length) controller.close();
        else controller.enqueue(bytes.subarray(index, ++index));
      },
    }),
  );
}

test('local JSON reads preserve fragmented UTF-8 and reject oversized bodies before completion', async () => {
  assert.deepEqual(await readJson(fragmented('{"text":"日本語"}')), { text: '日本語' });
  assert.equal(await readJson(new Response(null, { status: 204 })), undefined);
  await assert.rejects(readJson(fragmented('{broken')), SyntaxError);
  let cancelled = false,
    reads = 0;
  const response = new Response(
    new ReadableStream({
      pull(controller) {
        reads++;
        controller.enqueue(new Uint8Array(4));
      },
      cancel() {
        cancelled = true;
      },
    }),
  );
  await assert.rejects(readJson(response, 8), /exceeds limit/);
  assert.equal(cancelled, true);
  assert.ok(reads <= 4, 'The body must stop at the limit, allowing one stream-prefetched chunk');
});
