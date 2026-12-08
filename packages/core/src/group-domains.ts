/**
 * Work-email domains documented in this repository for Rain sign-in.
 * Exact match only: `sub.rain.app` is not `rain.app`.
 *
 * The live allowlist is the `allowed_domains` table (Settings → Sign-in domains).
 * These rows are seeded and are not a second gate. The repository records
 * `rain.app` only. Add another legal-entity domain in Settings.
 */
export const RAIN_GROUP_SIGN_IN_DOMAINS = ['rain.app'] as const;

export type RainGroupSignInDomain = (typeof RAIN_GROUP_SIGN_IN_DOMAINS)[number];

/** True when `domain` is one of the documented group domains, after a trim and lower-case. */
export function isGroupSignInDomain(domain: string): boolean {
  const normalized = domain.trim().toLowerCase();
  return (RAIN_GROUP_SIGN_IN_DOMAINS as readonly string[]).includes(normalized);
}
