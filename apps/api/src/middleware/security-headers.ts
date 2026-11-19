import type { MiddlewareHandler } from 'hono';
import { isApiPath, isNoReferrerPath } from '../paths.js';
import type { AppEnv } from '../types.js';

const CSP = [
  "default-src 'self'",
  // Tesseract compiles its WebAssembly in the page. This allows that compile and does not
  // allow JavaScript eval. The wasm, the worker and the English data are served from this origin.
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "style-src-attr 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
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
  // Assigning first matters: Hono's `c.res` setter copies the previous response's headers over the
  // new one, so setting headers beforehand would let a handler or asset response override ours.
  // The rebuild also makes headers mutable on fetcher (ASSETS) and Response.redirect() responses.
  c.res = new Response(c.res.body, c.res);
  const headers = c.res.headers;
  for (const [name, value] of Object.entries(STATIC_HEADERS)) headers.set(name, value);
  // API answers carry personal data: unless a route chose its own policy (posters, segments), nothing is cached.
  if (isApiPath(c.req.path) && !headers.has('Cache-Control'))
    headers.set('Cache-Control', 'no-store');
  headers.set(
    'Referrer-Policy',
    isNoReferrerPath(c.req.path) ? 'no-referrer' : 'strict-origin-when-cross-origin',
  );
};
