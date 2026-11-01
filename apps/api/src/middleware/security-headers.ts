import type { MiddlewareHandler } from 'hono';
import { isNoReferrerPath } from '../paths.js';
import type { AppEnv } from '../types.js';

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const STATIC_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': CSP,
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

/** Adds the security headers to every response: API, error, and static assets alike. */
export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  // Responses from fetchers (ASSETS) or Response.redirect() have immutable headers: rebuild first.
  const res = new Response(c.res.body, c.res);
  for (const [name, value] of Object.entries(STATIC_HEADERS)) res.headers.set(name, value);
  res.headers.set(
    'Referrer-Policy',
    isNoReferrerPath(c.req.path) ? 'no-referrer' : 'strict-origin-when-cross-origin',
  );
  c.res = res;
};
