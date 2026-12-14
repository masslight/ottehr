import Oystehr from '@oystehr/sdk';
import { ZAP_SMS_MEDIUM_CODE } from 'utils/lib/fhir/chat';
import { PATIENT_MESSAGE_CODE, PATIENT_MESSAGE_SYSTEM } from 'utils/lib/types/api/messaging.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/sentry', () => ({ wrapHandler: (_name: string, handler: unknown) => handler }));

import { performEffect } from '../../src/ehr/get-chat-unread-status';
import { UNREAD_SEARCH_PAGE_SIZE } from '../../src/shared/chat-unread';

const PATIENT_ID = '0f6c1d8e-3a2b-4c5d-9e8f-7a6b5c4d3e2f';
const OTHER_PATIENT_ID = '7b1c4a2e-0d3f-4c5b-8e6a-1f2d3c4b5a69';
const secrets = {};

const search = vi.fn();
const oystehr = { fhir: { search } } as unknown as Oystehr;

const givenSearchReturns = (resources: unknown[]): void => {
  search.mockResolvedValue({ unbundle: () => resources });
};

const unreadFrom = (rpId: string): unknown => ({
  resourceType: 'Communication',
  id: `c-${rpId}`,
  sender: { reference: `RelatedPerson/${rpId}` },
});
const relatedPerson = (rpId: string, patientId: string): unknown => ({
  resourceType: 'RelatedPerson',
  id: rpId,
  patient: { reference: `Patient/${patientId}` },
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('get-chat-unread-status', () => {
  it('finds an unread message with one Communication search, without loading the conversation', async () => {
    givenSearchReturns([unreadFrom('rp-1'), relatedPerson('rp-1', PATIENT_ID)]);

    expect(await performEffect(oystehr, { patientId: PATIENT_ID, secrets })).toEqual({ hasUnreadMessages: true });

    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0][0]).toEqual({
      resourceType: 'Communication',
      params: [
        { name: 'sender:RelatedPerson.patient', value: `Patient/${PATIENT_ID}` },
        { name: 'medium', value: ZAP_SMS_MEDIUM_CODE },
        { name: '_tag:not', value: `${PATIENT_MESSAGE_SYSTEM}|${PATIENT_MESSAGE_CODE}` },
        { name: '_include', value: 'Communication:sender:RelatedPerson' },
        { name: '_count', value: String(UNREAD_SEARCH_PAGE_SIZE) },
      ],
    });
  });

  it('reports nothing unread when no message is untagged', async () => {
    givenSearchReturns([]);

    expect(await performEffect(oystehr, { patientId: PATIENT_ID, secrets })).toEqual({ hasUnreadMessages: false });
  });

  it('ignores a message whose sender belongs to another patient, even if they share the phone number', async () => {
    givenSearchReturns([unreadFrom('rp-other'), relatedPerson('rp-other', OTHER_PATIENT_ID)]);

    expect(await performEffect(oystehr, { patientId: PATIENT_ID, secrets })).toEqual({ hasUnreadMessages: false });
  });
});
