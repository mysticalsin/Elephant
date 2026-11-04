export interface AuditTarget {
  /** Short noun for the link text: "Video", "Screening". */
  label: string;
  /** Where it leads, or null when nothing useful exists to open (a deleted or internal record). */
  to: string | null;
}

const TAB_OF_KIND: Record<string, string> = {
  service_line: '',
  offer: '?tab=offers',
  use_case: '?tab=use-cases',
};

/** What an audit entry points at, as a link into the app where one makes sense. `null`: no target to show. */
export function auditTarget(
  targetType: string | null,
  targetId: string | null,
  metadata: Record<string, unknown> | null,
): AuditTarget | null {
  if (!targetType) return null;
  const id = targetId ? encodeURIComponent(targetId) : null;
  const meta = metadata ?? {};
  switch (targetType) {
    case 'video':
      return { label: 'Video', to: id ? `/admin/videos/${id}` : null };
    case 'video_version': {
      const videoId = typeof meta['videoId'] === 'string' ? meta['videoId'] : null;
      return {
        label: 'Video version',
        to: videoId ? `/admin/videos/${encodeURIComponent(videoId)}` : null,
      };
    }
    case 'share':
      return { label: 'Screening', to: id ? `/screenings/${id}` : null };
    case 'user':
      return { label: 'User', to: '/admin/users' };
    case 'customer':
      return { label: 'Customer', to: '/admin/settings?tab=customers' };
    case 'taxonomy_term': {
      const kind = typeof meta['kind'] === 'string' ? meta['kind'] : '';
      return { label: 'Term', to: `/admin/settings${TAB_OF_KIND[kind] ?? ''}` };
    }
    case 'ignored_org':
      return { label: 'Not-a-customer entry', to: '/admin/settings?tab=not-a-customer' };
    case 'allowed_domain':
      return { label: 'Sign-in domain', to: '/admin/settings?tab=domains' };
    case 'settings':
      return { label: 'Setting', to: '/admin/settings?tab=retention' };
    case 'privacy':
      return { label: 'Privacy request', to: '/admin/privacy' };
    case 'detection':
      return { label: 'Detection', to: null };
    case 'source_file':
      return { label: 'Source file', to: null };
    case 'upload':
      return { label: 'Upload', to: null };
    default:
      return { label: targetType.replace(/_/g, ' '), to: null };
  }
}
