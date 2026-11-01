import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// Tests run inside workerd. `wrangler.test.jsonc` mirrors the `dev` environment of
// wrangler.jsonc (local D1/R2, fake providers, no AI/Vectorize) without the environment
// warnings wrangler prints for it. Secrets are test-only values supplied here, never real ones.
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.test.jsonc' },
      miniflare: {
        bindings: {
          OTP_PEPPER: 'test-otp-pepper-0123456789abcdef0123456789abcdef',
          SESSION_PEPPER: 'test-session-pepper-0123456789abcdef0123456789',
          PLAYBACK_SECRET: 'test-playback-secret-0123456789abcdef0123456789',
          MEDIA_SECRET: 'test-media-secret-0123456789abcdef0123456789abc',
          BOOTSTRAP_ADMIN_EMAIL: 'admin@mantu.com',
        },
      },
    }),
  ],
});
