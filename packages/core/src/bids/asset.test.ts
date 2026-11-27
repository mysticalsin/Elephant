import { describe, expect, it } from 'vitest';
import { BID_IMAGE_MAX, bidAssetName, bidAssetTooLarge, classifyBidAsset } from './asset.js';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0x00]);
const MP4 = Uint8Array.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
]);

describe('bid assets', () => {
  it('reads a PNG, a JPEG, and an MP4, and refuses other bytes', () => {
    expect(classifyBidAsset(PNG)).toEqual({ kind: 'image', mediaType: 'image/png' });
    expect(classifyBidAsset(JPEG)).toEqual({ kind: 'image', mediaType: 'image/jpeg' });
    expect(classifyBidAsset(MP4)).toEqual({ kind: 'video', mediaType: 'video/mp4' });
    expect(classifyBidAsset(new TextEncoder().encode('Buyer: TEST Harbour'))).toBeNull();
  });

  it('caps pictures at 2 MiB and videos at 8 MiB, and keeps a usable file name', () => {
    expect(bidAssetTooLarge('image', BID_IMAGE_MAX)).toBe(false);
    expect(bidAssetTooLarge('image', BID_IMAGE_MAX + 1)).toBe(true);
    expect(bidAssetTooLarge('video', 8 * 1024 * 1024 + 1)).toBe(true);
    expect(bidAssetName('Harbour photo.PNG', 'image/png')).toBe('Harbour-photo.PNG');
    expect(bidAssetName('clip', 'video/mp4')).toBe('clip.mp4');
  });
});
