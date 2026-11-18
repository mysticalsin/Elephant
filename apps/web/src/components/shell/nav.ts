import {
  Cable,
  ChartColumn,
  Building2,
  Clapperboard,
  Film,
  LayoutDashboard,
  ListChecks,
  Lock,
  MonitorPlay,
  ScrollText,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  Upload,
  Users,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Match the path exactly (the Library home and the admin dashboard). */
  end?: boolean;
}

export const STAFF_NAV: readonly NavItem[] = [
  { to: '/', label: 'Library', icon: Clapperboard, end: true },
  { to: '/customers', label: 'Customers', icon: Building2 },
  { to: '/anonymised', label: 'Anonymised', icon: ShieldCheck },
  { to: '/search', label: 'Search', icon: Search },
  { to: '/screenings', label: 'My screenings', icon: MonitorPlay },
];

export const ADMIN_NAV: readonly NavItem[] = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/admin/upload', label: 'Upload', icon: Upload },
  { to: '/admin/review', label: 'Review queue', icon: ListChecks },
  { to: '/admin/videos', label: 'Videos', icon: Film },
  { to: '/admin/screenings', label: 'All screenings', icon: Share2 },
  { to: '/admin/analytics', label: 'Analytics', icon: ChartColumn },
  { to: '/admin/users', label: 'Users', icon: Users },
  { to: '/admin/settings', label: 'Settings', icon: Settings },
  { to: '/admin/integrations/mcp', label: 'MCP Connections', icon: Cable },
  { to: '/admin/privacy-security', label: 'Privacy and security', icon: ShieldCheck },
  { to: '/admin/audit', label: 'Audit log', icon: ScrollText },
  { to: '/admin/privacy', label: 'Privacy', icon: Lock },
];
