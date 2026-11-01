import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import type { AppDeps } from './deps.js';

function createNodeDeps(): AppDeps {
  throw new Error(
    'The Node entry has no platform adapters yet: Postgres, Blob storage and the other Node adapters ' +
      'arrive with the Azure phase (see docs/deploy-azure.md). Run the Cloudflare Worker entry (src/worker.ts) instead.',
  );
}

/** Node entry point (Azure Container Apps). Compiles today; it starts once the Node adapters exist. */
export function startNodeServer(env: NodeJS.ProcessEnv = process.env): void {
  loadConfig(env); // fail on bad configuration before anything else
  const app = createApp(createNodeDeps());
  serve({ fetch: app.fetch, port: Number(env['PORT'] ?? 8080) });
}
