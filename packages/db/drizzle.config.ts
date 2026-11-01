import { defineConfig } from 'drizzle-kit';

// Used only to generate SQL (`npm run db:generate`). Migrations are applied by
// `wrangler d1 migrations apply` (and by the test setup), not by drizzle-kit.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/schema.ts',
  out: './migrations',
});
