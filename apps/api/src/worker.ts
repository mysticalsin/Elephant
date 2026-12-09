import {
  CloudflareAccessVerifier,
  CloudflareWorkflow,
  ContainerMediaJobs,
  createMailer,
  mailerDepsForEnv,
  FakeAi,
  FakeDecisionModel,
  FakeExtractionModel,
  FakeMcpTransport,
  FakeMediaJobs,
  FetchMcpTransport,
  HttpKevDecisionModel,
  MemorySearchIndex,
  ProcessVideoWorkflowBase,
  R2DirectUploadSigner,
  R2Storage,
  VectorizeSearchIndex,
  WorkersAi,
  WorkersAiDecisionModel,
  WorkersAiExtractionModel,
} from '@vision/cf';
import {
  failPipeline,
  RetentionAuditError,
  retentionPurgeMode,
  retentionSkipReason,
  runPipeline,
} from '@vision/core';
import type {
  Ai,
  Clock,
  DecisionModel,
  ExtractionModel,
  McpTransport,
  MediaJobs,
  PipelineDeps,
  SearchIndex,
  StepRunner,
  Storage,
  Workflow as VideoWorkflow,
} from '@vision/core';
import {
  createDb,
  createOtpStore,
  createPipelineStore,
  createRetentionStore,
  createRateLimiter,
  createSessionStore,
  privacy,
} from '@vision/db';
import type { Hono } from 'hono';
import { createApp } from './app.js';
import { loadConfig, type AppConfig } from './config.js';
import { systemClock } from './deps.js';
import { createDurableD1, createDurableStorage } from './elephant-store.js';
import { httpsRedirect } from './https.js';
import type { WorkerEnv } from './env.js';
import { readLandingAsset, readLandingMark } from './routes/landing-pages.js';
import { runScheduled } from './scheduled.js';
import { recomputeAll, type RecomputeSummary } from './access-scope.js';
import type { AppEnv } from './types.js';

export { VisionMedia } from '@vision/cf';
export { ElephantStore } from './elephant-store.js';

function createMedia(env: WorkerEnv, config: AppConfig, storage: Storage, clock: Clock): MediaJobs {
  if (config.mediaProvider === 'fake') return new FakeMediaJobs(storage);
  if (!env.MEDIA) throw new Error('MEDIA_PROVIDER=container needs the MEDIA container binding');
  return new ContainerMediaJobs(env.MEDIA, {
    mediaSecret: config.secrets.mediaSecret,
    tokenSecret: config.secrets.mediaTokenSecret,
    appOrigin: config.appOrigin,
    clock,
  });
}

function createMcp(config: AppConfig): McpTransport {
  if (config.environment === 'development' || config.environment === 'e2e')
    return new FakeMcpTransport();
  return new FetchMcpTransport();
}

function createAi(env: WorkerEnv, config: AppConfig): Ai {
  if (config.aiProvider === 'fake') return new FakeAi();
  if (!env.AI) throw new Error('AI_PROVIDER=workers-ai needs the AI binding');
  return new WorkersAi(env.AI);
}

function createDecision(env: WorkerEnv, config: AppConfig): DecisionModel | undefined {
  if (config.decision.provider === 'off') return undefined;
  if (config.decision.provider === 'fake') return new FakeDecisionModel();
  if (config.decision.provider === 'kev') {
    return new HttpKevDecisionModel({
      endpoint: config.decision.endpoint,
      model: config.decision.model,
      ...(config.decision.apiKey ? { apiKey: config.decision.apiKey } : {}),
    });
  }
  if (!env.AI) throw new Error('DECISION_PROVIDER=workers-ai needs the AI binding');
  return new WorkersAiDecisionModel(env.AI);
}

function createExtraction(env: WorkerEnv, config: AppConfig): ExtractionModel | undefined {
  if (config.extractionProvider === 'off') return undefined;
  if (config.extractionProvider === 'fake') return new FakeExtractionModel();
  if (!env.AI) throw new Error('EXTRACTION_PROVIDER=workers-ai needs the AI binding');
  return new WorkersAiExtractionModel(env.AI);
}

