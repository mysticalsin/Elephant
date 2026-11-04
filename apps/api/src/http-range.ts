export type ResolvedRange =
  /** No usable Range header: serve the whole object (RFC 9110 says to ignore a header it cannot understand). */
  | { kind: 'full' }
  | { kind: 'partial'; offset: number; length: number }
  | { kind: 'unsatisfiable' };

/**
 * Resolves a `Range` header against an object of `size` bytes. One `bytes=` range is supported
 * (`a-b`, `a-`, `-n`); several ranges, other units and malformed or inverted ranges are ignored.
 */
export function resolveRange(header: string | undefined, size: number): ResolvedRange {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header?.trim() ?? '');
  const [, first = '', last = ''] = match ?? [];
  if (!match || (first === '' && last === '')) return { kind: 'full' };

  if (first === '') {
    // Suffix: the last n bytes (all of them when n is larger).
    const wanted = Number(last);
    if (wanted === 0 || size === 0) return { kind: 'unsatisfiable' };
    const length = Math.min(wanted, size);
    return { kind: 'partial', offset: size - length, length };
  }

  const offset = Number(first);
  if (last !== '' && Number(last) < offset) return { kind: 'full' };
  if (offset >= size) return { kind: 'unsatisfiable' };
  const end = last === '' ? size - 1 : Math.min(Number(last), size - 1);
  return { kind: 'partial', offset, length: end - offset + 1 };
}
