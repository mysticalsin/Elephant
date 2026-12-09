import { AppError, enforceOtpVerifyLimit } from '@vision/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps } from '../deps.js';
import {
  getPublicStudioLandingBySlug,
  getPublicStudioLandingReadOnlyBySlug,
  submitPublicStudioLandingLead,
} from '../gtm-embedded/ai-gateway.js';
import { isFeatureEnabled } from '../gtm-embedded/governance.js';
import { renderLandingLlmsTxt } from '../gtm-embedded/landing-cro.js';
import { seedTenantWorkspace, upgradeTenantWorkspaceV1ToV2 } from '../gtm-embedded/seed.js';
import { ensureInitialized, extractD1Client } from '../gtm-embedded/store.js';
import type { AppEnv } from '../types.js';
import { parseJson } from '../validate.js';

const DEFAULT_TENANT_ID = 'local';
const PUBLIC_SLUG_RE = /^[a-z0-9-]{3,80}$/;

const PublicStudioLandingLeadBody = z.object({
  name: z.string().trim().min(1, 'Name is required').max(160),
  email: z.string().trim().email('Valid email address is required').max(254),
  company: z.string().trim().max(160).optional(),
  role: z.string().trim().max(120).optional(),
  note: z.string().trim().max(1500).optional(),
});

function validatePublicSlug(raw: string | undefined): string {
  const slug = (raw ?? '').trim().toLowerCase();
  if (!PUBLIC_SLUG_RE.test(slug) || slug.includes('montu')) {
    throw new AppError('not_found', 'Landing page not found');
  }
  return slug;
}

/**
 * Public Studio Landing routes backed by ElephantStore SQLite:
 * - `GET /api/public/studio-landings/:slug`: returns a published `StudioLandingRecord` (404 for drafts/unknown/forbidden slugs) and increments view count.
 * - `GET /api/public/studio-landings/:slug/llms.txt` and `GET /p/:slug/llms.txt`: renders citation-ready Markdown executive dossier (`text/markdown; charset=utf-8`).
 * - `POST /api/public/studio-landings/:slug/lead`: rate-limited public lead capture writing directly into Elephant CRM (`companies`, `contacts`, `deals`, `activities`).
 */
export function publicStudioLandingRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  async function initEmbeddedStore(): Promise<{
    d1: D1Database;
    tenantId: string;
    nowMs: number;
  }> {
    if (deps.gtmV2Proxy?.embedded !== true) {
      throw new AppError('unavailable', 'gtm_core_unconfigured');
    }
    const d1 = extractD1Client(deps.db);
    const tenantId = deps.gtmV2Proxy.tenantId?.trim() || DEFAULT_TENANT_ID;
    const nowMs = deps.clock.now();
    await ensureInitialized(
      d1,
      tenantId,
      () => seedTenantWorkspace(d1, tenantId, nowMs, deps.config.appOrigin),
      () => upgradeTenantWorkspaceV1ToV2(d1, tenantId, nowMs, deps.config.appOrigin),
    );
    return { d1, tenantId, nowMs };
  }

  async function serveLlmsTxt(rawSlug: string | undefined, reqUrl: string): Promise<Response> {
    if (deps.gtmV2Proxy?.embedded !== true) {
      return new Response('GTM runtime is unconfigured.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    const slug = validatePublicSlug(rawSlug);
    const { d1, tenantId, nowMs } = await initEmbeddedStore();
    const landing = await getPublicStudioLandingReadOnlyBySlug(d1, tenantId, slug, nowMs);
    if (!landing) {
      throw new AppError('not_found', 'Landing page not found');
    }
    const origin = new URL(reqUrl).origin;
    const markdown = renderLandingLlmsTxt(landing, origin);
    return new Response(markdown, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
    });
  }

  app.get('/api/public/studio-landings/:slug/llms.txt', async (c) => {
    return serveLlmsTxt(c.req.param('slug'), c.req.url);
  });

  app.get('/p/:slug/llms.txt', async (c) => {
    return serveLlmsTxt(c.req.param('slug'), c.req.url);
  });

  app.get('/api/public/studio-landings/:slug', async (c) => {
    c.header('Cache-Control', 'no-store');
    if (deps.gtmV2Proxy?.embedded !== true) {
      return c.json({ error: 'gtm_core_unconfigured' }, 503);
    }

    const slug = validatePublicSlug(c.req.param('slug'));
    const { d1, tenantId, nowMs } = await initEmbeddedStore();
    const landing = await getPublicStudioLandingBySlug(d1, tenantId, slug, nowMs);
    if (!landing) {
      throw new AppError('not_found', 'Landing page not found');
    }

    return c.json(landing);
  });

  app.post('/api/public/studio-landings/:slug/lead', async (c) => {
    c.header('Cache-Control', 'no-store');
    await enforceOtpVerifyLimit(deps.rateLimiter, {
      scope: 'viewer',
      ip: c.req.header('CF-Connecting-IP'),
    });

    if (deps.gtmV2Proxy?.embedded !== true) {
      return c.json({ error: 'gtm_core_unconfigured' }, 503);
    }

    const slug = validatePublicSlug(c.req.param('slug'));
    const { d1, tenantId, nowMs } = await initEmbeddedStore();
    if (!(await isFeatureEnabled(d1, tenantId, 'public_leads'))) {
      return c.json(
        {
          code: 'feature_disabled',
          error: 'Public lead capture is temporarily disabled by an administrator.',
        },
        503,
      );
    }
    const body = await parseJson(c, PublicStudioLandingLeadBody);

    const result = await submitPublicStudioLandingLead(d1, tenantId, slug, body, nowMs);
    if (!result) {
      throw new AppError('not_found', 'Landing page not found');
    }

    return c.json(result, 201);
  });

  return app;
}
