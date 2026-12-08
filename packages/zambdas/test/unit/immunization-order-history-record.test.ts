// The dose's Immunization record follows its order: written with the administration, entered in error when the
// order is marked not administered or cancelled, and kept in step when an administered order is edited.
import Oystehr from '@oystehr/sdk';
import { Immunization, MedicationAdministration, Practitioner } from 'fhir/r4b';
import { IMMUNIZATION_ADMINISTRATION_IDENTIFIER_SYSTEM } from 'utils/lib/fhir/immunization';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  administerImmunizationOrder,
  validateRequestParameters as validateAdministerRequest,
} from '../../src/ehr/immunization/administer-order';
import { cancelImmunizationOrder } from '../../src/ehr/immunization/cancel-order';
import {
  CONTAINED_MEDICATION_ID,
  IMMUNIZATION_ORDER_MEDICATION_ID_EXTENSION_URL,
} from '../../src/ehr/immunization/common';
import { updateImmunizationOrder } from '../../src/ehr/immunization/create-update-order';
import { createMockZambdaInput } from './validate-request-parameters/helpers';

const { mockMakeOrderDeleteRequests } = vi.hoisted(() => ({ mockMakeOrderDeleteRequests: vi.fn() }));
vi.mock('../../src/shared/medication-order-delete', () => ({ makeOrderDeleteRequests: mockMakeOrderDeleteRequests }));

// A vaccine from the vaccine list: its id is its CVX code.
const TDAP_CVX = '115';

const practitioner: Practitioner = {
  resourceType: 'Practitioner',
  id: 'pr-1',
  name: [{ given: ['Ann'], family: 'Lee' }],
};

const order = (status: MedicationAdministration['status'] = 'in-progress'): MedicationAdministration => ({
  resourceType: 'MedicationAdministration',
  id: 'order-1',
  status,
  subject: { reference: 'Patient/p1' },
  context: { reference: 'Encounter/e1' },
  effectiveDateTime: '2026-10-27T10:00:00Z',
  medicationReference: { reference: '#' + CONTAINED_MEDICATION_ID },
  contained: [
    {
      resourceType: 'Medication',
      id: CONTAINED_MEDICATION_ID,
      extension: [{ url: IMMUNIZATION_ORDER_MEDICATION_ID_EXTENSION_URL, valueString: TDAP_CVX }],
    },
  ],
});

const recordedDose: Immunization = {
  resourceType: 'Immunization',
  id: 'imm-1',
  status: 'completed',
  identifier: [{ system: IMMUNIZATION_ADMINISTRATION_IDENTIFIER_SYSTEM, value: 'order-1' }],
  vaccineCode: { text: 'Tdap' },
  patient: { reference: 'Patient/p1' },
  occurrenceDateTime: '2026-10-28T08:30:00.000Z',
  recorded: '2026-10-28T08:31:00.000Z',
};

interface FakeFhir {
  oystehr: Oystehr;
  transaction: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  search: ReturnType<typeof vi.fn>;
}

/** The order as stored, and the Immunization already linked to it, if any. */
const fakeFhir = (medicationAdministration: MedicationAdministration, immunizations: Immunization[] = []): FakeFhir => {
  const transaction = vi.fn().mockResolvedValue({ entry: [] });
  const update = vi.fn(async (resource: unknown) => resource);
  const search = vi.fn(async ({ resourceType }: { resourceType: string }) => ({
    unbundle: () => (resourceType === 'Immunization' ? immunizations : []),
    entry: [],
  }));
  const get = vi.fn(async ({ resourceType }: { resourceType: string }) =>
    resourceType === 'MedicationAdministration' ? medicationAdministration : practitioner
  );
  return { oystehr: { fhir: { get, search, transaction, update } } as unknown as Oystehr, transaction, update, search };
};

const immunizationRequests = (transaction: ReturnType<typeof vi.fn>): { method: string; resource: Immunization }[] =>
  transaction.mock.calls.flatMap(([{ requests }]) =>
    (requests as { method: string; url: string; resource: Immunization }[]).filter(
      (request) => request.resource?.resourceType === 'Immunization'
    )
  );

const administerRequest = (type: string): ReturnType<typeof validateAdministerRequest> =>
  validateAdministerRequest(
    createMockZambdaInput({
      orderId: 'order-1',
      type,
      ...(type === 'administered' ? {} : { reason: 'patient-refused' }),
      details: {
        medication: { id: TDAP_CVX, name: 'Tdap' },
        dose: '0.5',
        units: 'mL',
        orderedProvider: { id: 'pr-1' },
      },
      administrationDetails: {
        lot: 'L1',
        expDate: '2027-01-31',
        mvx: 'SKB',
        ndc: '58160-0842-11',
        administeredDateTime: '2026-10-28T09:30:00.000+01:00',
        visGivenDate: '2026-10-28',
      },
    })
  );

