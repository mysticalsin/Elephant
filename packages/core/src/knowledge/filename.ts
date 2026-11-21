const MAX_LOCATOR_NAME = 200;

/** Cc and Cf: C0, DEL, C1, bidi controls, and the other format characters. */
const DROPPED = /[\p{Cc}\p{Cf}]/u;

/** At most `max` UTF-16 units, without cutting a surrogate pair in half. */
export function clipFilename(value: string, max: number): string {
  if (value.length <= max) return value;
  let end = max;
  const tail = value.charCodeAt(end - 1);
  if (tail >= 0xd800 && tail <= 0xdbff) end -= 1;
  return value.slice(0, end);
}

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
  cleaned = clipFilename(cleaned.trim(), MAX_LOCATOR_NAME).trim();
  if (cleaned === '' || cleaned === '.' || cleaned === '..') return 'file';
  return cleaned;
}
