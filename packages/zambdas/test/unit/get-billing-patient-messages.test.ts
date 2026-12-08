import type { APIGatewayProxyResult } from 'aws-lambda';
import { GetBillingPatientMessagesInputSchema } from 'utils/lib/types/api/billing-patient-messages.types';
import { APIErrorCode } from 'utils/lib/types/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';

const PATIENT_ID = '0f6c1d8e-3a2b-4c5d-9e8f-7a6b5c4d3e2f';

const { mockClinicalClient } = vi.hoisted(() => ({
  mockClinicalClient: { fhir: { search: vi.fn(), create: vi.fn() } },
}));
const { search, create } = mockClinicalClient.fhir;

vi.mock('utils/lib/ottehr-config/feature-flags', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    FEATURE_FLAGS_CONFIG: {
      ...(actual.FEATURE_FLAGS_CONFIG as Record<string, unknown>),
      ottehrBillingInvoicingEnabled: true,
      automatedPatientOutreachEnabled: true,
    },
  };
});
vi.mock('../../src/shared/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('mock-token'),
}));
vi.mock('../../src/shared/helpers', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createClinicalOystehrClient: () => mockClinicalClient,
}));
vi.mock('../../src/shared/sentry', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  wrapHandler: (_name: string, fn: (...args: unknown[]) => unknown) => fn,
}));

import { index } from '../../src/ehr/get-billing-patient-messages';
import { createOutreachEmailCommunication } from '../../src/shared/communication';

const handler = index as (input: ZambdaInput) => Promise<APIGatewayProxyResult>;
const gateOn = { BILLING_INTEGRATION: 'ottehr', INVOICING_IN_BILLING_APP: 'true' };

const read = async (medium: string, secrets: Record<string, string> = gateOn): Promise<unknown> =>
  JSON.parse((await handler({ headers: null, body: JSON.stringify({ patientId: PATIENT_ID, medium }), secrets })).body);

const sms = (id: string, sent: string, text: string, sender = 'Device/d-1'): object => ({
  resourceType: 'Communication',
  id,
  sent,
  sender: { reference: sender },
  payload: [{ contentString: text }],
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('get-billing-patient-messages', () => {
  it('returns the SMS thread oldest first, without the copies sent to each RelatedPerson', async () => {
    search.mockImplementation(async ({ resourceType, params }) => {
      if (resourceType === 'RelatedPerson') return { unbundle: () => [{ resourceType, id: 'rp-1' }] };
      const toPatient = params.some(({ name }: { name: string }) => name === 'recipient');
      return {
        unbundle: () =>
          toPatient
            ? [
                sms('sent-2', '2026-01-02T09:00:00.000Z', 'Reminder'),
                sms('sent-1', '2026-01-01T10:00:00.000-05:00', 'Your invoice is ready'),
                sms('sent-1-copy', '2026-01-01T10:00:00.200-05:00', 'Your invoice is ready'),
                { resourceType: 'Device', id: 'd-1' },
              ]
            : [
                sms('received-1', '2026-01-01T14:30:00.000Z', 'Thanks', 'RelatedPerson/rp-1'),
                { resourceType: 'RelatedPerson', id: 'rp-1' },
              ],
      };
    });

    expect(await read('sms')).toEqual({
      messages: [
        { content: 'Thanks', sent: '2026-01-01T14:30:00.000Z', isFromPatient: true },
        { content: 'Your invoice is ready', sent: '2026-01-01T10:00:00.000-05:00', isFromPatient: false },
        { content: 'Reminder', sent: '2026-01-02T09:00:00.000Z', isFromPatient: false },
      ],
    });
  });

  it('returns the outreach emails that the outreach executor records', async () => {
    create.mockImplementation(async (resource) => ({ ...resource, id: 'email-1' }));
    const recorded = await createOutreachEmailCommunication({
      oystehr: mockClinicalClient as never,
      patientId: PATIENT_ID,
      encounterRef: undefined,
      recipientEmail: 'katie@example.com',
      htmlContent: '<p>Your invoice is ready</p>',
      resolvedMessage: 'Your invoice is ready',
    });
    search.mockResolvedValue({ unbundle: () => [recorded] });

    expect(await read('email')).toEqual({
      messages: [
        {
          content: 'Your invoice is ready',
          sent: recorded.sent,
          isFromPatient: false,
          recipient: 'katie@example.com',
        },
      ],
    });
    const [medium] = recorded.medium![0].coding!;
    const [category] = recorded.category![0].coding!;
    expect(search).toHaveBeenCalledWith({
      resourceType: 'Communication',
      params: [
        { name: 'subject', value: `Patient/${PATIENT_ID}` },
        { name: 'category', value: `${category.system}|${category.code}` },
        { name: 'medium', value: `${medium.system}|${medium.code}` },
        { name: '_sort', value: '-sent' },
        { name: '_count', value: '50' },
      ],
    });
    // persisted values: a change here orphans every email already recorded
    expect(category).toMatchObject({
      system: 'https://ottehr.com/CodeSystem/communication-category',
      code: 'outreach',
    });
    expect(medium).toMatchObject({
      system: 'https://terminology.hl7.org/6.0.2/ValueSet-v3-ParticipationMode.html',
      code: 'EMAILWRIT',
    });
  });

  it('rejects while outreach is not in the billing app, without reading', async () => {
    await expect(read('sms', { ...gateOn, INVOICING_IN_BILLING_APP: 'false' })).rejects.toMatchObject({
      code: APIErrorCode.MISCONFIGURED_ENVIRONMENT,
    });
    expect(search).not.toHaveBeenCalled();
  });
});

describe('GetBillingPatientMessagesInputSchema', () => {
  it.each([
    ['a non-uuid patient', { patientId: 'pat-1', medium: 'sms' }],
    ['paper mail', { patientId: PATIENT_ID, medium: 'paper-mail' }],
    ['no medium', { patientId: PATIENT_ID }],
  ])('rejects %s', (_name, input) => {
    expect(GetBillingPatientMessagesInputSchema.safeParse(input).success).toBe(false);
  });
});
