import { Container } from '@cloudflare/containers';
import {
  AppError,
  MEDIA_TOKEN_TTL_MS,
  signMediaToken,
  type Clock,
  type MediaJobs,
  type MediaJobStatus,
} from '@vision/core';

/** What the container class reads from the Worker env. */
export interface VisionMediaEnv {
  MEDIA_SECRET: string;
  /** Callback origin. When set, the container refuses a job aimed at any other origin. */
  APP_ORIGIN?: string;
}

/** Process env for one container instance. The token-signing secret is not included. */
export function containerProcessEnv(env: VisionMediaEnv): Record<string, string> {
  const vars: Record<string, string> = { MEDIA_SECRET: env.MEDIA_SECRET };
  const origin = env.APP_ORIGIN?.trim();
  if (origin) vars.MEDIA_STORAGE_ORIGINS = origin;
  return vars;
}

/**
 * The media container (services/media): ffmpeg, keyframes, OCR. One instance per job (the Worker addresses
 * it by job id) and it sleeps after 15 minutes without requests. The service refuses to start without
 * MEDIA_SECRET, so that secret is passed to the container process. When APP_ORIGIN is set it is passed
 * too, as the only storage origin the job may call. The token-signing secret stays in the Worker.
 */
export class VisionMedia extends Container<VisionMediaEnv> {
  override defaultPort = 8080;
  override sleepAfter = '15m';

  constructor(ctx: ConstructorParameters<typeof Container>[0], env: VisionMediaEnv) {
    super(ctx, env);
    this.envVars = containerProcessEnv(env);
  }
}

export interface ContainerMediaJobsOptions {
  /** Authenticates the Worker to the container (`X-Media-Secret`). The container knows it. */
  mediaSecret: string;
  /** Signs the storage tokens. Worker-only: must never reach the container. */
  tokenSecret: string;
  /** Origin the container calls back for `/internal/storage/*`. */
  appOrigin: string;
  clock: Clock;
}

/** A status poll must not hang on a container that is still booting. */
const STATUS_TIMEOUT_MS = 5000;
const MAX_ERROR_LENGTH = 500;
const STATES: ReadonlySet<string> = new Set(['running', 'done', 'failed', 'unknown']);

/** The MediaJobs port over Cloudflare Containers. Never includes tokens or secrets in an error. */
export class ContainerMediaJobs implements MediaJobs {
  constructor(
    private readonly namespace: DurableObjectNamespace<VisionMedia>,
    private readonly options: ContainerMediaJobsOptions,
  ) {}

  async start(job: {
    jobId: string;
    versionId: string;
    sourceKey: string;
    outputPrefix: string;
  }): Promise<void> {
    const { mediaSecret, tokenSecret, appOrigin, clock } = this.options;
    const token = await signMediaToken(
      {
        prefix: job.outputPrefix,
        sourceKey: job.sourceKey,
        exp: clock.now() + MEDIA_TOKEN_TTL_MS,
      },
      tokenSecret,
    );
    const body = JSON.stringify({
      jobId: job.jobId,
      versionId: job.versionId,
      sourceKey: job.sourceKey,
      outputPrefix: job.outputPrefix,
      storageBaseUrl: appOrigin,
      token,
    });

    let res: Response;
    try {
      res = await this.container(job.jobId).fetch(
        new Request('http://media/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Media-Secret': mediaSecret },
          body,
        }),
      );
    } catch {
      throw new Error('media container unreachable');
    }
    await res.body?.cancel();
    if (res.status === 202) return;
    if (res.status === 409) throw new AppError('conflict', 'The media container is busy');
    throw new Error(`media container rejected the job (HTTP ${res.status})`);
  }

  async status(jobId: string): Promise<MediaJobStatus> {
    const stub = this.container(jobId);
    let res: Response;
    try {
      // getState does not start the container: polling must never boot (and bill) one.
      const { status } = await stub.getState();
      if (status !== 'running' && status !== 'healthy') return { state: 'unknown' };
      res = await stub.fetch(
        new Request(`http://media/jobs/${encodeURIComponent(jobId)}`, {
          headers: { 'X-Media-Secret': this.options.mediaSecret },
          signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
        }),
      );
    } catch {
      return { state: 'unknown' }; // no instance, still booting, unreachable
    }
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel();
      // Not transient: Worker and container disagree on MEDIA_SECRET. Do not hide it as "unknown".
      throw new Error(`media container rejected the secret (HTTP ${res.status})`);
    }
    if (res.status !== 200) {
      await res.body?.cancel();
      return { state: 'unknown' };
    }
    try {
      return parseStatus(await res.json());
    } catch {
      return { state: 'unknown' };
    }
  }

  private container(jobId: string) {
    return this.namespace.getByName(jobId);
  }
}

function parseStatus(value: unknown): MediaJobStatus {
  if (typeof value !== 'object' || value === null) return { state: 'unknown' };
  const { state, phase, error } = value as Record<string, unknown>;
  if (typeof state !== 'string' || !STATES.has(state)) return { state: 'unknown' };
  return {
    state: state as MediaJobStatus['state'],
    ...(typeof phase === 'string' ? { phase } : {}),
    ...(typeof error === 'string' ? { error: error.slice(0, MAX_ERROR_LENGTH) } : {}),
  };
}
