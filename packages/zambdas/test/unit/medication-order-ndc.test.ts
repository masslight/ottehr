import { BatchInputRequest } from '@oystehr/sdk';
import { FhirResource, Medication, MedicationAdministration, Patient, Procedure } from 'fhir/r4b';
import { getMedicationFromMA, getNdcCodeFromMedication } from 'utils/lib/fhir/medication-administration';
import { CODE_SYSTEM_CPT, CODE_SYSTEM_NDC } from 'utils/lib/helpers/rcm/constants';
import {
  IN_HOUSE_CONTAINED_MEDICATION_ID,
  INVENTORY_MEDICATION_TYPE_CODE,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { inHouseMedicationsMedicationApplianceRoutes } from 'utils/lib/types/api/medication-administration.types';
import { NDC_FORMAT_ERROR_MESSAGE } from 'utils/lib/types/data/billing/billing.constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getProcedureDrug } from '../../src/billing/create-billing-claim-from-encounter/handler';
import { index } from '../../src/ehr/create-update-medication-order';
import { createMockZambdaInput } from './validate-request-parameters/helpers';

const fhir = vi.hoisted(() => ({ search: vi.fn(), get: vi.fn(), transaction: vi.fn() }));

vi.mock('../../src/shared/sentry', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  wrapHandler: (_name: string, handler: unknown) => handler,
}));
vi.mock('../../src/shared/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('token'),
}));
vi.mock('../../src/shared/helpers', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createClinicalOystehrClient: () => ({ fhir }),
}));
vi.mock('../../src/billing/shared', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createBillingClient: () => ({}),
}));
vi.mock('../../src/shared/practitioners', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getMyPractitionerId: vi.fn().mockResolvedValue('prov-1'),
}));
vi.mock('../../src/ehr/easy-chart-shared/visit-lock', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  assertVisitAllowsOrders: vi.fn().mockResolvedValue(undefined),
}));

const medicationWithNdc = (ndc: string): Medication => ({
  resourceType: 'Medication',
  code: { coding: [{ system: CODE_SYSTEM_NDC, code: ndc }] },
});

const savedOrder = (ndc: string): MedicationAdministration => ({
  resourceType: 'MedicationAdministration',
  id: 'ma-1',
  status: 'in-progress',
  subject: { reference: 'Patient/p-1' },
  effectiveDateTime: '2026-12-16T10:00:00Z',
  medicationReference: { reference: `#${IN_HOUSE_CONTAINED_MEDICATION_ID}` },
  contained: [{ ...medicationWithNdc(ndc), id: IN_HOUSE_CONTAINED_MEDICATION_ID }],
});

const orderData = {
  patient: 'p-1',
  encounterId: 'enc-1',
  dose: 2,
  units: 'mg',
  route: inHouseMedicationsMedicationApplianceRoutes.ORAL.code,
  cptCodes: [{ code: 'J1100', display: 'Dexamethasone', isMedication: true }],
};

const send = (body: Record<string, unknown>): Promise<unknown> =>
  (index as unknown as (input: unknown) => Promise<unknown>)({
    ...createMockZambdaInput(body),
    headers: { Authorization: 'Bearer user-token' },
  });

const updateOrder = (savedNdc: string, ndc: string | undefined): Promise<unknown> => {
  const order = savedOrder(savedNdc);
  fhir.search.mockResolvedValue({
    unbundle: () => [order, { resourceType: 'Patient', id: 'p-1' } satisfies Patient],
  });
  fhir.get.mockResolvedValue(order);
  return send({
    orderId: 'ma-1',
    orderData: { ...orderData, medicationId: IN_HOUSE_CONTAINED_MEDICATION_ID, ndc },
  });
};

const createOrder = (ndc: string | undefined): Promise<unknown> => {
  fhir.get.mockResolvedValue({
    ...medicationWithNdc('72572016025'),
    id: 'med-1',
    identifier: [{ system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_MEDICATION_TYPE_CODE }],
  });
  return send({ orderData: { ...orderData, medicationId: 'med-1', ndc } });
};

const storedOrder = (): MedicationAdministration => {
  const { requests } = fhir.transaction.mock.calls[0][0] as { requests: BatchInputRequest<FhirResource>[] };
  const order = requests
    .flatMap((request) => ('resource' in request ? [request.resource as FhirResource] : []))
    .find((resource): resource is MedicationAdministration => resource.resourceType === 'MedicationAdministration');
  return order!;
};

const storedNdc = (): string | undefined => getNdcCodeFromMedication(getMedicationFromMA(storedOrder())!);

const INVALID_NDCS = ['4', '0409-4888-02', '00409488802'];

const ndcRejection = expect.objectContaining({ message: NDC_FORMAT_ERROR_MESSAGE });

describe('create-update-medication-order - NDC format', () => {
  beforeEach(() => {
    fhir.search.mockReset();
    fhir.get.mockReset();
    fhir.transaction.mockReset().mockResolvedValue({ entry: [] });
  });

  it.each(INVALID_NDCS)('rejects the NDC %s on a new order', async (ndc) => {
    await expect(createOrder(ndc)).rejects.toEqual(ndcRejection);
    expect(fhir.transaction).not.toHaveBeenCalled();
  });

  it('keeps the catalog NDC when a new order has none', async () => {
    await createOrder(undefined);
    expect(storedNdc()).toBe('72572016025');
  });

  it.each(INVALID_NDCS)('rejects a saved NDC changed to %s', async (ndc) => {
    await expect(updateOrder('00409-4888-02', ndc)).rejects.toEqual(ndcRejection);
    expect(fhir.transaction).not.toHaveBeenCalled();
  });

  it('rejects an invalid saved NDC changed to another invalid one', async () => {
    await expect(updateOrder('4', '5')).rejects.toEqual(ndcRejection);
  });

  it.each(INVALID_NDCS)('saves other changes to an order whose saved NDC %s was not touched', async (ndc) => {
    await updateOrder(ndc, ndc);
    expect(storedNdc()).toBe(ndc);
  });

  it('stores a changed 5-4-2 NDC, which then reaches the Billing claim line', async () => {
    await updateOrder('4', '00409-4888-02');
    expect(storedNdc()).toBe('00409-4888-02');

    const procedure: Procedure = {
      resourceType: 'Procedure',
      status: 'completed',
      subject: { reference: 'Patient/p-1' },
      code: { coding: [{ system: CODE_SYSTEM_CPT, code: 'J1100' }] },
      partOf: [{ reference: 'MedicationAdministration/ma-1' }],
    };
    expect(getProcedureDrug(procedure, [storedOrder()])).toEqual({ ndc: '00409488802', quantity: 2, units: 'ME' });
  });
});
