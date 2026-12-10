import Oystehr from '@oystehr/sdk';
import { Communication, RelatedPerson } from 'fhir/r4b';
import { MarkChatMessagesReadInputSchema } from 'utils/lib/types/api/chat-messaging.types';
import { PATIENT_MESSAGE_CODE, PATIENT_MESSAGE_SYSTEM } from 'utils/lib/types/api/messaging.types';
import { APIErrorCode } from 'utils/lib/types/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/sentry', () => ({ wrapHandler: (_name: string, handler: unknown) => handler }));

import { performEffect, UNREAD_BATCH_SIZE } from '../../src/ehr/mark-chat-messages-read';

const PATIENT_ID = '0f6c1d8e-3a2b-4c5d-9e8f-7a6b5c4d3e2f';
const MESSAGE_1 = '11111111-1111-4111-8111-111111111111';
const MESSAGE_2 = '22222222-2222-4222-8222-222222222222';
const secrets = {};

const comm = (id: string, senderRef: string): Communication => ({
  resourceType: 'Communication',
  id,
  status: 'completed',
  sender: { reference: senderRef },
  meta: { versionId: `v-${id}` },
});

const search = vi.fn();
const transaction = vi.fn();
const oystehr = { fhir: { search, transaction } } as unknown as Oystehr;

const givenSearches = (relatedPersons: RelatedPerson[], communications: Communication[]): void => {
  search.mockImplementation(async ({ resourceType }: { resourceType: string }) => ({
    unbundle: () => (resourceType === 'RelatedPerson' ? relatedPersons : communications),
  }));
};

const rp = (id: string): RelatedPerson => ({
  resourceType: 'RelatedPerson',
  id,
  patient: { reference: `Patient/${PATIENT_ID}` },
});

const respondWith =
  (...statuses: string[]) =>
  async ({ requests }: { requests: unknown[] }) => ({
    resourceType: 'Bundle',
    type: 'transaction-response',
    entry: requests.map((_, i) => ({ response: { status: statuses[i] ?? '200 OK' } })),
  });

beforeEach(() => {
  vi.clearAllMocks();
  transaction.mockImplementation(respondWith());
});

