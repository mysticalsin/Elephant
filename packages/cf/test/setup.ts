import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:test';

// Runs before every test file, inside workerd. Idempotent (tracked in d1_migrations).
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
