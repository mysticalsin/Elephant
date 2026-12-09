const ROUTE_CHUNK_LOADERS: Readonly<Record<string, () => Promise<unknown>>> = {
  '/': () => import('@/routes/home'),
  '/tasks': () => import('@/routes/macro/tasks'),
  '/chat': () => import('@/routes/macro/chat'),
  '/docs': () => import('@/routes/macro/docs'),
  '/calendar': () => import('@/routes/macro/calendar'),
  '/gtm/crm': () => import('@/routes/gtm/crm'),
  '/gtm/events': () => import('@/routes/gtm/events'),
  '/gtm/outbound': () => import('@/routes/gtm/outbound'),
  '/gtm/inbox': () => import('@/routes/gtm/inbox'),
  '/gtm/skills': () => import('@/routes/gtm/skills'),
  '/gtm/agent': () => import('@/routes/gtm/agent'),
  '/gtm/connections': () => import('@/routes/gtm/connections'),
  '/gtm/ops': () => import('@/routes/gtm/ops'),
  '/landings': () => import('@/routes/landings'),
  '/sign': () => import('@/routes/sign-studio'),
  '/claude': () => import('@/routes/claude-studio'),
  '/library': () => import('@/routes/library'),
};

const prefetchedRoutes = new Set<string>();

function normalizeRoutePath(path: string): string {
  const withoutQuery = path.split(/[?#]/)[0] ?? path;
  if (withoutQuery.length > 1 && withoutQuery.endsWith('/')) {
    return withoutQuery.slice(0, -1);
  }
  return withoutQuery || '/';
}

/**
 * Pre-warms the matching lazy route module chunk on hover or keyboard focus.
 * Guarded by an idempotent Set so repeated pointer/focus events do zero duplicate work.
 */
export function prefetchRouteChunk(path: string): void {
  const normalized = normalizeRoutePath(path);
  if (prefetchedRoutes.has(normalized)) return;
  const load = ROUTE_CHUNK_LOADERS[normalized];
  if (!load) return;
  prefetchedRoutes.add(normalized);
  void load().catch(() => {
    prefetchedRoutes.delete(normalized);
  });
}
