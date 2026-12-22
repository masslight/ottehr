import Oystehr from '@oystehr/sdk';
import { ZAP_SMS_MEDIUM_CODE, ZAP_SMS_MEDIUM_SYSTEM } from 'utils/lib/fhir/chat';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSmsCommunications } from '../../src/shared/sms-conversation';

const PATIENT_ID = '0f6c1d8e-3a2b-4c5d-9e8f-7a6b5c4d3e2f';
const SMS = `${ZAP_SMS_MEDIUM_SYSTEM}|${ZAP_SMS_MEDIUM_CODE}`;

const sent = { resourceType: 'Communication', id: 'sent-1', sent: '2026-01-01T15:00:00.000Z' };
const sentCopy = { ...sent, id: 'sent-1-copy', sent: '2026-01-01T15:00:00.200Z' };
const received = { resourceType: 'Communication', id: 'received-1' };
const device = { resourceType: 'Device', id: 'd-1' };
const relatedPerson = { resourceType: 'RelatedPerson', id: 'rp-1' };

const search = vi.fn();
const oystehr = { fhir: { search } } as unknown as Oystehr;

const paramsOf = (call: number): { name: string; value: string }[] => search.mock.calls[call][0].params;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getSmsCommunications', () => {
  it("returns the messages sent to and received from the patient's RelatedPersons, with the senders in their own list", async () => {
    search.mockImplementation(({ resourceType, params }) => {
      if (resourceType === 'RelatedPerson') {
        return { unbundle: () => [{ resourceType, id: 'rp-1' }, { resourceType }, { resourceType, id: 'rp-2' }] };
      }
      const toPatient = params.some(({ name }: { name: string }) => name === 'recipient');
      return { unbundle: () => (toPatient ? [sent, sentCopy, device] : [received, relatedPerson]) };
    });

    const result = await getSmsCommunications(PATIENT_ID, oystehr);

    expect(result).toEqual({ sentMessages: [sent], receivedMessages: [received], senders: [device, relatedPerson] });
    expect(search).toHaveBeenCalledTimes(3);
    expect(paramsOf(0)).toEqual([{ name: 'patient', value: `Patient/${PATIENT_ID}` }]);
    const refs = 'RelatedPerson/rp-1,RelatedPerson/rp-2';
    expect(paramsOf(1)).toEqual(
      expect.arrayContaining([
        { name: 'recipient', value: refs },
        { name: 'medium', value: SMS },
      ])
    );
    expect(paramsOf(2)).toEqual(
      expect.arrayContaining([
        { name: 'sender', value: refs },
        { name: 'medium', value: SMS },
      ])
    );
  });

  it('searches no messages for a patient with no RelatedPerson', async () => {
    search.mockResolvedValue({ unbundle: () => [] });

    expect(await getSmsCommunications(PATIENT_ID, oystehr)).toEqual({
      sentMessages: [],
      receivedMessages: [],
      senders: [],
    });
    expect(search).toHaveBeenCalledTimes(1);
  });
});
