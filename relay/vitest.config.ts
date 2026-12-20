import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        // The room logic alone, in Node, as the desktop's tests run it.
        test: { name: 'room', include: ['test/room.test.ts'], environment: 'node' },
      },
      {
        // The Worker and its Durable Object in workerd, configured from wrangler.jsonc.
        plugins: [cloudflareTest({ wrangler: { configPath: './wrangler.jsonc' } })],
        test: { name: 'worker', include: ['test/worker.test.ts'] },
      },
    ],
  },
});
