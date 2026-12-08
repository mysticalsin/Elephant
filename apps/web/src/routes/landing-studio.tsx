import { useEffect } from 'react';
import { AmazingLandingStudio } from '@/components/landings/AmazingLandingStudio';

/** Standalone Rain Landing Page Studio route. */
export default function LandingStudioPage() {
  useEffect(() => {
    const previous = document.title;
    document.title = 'Landing Page Studio · Elephant';
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <div data-testid="landing-studio-page" className="w-full">
      <AmazingLandingStudio />
    </div>
  );
}