describe('mark-chat-messages-read', () => {
  it("tags the patient's RelatedPerson messages with who read them and when", async () => {
    givenSearches([rp('rp1')], [comm(MESSAGE_1, 'RelatedPerson/rp1')]);

    const result = await performEffect(
      oystehr,
      'user-1',
      { patientId: PATIENT_ID, messageIds: [MESSAGE_1], secrets },
      '2026-12-01T10:00:00.000Z'
    );

    expect(result).toEqual({ markedCount: 1 });
    const [request] = transaction.mock.calls[0][0].requests;
    expect(request.url).toBe(`/Communication/${MESSAGE_1}`);
    expect(request.ifMatch).toBe(`W/"v-${MESSAGE_1}"`);
    const ops = JSON.parse(Buffer.from(request.resource.data, 'base64').toString());
    expect(ops).toEqual([
      {
        op: 'add',
        path: '/meta/tag',
        value: [
          {
            system: PATIENT_MESSAGE_SYSTEM,
            code: PATIENT_MESSAGE_CODE,
            display: 'user-1-2026-12-01T10:00:00.000Z',
          },
        ],
      },
    ]);
  });

  it("does not tag a message another patient's RelatedPerson or a staff member sent", async () => {
    givenSearches(
      [rp('rp1')],
      [comm(MESSAGE_1, 'RelatedPerson/other-patients-rp'), comm(MESSAGE_2, 'Practitioner/staff')]
    );

    const result = await performEffect(oystehr, 'user-1', {
      patientId: PATIENT_ID,
      messageIds: [MESSAGE_1, MESSAGE_2],
      secrets,
    });

    expect(result).toEqual({ markedCount: 0 });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('leaves a message someone already read untouched', async () => {
    const alreadyRead: Communication = {
      ...comm(MESSAGE_1, 'RelatedPerson/rp1'),
      meta: {
        versionId: 'v1',
        tag: [{ system: PATIENT_MESSAGE_SYSTEM, code: PATIENT_MESSAGE_CODE, display: 'user-0-earlier' }],
      },
    };
    givenSearches([rp('rp1')], [alreadyRead, comm(MESSAGE_2, 'RelatedPerson/rp1')]);

    const result = await performEffect(oystehr, 'user-1', {
      patientId: PATIENT_ID,
      messageIds: [MESSAGE_1, MESSAGE_2],
      secrets,
    });

    expect(result).toEqual({ markedCount: 1 });
    const requests = transaction.mock.calls[0][0].requests;
    expect(requests.map((r: { url: string }) => r.url)).toEqual([`/Communication/${MESSAGE_2}`]);
  });

  it('re-reads after a conflict and tags only the messages still unread', async () => {
    const readByOther: Communication = {
      ...comm(MESSAGE_1, 'RelatedPerson/rp1'),
      meta: {
        versionId: 'v2',
        tag: [{ system: PATIENT_MESSAGE_SYSTEM, code: PATIENT_MESSAGE_CODE, display: 'user-2-earlier' }],
      },
    };
    let communicationSearches = 0;
    search.mockImplementation(async ({ resourceType }: { resourceType: string }) => ({
      unbundle: () =>
        resourceType === 'RelatedPerson'
          ? [rp('rp1')]
          : communicationSearches++ === 0
          ? [comm(MESSAGE_1, 'RelatedPerson/rp1'), comm(MESSAGE_2, 'RelatedPerson/rp1')]
          : [readByOther, comm(MESSAGE_2, 'RelatedPerson/rp1')],
    }));
    transaction.mockRejectedValueOnce({ code: 412, message: 'Precondition Failed' });

    const result = await performEffect(oystehr, 'user-1', {
      patientId: PATIENT_ID,
      messageIds: [MESSAGE_1, MESSAGE_2],
      secrets,
    });

    expect(result).toEqual({ markedCount: 1 });
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(transaction.mock.calls[1][0].requests.map((r: { url: string }) => r.url)).toEqual([
      `/Communication/${MESSAGE_2}`,
    ]);
  });

  it('fails as a retryable precondition error when a message changed since it was read', async () => {
    givenSearches([rp('rp1')], [comm(MESSAGE_1, 'RelatedPerson/rp1')]);
    transaction.mockRejectedValue({ code: 412, message: 'Precondition Failed' });

    await expect(
      performEffect(oystehr, 'user-1', { patientId: PATIENT_ID, messageIds: [MESSAGE_1], secrets })
    ).rejects.toMatchObject({ code: APIErrorCode.PRECONDITION_FAILED, statusCode: 412 });
  });

  it('fails as a retryable precondition error when a patch entry comes back 412', async () => {
    givenSearches([rp('rp1')], [comm(MESSAGE_1, 'RelatedPerson/rp1'), comm(MESSAGE_2, 'RelatedPerson/rp1')]);
    transaction.mockImplementation(respondWith('200 OK', '412 Precondition Failed'));

    await expect(
      performEffect(oystehr, 'user-1', { patientId: PATIENT_ID, messageIds: [MESSAGE_1, MESSAGE_2], secrets })
    ).rejects.toMatchObject({ code: APIErrorCode.PRECONDITION_FAILED, statusCode: 412 });
  });

  it('fails rather than reporting success when a patch entry was not saved', async () => {
    givenSearches([rp('rp1')], [comm(MESSAGE_1, 'RelatedPerson/rp1'), comm(MESSAGE_2, 'RelatedPerson/rp1')]);
    transaction.mockImplementation(respondWith('200 OK', '500 Internal Server Error'));

    await expect(
      performEffect(oystehr, 'user-1', { patientId: PATIENT_ID, messageIds: [MESSAGE_1, MESSAGE_2], secrets })
    ).rejects.toThrow(`Failed to mark 1 of 2 messages read: ${MESSAGE_2} (500 Internal Server Error)`);
  });

  it('fails when the response has no entry for a patch', async () => {
    givenSearches([rp('rp1')], [comm(MESSAGE_1, 'RelatedPerson/rp1')]);
    transaction.mockResolvedValue({ resourceType: 'Bundle', type: 'transaction-response', entry: [] });

    await expect(
      performEffect(oystehr, 'user-1', { patientId: PATIENT_ID, messageIds: [MESSAGE_1], secrets })
    ).rejects.toThrow(`${MESSAGE_1} (no response)`);
  });

  it('does nothing for a patient with no RelatedPersons', async () => {
    givenSearches([], [comm(MESSAGE_1, 'RelatedPerson/rp1')]);

    const result = await performEffect(oystehr, 'user-1', {
      patientId: PATIENT_ID,
      messageIds: [MESSAGE_1],
      secrets,
    });

    expect(result).toEqual({ markedCount: 0 });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('marks every unread patient message sent up to the newest one shown, including ones on pages never loaded', async () => {
    const shown = { ...comm(MESSAGE_1, 'RelatedPerson/rp1'), sent: '2026-12-01T09:59:00.000Z' };
    const neverLoaded = { ...comm(MESSAGE_2, 'RelatedPerson/rp2'), sent: '2026-11-01T09:00:00.000Z' };
    givenSearches([rp('rp1'), rp('rp2')], [shown, neverLoaded]);

    const result = await performEffect(oystehr, 'user-1', {
      patientId: PATIENT_ID,
      sentUpTo: '2026-12-01T04:59:00-05:00',
      secrets,
    });

    expect(result).toEqual({ markedCount: 2 });
    const communicationSearches = search.mock.calls.filter(([{ resourceType }]) => resourceType === 'Communication');
    expect(communicationSearches).toHaveLength(1);
    expect(communicationSearches[0][0].params).toEqual(
      expect.arrayContaining([
        { name: 'sender', value: 'RelatedPerson/rp1,RelatedPerson/rp2' },
        { name: '_tag:not', value: `${PATIENT_MESSAGE_SYSTEM}|${PATIENT_MESSAGE_CODE}` },
        { name: 'sent', value: 'le2026-12-01T09:59:00.000Z' },
      ])
    );
    const requests = transaction.mock.calls[0][0].requests;
    expect(requests.map((r: { url: string; ifMatch: string }) => [r.url, r.ifMatch])).toEqual([
      [`/Communication/${MESSAGE_1}`, `W/"v-${MESSAGE_1}"`],
      [`/Communication/${MESSAGE_2}`, `W/"v-${MESSAGE_2}"`],
    ]);
  });

  it('keeps tagging in batches until no unread message up to the cutoff is left', async () => {
    const unread = Array.from({ length: UNREAD_BATCH_SIZE + 3 }, (_, i) =>
      comm(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, 'RelatedPerson/rp1')
    );
    const tagged = new Set<string>();
    search.mockImplementation(async ({ resourceType }: { resourceType: string }) => ({
      unbundle: () =>
        resourceType === 'RelatedPerson'
          ? [rp('rp1')]
          : unread.filter((c) => !tagged.has(c.id!)).slice(0, UNREAD_BATCH_SIZE),
    }));
    transaction.mockImplementation(async ({ requests }: { requests: { url: string }[] }) => {
      requests.forEach(({ url }) => tagged.add(url.replace('/Communication/', '')));
      return respondWith()({ requests });
    });

    const result = await performEffect(oystehr, 'user-1', {
      patientId: PATIENT_ID,
      sentUpTo: '2026-12-01T10:00:00.000Z',
      secrets,
    });

    expect(result).toEqual({ markedCount: UNREAD_BATCH_SIZE + 3 });
    expect(transaction.mock.calls.map(([{ requests }]) => requests.length)).toEqual([UNREAD_BATCH_SIZE, 3]);
  });

  it('tags a message named by id and found by time once', async () => {
    givenSearches([rp('rp1')], [comm(MESSAGE_1, 'RelatedPerson/rp1')]);

    const result = await performEffect(oystehr, 'user-1', {
      patientId: PATIENT_ID,
      messageIds: [MESSAGE_1],
      sentUpTo: '2026-12-01T10:00:00.000Z',
      secrets,
    });

    expect(result).toEqual({ markedCount: 1 });
    expect(transaction.mock.calls[0][0].requests).toHaveLength(1);
  });

  it('requires messageIds or sentUpTo', () => {
    expect(MarkChatMessagesReadInputSchema.safeParse({ patientId: PATIENT_ID }).success).toBe(false);
    expect(
      MarkChatMessagesReadInputSchema.safeParse({ patientId: PATIENT_ID, sentUpTo: '2026-12-01T10:00:00Z' }).success
    ).toBe(true);
  });
});
