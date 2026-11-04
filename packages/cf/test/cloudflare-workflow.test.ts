import { describe, expect, it } from 'vitest';
import { CloudflareWorkflow, STEP_CONFIG, type ProcessVideoParams } from '../src/index.js';

const VERSION = '01ARYZ6S41TSV4RRFFQ69G5FAV';

function binding() {
  const created: { id?: string; params?: ProcessVideoParams }[] = [];
  const stub = {
    async create(options: { id?: string; params?: ProcessVideoParams }) {
      created.push(options);
      return { id: options.id ?? 'generated' };
    },
  } as unknown as Workflow<ProcessVideoParams>;
  return { stub, created };
}

describe('CloudflareWorkflow', () => {
  it('creates an instance with the version as params and resolves to its id', async () => {
    const { stub, created } = binding();
    const id = await new CloudflareWorkflow(stub).start(VERSION);

    expect(created).toHaveLength(1);
    expect(created[0]?.params).toEqual({ versionId: VERSION });
    expect(id).toBe(created[0]?.id);
    expect(id).toMatch(new RegExp(`^${VERSION}-[0-9A-Z]{26}$`));
    expect(id.length).toBeLessThanOrEqual(100);
  });

  it('uses a fresh instance id each time, so a version can be started again', async () => {
    const { stub } = binding();
    const workflow = new CloudflareWorkflow(stub);
    expect(await workflow.start(VERSION)).not.toBe(await workflow.start(VERSION));
  });

  it('lets a failing create reject (the upload then marks the version failed)', async () => {
    const stub = {
      create: async () => {
        throw new Error('workflows unavailable');
      },
    } as unknown as Workflow<ProcessVideoParams>;
    await expect(new CloudflareWorkflow(stub).start(VERSION)).rejects.toThrow('unavailable');
  });
});

describe('STEP_CONFIG', () => {
  it('retries 3 times with exponential backoff from 10 seconds and a 15 minute timeout', () => {
    expect(STEP_CONFIG).toEqual({
      retries: { limit: 3, delay: '10 seconds', backoff: 'exponential' },
      timeout: '15 minutes',
    });
  });
});
