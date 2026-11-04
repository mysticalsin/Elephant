/** Replaces lone surrogates, which `encodeURIComponent` refuses; valid pairs are kept. */
function wellFormed(s: string): string {
  return Array.from(s, (ch) => (/^[\uD800-\uDFFF]$/.test(ch) ? '\uFFFD' : ch)).join('');
}

/**
 * `Content-Disposition` for a file the browser must save, never render. Carries an ASCII fallback
 * `filename` (quotes, backslashes, `%`, `;` and anything outside printable ASCII, including CR/LF,
 * become `_`) plus the exact name as RFC 5987/6266 `filename*`.
 */
export function attachmentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\%;]/g, '_').trim() || 'download';
  const encoded = encodeURIComponent(wellFormed(filename)).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
