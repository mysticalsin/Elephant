/** Letters only, lower case, accents removed. "José" and "jose" fold the same way. */
function fold(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Whether `haystack` contains `needle`, ignoring case and accents. An empty needle matches. */
export function includesText(haystack: string, needle: string): boolean {
  const query = fold(needle.trim());
  return query === '' || fold(haystack).includes(query);
}
