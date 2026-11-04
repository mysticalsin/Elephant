import { Check, Plus } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { MAX_REEL, useReel } from '@/lib/reel';

/** Adds the video to, or removes it from, the reel (the list of videos for the next screening). */
export function useReelToggle(videoId: string, title: string) {
  const reel = useReel();
  const inReel = reel.has(videoId);
  const toggle = () => {
    const result = reel.toggle(videoId);
    if (result === 'added') {
      toast.success({ title: 'Added to reel', description: title });
    } else if (result === 'removed') {
      toast({ title: 'Removed from reel', description: title });
    } else if (result === 'full') {
      toast.error({
        title: 'Your reel is full',
        description: `A reel holds up to ${MAX_REEL} videos. Remove one to add another.`,
      });
    }
  };
  return { inReel, toggle };
}

export interface ReelButtonProps extends Omit<ButtonProps, 'onClick' | 'children'> {
  videoId: string;
  title: string;
}

/** The full-size reel button of the video page. */
export function ReelButton({ videoId, title, variant = 'secondary', ...props }: ReelButtonProps) {
  const { inReel, toggle } = useReelToggle(videoId, title);
  return (
    <Button variant={variant} onClick={toggle} {...props}>
      {inReel ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
      {inReel ? 'Remove from reel' : 'Add to reel'}
    </Button>
  );
}
