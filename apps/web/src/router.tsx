import {
  Film,
  LayoutDashboard,
  ListChecks,
  Lock,
  MonitorPlay,
  ScrollText,
  Settings,
  Share2,
  Upload,
  Users,
  ChartColumn,
  type LucideIcon,
} from 'lucide-react';
import type { QueryClient } from '@tanstack/react-query';
import type { ComponentType } from 'react';
import { createBrowserRouter, type RouteObject } from 'react-router';
import { fetchMe } from '@/lib/auth';
import { ME_KEY } from '@/lib/query';
import { RequireAdmin, RequireUser, Splash } from '@/components/guards';
import { AppShell } from '@/components/shell/AppShell';
import { NotFoundPage } from '@/routes/not-found';
import RouteError from '@/routes/route-error';

interface Stub {
  path?: string;
  index?: true;
  title: string;
  description: string;
  icon: LucideIcon;
  emptyTitle: string;
  emptyDescription: string;
}

/** A route whose page a later task builds. The module is lazy, like every page. */
function stub({ path, index, ...page }: Stub): RouteObject {
  const load: RouteObject['lazy'] = async () => {
    const { PlaceholderPage } = await import('@/routes/placeholder');
    return { element: <PlaceholderPage {...page} /> };
  };
  return index ? { index: true, lazy: load } : { path: path ?? '', lazy: load };
}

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

  stub({
    path: 'screenings',
    title: 'My screenings',
    description: 'The links you have shared, and who has watched them.',
    icon: MonitorPlay,
    emptyTitle: 'No screenings yet',
    emptyDescription: 'Open a video and choose Share to create your first screening.',
  }),
  stub({
    path: 'screenings/new',
    title: 'New screening',
    description: 'Pick videos, add recipients and set an expiry.',
    icon: MonitorPlay,
    emptyTitle: 'Nothing to share yet',
    emptyDescription: 'Add videos from the library to start a screening.',
  }),
  stub({
    path: 'screenings/:id',
    title: 'Screening',
    description: 'Recipients, views and expiry for this screening.',
    icon: MonitorPlay,
    emptyTitle: 'Screening not available',
    emptyDescription: 'Open one of your screenings to see its activity here.',
  }),
];

const adminPages = (): RouteObject[] => [
  stub({
    index: true,
    title: 'Dashboard',
    description: 'Processing, review and sharing at a glance.',
    icon: LayoutDashboard,
    emptyTitle: 'Nothing to report yet',
    emptyDescription: 'Activity appears here once videos are uploaded and shared.',
  }),
  stub({
    path: 'upload',
    title: 'Upload',
    description: 'Add final-cut videos to the library.',
    icon: Upload,
    emptyTitle: 'No uploads in progress',
    emptyDescription: 'Uploads and their processing status appear here.',
  }),
  stub({
    path: 'review',
    title: 'Review queue',
    description: 'Check what Vision detected before a video is published.',
    icon: ListChecks,
    emptyTitle: 'The queue is clear',
    emptyDescription: 'Processed videos wait here for review before publishing.',
  }),
  stub({
    path: 'review/:id',
    title: 'Review',
    description: 'Confirm customers, people and sensitive content.',
    icon: ListChecks,
    emptyTitle: 'Nothing to review',
    emptyDescription: 'Open a video from the review queue to review it here.',
  }),
  stub({
    path: 'videos',
    title: 'Videos',
    description: 'Every video in the library, published or not.',
    icon: Film,
    emptyTitle: 'No videos yet',
    emptyDescription: 'Upload a video to add it to the library.',
  }),
  stub({
    path: 'videos/:id',
    title: 'Edit video',
    description: 'Details, versions and source files.',
    icon: Film,
    emptyTitle: 'Video not available',
    emptyDescription: 'Open a video from the video list to edit it here.',
  }),
  stub({
    path: 'screenings',
    title: 'All screenings',
    description: 'Every screening created by anyone at Mantu.',
    icon: Share2,
    emptyTitle: 'No screenings yet',
    emptyDescription: 'Screenings appear here as soon as staff share videos.',
  }),
  stub({
    path: 'analytics',
    title: 'Analytics',
    description: 'How screenings are watched.',
    icon: ChartColumn,
    emptyTitle: 'No views yet',
    emptyDescription: 'Viewing figures appear once recipients watch a screening.',
  }),
  stub({
    path: 'users',
    title: 'Users',
    description: 'Who can sign in to Vision, and their role.',
    icon: Users,
    emptyTitle: 'No users yet',
    emptyDescription: 'People appear here after their first sign-in.',
  }),
  stub({
    path: 'settings',
    title: 'Settings',
    description: 'Allowed domains, customer and taxonomy lists.',
    icon: Settings,
    emptyTitle: 'Nothing to configure yet',
    emptyDescription: 'Domains, customers and service lines are managed here.',
  }),
  stub({
    path: 'audit',
    title: 'Audit log',
    description: 'A record of sensitive actions.',
    icon: ScrollText,
    emptyTitle: 'No entries yet',
    emptyDescription: 'Sensitive actions are recorded here as they happen.',
  }),
  stub({
    path: 'privacy',
    title: 'Privacy',
    description: 'Export or erase everything held for an email address.',
    icon: Lock,
    emptyTitle: 'No requests yet',
    emptyDescription: 'Search for an email address to export or erase its data.',
  }),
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
