import Oystehr from '@oystehr/sdk';
import { RelatedPerson } from 'fhir/r4b';
import { PRIVATE_EXTENSION_BASE_URL } from 'utils/lib/fhir/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/sentry', () => ({ wrapHandler: (_name: string, handler: unknown) => handler }));

import { performEffect } from '../../src/ehr/send-chat-message';

const PATIENT_ID = '0f6c1d8e-3a2b-4c5d-9e8f-7a6b5c4d3e2f';
const secrets = {};

const relatedPerson = (id: string, smsNumber: string): RelatedPerson => ({
  resourceType: 'RelatedPerson',
  id,
  patient: { reference: `Patient/${PATIENT_ID}` },
  relationship: [{ coding: [{ system: `${PRIVATE_EXTENSION_BASE_URL}/relationship`, code: 'user-relatedperson' }] }],
  telecom: [{ system: 'sms', value: smsNumber }],
});

const search = vi.fn();
const send = vi.fn();
const fhirOystehr = { fhir: { search } } as unknown as Oystehr;
const senderOystehr = { transactionalSMS: { send } } as unknown as Oystehr;

const givenRelatedPersons = (...rps: RelatedPerson[]): void => {
  search.mockResolvedValue({ unbundle: () => rps });
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('send-chat-message', () => {
  it("sends to each of the patient's recipients as the caller and returns the first success", async () => {
    givenRelatedPersons(relatedPerson('rp1', '+15550000001'), relatedPerson('rp2', '+15550000002'));
    send.mockResolvedValueOnce({ resourceId: 'comm1' }).mockResolvedValueOnce({ resourceId: 'comm2' });

    const result = await performEffect(fhirOystehr, senderOystehr, {
      patientId: PATIENT_ID,
      message: 'Hello',
      secrets,
    });

    expect(result).toEqual({ communicationId: 'comm1' });
    expect(send).toHaveBeenCalledWith({ message: 'Hello', resource: 'RelatedPerson/rp1' });
    expect(send).toHaveBeenCalledWith({ message: 'Hello', resource: 'RelatedPerson/rp2' });
  });

  it('succeeds when only some recipients fail', async () => {
    givenRelatedPersons(relatedPerson('rp1', '+15550000001'), relatedPerson('rp2', '+15550000002'));
    send.mockRejectedValueOnce(new Error('bad number')).mockResolvedValueOnce({ resourceId: 'comm2' });

    const result = await performEffect(fhirOystehr, senderOystehr, {
      patientId: PATIENT_ID,
      message: 'Hello',
      secrets,
    });

    expect(result).toEqual({ communicationId: 'comm2' });
  });

  it('fails when every send fails', async () => {
    givenRelatedPersons(relatedPerson('rp1', '+15550000001'));
    send.mockRejectedValue(new Error('bad number'));

    await expect(
      performEffect(fhirOystehr, senderOystehr, { patientId: PATIENT_ID, message: 'Hello', secrets })
    ).rejects.toThrow(/Message send failed/);
  });

  it('fails without sending when the patient has no recipients', async () => {
    givenRelatedPersons();

    await expect(
      performEffect(fhirOystehr, senderOystehr, { patientId: PATIENT_ID, message: 'Hello', secrets })
    ).rejects.toMatchObject({ message: expect.stringContaining('no SMS recipients') });
    expect(send).not.toHaveBeenCalled();
  });
});
