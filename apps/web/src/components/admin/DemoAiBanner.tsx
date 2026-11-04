import { TriangleAlert } from 'lucide-react';
import { useSettings } from '@/lib/portal';

/** Shown on every admin screen that sends videos to the AI while the provider is the demo one. */
export function DemoAiBanner() {
  const settings = useSettings();
  if (!settings.data?.demoAiBanner) return null;
  return (
    <div
      role="status"
      className="mb-6 flex items-start gap-3 rounded-2xl border border-warning-text/30 bg-warning-soft px-5 py-4 text-warning-text"
    >
      <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <p className="text-sm font-medium">Demo AI: use non-confidential videos only.</p>
    </div>
  );
}
