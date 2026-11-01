import type { Workflow } from '@vision/core';

/**
 * Placeholder until the processing pipeline exists (Task 12 swaps in the Cloudflare Workflow
 * adapter): hands back a synthetic instance id and starts nothing, so uploads can be completed
 * and recorded end to end before processing is wired.
 */
export class DeferredWorkflow implements Workflow {
  async start(versionId: string): Promise<string> {
    return `deferred-${versionId}`;
  }
}
