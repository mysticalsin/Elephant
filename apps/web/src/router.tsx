import type { QueryClient } from '@tanstack/react-query';
import type { ComponentType } from 'react';
import { Navigate, createBrowserRouter, useSearchParams, type RouteObject } from 'react-router';
import { fetchMe } from '@/lib/auth';
import { ME_KEY } from '@/lib/query';
import { RequireAdmin, RequireUser, Splash } from '@/components/guards';
import { AppShell } from '@/components/shell/AppShell';
import { NotFoundPage } from '@/routes/not-found';
import RouteError from '@/routes/route-error';

/** A page in its own lazily loaded module (default export). */
const lazyPage = (path: string, load: () => Promise<{ default: ComponentType }>): RouteObject => ({
  path,
  lazy: async () => ({ Component: (await load()).default }),
});

const staffPages = (): RouteObject[] => [
  {
    index: true,
    lazy: async () => ({ Component: (await import('@/routes/home')).default }),
  },
  lazyPage('customers', () => import('@/routes/customers')),
  lazyPage('customers/:id', () => import('@/routes/customer')),
  lazyPage('anonymised', () => import('@/routes/anonymised')),
  lazyPage('search', () => import('@/routes/search')),
  lazyPage('videos/:id', () => import('@/routes/video')),

  lazyPage('screenings', () => import('@/routes/screenings')),
  lazyPage('screenings/new', () => import('@/routes/screening-new')),
  lazyPage('screenings/:id', () => import('@/routes/screening-detail')),
];

const adminPages = (): RouteObject[] => [
  {
    index: true,
    lazy: async () => ({ Component: (await import('@/routes/admin/dashboard')).default }),
  },
  lazyPage('upload', () => import('@/routes/admin/upload')),
  lazyPage('review', () => import('@/routes/admin/review-queue')),
  lazyPage('review/:videoId', () => import('@/routes/admin/review')),
  lazyPage('videos', () => import('@/routes/admin/videos')),
  lazyPage('videos/:id', () => import('@/routes/admin/video-edit')),
  lazyPage('screenings', () => import('@/routes/admin/all-screenings')),
  lazyPage('analytics', () => import('@/routes/admin/analytics')),
  lazyPage('users', () => import('@/routes/admin/users')),
  lazyPage('settings', () => import('@/routes/admin/settings')),
  {
    path: 'integrations/mcp',
    Component: () => <Navigate to="/admin/settings?tab=integrations" replace />,
  },
  {
    path: 'privacy-security',
    Component: function PrivacyRedirect() {
      const [params] = useSearchParams();
      const next = new URLSearchParams(params);
      next.set('tab', 'privacy');
      return <Navigate to={`/admin/settings?${next.toString()}`} replace />;
    },
  },
  lazyPage('audit', () => import('@/routes/admin/audit')),
  lazyPage('privacy', () => import('@/routes/admin/privacy')),
];

/**
 * Admin routes answer a 404 to anyone else before any admin module or data loads: the area does not reveal
 * itself, and nothing under /api/admin is requested for a member. (The API enforces the role regardless.)
 */
async function assertAdmin(client: QueryClient): Promise<null> {
  const me = await client.ensureQueryData({
    queryKey: ME_KEY,
    queryFn: fetchMe,
    staleTime: 5 * 60_000,
  });
  if (me?.role !== 'admin') throw new Response(null, { status: 404, statusText: 'Not Found' });
  return null;
}

/** The loader runs in parallel with lazy modules, so each admin page checks the role before loading its code. */
function gateLazy(route: RouteObject, client: QueryClient): RouteObject {
  const load = route.lazy as (() => Promise<Partial<RouteObject>>) | undefined;
  if (!load) return route;
  return {
    ...route,
    lazy: async () => {
      await assertAdmin(client);
      return load();
    },
  } as RouteObject;
}

export const createRoutes = (client: QueryClient): RouteObject[] => [
  {
    path: '/sign-in',
    lazy: async () => ({ Component: (await import('@/routes/sign-in')).default }),
    HydrateFallback: Splash,
    errorElement: <RouteError />,
  },
  {
    // Case-sensitive on purpose: share tokens are case-sensitive and `/S/...` must not open a screening.
    path: '/s/:token',
    caseSensitive: true,
    lazy: async () => ({ Component: (await import('@/routes/viewer')).default }),
    HydrateFallback: Splash,
    errorElement: <RouteError />,
  },
  {
    path: '/s/:token/privacy',
    caseSensitive: true,
    lazy: async () => ({ Component: (await import('@/routes/viewer/ScreeningPrivacy')).default }),
    HydrateFallback: Splash,
    errorElement: <RouteError />,
  },
  {
    element: <RequireUser />,
    HydrateFallback: Splash,
    children: [
      {
        element: <AppShell />,
        errorElement: <RouteError />,
        children: [
          ...staffPages(),
          {
            path: 'admin',
            element: <RequireAdmin />,
            loader: () => assertAdmin(client),
            errorElement: <RouteError />,
            children: adminPages().map((route) => gateLazy(route, client)),
          },
        ],
      },
    ],
  },
  {
    path: '*',
    Component: NotFoundPage,
  },
];

export const createAppRouter = (client: QueryClient) => createBrowserRouter(createRoutes(client));
