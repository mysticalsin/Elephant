import { visitorLabelFromLink } from '@vision/core';
import { useParams, useSearchParams } from 'react-router';
import { CustomerLanding } from '@/components/landings/CustomerLanding';

/** Public page for one customer. Amaris and Montu are the local sample. */
export default function CustomerLandingRoute() {
  const { customer = '' } = useParams();
  const [params] = useSearchParams();
  return (
    <CustomerLanding
      key={customer}
      slug={customer}
      visitorLabel={visitorLabelFromLink(params.get('as'))}
    />
  );
}
