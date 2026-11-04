/**
 * Production serves TLS only. Cloudflare answers plain http on workers.dev (and on any zone without "Always Use
 * HTTPS"), and an HSTS header sent over http is ignored by browsers, so the Worker closes the gap itself: a plain-http
 * read is redirected to https, a plain-http write is refused. `.dev` hosts are HSTS-preloaded in browsers, which makes
 * this a backstop for other clients, not the first line.
 */
export function httpsRedirect(request: Request, environment: string): Response | null {
  if (environment !== 'production') return null;
  const url = new URL(request.url);
  if (url.protocol !== 'http:') return null;
  if (request.method === 'GET' || request.method === 'HEAD') {
    url.protocol = 'https:';
    return new Response(null, {
      status: 308,
      headers: { Location: url.toString(), 'Cache-Control': 'no-store' },
    });
  }
  return Response.json(
    { error: { code: 'https_required', message: 'Use https' } },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  );
}