beforeEach(() => {
  mockMakeOrderDeleteRequests.mockReset().mockResolvedValue({
    requests: [],
    retainedCptCodes: [],
    billingReviewRequired: false,
  });
});

describe("an order's Immunization history record", () => {
  it.each(['administered', 'administered-partly'])(
    'is written in the same transaction when the order is %s',
    async (type) => {
      const { oystehr, transaction, search } = fakeFhir(order());

      await administerImmunizationOrder(oystehr, administerRequest(type), practitioner);

      expect(search).toHaveBeenCalledWith({
        resourceType: 'Immunization',
        params: [{ name: 'identifier', value: `${IMMUNIZATION_ADMINISTRATION_IDENTIFIER_SYSTEM}|order-1` }],
      });
      expect(transaction).toHaveBeenCalledTimes(1);
      const [request] = immunizationRequests(transaction);
      expect(request.method).toBe('POST');
      expect(request.resource).toMatchObject({
        status: 'completed',
        identifier: [{ system: IMMUNIZATION_ADMINISTRATION_IDENTIFIER_SYSTEM, value: 'order-1' }],
        patient: { reference: 'Patient/p1' },
        encounter: { reference: 'Encounter/e1' },
        vaccineCode: { coding: [{ code: TDAP_CVX }] },
        lotNumber: 'L1',
        primarySource: true,
      });
    }
  );

  it('is not written for an order that is marked not administered without ever being given', async () => {
    const { oystehr, transaction } = fakeFhir(order());

    await administerImmunizationOrder(oystehr, administerRequest('administered-not'), practitioner);

    expect(immunizationRequests(transaction)).toEqual([]);
  });

  it('is updated in place when an administered order is administered again', async () => {
    const { oystehr, transaction } = fakeFhir(order('completed'), [recordedDose]);

    await administerImmunizationOrder(oystehr, administerRequest('administered'), practitioner);

    const [request] = immunizationRequests(transaction);
    expect(request.method).toBe('PUT');
    expect(request.resource).toMatchObject({ id: 'imm-1', status: 'completed', recorded: recordedDose.recorded });
  });

  it('is entered in error when an administered order is changed to not administered', async () => {
    const { oystehr, transaction } = fakeFhir(order('completed'), [recordedDose]);

    await administerImmunizationOrder(oystehr, administerRequest('administered-not'), practitioner);

    const [request] = immunizationRequests(transaction);
    expect(request.method).toBe('PUT');
    expect(request.resource).toMatchObject({ id: 'imm-1', status: 'entered-in-error' });
  });

  it('is entered in error in the same transaction when an administered order is cancelled', async () => {
    const { oystehr, transaction } = fakeFhir(order('completed'), [recordedDose]);

    await cancelImmunizationOrder(oystehr, oystehr, { orderId: 'order-1' });

    expect(transaction).toHaveBeenCalledTimes(1);
    const [request] = immunizationRequests(transaction);
    expect(request.method).toBe('PUT');
    expect(request.resource).toMatchObject({ id: 'imm-1', status: 'entered-in-error' });
  });

  it('is not touched when a pending order is cancelled', async () => {
    const { oystehr, transaction } = fakeFhir(order());

    await cancelImmunizationOrder(oystehr, oystehr, { orderId: 'order-1' });

    expect(immunizationRequests(transaction)).toEqual([]);
  });

  it('takes the edit when the details of an administered order are saved', async () => {
    const { oystehr, transaction, update } = fakeFhir(order('completed'), [recordedDose]);

    await updateImmunizationOrder(oystehr, {
      orderId: 'order-1',
      encounterId: 'e1',
      details: {
        medication: { id: TDAP_CVX, name: 'Tdap' },
        dose: '0.25',
        units: 'mL',
        orderedProvider: { id: 'pr-1', name: 'Ann Lee' },
      },
    });

    expect(update).toHaveBeenCalledTimes(1);
    const [request] = immunizationRequests(transaction);
    expect(request.method).toBe('PUT');
    expect(request.resource).toMatchObject({ id: 'imm-1', status: 'completed', doseQuantity: { value: 0.25 } });
  });

  it('writes nothing when a pending order is edited', async () => {
    const { oystehr, transaction } = fakeFhir(order());

    await updateImmunizationOrder(oystehr, {
      orderId: 'order-1',
      encounterId: 'e1',
      details: {
        medication: { id: TDAP_CVX, name: 'Tdap' },
        dose: '0.25',
        units: 'mL',
        orderedProvider: { id: 'pr-1', name: 'Ann Lee' },
      },
    });

    expect(transaction).not.toHaveBeenCalled();
  });
});
