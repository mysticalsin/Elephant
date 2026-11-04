import { rmSync } from 'node:fs';
import { request, type FullConfig } from '@playwright/test';
import { ADMIN_STATE } from './fixtures';

/**
 * Runs once, after Playwright has started the servers (scripts/e2e-server.mjs, one per browser project: it builds
 * the SPA, applies every D1 migration to a fresh local database, then serves `wrangler dev --env e2e` with the fake AI
 * and media providers). The migrations also seed the taxonomy (service lines, allowed domains, retention), and the
 * server creates the bootstrap admin at first sign-in (auth.setup.ts), so there is nothing left to insert here.
 * This checks that every server really is the e2e one before any test spends time on it, and drops a session saved by
 * an earlier run (the databases it belonged to are gone).
 */
export default async function globalSetup(config: FullConfig): Promise<void> {
  rmSync(ADMIN_STATE, { force: true });

  const origins = new Set(config.projects.flatMap((p) => (p.use.baseURL ? [p.use.baseURL] : [])));
  if (origins.size === 0) throw new Error('global-setup: no baseURL in the Playwright config');
  for (const baseURL of origins) {
    // The dev outbox exists only when ENVIRONMENT is development or e2e, and answers only once the migrations ran.
    // wrangler serves a self-signed certificate, so the check goes through Playwright's HTTP client.
    const client = await request.newContext({ baseURL, ignoreHTTPSErrors: true });
    try {
      const res = await client.get('/api/dev/outbox?since=0&to=nobody@mantu.com');
      if (!res.ok()) {
        throw new Error(
          `global-setup: ${baseURL} answered ${res.status()} from the dev outbox: not the e2e server, or its database is not migrated`,
        );
      }
    } finally {
      await client.dispose();
    }
  }
}
