import Oystehr from '@oystehr/sdk';
import { Communication, RelatedPerson } from 'fhir/r4b';
import { PATIENT_MESSAGE_CODE, PATIENT_MESSAGE_SYSTEM } from 'utils/lib/types/api/messaging.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getPatientIdsWithUnreadMessages, UNREAD_SEARCH_PAGE_SIZE } from '../../src/shared/chat-unread';

const search = vi.fn();
const oystehr = { fhir: { search } } as unknown as Oystehr;

const rp = (id: string, patientId: string): RelatedPerson => ({
  resourceType: 'RelatedPerson',
  id,
  patient: { reference: `Patient/${patientId}` },
});
const fromRp = (rpId: string, i = 0): Communication => ({
  resourceType: 'Communication',
  id: `${rpId}-${i}`,
  status: 'completed',
  sender: { reference: `RelatedPerson/${rpId}` },
});

const senderPatients = (params: { name: string; value: string }[]): string[] =>
  params.find(({ name }) => name === 'sender:RelatedPerson.patient')!.value.split(',');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getPatientIdsWithUnreadMessages', () => {
  it('finds the patients any of whose RelatedPersons sent an unread SMS', async () => {
    search.mockResolvedValue({
      unbundle: () => [fromRp('guardian-of-a'), rp('guardian-of-a', 'a'), fromRp('self-c'), rp('self-c', 'c')],
    });

    const found = await getPatientIdsWithUnreadMessages(oystehr, ['a', 'b', 'c']);

    expect([...found].sort()).toEqual(['a', 'c']);
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0][0].params).toEqual(
      expect.arrayContaining([
        { name: 'sender:RelatedPerson.patient', value: 'Patient/a,Patient/b,Patient/c' },
        { name: '_tag:not', value: `${PATIENT_MESSAGE_SYSTEM}|${PATIENT_MESSAGE_CODE}` },
      ])
    );
  });

  it('marks only the patient whose RelatedPerson sent the message when patients share a phone number', async () => {
    const sharedPhone = [{ system: 'sms' as const, value: '+15550000001' }];
    search.mockResolvedValue({
      unbundle: () => [fromRp('rp-a'), { ...rp('rp-a', 'a'), telecom: sharedPhone }],
    });

    const found = await getPatientIdsWithUnreadMessages(oystehr, ['a', 'b']);

    expect([...found]).toEqual(['a']);
  });

  it("searches again without the patients found when one patient's backlog fills the page", async () => {
    search.mockImplementation(async ({ params }) => {
      const patients = senderPatients(params);
      const page = patients.includes('Patient/a')
        ? [...Array.from({ length: UNREAD_SEARCH_PAGE_SIZE }, (_, i) => fromRp('rp-a', i)), rp('rp-a', 'a')]
        : [fromRp('rp-b'), rp('rp-b', 'b')];
      return { unbundle: () => page };
    });

    const found = await getPatientIdsWithUnreadMessages(oystehr, ['a', 'b']);

    expect([...found].sort()).toEqual(['a', 'b']);
    expect(search.mock.calls.map(([{ params }]) => senderPatients(params))).toEqual([
      ['Patient/a', 'Patient/b'],
      ['Patient/b'],
    ]);
    expect(
      search.mock.calls.map(([{ params }]) => params.find((p: { name: string }) => p.name === '_count')?.value)
    ).toEqual([String(UNREAD_SEARCH_PAGE_SIZE), '1']);
  });

  it('searches nothing for no patients', async () => {
    expect(await getPatientIdsWithUnreadMessages(oystehr, [])).toEqual(new Set());
    expect(search).not.toHaveBeenCalled();
  });
});
