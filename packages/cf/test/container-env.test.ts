import { describe, expect, it } from 'vitest';
import { containerProcessEnv } from '../src/media/container.js';

describe('containerProcessEnv', () => {
  it('passes the media secret and no storage origin when the app origin is absent', () => {
    expect(containerProcessEnv({ MEDIA_SECRET: 'secret-secret-secret' })).toEqual({
      MEDIA_SECRET: 'secret-secret-secret',
    });
  });

  it('passes a trimmed app origin as the only storage origin the container may call', () => {
    expect(
      containerProcessEnv({
        MEDIA_SECRET: 'secret-secret-secret',
        APP_ORIGIN: '  https://vision.example  ',
      }),
    ).toEqual({
      MEDIA_SECRET: 'secret-secret-secret',
      MEDIA_STORAGE_ORIGINS: 'https://vision.example',
    });
  });

  it('drops a blank app origin', () => {
    expect(
      containerProcessEnv({ MEDIA_SECRET: 'secret-secret-secret', APP_ORIGIN: '   ' }),
    ).toEqual({
      MEDIA_SECRET: 'secret-secret-secret',
    });
  });
});
