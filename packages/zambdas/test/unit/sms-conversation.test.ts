import Oystehr from '@oystehr/sdk';
import { Communication } from 'fhir/r4b';
import { ZAP_SMS_MEDIUM_CODE, ZAP_SMS_MEDIUM_SYSTEM } from 'utils/lib/fhir/chat';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSmsCommunications, getSmsCommunicationsPage } from '../../src/shared/sms-conversation';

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

const fakeServer = (sentComms: Communication[], receivedComms: Communication[]): void => {
  search.mockImplementation(
    async ({ resourceType, params }: { resourceType: string; params: { name: string; value: string }[] }) => {
      if (resourceType === 'RelatedPerson') {
        return {
          unbundle: () => [
            { resourceType, id: 'rp-1' },
            { resourceType, id: 'rp-2' },
          ],
        };
      }
      const toPatient = params.some(({ name }) => name === 'recipient');
      const count = Number(params.find(({ name }) => name === '_count')?.value);
      const filters = params
        .filter(({ name }) => name === 'sent')
        .map(({ value }) => ({ op: value.slice(0, 2), at: new Date(value.slice(2)).getTime() }));
      const results = (toPatient ? sentComms : receivedComms)
        .filter((comm) =>
          filters.every(({ op, at }) => {
            const t = new Date(comm.sent!).getTime();
            if (op === 'lt') return t < at;
            if (op === 'le') return t <= at;
            if (op === 'ge') return t >= at;
            return t > at;
          })
        )
        .sort((a, b) => new Date(b.sent!).getTime() - new Date(a.sent!).getTime())
        .slice(0, count);
      return { unbundle: () => results };
    }
  );
};

const at = (minute: number, ms = 0): string => new Date(Date.UTC(2026, 0, 1, 12, minute, 0, ms)).toISOString();
const staffSms = (id: string, sent: string, text = id): Communication => ({
  resourceType: 'Communication',
  id,
  status: 'completed',
  sent,
  sender: { reference: 'Practitioner/pr-1' },
  payload: [{ contentString: text }],
});
const patientSms = (id: string, sent: string): Communication => ({
  resourceType: 'Communication',
  id,
  status: 'completed',
  sent,
  sender: { reference: 'RelatedPerson/rp-1' },
  payload: [{ contentString: id }],
});

const sentToBoth = (id: string, minute: number): Communication[] => [
  staffSms(id, at(minute)),
  staffSms(`${id}-copy`, at(minute, 150), id),
];

const conversation = (): { sentComms: Communication[]; receivedComms: Communication[] } => {
  const sentComms: Communication[] = [];
  const receivedComms: Communication[] = [];
  for (let minute = 0; minute < 25; minute++) {
    if (minute % 3 === 0) receivedComms.push(patientSms(`in-${minute}`, at(minute, 100)));
    else sentComms.push(...sentToBoth(`out-${minute}`, minute));
  }
  receivedComms.push(patientSms('in-quick', at(10, 50)));
  return { sentComms, receivedComms };
};

const idsOf = (page: { sentMessages: Communication[]; receivedMessages: Communication[] }): string[] =>
  [...page.sentMessages, ...page.receivedMessages].map((comm) => comm.id!);
const textsOf = (page: { sentMessages: Communication[]; receivedMessages: Communication[] }): string[] =>
  [...page.sentMessages, ...page.receivedMessages].map((comm) => comm.payload![0].contentString!);

