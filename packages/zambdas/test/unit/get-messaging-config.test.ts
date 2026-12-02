import Oystehr from '@oystehr/sdk';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/sentry', () => ({ wrapHandler: (_name: string, handler: unknown) => handler }));

import { performEffect } from '../../src/ehr/get-messaging-config';

const clientReturning = (getMessagingConfig: () => Promise<unknown>): Oystehr =>
  ({ messaging: { getMessagingConfig } }) as unknown as Oystehr;

describe('get-messaging-config', () => {
  it('is set up when transactional SMS is configured', async () => {
    const oystehr = clientReturning(async () => ({ transactionalSMSConfig: { id: 'x' } }));
    expect(await performEffect(oystehr)).toEqual({ isMessagingSetup: true });
  });

  it('is set up when conversations are configured', async () => {
    const oystehr = clientReturning(async () => ({ conversationConfig: { id: 'x' } }));
    expect(await performEffect(oystehr)).toEqual({ isMessagingSetup: true });
  });

  it('is not set up when neither is configured', async () => {
    const oystehr = clientReturning(async () => ({}));
    expect(await performEffect(oystehr)).toEqual({ isMessagingSetup: false });
  });

  it('treats a 404 from the sdk as not set up', async () => {
    const oystehr = clientReturning(async () => {
      throw new Oystehr.OystehrSdkError({ message: 'not found', code: 404 });
    });
    expect(await performEffect(oystehr)).toEqual({ isMessagingSetup: false });
  });

  it('rethrows other errors', async () => {
    const oystehr = clientReturning(async () => {
      throw new Oystehr.OystehrSdkError({ message: 'boom', code: 500 });
    });
    await expect(performEffect(oystehr)).rejects.toThrow('boom');
  });
});
