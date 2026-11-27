import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { bidAnswerBlock, type BidAsset, type BidField } from '@/lib/bids';

/** The three answers that come from one bid, once the fields and the media are in place. */
export function BidAnswers({
  id,
  fields,
  assets,
  review,
}: {
  id: string;
  fields: readonly BidField[];
  assets: readonly BidAsset[];
  review: { at: number } | null;
}) {
  const block = bidAnswerBlock({
    bid: {
      id,
      title: '',
      company: 'mantu',
      templateId: 'proposal-v1',
      templateVersion: 1,
      updatedAt: 0,
    },
    fields: [...fields],
    coverage: { filled: 0, total: fields.length },
    sources: { rfp: '', context: '' },
    assets: [...assets],
    review,
  });
  const open = fields.some((field) => field.status !== 'filled');
  const needsMedia =
    assets.every((asset) => asset.kind !== 'image') ||
    assets.every((asset) => asset.kind !== 'video');

  return (
    <section className="grid gap-4" aria-labelledby="bid-answers" data-testid="bid-answers">
      <div className="grid gap-2">
        <h2 id="bid-answers" className="text-xl text-heading">
          Answers
        </h2>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
          One file becomes a landing page, a PowerPoint, and a Word proposal.
        </p>
      </div>
      {open ? (
        <p className="text-sm leading-relaxed text-muted-foreground">
          Fill the open fields. The value has to appear in the file or the paste.
        </p>
      ) : null}
      {needsMedia ? (
        <p className="text-sm leading-relaxed text-muted-foreground">
          Add a picture and a video before writing the answer.
        </p>
      ) : null}
      {block === 'review' ? (
        <div>
          <Button asChild>
            <Link to={`/bids/${id}/review`}>Write the answer</Link>
          </Button>
        </div>
      ) : null}
      {block === 'ready' ? (
        <ul className="grid gap-3">
          <li>
            <Link className="text-base font-medium text-heading underline" to={`/bids/${id}/ready`}>
              Ready to send
            </Link>
          </li>
          <li>
            <Link className="text-base text-heading underline" to={`/bids/${id}/page`}>
              Landing page
            </Link>
          </li>
          <li>
            <Link className="text-base text-heading underline" to={`/bids/${id}/slides`}>
              PowerPoint
            </Link>
          </li>
          <li>
            <Link className="text-base text-heading underline" to={`/bids/${id}/document`}>
              Word proposal
            </Link>
          </li>
        </ul>
      ) : null}
    </section>
  );
}
