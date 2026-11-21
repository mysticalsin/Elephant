import { ADMIN_STATE, expect, test } from './fixtures';

/**
 * Large synthetic totals on the screening detail page. The six figures sit in two columns at 390 and six at 1440.
 * Full en-GB digits (1,323,579 beside 456,799, and 11,000,000,000) paint into their neighbours.
 */
const SHARE_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const VIDEO_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const OPENS = 1_323_579;
const PLAYS = 456_799;
const VIEWERS = 11_000_000_000;

const compact = new Intl.NumberFormat('en-GB', {
  notation: 'compact',
  compactDisplay: 'short',
  maximumFractionDigits: 1,
});
const exact = new Intl.NumberFormat('en-GB');

const detail = {
  share: {
    id: SHARE_ID,
    title: 'Synthetic screening',
    message: null,
    createdBy: { id: SHARE_ID, name: 'Ada North' },
    createdAt: Date.UTC(2026, 10, 3, 16, 44, 0),
    expiresAt: Date.UTC(2026, 10, 10, 16, 44, 0),
    revokedAt: null,
    flaggedAt: null,
    watermark: true,
    namedAckAt: null,
    status: 'active' as const,
  },
  items: [
    {
      videoId: VIDEO_ID,
      title: 'Synthetic reel',
      posterUrl: null,
      status: 'available' as const,
    },
  ],
  viewers: [],
  viewersTruncated: false,
  totals: {
    opens: OPENS,
    plays: PLAYS,
    watchedMs: 4_000,
    viewers: VIEWERS,
    forwards: VIEWERS,
    averageCompletion: 0.5,
  },
  videoCompletion: [{ videoId: VIDEO_ID, average: 0.5, started: 1 }],
  timeline: [],
};

test.use({ storageState: ADMIN_STATE });

test('large share figures stay apart and readable at 1440 and 390', async ({ page }) => {
  await page.route('**/api/shares/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === `/api/shares/${SHARE_ID}/questions`) {
      await route.fulfill({
        json: {
          items: [],
          truncated: false,
          brief: { open: 0, awaitingConfirmation: 0, resolved: 0, text: '' },
        },
      });
      return;
    }
    if (path === `/api/shares/${SHARE_ID}`) {
      await route.fulfill({ json: detail });
      return;
    }
    await route.continue();
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/screenings/${SHARE_ID}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Synthetic screening' })).toBeVisible();
  const caption = page.getByTestId('share-stats-as-of');
  await expect(caption).toContainText('Totals since creation, as of');
  await expect(caption).toContainText('UTC');
  const stamp = await caption.locator('time').getAttribute('dateTime');
  expect(stamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

  for (const width of [1440, 390] as const) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.evaluate(() => document.fonts.ready);
    const figures = page.locator('[data-testid^="kpi-"] dd');
    await expect(figures).toHaveCount(6);
    const boxes = await figures.evaluateAll((nodes) =>
      nodes.map((el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const overflowX = el.scrollWidth - el.clientWidth;
        return {
          text: (el.textContent ?? '').replace(/\s+/g, ' ').trim(),
          exact: el.getAttribute('aria-label') ?? '',
          fontSize: Number.parseFloat(style.fontSize),
          overflowX,
          x: rect.x,
          y: rect.y,
          w: rect.width + Math.max(0, overflowX),
          h: rect.height,
        };
      }),
    );

    for (const box of boxes) {
      expect(box.fontSize, `${width}px ${box.text}`).toBeGreaterThanOrEqual(20);
      expect(box.overflowX, `${width}px ${box.text}`).toBeLessThanOrEqual(1);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (!a || !b) continue;
        const yOverlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (yOverlap <= 1) continue;
        const xOverlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        expect(xOverlap, `${width}px "${a.text}" overlaps "${b.text}"`).toBeLessThanOrEqual(0);
      }
    }
    expect(boxes.map((box) => box.text)).toEqual([
      compact.format(OPENS),
      compact.format(PLAYS),
      '4 s',
      '50%',
      compact.format(VIEWERS),
      compact.format(VIEWERS),
    ]);
    expect(boxes.map((box) => box.exact)).toEqual([
      exact.format(OPENS),
      exact.format(PLAYS),
      '4 s',
      '50%',
      exact.format(VIEWERS),
      exact.format(VIEWERS),
    ]);
  }

  await expect(caption.locator('time')).toHaveAttribute('dateTime', stamp ?? '');
});
