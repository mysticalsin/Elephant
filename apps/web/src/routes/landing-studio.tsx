import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router';
import { LandingStudio } from '@/components/landings/LandingStudio';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';

/** Landing page studio. A person without `bid` does not reach this page. */
export default function LandingStudioPage() {
  return (
    <div className="studio-canvas">
      <PageHeader
        title="Landing page studio"
        description="Compose a briefing, watch it resolve on the stage, then publish the page a client actually opens."
        actions={
          <Button asChild variant="secondary" size="sm">
            <Link to="/bids">
              <ArrowLeft aria-hidden="true" />
              <span>Bid Pipeline</span>
            </Link>
          </Button>
        }
      />
      <div data-testid="landing-studio-page" className="studio-page">
        <LandingStudio fullStage />
      </div>
    </div>
  );
}
