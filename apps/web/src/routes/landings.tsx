import { useEffect } from 'react';
import { AmazingLandingStudio } from '@/components/landings/AmazingLandingStudio';

/** Flagship standalone Rain Landing Page Studio (`/landings`). */
export default function LandingsPage() {
  useEffect(() => {
    const previous = document.title;
    document.title = 'Landing Page Studio · Elephant';
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <div data-testid="landings-route" className="w-full">
      <AmazingLandingStudio />
    </div>
  );
}
