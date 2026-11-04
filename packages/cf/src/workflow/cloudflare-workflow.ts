import { newId, type Workflow as WorkflowPort } from '@vision/core';
import type { ProcessVideoParams } from './process-video.js';

/** The `Workflow` port over a Cloudflare Workflows binding: starts one ProcessVideoWorkflow instance per call. */
export class CloudflareWorkflow implements WorkflowPort {
  constructor(private readonly binding: Workflow<ProcessVideoParams>) {}

  async start(versionId: string): Promise<string> {
    // Instance ids must be unique for the lifetime of the workflow; a version can be (re)started, so add a random part.
    const instance = await this.binding.create({
      id: `${versionId}-${newId()}`,
      params: { versionId },
    });
    return instance.id;
  }
}