/** The platform pieces the API and the processing workflow share. Throws on missing or invalid config. */
function createPlatform(env: WorkerEnv) {
  const config = loadConfig(env);
  const d1 = env.DB ?? (env.ELEPHANT_STORE ? createDurableD1(env.ELEPHANT_STORE) : undefined);
  if (!d1) throw new Error('Missing DB or ELEPHANT_STORE binding');
  const db = createDb(d1);
  const clock = systemClock;
  const storage: Storage = env.BUCKET
    ? new R2Storage(env.BUCKET)
    : env.ELEPHANT_STORE
      ? createDurableStorage(env.ELEPHANT_STORE)
      : (() => {
          throw new Error('Missing BUCKET or ELEPHANT_STORE binding');
        })();
  return { config, db, clock, storage };
}

// Without a VECTORS binding (dev, e2e, or private-only Elephant) vectors live in memory for as long as the isolate does.
const memorySearchIndex = new MemorySearchIndex();

function createSearch(env: WorkerEnv, config: AppConfig): SearchIndex {
  if (env.VECTORS) return new VectorizeSearchIndex(env.VECTORS);
  if (config.environment === 'production' && config.auth.privateOnly !== true) {
    throw new Error('ENVIRONMENT=production needs the VECTORS (Vectorize) binding');
  }
  return memorySearchIndex;
}

function createPipelineDeps(env: WorkerEnv, runId?: string): PipelineDeps {
  const { config, db, clock, storage } = createPlatform(env);
  const decision = createDecision(env, config);
  const extraction = createExtraction(env, config);
  return {
    clock,
    storage,
    media: createMedia(env, config, storage, clock),
    ai: createAi(env, config),
    ...(decision ? { decision } : {}),
    ...(extraction ? { extraction } : {}),
    search: createSearch(env, config),
    store: createPipelineStore(db),
    mediaProvider: config.mediaProvider,
    ...(runId !== undefined ? { runId } : {}),
    log: (event, data) => console.error(event, JSON.stringify(data)),
  };
}

function createDirectStepRunner(): StepRunner {
  return {
    do: <T>(_name: string, fn: () => Promise<T>) => fn(),
    sleep: (_name: string, ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, Math.min(Math.max(0, ms), 5_000))),
  };
}

/**
 * In-process video pipeline workflow for single-Worker deployments without a `PROCESS_VIDEO` binding.
 * Builds fresh request-local pipeline dependencies on each `start()` call so no I/O handles cross requests.
 */
export function createDirectPipelineWorkflow(env: WorkerEnv): VideoWorkflow {
  return {
    async start(versionId: string, instanceId: string): Promise<string> {
      const deps = createPipelineDeps(env, instanceId);
      const runner = createDirectStepRunner();
      try {
        await runPipeline(deps, versionId, runner);
      } catch (error) {
        console.error(
          'pipeline.direct_failed',
          JSON.stringify({
            versionId,
            instanceId,
            error: error instanceof Error ? error.name : 'Error',
          }),
        );
        try {
          await failPipeline(deps, versionId, error);
        } catch (failErr) {
          console.error(
            'pipeline.direct_mark_failed_error',
            JSON.stringify({
              versionId,
              instanceId,
              error: failErr instanceof Error ? failErr.name : 'Error',
            }),
          );
        }
      }
      return instanceId;
    },
    async notify(): Promise<void> {},
  };
}

function createWorkflow(env: WorkerEnv, config: AppConfig): VideoWorkflow {
  if (env.PROCESS_VIDEO) return new CloudflareWorkflow(env.PROCESS_VIDEO);
  if (config.auth.privateOnly === true) return createDirectPipelineWorkflow(env);
  throw new Error('PROCESS_VIDEO workflow binding is required');
}

/** The video processing workflow: core's pipeline, wired to this Worker's bindings. */
export class ProcessVideoWorkflow extends ProcessVideoWorkflowBase<WorkerEnv> {
  protected createDeps(env: WorkerEnv): PipelineDeps {
    return createPipelineDeps(env);
  }
}

