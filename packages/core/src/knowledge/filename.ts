const MAX_LOCATOR_NAME = 200;

/** Cc and Cf: C0, DEL, C1, bidi controls, and the other format characters. */
const DROPPED = /[\p{Cc}\p{Cf}]/u;

/**
 * Filename stored on an upload locator and shown for that file.
 * The last path segment, with control and format characters removed, at most 200
 * characters, never empty, and never `.` or `..`.
 */
export function locatorName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? '';
  let cleaned = '';
  for (const char of base.trim()) {
    if (!DROPPED.test(char)) cleaned += char;
  }
  cleaned = cleaned.trim().slice(0, MAX_LOCATOR_NAME).trim();
  if (cleaned === '' || cleaned === '.' || cleaned === '..') return 'file';
  return cleaned;
}
