import Oystehr from '@oystehr/sdk';
import { ACCOUNT_TYPE_CODE_SYSTEM } from 'utils/lib/fhir/constants';
import {
  GetEncounterBillingSummariesInputSchema,
  MAX_ENCOUNTER_BILLING_SUMMARIES_IDS,
} from 'utils/lib/types/api/encounter-billing-summaries.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/sentry', () => ({ wrapHandler: (_name: string, handler: unknown) => handler }));

import { performEffect } from '../../src/ehr/get-encounter-billing-summaries';

const ENCOUNTER_ID = '0f6c1d8e-3a2b-4c5d-9e8f-7a6b5c4d3e2f';
const PATIENT_ID = '7b1c4a2e-0d3f-4c5b-8e6a-1f2d3c4b5a69';
const MISSING_ID = '2e9e1a9e-5a1f-4b6e-9a51-9f6a3f1c2d3e';

const billingAccount = {
  resourceType: 'Account',
  id: 'acct-1',
  type: { coding: [{ system: ACCOUNT_TYPE_CODE_SYSTEM, code: 'PBILLACCT' }] },
  coverage: [
    { coverage: { reference: 'Coverage/cov-2' }, priority: 2 },
    { coverage: { reference: 'Coverage/cov-1' }, priority: 1 },
  ],
};

const search = vi.fn();
const oystehr = { fhir: { search } } as unknown as Oystehr;

beforeEach(() => {
  vi.clearAllMocks();
  search.mockImplementation(async ({ resourceType }: { resourceType: string }) => {
    const resources: Record<string, unknown[]> = {
      Encounter: [
        {
          resourceType: 'Encounter',
          id: ENCOUNTER_ID,
          subject: { reference: `Patient/${PATIENT_ID}` },
          appointment: [{ reference: 'Appointment/appt-1' }],
          account: [{ reference: 'Account/acct-1' }],
          period: { start: '2026-09-01T09:15:00Z' },
        },
        { resourceType: 'Appointment', id: 'appt-1', start: '2026-09-01T09:00:00Z' },
        billingAccount,
      ],
      Patient: [{ resourceType: 'Patient', id: PATIENT_ID, name: [{ family: 'Smith', given: ['Amy'] }] }],
      Coverage: [
        { resourceType: 'Coverage', id: 'cov-1', payor: [{ reference: 'Organization/org-1' }] },
        { resourceType: 'Coverage', id: 'cov-2', payor: [{ reference: 'Organization/org-2', display: 'Second' }] },
        { resourceType: 'Organization', id: 'org-1', name: 'Primary Payer' },
      ],
    };
    return { unbundle: () => resources[resourceType] ?? [], entry: [], link: [] };
  });
});

describe('get-encounter-billing-summaries', () => {
  it('summarizes each visit and names each patient', async () => {
    const result = await performEffect(oystehr, [ENCOUNTER_ID, MISSING_ID], [PATIENT_ID, MISSING_ID]);

    expect(result).toEqual({
      encounters: {
        [ENCOUNTER_ID]: {
          date: '2026-09-01T09:00:00Z',
          appointmentId: 'appt-1',
          insurancePayers: [
            { reference: 'Organization/org-1', name: 'Primary Payer' },
            { reference: 'Organization/org-2', name: 'Second' },
          ],
        },
      },
      patientNames: { [PATIENT_ID]: 'Smith, Amy' },
    });
  });

  it('reads nothing when asked about nothing', async () => {
    expect(await performEffect(oystehr, [], [])).toEqual({ encounters: {}, patientNames: {} });
    expect(search).not.toHaveBeenCalled();
  });
});

describe('GetEncounterBillingSummariesInputSchema', () => {
  it('accepts encounter or patient ids', () => {
    expect(GetEncounterBillingSummariesInputSchema.safeParse({ encounterIds: [ENCOUNTER_ID] }).success).toBe(true);
    expect(GetEncounterBillingSummariesInputSchema.safeParse({ patientIds: [PATIENT_ID] }).success).toBe(true);
  });

  it.each([
    ['no ids', {}],
    ['a non-uuid id', { encounterIds: ['e-1'] }],
    ['too many ids', { patientIds: Array.from({ length: MAX_ENCOUNTER_BILLING_SUMMARIES_IDS + 1 }, () => PATIENT_ID) }],
  ])('rejects %s', (_name, input) => {
    expect(GetEncounterBillingSummariesInputSchema.safeParse(input).success).toBe(false);
  });
});