function buildApp(env: WorkerEnv): Hono<AppEnv> {
  const { config, db, clock, storage } = createPlatform(env);
  return createApp(
    {
      db,
      clock,
      config,
      mailer: createMailer(config.mailer, mailerDepsForEnv(config.mailer, { db, clock }, env)),
      rateLimiter: createRateLimiter(db, clock),
      otpStore: createOtpStore(db),
      sessionStore: createSessionStore(db),
      storage,
      ...(config.directUpload
        ? { directUpload: new R2DirectUploadSigner({ ...config.directUpload, clock }) }
        : {}),
      workflow: createWorkflow(env, config),
      media: createMedia(env, config, storage, clock),
      ai: createAi(env, config),
      search: createSearch(env, config),
      mcp: createMcp(config),
      ...(env.RETENTION_PURGE !== undefined ? { retentionPurge: env.RETENTION_PURGE } : {}),
      ...(env.GTM_CORE_URL !== undefined ||
      env.GTM_EDGE_HMAC_SECRET !== undefined ||
      env.GTM_EDGE_HMAC_KID !== undefined ||
      env.GTM_TENANT_ID !== undefined ||
      env.GTM_EDGE_RUNTIME === 'embedded'
        ? {
            gtmV2Proxy: {
              ...(env.GTM_CORE_URL !== undefined ? { coreUrl: env.GTM_CORE_URL } : {}),
              ...(env.GTM_EDGE_HMAC_SECRET !== undefined
                ? { hmacSecret: env.GTM_EDGE_HMAC_SECRET }
                : {}),
              ...(env.GTM_EDGE_HMAC_KID !== undefined ? { hmacKid: env.GTM_EDGE_HMAC_KID } : {}),
              ...(env.GTM_TENANT_ID !== undefined ? { tenantId: env.GTM_TENANT_ID } : {}),
              ...(env.GTM_EDGE_RUNTIME === 'embedded'
                ? {
                    embedded: true,
                    ...(env.AI !== undefined
                      ? {
                          workersAi: {
                            run: (model: string, input: Record<string, unknown>) =>
                              (
                                env.AI as unknown as {
                                  run(m: string, i: Record<string, unknown>): Promise<unknown>;
                                }
                              ).run(model, input),
                          },
                        }
                      : {}),
                    ...(env.MONID_API_KEY !== undefined
                      ? { monidApiKey: env.MONID_API_KEY }
                      : {}),
                  }
                : {}),
            },
          }
        : {}),
      landingMark: () => readLandingMark((url) => env.ASSETS.fetch(url)),
      landingAsset: (path) => readLandingAsset((url) => env.ASSETS.fetch(url), path),
      ...(config.auth.provider === 'cloudflare-access'
        ? {
            accessVerifier: new CloudflareAccessVerifier({
              teamDomain: config.auth.teamDomain,
              clock,
            }),
          }
        : {}),
    },
    { assets: (request) => env.ASSETS.fetch(request) },
  );
}

let cached: { env: WorkerEnv; app: Hono<AppEnv> } | undefined;

function logRecompute(summary: RecomputeSummary): void {
  if (summary.failed === 0) return;
  console.error(
    'scope.recompute_failed',
    JSON.stringify({ failed: summary.failed, errors: summary.errors }),
  );
}

function appFor(env: WorkerEnv): Hono<AppEnv> {
  if (cached?.env !== env) cached = { env, app: buildApp(env) };
  return cached.app;
}

export default {
  fetch: (request, env, ctx) =>
    httpsRedirect(request, env.ENVIRONMENT) ?? appFor(env).fetch(request, env, ctx),

  // Daily cron (wrangler.jsonc). The handler returns the same promise it passes to
  // waitUntil, so the event stays open until the audit row is written.
  scheduled: (_controller, env, ctx) => {
    const { db, clock, storage } = createPlatform(env);
    const mode = retentionPurgeMode(env.RETENTION_PURGE);
    const run = (async () => {
      // Finished erase jobs are a list of who was erased. Drop them after their window even when the
      // retention kill switch is on. A purge failure must not skip retention.
      try {
        await privacy.purgeFinishedEraseJobs(db, clock.now());
      } catch (err) {
        console.error('privacy.purge_failed', err instanceof Error ? err.name : 'Error');
      }
      if (mode === 'off') {
        console.log(
          'retention.skipped',
          JSON.stringify({ reason: retentionSkipReason(env.RETENTION_PURGE) }),
        );
      } else {
        const dryRun = mode === 'dry-run';
        try {
          await runScheduled(
            {
              store: createRetentionStore(db, { dryRun }),
              ...(dryRun ? {} : { storage }),
              dryRun,
              log: (event, data) => {
                const write =
                  event === 'retention.audit_failed'
                    ? console.error
                    : event === 'retention.uploadAbortFailed'
                      ? console.warn
                      : console.log;
                write(event, JSON.stringify(data));
              },
            },
            clock,
          );
        } catch (err) {
          if (err instanceof RetentionAuditError) {
            logRecompute(await recomputeAll({ db, clock }));
            throw err;
          }
          throw err;
        }
      }
      logRecompute(await recomputeAll({ db, clock }));
    })();
    ctx.waitUntil(run);
    return run;
  },
} satisfies ExportedHandler<WorkerEnv>;
