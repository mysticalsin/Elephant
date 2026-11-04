import { Badge } from '@/components/ui/badge';
import type { Section } from '@/lib/library';

export const SECTION_LABEL: Record<Section, string> = {
  customers: 'Customers',
  anonymised: 'Anonymised',
};

/** The section a video was published to: Customers in purple, Anonymised in gray. */
export function SectionCapsule({ section }: { section: Section | null }) {
  if (!section) return null;
  return (
    <Badge tone={section === 'customers' ? 'purple' : 'neutral'}>{SECTION_LABEL[section]}</Badge>
  );
}
