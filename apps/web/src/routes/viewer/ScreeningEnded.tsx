import { VideoOff } from 'lucide-react';
import { ViewerShell } from '@/components/viewer/ViewerShell';

/**
 * Every dead link lands here: revoked, expired, ended, never existed. It says nothing else, so it cannot be used
 * to find out which of those it was, who shared it or what it held.
 */
export function ScreeningEnded() {
  return (
    <ViewerShell>
      <div className="grid flex-1 place-items-center px-6 pb-24 text-center">
        <div className="vx-rise grid max-w-md justify-items-center gap-5">
          <span
            aria-hidden="true"
            className="grid h-16 w-28 place-items-center rounded-full bg-white/10 text-yellow"
          >
            <VideoOff className="size-7" />
          </span>
          <h1 className="text-balance text-4xl text-white sm:text-5xl">This screening has ended</h1>
          <p className="text-balance text-lg text-white/75">
            Ask the person who shared it for a new link.
          </p>
        </div>
      </div>
    </ViewerShell>
  );
}
