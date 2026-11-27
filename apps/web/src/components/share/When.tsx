import { useEffect, useState } from 'react';
import { formatDateTime, formatRelative } from '@/lib/format';

/** A moment as relative text ("3 hours ago") with the exact date and time on hover and for assistive tech. */
export function When({ ms, className }: { ms: number; className?: string }) {
  const [, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [ms]);

  return (
    <time dateTime={new Date(ms).toISOString()} title={formatDateTime(ms)} className={className}>
      {formatRelative(ms)}
    </time>
  );
}
