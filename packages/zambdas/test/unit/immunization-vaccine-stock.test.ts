// A dose comes off its inventory lot when an immunization order is administered and goes back when that is undone.
// The lot is found on the server: the order's catalog vaccine, the visit's location and the lot number on the order.
import Oystehr from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { Encounter, FhirResource, Medication, MedicationAdministration, Observation, Practitioner } from 'fhir/r4b';
import {
  INVENTORY_LOT_DRUG_IDENTIFIER_SYSTEM,
  makeInventoryLot,
  makeInventoryStockEntry,
  withLotOnHand,
} from 'utils/lib/fhir/medication-inventory';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  administerImmunizationOrder,
  validateRequestParameters as validateAdministerRequest,
} from '../../src/ehr/immunization/administer-order';
import { cancelImmunizationOrder } from '../../src/ehr/immunization/cancel-order';
import { makeVaccineMedication, updateOrderDetails } from '../../src/ehr/immunization/common';
import { makeCatalogVaccine, searchCatalogVaccines, searchPage } from '../helpers/vaccine-catalog';
import { createMockZambdaInput } from './validate-request-parameters/helpers';

vi.mock('@sentry/node-core/light', () => ({ captureException: vi.fn() }));
vi.mock('../../src/shared/medication-order-delete', () => ({
  makeOrderDeleteRequests: vi.fn(async () => ({ requests: [], retainedCptCodes: [], billingReviewRequired: false })),
}));

const TDAP = makeCatalogVaccine('115');

const practitioner: Practitioner = { resourceType: 'Practitioner', id: 'pr-1', name: [{ family: 'Lee' }] };

const encounter: Encounter = {
  resourceType: 'Encounter',
  id: 'enc-1',
  status: 'in-progress',
  class: { code: 'AMB' },
  location: [{ location: { reference: 'Location/loc-a' } }],
};

const lot = (id: string, lotNumber: string, expirationDate = '2027-07-11'): Medication & { id: string } => ({
  ...withLotOnHand(
    makeInventoryLot(TDAP, {
      locationId: 'loc-a',
      lotNumber,
      expirationDate,
      ndc: '58160-0842-11',
      manufacturer: 'GlaxoSmithKline',
      mvx: 'SKB',
      fundingSource: 'private',
      unit: 'dose',
    }),
    5
  ),
  id,
  meta: { versionId: '1' },
});

const taken = (lotId: string, medicationAdministrationId = 'order-1'): Observation => ({
  ...makeInventoryStockEntry({
    lotReference: `Medication/${lotId}`,
    locationId: 'loc-a',
    type: 'administered',
    quantity: -1,
    unit: 'dose',
    effectiveDateTime: '2026-12-01T15:10:00Z',
    medicationAdministrationId,
  }),
  id: `taken-${lotId}`,
});

/** A pending order for Tdap, linked to the practice's catalog vaccine as the order form saves it. */
const pendingOrder = async (): Promise<MedicationAdministration> => {
  const order: MedicationAdministration = {
    resourceType: 'MedicationAdministration',
    id: 'order-1',
    status: 'in-progress',
    subject: { reference: 'Patient/p-1' },
    context: { reference: 'Encounter/enc-1' },
    effectiveDateTime: '2026-12-01T15:00:00Z',
  };
  const catalog = {
    fhir: { get: vi.fn().mockResolvedValue(practitioner), search: vi.fn(async () => searchPage([TDAP])) },
  };
  await updateOrderDetails(
    order,
    { medication: { id: '115', name: 'Tdap' }, dose: '0.5', units: 'mL', orderedProvider: { id: 'pr-1', name: 'Lee' } },
    catalog as unknown as Oystehr
  );
  return order;
};

interface Stock {
  lots?: Medication[];
  ledger?: Observation[];
  ledgerError?: Error;
}