describe('getSmsCommunicationsPage', () => {
  it('pages back through the whole conversation, showing each SMS once however the copies fall on the pages', async () => {
    const { sentComms, receivedComms } = conversation();
    fakeServer(sentComms, receivedComms);
    const whole = textsOf(await getSmsCommunications(PATIENT_ID, oystehr)).sort();
    expect(whole).toHaveLength(26);

    for (const limit of [1, 2, 3, 5, 7, 30]) {
      const seen: string[] = [];
      let before: string | undefined;
      for (let pages = 0; pages < 100; pages++) {
        const page = await getSmsCommunicationsPage(PATIENT_ID, oystehr, { before, limit });
        const ids = textsOf(page);
        expect(ids.length).toBeLessThanOrEqual(limit + 1);
        seen.push(...ids);
        if (!page.nextCursor) break;
        expect(before === undefined || page.nextCursor < before).toBe(true);
        before = page.nextCursor;
      }
      expect([...seen].sort()).toEqual(whole);
    }
  });

  it('returns the newest messages first, with a cursor at the oldest one returned', async () => {
    const { sentComms, receivedComms } = conversation();
    fakeServer(sentComms, receivedComms);

    const page = await getSmsCommunicationsPage(PATIENT_ID, oystehr, { limit: 3 });

    expect(idsOf(page).sort()).toEqual(['in-24', 'out-22-copy', 'out-23-copy']);
    expect(page.nextCursor).toBe(at(22, 150));
    const sentParams = paramsOf(1);
    expect(sentParams).toEqual(
      expect.arrayContaining([
        { name: '_sort', value: '-sent' },
        { name: '_count', value: '10' },
      ])
    );
    expect(sentParams.some(({ name }) => name === 'sent')).toBe(false);
  });

  it('has no cursor once both searches come back short', async () => {
    fakeServer(sentToBoth('out-1', 1), [patientSms('in-2', at(2))]);

    const page = await getSmsCommunicationsPage(PATIENT_ID, oystehr, { limit: 30 });

    expect(idsOf(page).sort()).toEqual(['in-2', 'out-1-copy']);
    expect(page.nextCursor).toBeUndefined();
  });

  it('does not skip a message that shares its timestamp with the last one a full page could hold', async () => {
    const newer = Array.from({ length: 29 }, (_, i) => patientSms(`in-${i + 1}`, at(i + 1)));
    const tied = [patientSms('tied-a', at(0)), patientSms('tied-b', at(0))];
    fakeServer([], [...newer, ...tied]);

    const first = await getSmsCommunicationsPage(PATIENT_ID, oystehr, { limit: 30 });
    const second = await getSmsCommunicationsPage(PATIENT_ID, oystehr, { before: first.nextCursor, limit: 30 });

    expect(idsOf(first)).toHaveLength(29);
    expect(idsOf(second).sort()).toEqual(['tied-a', 'tied-b']);
    expect(second.nextCursor).toBeUndefined();
  });

  it('returns every message of a timestamp that fills the page, so the cursor can move past it', async () => {
    const tied = ['a', 'b', 'c'].map((id) => patientSms(`tied-${id}`, at(5)));
    fakeServer([], [...tied, patientSms('older', at(1))]);

    const first = await getSmsCommunicationsPage(PATIENT_ID, oystehr, { limit: 2 });
    const second = await getSmsCommunicationsPage(PATIENT_ID, oystehr, { before: first.nextCursor, limit: 2 });

    expect(idsOf(first).sort()).toEqual(['tied-a', 'tied-b', 'tied-c']);
    expect(first.nextCursor).toBe(at(5));
    expect(idsOf(second)).toEqual(['older']);
  });

  it('polls only what was sent after the given time, not the later copy of a send already shown', async () => {
    const { sentComms, receivedComms } = conversation();
    fakeServer(sentComms, receivedComms);

    const page = await getSmsCommunicationsPage(PATIENT_ID, oystehr, { after: at(23, 150) });

    expect(idsOf(page)).toEqual(['in-24']);
    expect(page.nextCursor).toBeUndefined();
  });

  it('names every copy of a send it shows, on a page and on a poll', async () => {
    fakeServer(sentToBoth('out-1', 1), []);

    const page = await getSmsCommunicationsPage(PATIENT_ID, oystehr, { limit: 30 });
    const poll = await getSmsCommunicationsPage(PATIENT_ID, oystehr, { after: at(0) });

    expect(idsOf(page)).toEqual(['out-1-copy']);
    expect(page.sendIdsById['out-1-copy'].sort()).toEqual(['out-1', 'out-1-copy']);
    expect(poll.sendIdsById['out-1-copy'].sort()).toEqual(['out-1', 'out-1-copy']);
  });

  it('polls a new message that was sent within the duplicate-send gap', async () => {
    fakeServer([...sentToBoth('out-1', 1)], [patientSms('in-fast', at(1, 300))]);

    const page = await getSmsCommunicationsPage(PATIENT_ID, oystehr, { after: at(1, 150) });

    expect(idsOf(page)).toEqual(['in-fast']);
  });
});
