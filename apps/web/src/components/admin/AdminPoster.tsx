import { Film } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/cn';

/** A version's poster through the admin route; a branded tile when it has none (or has not been made yet). */
export function AdminPoster({ src, className }: { src: string | null; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div
      className={cn(
        'relative aspect-video shrink-0 overflow-hidden rounded-xl bg-(image:--gradient-impact) text-white',
        className,
      )}
    >
      {src && !failed ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="size-full object-cover"
        />
      ) : (
        <span className="grid size-full place-items-center">
          <Film className="size-6 opacity-60" aria-hidden="true" />
        </span>
      )}
    </div>
  );
}