const mockOystehr = (
  order: MedicationAdministration,
  { lots = [lot('lot-1', 'L1')], ledger = [], ledgerError }: Stock = {}
): { oystehr: Oystehr; transaction: ReturnType<typeof vi.fn> } => {
  const get = vi.fn(async ({ resourceType, id }: { resourceType: string; id: string }): Promise<FhirResource> => {
    if (resourceType === 'MedicationAdministration') return order;
    if (resourceType === 'Encounter') return encounter;
    if (resourceType === 'Medication') {
      const found = [TDAP, ...lots].find((medication) => medication.id === id);
      if (!found) throw new Error(`no Medication/${id}`);
      return found;
    }
    return practitioner;
  });
  const param = (params: { name: string; value: string }[], name: string): string | undefined =>
    params.find((searched) => searched.name === name)?.value;
  const search = vi.fn(async ({ resourceType, params }: { resourceType: string; params: any[] }) => {
    if (resourceType === 'Medication') {
      const identifier = param(params, 'identifier') ?? '';
      if (!identifier.startsWith(`${INVENTORY_LOT_DRUG_IDENTIFIER_SYSTEM}|`)) {
        return searchPage(searchCatalogVaccines([TDAP], params));
      }
      const lotNumber = param(params, 'lot-number')?.replace(/^\|/, '');
      return searchPage(
        lots.filter(
          (stockLot) =>
            identifier === `${INVENTORY_LOT_DRUG_IDENTIFIER_SYSTEM}|${TDAP.id}` &&
            (!lotNumber || stockLot.batch?.lotNumber === lotNumber)
        )
      );
    }
    if (resourceType === 'Observation') {
      if (ledgerError) throw ledgerError;
      const partOf = param(params, 'part-of');
      const subject = param(params, 'subject');
      return searchPage(
        ledger.filter((entry) =>
          partOf ? entry.partOf?.[0]?.reference === partOf : entry.subject?.reference === subject
        )
      );
    }
    return searchPage([]);
  });
  const transaction = vi.fn(async ({ requests }: { requests: { resource?: FhirResource }[] }) => ({
    resourceType: 'Bundle',
    entry: requests.map((request, index) => ({
      resource: request.resource && { ...request.resource, id: request.resource.id ?? `created-${index}` },
    })),
  }));
  return { oystehr: { fhir: { get, search, transaction } } as unknown as Oystehr, transaction };
};

const administer = async (
  order: MedicationAdministration,
  stock: Stock,
  { type = 'administered', lotNumber = 'L1', expDate = '2027-07-11' } = {}
): Promise<ReturnType<typeof vi.fn>> => {
  const { oystehr, transaction } = mockOystehr(order, stock);
  const validated = validateAdministerRequest(
    createMockZambdaInput({
      orderId: 'order-1',
      type,
      ...(type === 'administered' ? {} : { reason: 'patient-refused' }),
      details: {
        medication: { id: '115', name: 'Tdap', catalogId: TDAP.id },
        dose: '0.5',
        units: 'mL',
        orderedProvider: { id: 'pr-1' },
      },
      administrationDetails: {
        lot: lotNumber,
        expDate,
        mvx: 'SKB',
        ndc: '58160-0842-11',
        administeredDateTime: '2026-12-01T15:10:00.000Z',
        visGivenDate: '2026-12-01',
      },
    })
  );
  await administerImmunizationOrder(oystehr, validated, practitioner);
  return transaction;
};

/** The stock entries written after the order's own save: [lot, quantity, type]. */
const stockEntries = (transaction: ReturnType<typeof vi.fn>): unknown[][] =>
  transaction.mock.calls
    .flatMap(([{ requests }]: any) => requests)
    .filter((request: any) => request.method === 'POST' && request.url === '/Observation')
    .map((request: any) => [
      request.resource.subject?.reference,
      request.resource.valueQuantity?.value,
      request.resource.code?.coding?.[0]?.code,
      request.resource.partOf?.[0]?.reference,
    ]);

