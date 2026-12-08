import type {
  AccessVerifier,
  Ai,
  Clock,
  DirectUploadSigner,
  Mailer,
  MediaJobs,
  McpTransport,
  OtpStore,
  RateLimiter,
  SearchIndex,
  SessionStore,
  ScopeSignalProvider,
  SpotlightRevClient,
  Storage,
  Workflow,
} from '@vision/core';
import type { Db } from '@vision/db';
import type { AppConfig } from './config.js';

/**
 * Everything the API needs from its platform. Adapters build this per runtime (Worker, Node).
 *  */
export interface AppDeps {
  db: Db;
  clock: Clock;
  config: AppConfig;
  mailer: Mailer;
  rateLimiter: RateLimiter;
  otpStore: OtpStore;
  sessionStore: SessionStore;
  storage: Storage;
  /** Present when R2 S3 presign credentials are configured; enables direct browser-to-R2 part PUTs. */
  directUpload?: DirectUploadSigner;
  workflow: Workflow;
  media: MediaJobs;
  ai: Ai;
  search: SearchIndex;
  /** Outbound MCP test. A fake in development and e2e; the fetch adapter in production. */
  mcp: McpTransport;
  /**
   * Runs after a connection's status is read and before a write that could change it.
   * Tests use it to disable the row in that gap. Production leaves it unset.
   */
  beforeConnectionWrite?: () => Promise<void>;
  /** Present when AUTH_PROVIDER=cloudflare-access. */
  accessVerifier?: AccessVerifier;
  /** Directory signals. Unset until the Entra and Power BI adapters exist. */
  scopeSignals?: ScopeSignalProvider;
  /** Raw `RETENTION_PURGE` Worker var. Unset means the purge is on. */
  retentionPurge?: string;
  /** The supplied Mantu symbol, read from the site assets. Unset in tests that do not place it. */
  landingMark?: () => Promise<Uint8Array | null>;
  /** A film that lives on our own page. Unset in tests that do not place it. */
  landingAsset?: (path: string) => Promise<Uint8Array | null>;
  /**
   * An injected story client. The bid route leaves this unset and calls
   * `spotlight_ref` from a saved connection instead. Unset is not a host.
   */
  spotlight?: SpotlightRevClient | null;
  /**
   * Optional Rust `gtm-core` edge proxy configuration. When unset or missing `coreUrl` / `hmacSecret`,
   * `/api/v2/gtm/*` fails closed with HTTP 503.
   */
  gtmV2Proxy?: GtmV2ProxyConfig;
}

export interface GtmV2ProxyConfig {
  /** Base URL of the Rust `gtm-core` service (e.g. `https://gtm-core.internal`). */
  coreUrl?: string;
  /** Shared HMAC-SHA256 secret used to sign `X-Elephant-*` context headers. */
  hmacSecret?: string;
  /** Active HMAC signing key ID forwarded in `X-Elephant-Kid` (defaults to `edge-v1`). */
  hmacKid?: string;
  /** Tenant ID forwarded in `X-Elephant-Tenant-Id` (defaults to `local`). */
  tenantId?: string;
  /** Optional upstream fetch implementation (defaults to `globalThis.fetch`). */
  fetcher?: typeof fetch;
}

export const systemClock: Clock = { now: () => Date.now() };
