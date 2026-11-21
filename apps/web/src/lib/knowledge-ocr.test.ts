import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recogniseDocument } from './knowledge-ocr';

/**
 * unpdf 2.2 returns a Uint8Array from renderPageAsImage. The bytes may be a view
 * into a larger buffer, so the page blob has to be that view and nothing beside it.
 */
const rendered = vi.hoisted(() => {
  const png = Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03, 0x04,
  ]);
  const slack = new Uint8Array(png.byteLength + 6);
  slack.fill(0xab);
  slack.set(png, 3);
  return slack.subarray(3, 3 + png.byteLength);
});

const renderPageAsImage = vi.hoisted(() => vi.fn(async () => rendered));
const pageImages = vi.hoisted(() => [] as Blob[]);

vi.mock('unpdf', () => ({
  getDocumentProxy: async () => ({ numPages: 1, destroy: async () => undefined }),
  renderPageAsImage,
  extractText: async () => ({ text: '', totalPages: 1 }),
}));

vi.mock('tesseract.js', () => ({
  createWorker: async (langs: string) => {
    if (langs === 'osd') {
      return {
        detect: async () => ({ data: { script: 'Latin' } }),
        recognize: async () => ({ data: { text: '', confidence: 0 } }),
        reinitialize: async () => undefined,
        terminate: async () => undefined,
      };
    }
    return {
      detect: async () => ({ data: { script: null } }),
      recognize: async (image: Blob) => {
        pageImages.push(image);
        return { data: { text: 'Northwind keeps the regional proposal', confidence: 92 } };
      },
      reinitialize: async () => undefined,
      terminate: async () => undefined,
    };
  },
}));

describe('renderPageAsImage return handling', () => {
  const seen: unknown[] = [];
  const RealBlob = globalThis.Blob;

  beforeEach(() => {
    seen.length = 0;
    pageImages.length = 0;
    renderPageAsImage.mockClear();
    vi.stubGlobal(
      'Blob',
      class extends RealBlob {
        constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
          if (options?.type === 'image/png') seen.push(parts?.[0]);
          super(parts, options);
        }
      },
    );
  });

  it('copies the Uint8Array view into a PNG blob of those bytes only', async () => {
    expect(rendered.byteOffset).toBeGreaterThan(0);
    const file = new File([Uint8Array.of(0x25, 0x50, 0x44, 0x46)], 'scan.pdf', {
      type: 'application/pdf',
    });

    await recogniseDocument(file, () => undefined);

    expect(renderPageAsImage).toHaveBeenCalledWith(expect.any(Uint8Array), 1, { width: 1400 });
    expect(seen).toHaveLength(1);
    const part = seen[0];
    expect(part).toBeInstanceOf(Uint8Array);
    const view = part as Uint8Array;
    // A BlobPart is a Uint8Array backed by its own ArrayBuffer. The raw return is not.
    expect(view.byteOffset).toBe(0);
    expect(view.buffer.byteLength).toBe(view.byteLength);
    expect(Array.from(view)).toEqual(Array.from(rendered));
    expect(pageImages).toHaveLength(1);
    const handedToOcr = new Uint8Array(await pageImages[0]!.arrayBuffer());
    expect(Array.from(handedToOcr)).toEqual(Array.from(rendered));
    expect(handedToOcr).not.toContain(0xab);
  });
});
