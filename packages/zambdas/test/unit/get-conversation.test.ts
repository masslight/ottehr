import type { APIGatewayProxyResult } from 'aws-lambda';
import { BRANDING_CONFIG } from 'utils/lib/ottehr-config/branding';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';

const { search } = vi.hoisted(() => ({ search: vi.fn() }));

vi.mock('../../src/shared/getAuth0Token', () => ({ getAuth0Token: vi.fn().mockResolvedValue('mock-token') }));
vi.mock('../../src/shared/helpers', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createClinicalOystehrClient: () => ({ fhir: { search } }),
}));
vi.mock('../../src/shared/sentry', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  wrapHandler: (_name: string, fn: (...args: unknown[]) => unknown) => fn,
}));

import { index } from '../../src/ehr/get-conversation';

const handler = index as (input: ZambdaInput) => Promise<APIGatewayProxyResult>;

const sms = (id: string, sent: string, text: string, sender: string): object => ({
  resourceType: 'Communication',
  id,
  sent,
  sender: { reference: sender },
  payload: [{ contentString: text }],
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('get-conversation', () => {
  it('returns the SMS thread oldest first, naming each sender and dropping per-RelatedPerson copies', async () => {
    search.mockImplementation(async ({ resourceType, params }) => {
      if (resourceType === 'RelatedPerson') {
        return {
          unbundle: () => [
            { resourceType, id: 'rp-1' },
            { resourceType, id: 'rp-2' },
          ],
        };
      }
      const toPatient = params.some(({ name }: { name: string }) => name === 'recipient');
      return {
        unbundle: () =>
          toPatient
            ? [
                sms('sent-3', '2026-01-03T14:00:00.000Z', 'Call us', 'Practitioner/gone'),
                sms('sent-2', '2026-01-02T14:00:00.000Z', 'Reminder', 'Device/d-1'),
                sms('sent-1', '2026-01-01T15:00:00.000Z', 'Your invoice is ready', 'Practitioner/pr-1'),
                sms('sent-1-copy', '2026-01-01T15:00:00.200Z', 'Your invoice is ready', 'Practitioner/pr-1'),
                { resourceType: 'Practitioner', id: 'pr-1', name: [{ given: ['Jane'], family: 'Doe' }] },
                { resourceType: 'Device', id: 'd-1' },
              ]
            : [
                sms('received-1', '2026-01-01T16:30:00.000Z', 'Thanks', 'RelatedPerson/rp-1'),
                { resourceType: 'RelatedPerson', id: 'rp-1', patient: { reference: 'Patient/p-1' } },
                { resourceType: 'Patient', id: 'p-1', name: [{ given: ['Katie'], family: 'Smith' }] },
              ],
      };
    });

    const result = await handler({
      headers: null,
      body: JSON.stringify({ patientId: 'p-1', timezone: 'America/New_York' }),
      secrets: {},
    });

    // Node separates the time from AM/PM with a narrow no-break space
    expect(JSON.parse(result.body.replace(/\u202f/g, ' '))).toEqual([
      {
        id: 'sent-1',
        sentAt: '2026-01-01T15:00:00.000Z',
        content: 'Your invoice is ready',
        sender: 'Jane Doe',
        sentDay: '1/1/26',
        sentTime: '10:00 AM',
        isRead: true,
        isFromPatient: false,
      },
      {
        id: 'received-1',
        sentAt: '2026-01-01T16:30:00.000Z',
        content: 'Thanks',
        sender: 'Katie Smith',
        sentDay: '1/1/26',
        sentTime: '11:30 AM',
        isRead: false,
        isFromPatient: true,
      },
      {
        id: 'sent-2',
        sentAt: '2026-01-02T14:00:00.000Z',
        content: 'Reminder',
        sender: 'Automated Message',
        sentDay: '1/2/26',
        sentTime: '9:00 AM',
        isRead: true,
        isFromPatient: false,
      },
      {
        id: 'sent-3',
        sentAt: '2026-01-03T14:00:00.000Z',
        content: 'Call us',
        sender: `${BRANDING_CONFIG.projectName} Team`,
        sentDay: '1/3/26',
        sentTime: '9:00 AM',
        isRead: true,
        isFromPatient: false,
      },
    ]);
  });

  it('returns one page with a cursor when asked for one, leaving the oldest timestamp of a full search to the next page', async () => {
    search.mockImplementation(async ({ resourceType, params }) => {
      if (resourceType === 'RelatedPerson') {
        return { unbundle: () => [{ resourceType, id: 'rp-1' }] };
      }
      const toPatient = params.some(({ name }: { name: string }) => name === 'recipient');
      return {
        unbundle: () =>
          toPatient
            ? []
            : [
                sms('received-2', '2026-01-02T16:30:00.000Z', 'Second', 'RelatedPerson/rp-1'),
                sms('received-1', '2026-01-01T16:30:00.000Z', 'First', 'RelatedPerson/rp-1'),
              ],
      };
    });

    const result = await handler({
      headers: null,
      body: JSON.stringify({ patientId: 'p-1', timezone: 'America/New_York', limit: 2 }),
      secrets: {},
    });

    const page = JSON.parse(result.body);
    expect(page.messages.map((m: { id: string }) => m.id)).toEqual(['received-2']);
    expect(page.nextCursor).toBe('2026-01-02T16:30:00.000Z');
  });

  it('rejects "before" and "after" together', async () => {
    await expect(
      handler({
        headers: null,
        body: JSON.stringify({
          patientId: 'p-1',
          timezone: 'America/New_York',
          before: '2026-01-02T00:00:00.000Z',
          after: '2026-01-01T00:00:00.000Z',
        }),
        secrets: {},
      })
    ).rejects.toMatchObject({ code: expect.any(Number) });
    expect(search).not.toHaveBeenCalled();
  });
});
