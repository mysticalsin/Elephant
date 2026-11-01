/// <reference types="@cloudflare/vitest-plugin/types" />
import type { Env as VisionEnv } from '../src/env.js';

declare global {
  namespace Cloudflare {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface Env extends VisionEnv {}
  }
}
