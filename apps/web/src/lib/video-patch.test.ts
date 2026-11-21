import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { advanceUpdatedAt, saveErrorText, withUseCaseToken } from './video-patch';

describe('withUseCaseToken', () => {
  it('sends the updatedAt the form read only when use cases are in the patch', () => {
    expect(withUseCaseToken({ title: 'Renamed' }, 10)).toEqual({ title: 'Renamed' });
    expect(withUseCaseToken({ useCaseIds: ['uc'] }, 10)).toEqual({
      useCaseIds: ['uc'],
      expectedUpdatedAt: 10,
    });
    expect(withUseCaseToken({ title: 'Renamed', useCaseIds: [] }, 11)).toEqual({
      title: 'Renamed',
      useCaseIds: [],
      expectedUpdatedAt: 11,
    });
  });
});

describe('advanceUpdatedAt', () => {
  it('moves forward and ignores an older read', () => {
    expect(advanceUpdatedAt(10, 12)).toBe(12);
    expect(advanceUpdatedAt(12, 10)).toBe(12);
    expect(advanceUpdatedAt(12, 12)).toBe(12);
  });
});

describe('saveErrorText', () => {
  it('shows the reload sentence for a 409 and the server text otherwise', () => {
    expect(saveErrorText(new ApiError(409, 'conflict', 'Upload is already completed'))).toBe(
      'Someone else changed this, reload',
    );
    expect(saveErrorText(new ApiError(400, 'validation', 'Invalid request body'))).toBe(
      'Invalid request body',
    );
    expect(saveErrorText(new Error('nope'))).toBe('Try again.');
  });
});
