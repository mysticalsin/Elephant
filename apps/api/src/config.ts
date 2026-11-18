import { z } from 'zod';

const secret = z.string().min(32, 'must be at least 32 characters');

const envSchema = z
  .object({
    ENVIRONMENT: z.enum(['production', 'development', 'e2e']),
    APP_ORIGIN: z
      .url()
      .refine((v) => /^https?:\/\//.test(v), 'must be an http(s) URL')
      .transform((v) => new URL(v).origin),
    /** Where viewers send privacy requests; shown on the screening pages. */
    PRIVACY_CONTACT_EMAIL: z
      .email()
      .transform((v) => v.toLowerCase())
      .default('privacy@mantu.com'),
    PLAYBACK_GRANT_TTL_SECONDS: z.coerce.number().int().min(5).max(3600).default(300),
    AI_PROVIDER: z.enum(['workers-ai', 'fake']),
    MAILER: z.enum(['dev-outbox', 'cloudflare', 'disabled']),
    MEDIA_PROVIDER: z.enum(['container', 'fake']),
    /** How staff and viewers receive their sign-in code: our own email OTP, or Cloudflare Access One-time PIN. */
    AUTH_PROVIDER: z.enum(['otp', 'cloudflare-access']).default('otp'),
    /** Zero Trust team domain, e.g. `acme.cloudflareaccess.com`. */
    ACCESS_TEAM_DOMAIN: z
      .string()
      .regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i, 'must be a hostname like acme.cloudflareaccess.com')
      .transform((v) => v.toLowerCase())
      .optional(),
    /** Application Audience (AUD) tags of the two Access applications. Not secrets. */
    ACCESS_AUD_STAFF: z.string().min(16).optional(),
    ACCESS_AUD_VIEWER: z.string().min(16).optional(),
    OTP_PEPPER: secret,
    SESSION_PEPPER: secret,
    PLAYBACK_SECRET: secret,
    MEDIA_SECRET: secret,
    MEDIA_TOKEN_SECRET: secret,
    SHARE_LINK_KEY: secret,
    /**
     * Seals MCP connection tokens at rest. Optional at boot: only MCP routes need it.
     * Losing it makes stored tokens unreadable. Not a token.
     */
    MCP_CREDENTIAL_KEY: z.string().optional(),
    BOOTSTRAP_ADMIN_EMAIL: z.email().transform((v) => v.toLowerCase()),
  })
  .superRefine((v, ctx) => {
    if (v.AUTH_PROVIDER === 'cloudflare-access') {
      for (const name of ['ACCESS_TEAM_DOMAIN', 'ACCESS_AUD_STAFF', 'ACCESS_AUD_VIEWER'] as const) {
        if (v[name] === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [name],
            message: 'is required when AUTH_PROVIDER=cloudflare-access',
          });
        }
      }
    }
    // Only the e2e environment may run very short grants (it exercises refresh constantly).
    if (v.ENVIRONMENT !== 'e2e' && v.PLAYBACK_GRANT_TTL_SECONDS < 30) {
      ctx.addIssue({
        code: 'custom',
        path: ['PLAYBACK_GRANT_TTL_SECONDS'],
        message: 'must be at least 30 outside the e2e environment',
      });
    }
    const mcpKey = v.MCP_CREDENTIAL_KEY;
    if (mcpKey !== undefined && mcpKey !== '' && mcpKey.length < 32) {
      ctx.addIssue({
        code: 'custom',
        path: ['MCP_CREDENTIAL_KEY'],
        message: 'must be at least 32 characters',
      });
    }
    if (mcpKey !== undefined && mcpKey !== '' && mcpKey === v.SHARE_LINK_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['MCP_CREDENTIAL_KEY'],
        message: 'must differ from SHARE_LINK_KEY',
      });
    }
  });

export type AuthConfig =
  | { provider: 'otp' }
  | { provider: 'cloudflare-access'; teamDomain: string; audStaff: string; audViewer: string };

