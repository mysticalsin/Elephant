import { Ban, CircleCheck, Clock, Flag } from 'lucide-react';
import type { HTMLAttributes } from 'react';
import { Badge } from '@/components/ui/badge';
import type { ShareStatus } from '@/lib/shares';

const STATUS = {
  active: { tone: 'success', label: 'Active', Icon: CircleCheck },
  expired: { tone: 'warning', label: 'Expired', Icon: Clock },
  revoked: { tone: 'danger', label: 'Revoked', Icon: Ban },
} as const;

/** The state of a screening: always a word and an icon, never colour alone. */
export function StatusBadge({
  status,
  ...props
}: { status: ShareStatus } & HTMLAttributes<HTMLSpanElement>) {
  const { tone, label, Icon } = STATUS[status];
  return (
    <Badge tone={tone} {...props}>
      <Icon aria-hidden="true" />
      {label}
    </Badge>
  );
}

/** Shown when a video in the screening was reclassified as naming a customer after it was shared. */
export function FlaggedBadge() {
  return (
    <Badge tone="warning">
      <Flag aria-hidden="true" />
      Flagged
    </Badge>
  );
}
