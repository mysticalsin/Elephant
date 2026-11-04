import { Backdrop } from '@/components/brand/Backdrop';
import { Lockup } from '@/components/brand/Logo';

/** Stand-in for the external viewer's screening room. Always dark and cinematic. */
export default function ViewerPage() {
  return (
    <Backdrop>
      <header className="px-6 py-8 sm:px-12">
        <Lockup tone="white" />
      </header>
      <main id="main" className="grid flex-1 place-items-center px-6 pb-24 text-center">
        <div className="grid max-w-md gap-4">
          <h1 className="text-4xl text-white sm:text-5xl">Screening</h1>
          <p className="text-lg text-muted-foreground">Your screening opens on this page.</p>
        </div>
      </main>
    </Backdrop>
  );
}
