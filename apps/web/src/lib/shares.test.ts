import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { formatPercent, formatWatchTime } from './format';
import {
  averageCompletion,
  completionPerVideo,
  customDateBounds,
  domainOf,
  endOfDay,
  isDateWithin,
  namedCustomersOf,
  parseRecipients,
  unavailableVideosOf,
  type ShareViewer,
} from './shares';

const viewer = (completion: Record<string, number>): ShareViewer => ({
  email: 'a@b.com',
  origin: 'invited',
  opens: 1,
  plays: 1,
  watchedMs: 1,
  completionByVideo: completion,
  firstSeen: 1,
  lastSeen: 2,
});

describe('parseRecipients', () => {
  it('splits on commas, spaces, semicolons and newlines and normalises case', () => {
    expect(parseRecipients('Jane@Client.com, bob@client.com;\n  eve@client.com  ').valid).toEqual([
      'jane@client.com',
      'bob@client.com',
      'eve@client.com',
    ]);
  });

  it('understands "Name <address>" and reports what is not an address', () => {
    const { valid, invalid } = parseRecipients('Jane <jane@client.com> nobody, @x');
    expect(valid).toEqual(['jane@client.com']);
    expect(invalid).toEqual(['Jane', 'nobody', '@x']);
  });

  it('is empty for blank text', () => {
    expect(parseRecipients(' \n ,')).toEqual({ valid: [], invalid: [] });
  });
});

describe('custom expiry dates', () => {
  const now = new Date(2026, 10, 4, 15, 30).getTime();
  it('allows tomorrow up to the day before five years from today', () => {
    expect(customDateBounds(now)).toEqual({ min: '2026-11-05', max: '2031-11-03' });
    expect(isDateWithin('2026-11-04', '2026-11-05', '2031-11-03')).toBe(false);
    expect(isDateWithin('2026-11-05', '2026-11-05', '2031-11-03')).toBe(true);
    expect(isDateWithin('2031-11-04', '2026-11-05', '2031-11-03')).toBe(false);
  });

  it('ends the chosen day at 23:59:59 local time', () => {
    expect(endOfDay('2026-12-01')).toBe(new Date(2026, 11, 1, 23, 59, 59).getTime());
    expect(endOfDay('')).toBeNull();
    expect(endOfDay('01/12/2026')).toBeNull();
  });
});

describe('analytics maths', () => {
  const items = [{ videoId: 'v1' }, { videoId: 'v2' }];
  it('averages completion per video over the viewers who started it', () => {
    const viewers = [viewer({ v1: 1, v2: 0.5 }), viewer({ v1: 0.5 }), viewer({})];
    expect(completionPerVideo(items, viewers)).toEqual([
      { videoId: 'v1', average: 0.75, started: 2 },
      { videoId: 'v2', average: 0.5, started: 1 },
    ]);
    expect(averageCompletion(viewers)).toBeCloseTo((1 + 0.5 + 0.5) / 3);
  });

  it('has no average before anyone watched', () => {
    expect(averageCompletion([viewer({})])).toBeNull();
    expect(completionPerVideo(items, [])[0]).toEqual({ videoId: 'v1', average: null, started: 0 });
  });

  it('takes the domain of an address', () => {
    expect(domainOf('jane@client.example.com')).toBe('client.example.com');
  });
});

describe('formatting', () => {
  it('writes watch time for people', () => {
    expect(formatWatchTime(0)).toBe('0 s');
    expect(formatWatchTime(42_400)).toBe('42 s');
    expect(formatWatchTime(12 * 60_000)).toBe('12 min');
    expect(formatWatchTime(65 * 60_000)).toBe('1 h 05 min');
    expect(formatWatchTime(3 * 3_600_000)).toBe('3 h 00 min');
  });

  it('writes whole percentages', () => {
    expect(formatPercent(0.734)).toBe('73%');
  });
});

describe('409 details', () => {
  it('reads named customers and unavailable videos, and nothing from other errors', () => {
    const named = new ApiError(409, 'conflict', 'x', {
      namedCustomers: [{ videoId: 'v', customers: ['ACME'] }],
    });
    expect(namedCustomersOf(named)).toEqual([{ videoId: 'v', customers: ['ACME'] }]);
    expect(unavailableVideosOf(named)).toBeNull();
    const gone = new ApiError(409, 'conflict', 'x', { videoIds: ['v'] });
    expect(unavailableVideosOf(gone)).toEqual(['v']);
    expect(namedCustomersOf(gone)).toBeNull();
    expect(namedCustomersOf(new ApiError(400, 'x', 'x', { namedCustomers: [] }))).toBeNull();
    expect(namedCustomersOf(new Error('x'))).toBeNull();
  });
});
