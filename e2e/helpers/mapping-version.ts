/**
 * The access spec looks for the text "Version 1". Playwright matches a substring,
 * and every save of the one mapping row takes the next number. "Version 12"
 * contains "Version 1", and "Version 2" does not.
 */
export function versionCheckMatches(visible: number): boolean {
  return `Version ${visible}`.includes('Version 1');
}
