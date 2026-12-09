import { AppError } from '@vision/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppDeps } from '../deps.js';
import {
  completePublicEnvelopeSignature,
  getPublicEnvelopeByToken,
  getPublicSealedPdfByToken,
  seedDocuSignWorkspace,
  SignPublicError,
} from '../gtm-embedded/docusign.js';
import { isFeatureEnabled } from '../gtm-embedded/governance.js';
import { seedTenantWorkspace, upgradeTenantWorkspaceV1ToV2 } from '../gtm-embedded/seed.js';
import { ensureInitialized, ensureSchema, extractD1Client } from '../gtm-embedded/store.js';
import type { AppEnv } from '../types.js';
import { parseJson } from '../validate.js';

const DEFAULT_TENANT_ID = 'local';
const SIGN_TOKEN_RE = /^[A-Za-z0-9_-]{12,80}$/;
const COMPLETE_LIMIT_PER_HOUR = 24;
const HOUR_MS = 60 * 60 * 1000;

const PublicSignCompleteBody = z.object({
  consent_accepted: z.boolean().refine((v) => v === true, {
    message: 'Electronic signature consent must be accepted to complete signing.',
  }),
  signature_data_url: z.string().trim().min(32, 'Signature image is required').max(750_000),
  signature_type: z.enum(['drawn', 'typed', 'uploaded']),
  typed_name: z.string().trim().max(160).optional(),
  field_values: z
    .record(z.string().max(120), z.union([z.string().max(2000), z.boolean()]))
    .default({}),
});

/**
 * Public e-signature routes for external recipients (no staff login required):
 * - `GET /api/public/sign/:token`: returns sanitized envelope & assigned fields for the token holder.
 * - `GET /api/public/sign/:token/sealed-pdf`: returns the binary sealed PDF for the signing room envelope.
 * - `POST /api/public/sign/:token/complete`: validates consent, signature image, and required fields,
 *   seals the agreement with SHA-256, auto-advances linked CRM deals, and returns the completion certificate.
 */
export function publicSignRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  async function initSignStore(): Promise<{
    d1: D1Database;
    tenantId: string;
    nowMs: number;
  }> {
    if (deps.gtmV2Proxy?.embedded !== true) {
      throw new AppError('unavailable', 'E-signature service is not configured.');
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
    await ensureSchema(d1);
    await seedDocuSignWorkspace(d1, tenantId, nowMs);
    return { d1, tenantId, nowMs };
  }

  app.get('/api/public/sign/:token', async (c) => {
    c.header('Cache-Control', 'no-store');
    const token = (c.req.param('token') ?? '').trim();
    if (!SIGN_TOKEN_RE.test(token)) {
      return c.json(
        {
          error: {
            code: 'not_found',
            message: 'Signing link is invalid, voided, or expired.',
          },
        },
        404,
      );
    }

    if (deps.gtmV2Proxy?.embedded !== true) {
      return c.json({ error: { code: 'unavailable', message: 'E-signature service is not configured.' } }, 503);
    }

    const { d1, tenantId, nowMs } = await initSignStore();
    const payload = await getPublicEnvelopeByToken(d1, tenantId, token, nowMs);
    if (!payload) {
      return c.json(
        {
          error: {
            code: 'not_found',
            message: 'Signing link is invalid, voided, or expired.',
          },
        },
        404,
      );
    }

    return c.json(payload, 200);
  });

  app.get('/api/public/sign/:token/sealed-pdf', async (c) => {
    const token = (c.req.param('token') ?? '').trim();
    if (!SIGN_TOKEN_RE.test(token)) {
      return c.json(
        {
          error: {
            code: 'not_found',
            message: 'Signing link is invalid, voided, or expired.',
          },
        },
        404,
      );
    }

    if (deps.gtmV2Proxy?.embedded !== true) {
      return c.json({ error: { code: 'unavailable', message: 'E-signature service is not configured.' } }, 503);
    }

    const { d1, tenantId, nowMs } = await initSignStore();
    const result = await getPublicSealedPdfByToken(d1, tenantId, token, nowMs);
    if (!result) {
      return c.json(
        {
          error: {
            code: 'not_found',
            message: 'Signing link is invalid, voided, or expired.',
          },
        },
        404,
      );
    }

    return new Response(new Uint8Array(result.bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${result.filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  });

  app.post('/api/public/sign/:token/complete', async (c) => {
    c.header('Cache-Control', 'no-store');
    const token = (c.req.param('token') ?? '').trim();
    if (!SIGN_TOKEN_RE.test(token)) {
      return c.json(
        {
          error: {
            code: 'not_found',
            message: 'Signing link is invalid, voided, or expired.',
          },
        },
        404,
      );
    }

    if (deps.rateLimiter) {
      const hit = await deps.rateLimiter.hit(
        `public:sign:complete:${c.var.ipPrefix}`,
        COMPLETE_LIMIT_PER_HOUR,
        HOUR_MS,
      );
      if (!hit.allowed) {
        throw new AppError(
          'rate_limited',
          'Too many signature attempts. Please wait a moment and try again.',
          { retryAfterMs: hit.retryAfterMs },
        );
      }
    }

    if (deps.gtmV2Proxy?.embedded !== true) {
      return c.json({ error: { code: 'unavailable', message: 'E-signature service is not configured.' } }, 503);
    }

    const { d1, tenantId, nowMs } = await initSignStore();
    if (!(await isFeatureEnabled(d1, tenantId, 'public_sign'))) {
      return c.json(
        {
          code: 'feature_disabled',
          error: {
            code: 'feature_disabled',
            message: 'Public agreement signing is temporarily disabled by an administrator.',
          },
        },
        503,
      );
    }

    const body = await parseJson(c, PublicSignCompleteBody);

    try {
      const result = await completePublicEnvelopeSignature(
        d1,
        tenantId,
        token,
        {
          consent_accepted: body.consent_accepted,
          signature_data_url: body.signature_data_url,
          signature_type: body.signature_type,
          typed_name: body.typed_name,
          field_values: body.field_values,
        },
        {
          ipPrefix: c.var.ipPrefix ?? 'unknown',
          userAgent: c.req.header('user-agent') ?? 'unknown',
        },
        nowMs,
      );
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof SignPublicError) {
        const status = err.status as 400 | 404 | 409 | 410;
        return c.json(
          {
            error: {
              code: err.code,
              message: err.message,
            },
          },
          status,
        );
      }
      throw err;
    }
  });

  return app;
}
