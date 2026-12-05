import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';

export default defineConfig({
  test: {
    projects: [
      {
        // Worker + D1 tests run inside the real workerd runtime (Miniflare).
        plugins: [
          cloudflareTest(async () => ({
            wrangler: { configPath: './wrangler.jsonc' },
            miniflare: {
              bindings: {
                ADMIN_CODE: 'test-admin-code',
                PURCHASE_CODE: 'test-purchase-code',
                TEST_MIGRATIONS: await readD1Migrations(path.join(__dirname, 'migrations')),
              },
            },
          })),
        ],
        test: { name: 'worker', include: ['test/**/*.test.ts'], setupFiles: ['./test/setup.ts'] },
      },
      {
        // Pure frontend logic: plain Node.
        test: { name: 'web', include: ['src/**/*.test.ts'], environment: 'node' },
      },
    ],
  },
});
