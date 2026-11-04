import { describe, expect, it } from 'vitest';
import { rewriteManifest } from './hls-rewrite.js';

const to = (rel: string) => `/api/play/G/${rel}`;

describe('rewriteManifest', () => {
  it('rewrites every URI line of a master playlist', () => {
    const master = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720',
      '720p/index.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480',
      '480p/index.m3u8',
      '',
    ].join('\n');
    expect(rewriteManifest(master, to)).toBe(
      [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720',
        '/api/play/G/720p/index.m3u8',
        '#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480',
        '/api/play/G/480p/index.m3u8',
        '',
      ].join('\n'),
    );
  });

  it('rewrites segment lines and keeps durations, blank lines and CRLF endings', () => {
    const media = '#EXTM3U\r\n#EXTINF:6.000,\r\nseg_00000.ts\r\n\r\n#EXT-X-ENDLIST\r\n';
    expect(rewriteManifest(media, to)).toBe(
      '#EXTM3U\r\n#EXTINF:6.000,\r\n/api/play/G/seg_00000.ts\r\n\r\n#EXT-X-ENDLIST\r\n',
    );
  });

  it('rewrites URI="..." attributes in tags (keys, init maps, renditions, i-frame streams)', () => {
    const text = [
      '#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x01',
      '#EXT-X-MAP:URI="init.mp4",BYTERANGE="720@0"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="en",URI="audio/index.m3u8"',
      '#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1,URI="iframes.m3u8"',
    ].join('\n');
    expect(rewriteManifest(text, to)).toBe(
      [
        '#EXT-X-KEY:METHOD=AES-128,URI="/api/play/G/key.bin",IV=0x01',
        '#EXT-X-MAP:URI="/api/play/G/init.mp4",BYTERANGE="720@0"',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="en",URI="/api/play/G/audio/index.m3u8"',
        '#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=1,URI="/api/play/G/iframes.m3u8"',
      ].join('\n'),
    );
  });

  it('hands absolute URLs to makeUrl too, so a caller can refuse them', () => {
    const seen: string[] = [];
    rewriteManifest('#EXTM3U\nhttps://storage.example/x.ts\n', (rel) => {
      seen.push(rel);
      return '/blocked';
    });
    expect(seen).toEqual(['https://storage.example/x.ts']);
  });

  it('does not touch other comment lines or a URI-looking word outside an attribute', () => {
    const text =
      '#EXTM3U\n# a comment mentioning URI="x"\n#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:00Z\n';
    expect(rewriteManifest(text, to)).toBe(
      '#EXTM3U\n# a comment mentioning URI="x"\n#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:00Z\n',
    );
  });
});
