import { Building2 } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { NamedCustomerGroup } from '@/lib/shares';

export interface NamedCustomerAlertProps {
  open: boolean;
  groups: readonly NamedCustomerGroup[];
  titleOf: (videoId: string) => string;
  /** Sending to the server: the confirm button waits. */
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Shown when the API answers 409 because videos name customers. The sender must state they may show these customers
 * to these recipients before the screening is created.
 */
export function NamedCustomerAlert({
  open,
  groups,
  titleOf,
  pending,
  onConfirm,
  onCancel,
}: NamedCustomerAlertProps) {
  const [allowed, setAllowed] = useState(false);
  const boxId = useId();
  useEffect(() => {
    if (open) setAllowed(false);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>This screening names customers</DialogTitle>
          <DialogDescription>
            These videos show customers by name. Check that you may show them to the people you are
            inviting before you create the screening.
          </DialogDescription>
        </DialogHeader>

        <ul className="grid gap-3">
          {groups.map((g) => (
            <li key={g.videoId} className="rounded-2xl border border-border bg-background p-4">
              <p className="text-sm font-medium text-heading">{titleOf(g.videoId)}</p>
              <ul className="mt-2 flex flex-wrap gap-2" aria-label="Customers named">
                {g.customers.map((name) => (
                  <li
                    key={name}
                    className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-xs font-medium text-accent-foreground"
                  >
                    <Building2 className="size-3.5" aria-hidden="true" />
                    {name}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>

        <div className="flex items-start gap-3">
          <Checkbox
            id={boxId}
            checked={allowed}
            onCheckedChange={(v) => setAllowed(v === true)}
            className="mt-0.5"
          />
          <label htmlFor={boxId} className="cursor-pointer text-sm leading-6">
            I&apos;m allowed to show these customers to these recipients
          </label>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} disabled={pending}>
            Go back
          </Button>
          <Button onClick={onConfirm} disabled={!allowed} loading={pending}>
            Confirm and create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