describe('administer-immunization-order - vaccine stock', () => {
  beforeEach(() => vi.mocked(captureException).mockClear());

  it.each(['administered', 'administered-partly'])('takes one dose off the lot when the order is %s', async (type) => {
    const transaction = await administer(await pendingOrder(), {}, { type });

    expect(stockEntries(transaction)).toEqual([
      ['Medication/lot-1', -1, 'administered', 'MedicationAdministration/order-1'],
    ]);
  });

  it('finds the lot by the number on the order: the request names no lot', async () => {
    const transaction = await administer(
      await pendingOrder(),
      { lots: [lot('lot-1', 'L1'), lot('lot-2', 'L2')] },
      { lotNumber: 'L2' }
    );

    expect(stockEntries(transaction).map(([lotReference]) => lotReference)).toEqual(['Medication/lot-2']);
  });

  it('takes nothing for a typed lot that is not in inventory', async () => {
    const transaction = await administer(await pendingOrder(), {}, { lotNumber: 'TYPED-9' });

    expect(stockEntries(transaction)).toEqual([]);
  });

  it('takes nothing when a pending order is marked not administered', async () => {
    const transaction = await administer(await pendingOrder(), {}, { type: 'administered-not' });

    expect(stockEntries(transaction)).toEqual([]);
  });

  it('takes nothing for an order placed before the order form used the catalog', async () => {
    const order: MedicationAdministration = {
      ...(await pendingOrder()),
      contained: [makeVaccineMedication({ cvx: '115', name: 'Tdap', fullName: 'Tdap' } as never)],
    };
    const { oystehr, transaction } = mockOystehr(order);
    const validated = validateAdministerRequest(
      createMockZambdaInput({
        orderId: 'order-1',
        type: 'administered',
        // saved as it was: the vaccine was not picked again from the catalog
        details: { medication: { id: '115', name: 'Tdap' }, dose: '0.5', units: 'mL', orderedProvider: { id: 'pr-1' } },
        administrationDetails: {
          lot: 'L1',
          expDate: '2027-07-11',
          mvx: 'SKB',
          ndc: '58160-0842-11',
          administeredDateTime: '2026-12-01T15:10:00.000Z',
          visGivenDate: '2026-12-01',
        },
      })
    );

    await administerImmunizationOrder(oystehr, validated, practitioner);

    expect(stockEntries(transaction)).toEqual([]);
  });

  describe('an order that was already administered', () => {
    const administeredOrder = async (): Promise<MedicationAdministration> => {
      const order = await pendingOrder();
      await administer(order, {});
      return order;
    };

    it('takes nothing more when it is administered again with the same lot', async () => {
      const transaction = await administer(await administeredOrder(), { ledger: [taken('lot-1')] });

      expect(stockEntries(transaction)).toEqual([]);
    });

    it('puts the dose back when it is changed to not administered', async () => {
      const transaction = await administer(
        await administeredOrder(),
        { ledger: [taken('lot-1')] },
        { type: 'administered-not' }
      );

      expect(stockEntries(transaction)).toEqual([
        ['Medication/lot-1', 1, 'administration-reversed', 'MedicationAdministration/order-1'],
      ]);
    });

    it('moves the dose when it is administered again with a different lot', async () => {
      const transaction = await administer(
        await administeredOrder(),
        { lots: [lot('lot-1', 'L1'), lot('lot-2', 'L2')], ledger: [taken('lot-1')] },
        { lotNumber: 'L2' }
      );

      expect(stockEntries(transaction).sort()).toEqual(
        [
          ['Medication/lot-1', 1, 'administration-reversed', 'MedicationAdministration/order-1'],
          ['Medication/lot-2', -1, 'administered', 'MedicationAdministration/order-1'],
        ].sort()
      );
    });

    it('puts the dose back when it is administered again with a typed lot', async () => {
      const transaction = await administer(
        await administeredOrder(),
        { ledger: [taken('lot-1')] },
        { lotNumber: 'TYPED-9' }
      );

      expect(stockEntries(transaction)).toEqual([
        ['Medication/lot-1', 1, 'administration-reversed', 'MedicationAdministration/order-1'],
      ]);
    });
  });

  it('still saves the administration when the stock cannot be updated, and reports it', async () => {
    const transaction = await administer(await pendingOrder(), { ledgerError: new Error('FHIR unavailable') });

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transaction.mock.calls[0][0].requests[0].resource.status).toBe('completed');
    expect(captureException).toHaveBeenCalledTimes(1);
  });
});

describe('cancel-immunization-order - vaccine stock', () => {
  const cancel = async (order: MedicationAdministration, stock: Stock): Promise<ReturnType<typeof vi.fn>> => {
    const { oystehr, transaction } = mockOystehr(order, stock);
    await cancelImmunizationOrder(oystehr, {} as Oystehr, { orderId: 'order-1' }, 'pr-1');
    return transaction;
  };

  it('puts the dose back when an administered order is cancelled', async () => {
    const order = await pendingOrder();
    await administer(order, {});

    const transaction = await cancel(order, { ledger: [taken('lot-1')] });

    expect(stockEntries(transaction)).toEqual([
      ['Medication/lot-1', 1, 'administration-reversed', 'MedicationAdministration/order-1'],
    ]);
    const [entry] = transaction.mock.calls
      .flatMap(([{ requests }]: any) => requests)
      .filter((request: any) => request.url === '/Observation');
    expect(entry.resource.performer).toEqual([{ reference: 'Practitioner/pr-1' }]);
  });

  it('touches no stock when a pending order is cancelled', async () => {
    const transaction = await cancel(await pendingOrder(), {});

    expect(stockEntries(transaction)).toEqual([]);
  });
});
