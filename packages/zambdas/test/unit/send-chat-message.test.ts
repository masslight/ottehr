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

    expect(result).toEqual({
      results: [
        { recipientResourceUri: 'RelatedPerson/rp1', communicationId: 'comm1' },
        { recipientResourceUri: 'RelatedPerson/rp2', communicationId: 'comm2' },
      ],
    });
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

    expect(result).toEqual({
      results: [
        { recipientResourceUri: 'RelatedPerson/rp1', error: 'bad number' },
        { recipientResourceUri: 'RelatedPerson/rp2', communicationId: 'comm2' },
      ],
    });
  });

  it('fails when every send fails', async () => {
    givenRelatedPersons(relatedPerson('rp1', '+15550000001'));
    send.mockRejectedValue(new Error('bad number'));

    await expect(
      performEffect(fhirOystehr, senderOystehr, { patientId: PATIENT_ID, message: 'Hello', secrets })
    ).rejects.toThrow(/Message send failed/);
  });

  it('treats a send that returns no Communication id as a failure for that recipient', async () => {
    givenRelatedPersons(relatedPerson('rp1', '+15550000001'), relatedPerson('rp2', '+15550000002'));
    send.mockResolvedValueOnce({}).mockResolvedValueOnce({ resourceId: 'comm2' });

    const result = await performEffect(fhirOystehr, senderOystehr, {
      patientId: PATIENT_ID,
      message: 'Hello',
      secrets,
    });

    expect(result.results[1]).toEqual({ recipientResourceUri: 'RelatedPerson/rp2', communicationId: 'comm2' });
    expect(result.results[0]).toEqual({
      recipientResourceUri: 'RelatedPerson/rp1',
      error: 'no Communication id returned',
    });
  });

  it('does not log phone numbers or the message text', async () => {
    givenRelatedPersons(relatedPerson('rp1', '+15550000001'));
    send.mockResolvedValue({ resourceId: 'comm1' });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await performEffect(fhirOystehr, senderOystehr, { patientId: PATIENT_ID, message: 'Secret text', secrets });

    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain('RelatedPerson/rp1');
    expect(logged).toContain('comm1');
    expect(logged).not.toContain('+15550000001');
    expect(logged).not.toContain('Secret text');
    log.mockRestore();
  });

  it('fails without sending when the patient has no recipients', async () => {
    givenRelatedPersons();

    await expect(
      performEffect(fhirOystehr, senderOystehr, { patientId: PATIENT_ID, message: 'Hello', secrets })
    ).rejects.toMatchObject({ message: expect.stringContaining('no SMS recipients') });
    expect(send).not.toHaveBeenCalled();
  });
});
