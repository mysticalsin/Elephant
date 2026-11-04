const NAMES = (() => {
  try {
    return new Intl.DisplayNames(['en-GB'], { type: 'language' });
  } catch {
    return null;
  }
})();

/** `fr` -> `French`; an unknown code is shown as typed (upper case). */
export function languageName(code: string): string {
  try {
    return NAMES?.of(code) ?? code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}
