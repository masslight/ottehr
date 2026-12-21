import Oystehr from '@oystehr/sdk';
import { describe, expect, it, vi } from 'vitest';
import { recordBillingManualRefund, recordBillingPatientPayment } from '../../../src/billing/payments';

const ENCOUNTER_ID = 'encounter-1';

const oystehrWithDuplicateClaimsAndFailingNoticeSearch = (): Oystehr => {
  const search = vi.fn(async ({ resourceType }: { resourceType: string }) => {
    if (resourceType === 'PaymentNotice') throw new Error('PaymentNotice search failed');
    await new Promise((resolve) => setTimeout(resolve, 5));
    return {
      unbundle: () => [
        { resourceType: 'Claim', id: 'c1' },
        { resourceType: 'Claim', id: 'c2' },
      ],
    };
  });
  return { fhir: { search, create: vi.fn(), transaction: vi.fn() } } as unknown as Oystehr;
};

const duplicateClaimsError = `Found 2 billing Claims for encounter ${ENCOUNTER_ID}, cannot pick one safely`;

describe('billing payment recording error order', () => {
  it('reports duplicate claims for a patient payment even when the notice search fails first', async () => {
    await expect(
      recordBillingPatientPayment(oystehrWithDuplicateClaimsAndFailingNoticeSearch(), {
        encounterId: ENCOUNTER_ID,
        amountInCents: 1000,
        paymentMethod: 'cash',
        dedupIdentifier: { system: 'test-system', value: 'payment-1' },
        secrets: null,
        paymentDate: '2026-12-03',
        createdISO: '2026-12-03T12:00:00.000Z',
      })
    ).rejects.toThrow(duplicateClaimsError);
  });

  it('reports duplicate claims for a manual refund even when the notice search fails first', async () => {
    await expect(
      recordBillingManualRefund(oystehrWithDuplicateClaimsAndFailingNoticeSearch(), {
        encounterId: ENCOUNTER_ID,
        refundId: 'refund-1',
        amountInCents: 1000,
        paymentMethod: 'cash',
        createdISO: '2026-12-03T12:00:00.000Z',
        reason: 'Overpaid',
        secrets: null,
      })
    ).rejects.toThrow(duplicateClaimsError);
  });
});
