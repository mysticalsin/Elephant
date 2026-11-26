import { useParams } from 'react-router';
import { AnswerScreen } from '@/components/bids/AnswerScreen';

/** The landing page. A draft may have no video. A ready bid still needs one, which `answerBlock` already requires. */
export default function BidLandingPage() {
  const { id = '' } = useParams();
  return (
    <AnswerScreen
      id={id}
      title="Landing page"
      description="Landing page"
      titleFromBid
      layout="page"
      showWhen={() => true}
      testId="landing-page"
    />
  );
}
