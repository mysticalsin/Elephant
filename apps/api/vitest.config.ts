import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const dir = path.dirname(fileURLToPath(import.meta.url));

// Tests run inside workerd. `wrangler.test.jsonc` mirrors the `dev` environment of
// wrangler.jsonc (local D1/R2, fake providers, no AI/Vectorize) without the environment
// warnings wrangler prints for it. Secrets are test-only values supplied here, never real ones.
// The D1 schema comes from the same migrations production uses (packages/db/migrations),
// applied by test/setup.ts before each test file.
export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(dir, '../../packages/db/migrations'));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.test.jsonc' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            OTP_PEPPER: 'test-otp-pepper-0123456789abcdef0123456789abcdef',
            SESSION_PEPPER: 'test-session-pepper-0123456789abcdef0123456789',
            PLAYBACK_SECRET: 'test-playback-secret-0123456789abcdef0123456789',
            MEDIA_SECRET: 'test-media-secret-0123456789abcdef0123456789abc',
            SHARE_LINK_KEY: 'test-share-link-key-0123456789abcdef0123456789',
            MEDIA_TOKEN_SECRET: 'test-media-token-secret-0123456789abcdef012345',
            BOOTSTRAP_ADMIN_EMAIL: 'admin@mantu.com',
          },
        },
      }),
    ],
    test: { setupFiles: ['./test/setup.ts'] },
  };
});
