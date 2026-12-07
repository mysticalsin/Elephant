/**
 * Programmatic SEO Proof Hub & Schema.org VideoObject JSON-LD builder (#3).
 * Generates indexable /solutions/:industry/:useCase proof pages from approved stories & company facts.
 */

export interface SolutionStoryInput {
  id: string;
  title: string;
  summary: string | null;
  durationSeconds: number | null;
  sector: string;
  useCase: string;
  publishedAt: number | null;
  transcriptExcerpt?: string | null;
  anonymized: boolean;
}

export interface SolutionFactInput {
  id: string;
  label: string;
  value: string;
  category: string;
}

export interface SolutionHubPage {
  industrySlug: string;
  industryLabel: string;
  useCaseSlug: string;
  useCaseLabel: string;
  path: string;
  headline: string;
  metaDescription: string;
  stories: SolutionStoryInput[];
  facts: SolutionFactInput[];
  jsonLd: Record<string, unknown>;
}

export function slugifySegment(raw: string, fallback = 'enterprise'): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || fallback;
}

export function isoDuration(seconds: number | null | undefined): string {
  const total = Math.max(1, Math.round(seconds ?? 60));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return mins > 0 ? `PT${mins}M${secs}S` : `PT${secs}S`;
}

/** Builds Schema.org VideoObject + CollectionPage JSON-LD for a programmatic solution page. */
export function buildSolutionJsonLd(
  page: {
    path: string;
    headline: string;
    metaDescription: string;
    stories: readonly SolutionStoryInput[];
  },
  origin: string,
): Record<string, unknown> {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const pageUrl = `${cleanOrigin}${page.path}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: page.headline,
    description: page.metaDescription,
    url: pageUrl,
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: page.stories.map((story, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        item: {
          '@type': 'VideoObject',
          name: story.title,
          description: story.summary ?? page.metaDescription,
          duration: isoDuration(story.durationSeconds),
          uploadDate: story.publishedAt
            ? new Date(story.publishedAt).toISOString()
            : new Date(0).toISOString(),
          url: `${pageUrl}#story-${story.id}`,
          ...(story.transcriptExcerpt ? { transcript: story.transcriptExcerpt } : {}),
        },
      })),
    },
  };
}

/** Groups approved customer stories & facts into programmatic SEO /solutions/:industry/:useCase pages. */
export function buildSolutionHubPages(
  stories: readonly SolutionStoryInput[],
  facts: readonly SolutionFactInput[],
  origin: string,
): SolutionHubPage[] {
  const groups = new Map<
    string,
    {
      industrySlug: string;
      industryLabel: string;
      useCaseSlug: string;
      useCaseLabel: string;
      stories: SolutionStoryInput[];
    }
  >();

  for (const story of stories) {
    const industryLabel = story.sector.trim() || 'Enterprise';
    const useCaseLabel = story.useCase.trim() || 'Customer Proof';
    const industrySlug = slugifySegment(industryLabel, 'enterprise');
    const useCaseSlug = slugifySegment(useCaseLabel, 'customer-proof');
    const key = `${industrySlug}/${useCaseSlug}`;

    const existing = groups.get(key);
    if (existing) {
      existing.stories.push(story);
    } else {
      groups.set(key, {
        industrySlug,
        industryLabel,
        useCaseSlug,
        useCaseLabel,
        stories: [story],
      });
    }
  }

  return [...groups.values()]
    .sort((a, b) => b.stories.length - a.stories.length || a.industryLabel.localeCompare(b.industryLabel))
    .map((group) => {
      const path = `/solutions/${group.industrySlug}/${group.useCaseSlug}`;
      const headline = `${group.industryLabel}: ${group.useCaseLabel} — Verified Customer Proof`;
      const metaDescription = `Watch ${group.stories.length} verified ${group.industryLabel.toLowerCase()} customer ${group.stories.length === 1 ? 'story' : 'stories'} demonstrating measurable ${group.useCaseLabel.toLowerCase()} outcomes.`;
      const matchedFacts = facts.slice(0, 6);
      const jsonLd = buildSolutionJsonLd(
        { path, headline, metaDescription, stories: group.stories },
        origin,
      );
      return {
        ...group,
        path,
        headline,
        metaDescription,
        facts: matchedFacts,
        jsonLd,
      };
    });
}
