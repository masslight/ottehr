import Oystehr from '@oystehr/sdk';
import { ZAP_SMS_MEDIUM_CODE } from 'utils/lib/fhir/chat';
import { PATIENT_MESSAGE_CODE, PATIENT_MESSAGE_SYSTEM } from 'utils/lib/types/api/messaging.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/sentry', () => ({ wrapHandler: (_name: string, handler: unknown) => handler }));

import { performEffect } from '../../src/ehr/get-chat-unread-status';

const PATIENT_ID = '0f6c1d8e-3a2b-4c5d-9e8f-7a6b5c4d3e2f';
const secrets = {};

const search = vi.fn();
const oystehr = { fhir: { search } } as unknown as Oystehr;

const givenSearches = (relatedPersonIds: string[], unread: unknown[]): void => {
  search.mockImplementation(async ({ resourceType }: { resourceType: string }) => ({
    unbundle: () => (resourceType === 'RelatedPerson' ? relatedPersonIds.map((id) => ({ resourceType, id })) : unread),
  }));
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('get-chat-unread-status', () => {
  it("finds an unread message with one Communication search across the patient's RelatedPersons", async () => {
    givenSearches(
      ['rp-1', 'rp-2'],
      [{ resourceType: 'Communication', id: 'c-1', sender: { reference: 'RelatedPerson/rp-2' } }]
    );

    expect(await performEffect(oystehr, { patientId: PATIENT_ID, secrets })).toEqual({ hasUnreadMessages: true });

    expect(search).toHaveBeenCalledTimes(2);
    expect(search.mock.calls[0][0].params).toEqual([{ name: 'patient', value: `Patient/${PATIENT_ID}` }]);
    expect(search.mock.calls[1][0]).toEqual({
      resourceType: 'Communication',
      params: [
        { name: 'sender', value: 'RelatedPerson/rp-1,RelatedPerson/rp-2' },
        { name: 'medium', value: ZAP_SMS_MEDIUM_CODE },
        { name: '_tag:not', value: `${PATIENT_MESSAGE_SYSTEM}|${PATIENT_MESSAGE_CODE}` },
        { name: '_count', value: '1' },
      ],
    });
  });

  it('reports nothing unread when no message is untagged', async () => {
    givenSearches(['rp-1'], []);

    expect(await performEffect(oystehr, { patientId: PATIENT_ID, secrets })).toEqual({ hasUnreadMessages: false });
  });

  it('searches no messages for a patient with no RelatedPerson', async () => {
    givenSearches([], []);

    expect(await performEffect(oystehr, { patientId: PATIENT_ID, secrets })).toEqual({ hasUnreadMessages: false });
    expect(search).toHaveBeenCalledTimes(1);
  });
});
