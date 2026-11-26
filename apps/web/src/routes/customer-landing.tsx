import { useParams } from 'react-router';
import { CustomerLanding } from '@/components/landings/CustomerLanding';
import '@/styles/landings.css';

/** Public page for one customer. Amaris and Montu are the local sample. */
export default function CustomerLandingRoute() {
  const { customer = '' } = useParams();
  return <CustomerLanding key={customer} slug={customer} />;
}
