/**
 * Facts about text that came from OCR. The store records them next to the item.
 * Nothing here calls a model: a confidence is a number the engine already returned.
 */

export const LOW_OCR_CONFIDENCE = 60;

/** A text layer shorter than this is treated as a scan. */
const MIN_TEXT_LAYER_CHARS = 20;

export interface OcrPageFact {
  page: number;
  confidence: number;
}

export interface OcrFacts {
  derived: true;
  confidence: number;
  corrected: boolean;
  /** True when the item or any page is under {@link LOW_OCR_CONFIDENCE}. */
  low: boolean;
  pages: OcrPageFact[];
}

/** Letters and digits only. Whitespace and punctuation do not make a text layer usable. */
export function textLayerUsable(text: string): boolean {
  const letters = text.match(/\p{L}|\p{N}/gu);
  return (letters?.length ?? 0) >= MIN_TEXT_LAYER_CHARS;
}

/** Builds the facts the store keeps. `low` is computed here and is not taken from the caller. */
export function ocrFacts(
  confidence: number,
  pages: readonly OcrPageFact[],
  corrected: boolean,
): OcrFacts {
  const low =
    confidence < LOW_OCR_CONFIDENCE || pages.some((page) => page.confidence < LOW_OCR_CONFIDENCE);
  return { derived: true, confidence, corrected, low, pages: pages.map((page) => ({ ...page })) };
}
