import { PlugZap, ServerOff } from 'lucide-react';
import { gtmCoreOfflineReason } from '@/lib/gtm-v2';

export interface GtmCoreStatusBannerProps {
  errors: readonly unknown[];
}

/**
 * Crisp non-blocking callout displayed when the Rust GTM Core container is not yet
 * configured (HTTP 503 `gtm_core_unconfigured`) or temporarily unreachable (HTTP 502).
 */
export function GtmCoreStatusBanner({ errors }: GtmCoreStatusBannerProps) {
  const reason = gtmCoreOfflineReason(errors);
  if (!reason) return null;

  if (reason === 'unconfigured') {
    return (
      <div
        role="status"
        className="flex items-start gap-3 rounded-[6px] border border-warning-text/30 bg-warning-soft px-4 py-3.5 text-sm text-warning-text"
      >
        <PlugZap className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <p className="font-semibold">GTM Core service is not connected yet.</p>
          <p className="text-xs leading-relaxed opacity-90">
            Configure <code className="rounded bg-card/70 px-1.5 py-0.5 font-mono">GTM_CORE_URL</code>{' '}
            and{' '}
            <code className="rounded bg-card/70 px-1.5 py-0.5 font-mono">GTM_EDGE_HMAC_SECRET</code>{' '}
            to activate live workspaces.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-[6px] border border-danger/30 bg-danger-soft px-4 py-3.5 text-sm text-danger"
    >
      <ServerOff className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 space-y-1">
        <p className="font-semibold">GTM Core service is temporarily unreachable.</p>
        <p className="text-xs leading-relaxed opacity-90">
          The workspace controls remain visible while upstream connectivity recovers. Retry in a
          moment.
        </p>
      </div>
    </div>
  );
}
