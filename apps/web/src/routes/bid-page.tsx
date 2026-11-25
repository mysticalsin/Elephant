import { useParams } from 'react-router';
import { AnswerScreen } from '@/components/bids/AnswerScreen';

/** The landing page written from the filled fields, with the picture and the video. */
export default function BidLandingPage() {
  const { id = '' } = useParams();
  return (
    <AnswerScreen
      id={id}
      title="Landing page"
      description="Landing page"
      titleFromBid
      layout="page"
      showWhen={(block) => block === 'ready'}
      testId="landing-page"
    />
  );
}
