/** A picture or a video a person places on a bid. The bytes decide the kind, not the file name. */

import { safeFilename } from '../storage-keys.js';

export const BID_IMAGE_MAX = 2 * 1024 * 1024;
export const BID_VIDEO_MAX = 8 * 1024 * 1024;
export const BID_ASSET_LIMIT = 4;

export type BidAssetKind = 'image' | 'video';
export type BidAssetType = 'image/png' | 'image/jpeg' | 'video/mp4';

export interface ClassifiedBidAsset {
  kind: BidAssetKind;
  mediaType: BidAssetType;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.byteLength < signature.length) return false;
  return signature.every((byte, index) => bytes[index] === byte);
}

function isMp4(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  );
}

/** PNG, JPEG, or MP4. Anything else is refused. */
export function classifyBidAsset(bytes: Uint8Array): ClassifiedBidAsset | null {
  if (startsWith(bytes, PNG)) return { kind: 'image', mediaType: 'image/png' };
  if (startsWith(bytes, JPEG)) return { kind: 'image', mediaType: 'image/jpeg' };
  if (isMp4(bytes)) return { kind: 'video', mediaType: 'video/mp4' };
  return null;
}

export function bidAssetTooLarge(kind: BidAssetKind, size: number): boolean {
  return size > (kind === 'image' ? BID_IMAGE_MAX : BID_VIDEO_MAX);
}

/** A storage-safe file name that ends with the type we actually read. */
export function bidAssetName(filename: string, mediaType: BidAssetType): string {
  const ext = mediaType === 'image/png' ? '.png' : mediaType === 'image/jpeg' ? '.jpg' : '.mp4';
  const base = safeFilename(filename);
  const lower = base.toLowerCase();
  if (lower.endsWith(ext) || (mediaType === 'image/jpeg' && lower.endsWith('.jpeg'))) return base;
  return safeFilename(`${base}${ext}`);
}
