import { describe, expect, it } from 'vitest';
import { NonRetryableStepError, type PipelineDeps } from '@vision/core';
import { type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import { ProcessVideoWorkflowBase, workflowStepRunner } from '../src/index.js';

const VERSION = '01JVERSION00000000000000AA';
const SECRET = 'secret-token-123';
const NESTED = 'sk-live-abcdef';

/**
 * Everything a log line could copy off the thrown error: name, message, stack, cause, and any own fields.
 * `JSON.stringify` on an Error skips these, so the assertion walks the object itself.
 */
function thrownText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const parts = [error.name, error.message, error.stack ?? ''];
  if (error.cause !== undefined) parts.push(thrownText(error.cause));
  for (const key of Object.getOwnPropertyNames(error)) {
    if (key === 'name' || key === 'message' || key === 'stack' || key === 'cause') continue;
    const value = (error as unknown as Record<string, unknown>)[key];
    parts.push(typeof value === 'string' ? value : JSON.stringify(value));
  }
  return parts.join('\n');
}

function expectStepFailure(error: unknown, step: string, errorClass: string): void {
  expect(error).toBeInstanceOf(Error);
  const failure = error as Error;
  expect(failure.name).toBe(errorClass);
  expect(failure.message).toBe(`${step}: ${errorClass}`);
  expect(failure.cause).toBeUndefined();
  const text = thrownText(failure);
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain(NESTED);
  expect(text).not.toContain('model said');
}

function upstream(name: string): Error {
  const error = new TypeError(`model said: ${SECRET}`);
  error.name = name;
  error.cause = new Error(`nested ${NESTED}`);
  return error;
}

function recordingStep(): { step: WorkflowStep; seen: unknown[] } {
  const seen: unknown[] = [];
  const step = {
    async do(_name: string, _config: unknown, fn: () => Promise<unknown>) {
      try {
        return await fn();
      } catch (error) {
        seen.push(error);
        throw error;
      }
    },
    async sleep() {},
  } as unknown as WorkflowStep;
  return { step, seen };
}

describe('workflow step errors', () => {
  it('throws only the step name and the error class, with no upstream message and no cause', async () => {
    const { step, seen } = recordingStep();
    const runner = workflowStepRunner(step);
    const error = upstream('TypeError');

    const thrown = await runner
      .do('analyze', async () => {
        throw error;
      })
      .then(
        () => null,
        (caught: unknown) => caught,
      );

    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(thrown);
    expect(thrown).not.toBe(error);
    expectStepFailure(thrown, 'analyze', 'TypeError');
  });

  it('drops a secret that was written into the error name', async () => {
    const { step, seen } = recordingStep();
    const runner = workflowStepRunner(step);
    const thrown = await runner
      .do('analyze', async () => {
        throw upstream(`TypeError ${SECRET}`);
      })
      .then(
        () => null,
        (caught: unknown) => caught,
      );

    expect(seen[0]).toBe(thrown);
    expectStepFailure(thrown, 'analyze', 'unknown');
  });

  it('still fails a non-retryable step at once, with the step message and not the cause', async () => {
    const { step, seen } = recordingStep();
    const runner = workflowStepRunner(step);
    const error = new NonRetryableStepError('Video version not found');
    error.cause = new Error(SECRET);

    const thrown = await runner
      .do('mark-processing', async () => {
        throw error;
      })
      .then(
        () => null,
        (caught: unknown) => caught,
      );

    expect(thrown).toBeInstanceOf(NonRetryableError);
    expect((thrown as Error).message).toBe('Video version not found');
    expect((thrown as Error).cause).toBeUndefined();
    expect(thrownText(thrown)).not.toContain(SECRET);
    expect(seen[0]).toBe(thrown);
  });
});

class FailingWorkflow extends ProcessVideoWorkflowBase<Record<string, never>> {
  stored: string | null = null;

  /** The runtime only constructs WorkflowEntrypoint with its own ExecutionContext, which this unit test does not have. */
  static bare(): FailingWorkflow {
    const workflow = Object.create(FailingWorkflow.prototype) as FailingWorkflow;
    workflow.stored = null;
    return workflow;
  }

  protected createDeps(): PipelineDeps {
    return {
      clock: { now: () => 1 },
      store: {
        markFailed: async (_versionId: string, message: string) => {
          this.stored = message;
        },
      },
    } as unknown as PipelineDeps;
  }
}

describe('ProcessVideoWorkflowBase.run', () => {
  it('rethrows only the step name and the error class after mark-failed', async () => {
    const error = upstream('TypeError');
    const step = {
      async do(name: string, configOrFn: unknown, maybeFn?: unknown) {
        if (name === 'mark-failed') {
          const fn = typeof configOrFn === 'function' ? configOrFn : maybeFn;
          return (fn as () => Promise<unknown>)();
        }
        // The engine can reject a step with the provider error itself. That object never
        // passes through the step callback, so `run` is what must strip it.
        throw error;
      },
      async sleep() {},
    } as unknown as WorkflowStep;
    const workflow = FailingWorkflow.bare();
    const event = {
      payload: { versionId: VERSION },
      timestamp: new Date(0),
      instanceId: `${VERSION}-test`,
      workflowName: 'vision-process-video',
    } as WorkflowEvent<{ versionId: string }>;

    const thrown = await workflow.run(event, step).then(
      () => null,
      (caught: unknown) => caught,
    );

    expect(thrown).not.toBe(error);
    expectStepFailure(thrown, 'mark-processing', 'TypeError');
    expect(workflow.stored).toBe('Processing failed in step mark-processing');
    expect(workflow.stored).not.toContain(SECRET);
  });
});
