import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { json, renderRoutes, stubApi } from '../../../test/helpers';
import ReviewPage from './review';

const video = {
  id: 'v1',
  title: 'Harbour walk',
  description: null,
  status: 'needs_review' as const,
  section: null,
  currentVersionId: 'ver1',
  publishedVersionId: null as string | null,
  createdAt: 1,
  updatedAt: 1,
  publishedAt: null,
  currentVersion: { number: 1, status: 'needs_review' as const, error: null },
  pendingDetections: 0,
  serviceLineId: null,
  offerId: null,
  language: 'en',
  ownerUserId: null,
};

function reviewBody(publishedVersionId: string | null) {
  return {
    video: {
      ...video,
      publishedVersionId,
      status: publishedVersionId ? ('published' as const) : ('needs_review' as const),
    },
    version: {
      id: 'ver1',
      number: 1,
      status: 'needs_review' as const,
      error: null,
      durationMs: 1000,
      width: 16,
      height: 9,
      sourceName: 'walk.mp4',
      sourceSize: 10,
      createdAt: 1,
      createdBy: null,
      hlsPrefix: null,
      posterKey: null,
    },
    analysis: null,
    detections: [],
    suggestions: { serviceLineId: null, offerId: null, useCaseIds: [] },
  };
}

function detail(publishedVersionId: string | null) {
  return {
    video: reviewBody(publishedVersionId).video,
    versions: [],
    customerIds: [],
    useCaseIds: [],
    sources: [],
    engagement: { views: 0, plays: 0, shares: 0 },
  };
}

describe('review publish banner', () => {
  let publishedVersionId: string | null = null;

  beforeEach(() => {
    publishedVersionId = null;
    stubApi({
      '/api/admin/videos/v1/review': () => json(reviewBody(publishedVersionId)),
      '/api/admin/videos/v1': () => json(detail(publishedVersionId)),
      '/api/taxonomy': () =>
        json({ serviceLines: [], offers: [], useCases: [], languages: [], owners: [] }),
      '/api/admin/customers': () => json({ items: [] }),
    });
  });

  function renderReview() {
    return renderRoutes(
      [{ path: '/admin/review/:videoId', element: <ReviewPage /> }],
      ['/admin/review/v1'],
    );
  }

  it('moves focus to the publish panel', async () => {
    const user = userEvent.setup();
    renderReview();

    const jump = await screen.findByRole('button', { name: 'Go to publish' });
    expect(jump.parentElement).toHaveTextContent(
      'Every detection is decided. Choose where it belongs and publish.',
    );

    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });
    try {
      await user.click(jump);

      const panel = document.getElementById('publish');
      expect(panel).toHaveFocus();
      expect(focus).toHaveBeenCalledWith({ preventScroll: true });
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
    } finally {
      focus.mockRestore();
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    }
  });

  it('does not offer publish on a live version', async () => {
    publishedVersionId = 'ver1';
    renderReview();

    expect(await screen.findByText('This version is live.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Go to publish' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Go to publish' })).toBeNull();
  });
});