export interface AppConfig {
  environment: 'production' | 'development' | 'e2e';
  appOrigin: string;
  playbackGrantTtlSeconds: number;
  privacyContactEmail: string;
  aiProvider: 'workers-ai' | 'fake';
  mailer: 'dev-outbox' | 'cloudflare' | 'disabled';
  mediaProvider: 'container' | 'fake';
  auth: AuthConfig;
  secrets: {
    otpPepper: string;
    sessionPepper: string;
    playbackSecret: string;
    /** Shared with the media container (X-Media-Secret and its env). Never signs anything. */
    mediaSecret: string;
    /** Worker-only: signs and verifies the storage tokens handed to the container. */
    mediaTokenSecret: string;
    /** Seals share tokens at rest so their creators can copy a link again. Losing it makes old links unrecoverable. */
    shareLinkKey: string;
    /** Seals MCP connection tokens at rest (AES-GCM). Losing it makes stored tokens unreadable. */
    /** Null when the secret is absent. MCP routes then fail closed; the rest of the API still boots. */
    mcpCredentialKey: string | null;
    bootstrapAdminEmail: string;
  };
}

/**
 * Builds the typed config from env vars and secrets (Worker `env` or `process.env`).
 * Throws one error naming every invalid variable; values are never included.
 */
export function loadConfig(source: object): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid configuration: ${describeIssues(parsed.error.issues)}`);
  }
  const v = parsed.data;

  if (v.ENVIRONMENT === 'production') {
    const problems: string[] = [];
    if (!v.APP_ORIGIN.startsWith('https://'))
      problems.push('APP_ORIGIN: must be https in production');
    if (v.AI_PROVIDER === 'fake') problems.push('AI_PROVIDER: fake is not allowed in production');
    if (v.MEDIA_PROVIDER === 'fake')
      problems.push('MEDIA_PROVIDER: fake is not allowed in production');
    if (v.MAILER === 'dev-outbox') problems.push('MAILER: dev-outbox is not allowed in production');
    if (problems.length > 0) throw new Error(`Invalid configuration: ${problems.join('; ')}`);
  }

  return {
    environment: v.ENVIRONMENT,
    appOrigin: v.APP_ORIGIN,
    playbackGrantTtlSeconds: v.PLAYBACK_GRANT_TTL_SECONDS,
    privacyContactEmail: v.PRIVACY_CONTACT_EMAIL,
    aiProvider: v.AI_PROVIDER,
    mailer: v.MAILER,
    mediaProvider: v.MEDIA_PROVIDER,
    auth:
      v.AUTH_PROVIDER === 'cloudflare-access'
        ? {
            provider: 'cloudflare-access',
            // Present: the schema refuses the config otherwise.
            teamDomain: v.ACCESS_TEAM_DOMAIN ?? '',
            audStaff: v.ACCESS_AUD_STAFF ?? '',
            audViewer: v.ACCESS_AUD_VIEWER ?? '',
          }
        : { provider: 'otp' },
    secrets: {
      otpPepper: v.OTP_PEPPER,
      sessionPepper: v.SESSION_PEPPER,
      playbackSecret: v.PLAYBACK_SECRET,
      mediaSecret: v.MEDIA_SECRET,
      mediaTokenSecret: v.MEDIA_TOKEN_SECRET,
      shareLinkKey: v.SHARE_LINK_KEY,
      mcpCredentialKey:
        v.MCP_CREDENTIAL_KEY === undefined || v.MCP_CREDENTIAL_KEY === ''
          ? null
          : v.MCP_CREDENTIAL_KEY,
      bootstrapAdminEmail: v.BOOTSTRAP_ADMIN_EMAIL,
    },
  };
}

function describeIssues(issues: readonly z.core.$ZodIssue[]): string {
  return issues.map((i) => `${String(i.path[0] ?? '(config)')}: ${i.message}`).join('; ');
}
