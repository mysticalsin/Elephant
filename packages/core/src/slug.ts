const MAX_SLUG = 60;

/**
 * URL-safe slug from a display name: ASCII-folded (accents dropped), lowercase, runs of anything else become one
 * hyphen, no leading or trailing hyphen, at most 60 characters. Empty when the name has no ASCII letters or digits.
 */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/, '');
}
