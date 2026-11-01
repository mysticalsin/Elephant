/** Ports: runtime-agnostic interfaces implemented by platform adapters (Cloudflare now, Node/Azure later). */

export interface Clock {
  /** Current time as integer epoch milliseconds. */
  now(): number;
}

export interface Mailer {
  send(msg: { to: string; subject: string; html: string; text: string }): Promise<void>;
}

export interface Workflow {
  /** Start the processing workflow for a video version; resolves to the workflow instance id. */
  start(versionId: string): Promise<string>;
}
