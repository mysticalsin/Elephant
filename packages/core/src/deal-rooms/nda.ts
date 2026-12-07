/**
 * Clickwrap NDA & Software Trial Evaluation Terms helper (#18).
 */

export const DEFAULT_NDA_TITLE = 'Mutual Confidentiality & Evaluation Agreement';

export const DEFAULT_NDA_BODY = [
  'By clicking "Accept & Enter Room", you agree on behalf of your organization that all customer videos, technical architecture briefs, pricing models, and downloadable software binaries shared inside this Elephant Deal Room are confidential.',
  '1. Evaluation Use Only: Materials may be reviewed internally by your buying committee strictly to evaluate a commercial engagement.',
  '2. Non-Disclosure: Materials may not be redistributed publicly, scraped, or shared with competing vendors.',
  '3. Privacy-First Commitment: Watch and page analytics remain consent-gated; only your verification email and this signed timestamp are retained for audit compliance.',
].join('\n\n');

export function formatNdaVersion(raw: string | undefined): string {
  const clean = (raw ?? 'v1.0').trim();
  return clean || 'v1.0';
}
