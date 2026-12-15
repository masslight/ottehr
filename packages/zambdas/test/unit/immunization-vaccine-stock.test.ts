import Oystehr from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import {
  Binary,
  Encounter,
  FhirResource,
  Medication,
  MedicationAdministration,
  Observation,
  Practitioner,
} from 'fhir/r4b';
import {
  isInventoryLot,
  makeInventoryLot,
  makeInventoryStockEntry,
  makeMedicationInventoryExtension,
  parseInventoryLot,
  parseInventoryStockEntry,
  withLotOnHand,
} from 'utils/lib/fhir/medication-inventory';
import { InventoryStockEntry } from 'utils/lib/types/api/config/in-house-medications';
import {
  INVENTORY_MEDICATION_TYPE_CODE,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { findCvxVaccine } from 'utils/lib/types/data/immunization/vaccine-lookup';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  administerImmunizationOrder,
  validateRequestParameters as validateAdministerRequest,
} from '../../src/ehr/immunization/administer-order';
import { cancelImmunizationOrder } from '../../src/ehr/immunization/cancel-order';
import { makeVaccineMedication, updateOrderDetails } from '../../src/ehr/immunization/common';
import { updateImmunizationOrder } from '../../src/ehr/immunization/create-update-order';
import { makeCatalogVaccine } from '../helpers/vaccine-catalog';
import { createMockZambdaInput } from './validate-request-parameters/helpers';

vi.mock('@sentry/node-core/light', () => ({ captureException: vi.fn() }));
vi.mock('utils/lib/fhir/getAllFhirSearchPages', () => ({
  getAllFhirSearchPages: vi.fn(async (params: any, oystehr: any) => (await oystehr.fhir.search(params)).unbundle()),
}));
vi.mock('../../src/shared/medication-order-delete', () => ({
  makeOrderDeleteRequests: vi.fn(async () => ({ requests: [], retainedCptCodes: [], billingReviewRequired: false })),
}));

const LOCATION_ID = 'loc-a';
const TDAP = makeCatalogVaccine('115');
const TDAP_PICKED = { id: '115', name: 'Tdap', catalogId: TDAP.id };

const practitioner: Practitioner = { resourceType: 'Practitioner', id: 'pr-1', name: [{ family: 'Lee' }] };

const encounter: Encounter = {
  resourceType: 'Encounter',
  id: 'enc-1',
  status: 'in-progress',
  class: { code: 'AMB' },
  location: [{ location: { reference: `Location/${LOCATION_ID}` } }],
};

const makeLot = (
  id: string,
  lotNumber: string,
  {
    catalog = TDAP,
    expirationDate = '2027-07-31',
  }: { catalog?: Medication & { id: string }; expirationDate?: string } = {}
): Medication => {
  const lot = withLotOnHand(
    makeInventoryLot(catalog, {
      locationId: LOCATION_ID,
      lotNumber,
      expirationDate,
      ndc: '58160-0842-11',
      manufacturer: 'GlaxoSmithKline',
      mvx: 'SKB',
      fundingSource: 'private',
      unit: 'dose',
    }),
    5
  );
  return { ...lot, id, meta: { ...lot.meta, versionId: '1' } };
};

interface Store {
  oystehr: Oystehr;
  orders: Map<string, MedicationAdministration>;
  medications: Map<string, Medication>;
  ledger: Observation[];
  failLedgerReads: boolean;
  onOrderSaved?: (order: MedicationAdministration) => void;
}

const makeStore = (medications: Medication[] = [TDAP, makeLot('lot-a', 'A1'), makeLot('lot-b', 'B1')]): Store => {
  const store: Store = {
    oystehr: {} as Oystehr,
    orders: new Map(),
    medications: new Map(medications.map((medication) => [medication.id!, structuredClone(medication)])),
    ledger: medications.filter(isInventoryLot).map((lot) => ({
      ...makeInventoryStockEntry({
        lotReference: `Medication/${lot.id}`,
        locationId: LOCATION_ID,
        type: 'received',
        quantity: 5,
        unit: 'dose',
        effectiveDateTime: '2026-11-01T09:00:00Z',
      }),
      id: `received-${lot.id}`,
    })),
    failLedgerReads: false,
  };
  let created = 0;
  const param = (params: { name: string; value: string }[], name: string): string | undefined =>
    params.find((searched) => searched.name === name)?.value;
  const save = (resource: FhirResource): FhirResource => {
    const saved = {
      ...resource,
      meta: { ...resource.meta, versionId: String(Number(resource.meta?.versionId ?? 0) + 1) },
    };
    if (saved.resourceType === 'MedicationAdministration') {
      store.orders.set(saved.id!, saved);
      store.onOrderSaved?.(saved);
    } else if (saved.resourceType === 'Medication') {
      store.medications.set(saved.id!, saved);
    }
    return structuredClone(saved);
  };
  const write = (request: { method: string; url: string; resource: FhirResource }): FhirResource => {
    const [, resourceType, id] = request.url.split('/');
    if (request.method === 'POST') {
      const posted = { ...request.resource, id: `${resourceType}-${++created}` } as FhirResource;
      if (posted.resourceType === 'Observation') store.ledger.push(posted);
      return posted;
    }
    if (request.method === 'PATCH') {
      const order = store.orders.get(id)!;
      for (const operation of JSON.parse(atob((request.resource as Binary).data!))) {
        if (operation.path === '/status') order.status = operation.value;
      }
      return save(order);
    }
    return save(request.resource);
  };
  const get = vi.fn(async ({ resourceType, id }: { resourceType: string; id: string }) => {
    const found =
      resourceType === 'MedicationAdministration'
        ? store.orders.get(id)
        : resourceType === 'Medication'
        ? store.medications.get(id)
        : resourceType === 'Encounter'
        ? encounter
        : resourceType === 'Practitioner'
        ? practitioner
        : undefined;
    if (!found) throw Object.assign(new Error(`${resourceType}/${id} not found`), { code: 404 });
    return structuredClone(found);
  });
  const search = vi.fn(async ({ resourceType, params }: { resourceType: string; params: any[] }) => ({
    unbundle: (): FhirResource[] => {
      if (resourceType === 'Medication') {
        const drug = param(params, 'identifier');
        const location = param(params, '_tag');
        const lotNumber = param(params, 'lot-number')?.replace(/^\|/, '');
        return [...store.medications.values()]
          .filter(
            (medication) =>
              medication.identifier?.some((identifier) => `${identifier.system}|${identifier.value}` === drug) &&
              medication.meta?.tag?.some((tag) => `${tag.system}|${tag.code}` === location) &&
              medication.batch?.lotNumber === lotNumber
          )
          .map((medication) => structuredClone(medication));
      }
      if (resourceType === 'Observation') {
        if (store.failLedgerReads) throw new Error('FHIR unavailable');
        const partOf = param(params, 'part-of');
        const subject = param(params, 'subject');
        return store.ledger
          .filter((entry) => (partOf ? entry.partOf?.[0]?.reference === partOf : entry.subject?.reference === subject))
          .map((entry) => structuredClone(entry));
      }
      return [];
    },
  }));
  const transaction = vi.fn(async ({ requests }: { requests: { method: string; url: string; resource: any }[] }) => ({
    resourceType: 'Bundle',
    entry: requests.map((request) => ({ resource: write(request) })),
  }));
  const update = vi.fn(async (resource: FhirResource) => save(resource));
  store.oystehr = { fhir: { get, search, transaction, update } } as unknown as Oystehr;
  return store;
};

const blankOrder = (): MedicationAdministration => ({
  resourceType: 'MedicationAdministration',
  id: 'order-1',
  status: 'in-progress',
  subject: { reference: 'Patient/p-1' },
  context: { reference: 'Encounter/enc-1' },
  effectiveDateTime: '2026-12-01T15:00:00Z',
});

const placeOrder = async (store: Store): Promise<void> => {
  const order = blankOrder();
  await updateOrderDetails(
    order,
    { medication: TDAP_PICKED, dose: '0.5', units: 'mL', orderedProvider: { id: 'pr-1', name: 'Lee' } },
    store.oystehr
  );
  store.orders.set(order.id!, order);
};

const placeLegacyOrder = (store: Store): void => {
  store.orders.set('order-1', {
    ...blankOrder(),
    medicationReference: { reference: '#medication' },
    contained: [makeVaccineMedication(findCvxVaccine('115')!)],
  });
};

const administer = async (
  store: Store,
  {
    type = 'administered',
    lot = 'A1',
    expDate = '2027-07-31',
    dose = '0.5',
    medication = TDAP_PICKED,
  }: {
    type?: string;
    lot?: string;
    expDate?: string;
    dose?: string;
    medication?: { id: string; name: string; catalogId?: string };
  } = {}
): Promise<void> => {
  const validated = validateAdministerRequest(
    createMockZambdaInput({
      orderId: 'order-1',
      type,
      ...(type === 'administered' ? {} : { reason: 'patient-refused' }),
      details: { medication, dose, units: 'mL', orderedProvider: { id: 'pr-1' } },
      administrationDetails: {
        lot,
        expDate,
        mvx: 'SKB',
        ndc: '58160-0842-11',
        administeredDateTime: '2026-12-01T15:10:00.000Z',
        visGivenDate: '2026-12-01',
      },
    })
  );
  await administerImmunizationOrder(store.oystehr, validated, practitioner);
};

const cancel = (store: Store, practitionerId = 'pr-1'): Promise<unknown> =>
  cancelImmunizationOrder(store.oystehr, {} as Oystehr, { orderId: 'order-1' }, practitionerId);

const administrationEntries = (store: Store): InventoryStockEntry[] =>
  store.ledger
    .flatMap((observation) => parseInventoryStockEntry(observation) ?? [])
    .filter((entry) => entry.medicationAdministrationId);

const stockChanges = (store: Store): [string, number, string][] =>
  administrationEntries(store).map((entry) => [entry.lotId, entry.quantity, entry.type]);

const onHand = (store: Store, lotId: string): number | undefined =>
  parseInventoryLot(store.medications.get(lotId)!)?.onHand;

describe('vaccine stock - the immunization order lifecycle', () => {
  let store: Store;

  beforeEach(async () => {
    vi.mocked(captureException).mockClear();
    store = makeStore();
    await placeOrder(store);
  });

  it('takes nothing while the order is placed and edited', async () => {
    await updateImmunizationOrder(store.oystehr, {
      orderId: 'order-1',
      encounterId: 'enc-1',
      details: { medication: TDAP_PICKED, dose: '1', units: 'mL', orderedProvider: { id: 'pr-1', name: 'Lee' } },
      administrationDetails: { lot: 'A1', expDate: '2027-07-31' },
    });

    expect(stockChanges(store)).toEqual([]);
  });

  it('takes one dose off the lot named by the number on the order when it is administered', async () => {
    await administer(store);

    expect(stockChanges(store)).toEqual([['lot-a', -1, 'administered']]);
    expect(onHand(store, 'lot-a')).toBe(4);
  });

  it.each(['0.5', '1', '2'])(
    'takes one dose, not a share of the volume, when %s mL is partly administered',
    async (dose) => {
      await administer(store, { type: 'administered-partly', dose });

      expect(stockChanges(store)).toEqual([['lot-a', -1, 'administered']]);
    }
  );

  it('takes one dose whatever the inventory setup of the catalog vaccine says about volume and use', async () => {
    store.medications.set(TDAP.id, {
      ...TDAP,
      extension: [
        makeMedicationInventoryExtension({
          countedAs: 'dose',
          eachContains: { amount: 0.5, unit: 'ml' },
          use: 'multi-use',
          reorderLevels: [],
        }),
      ],
    });

    await administer(store, { dose: '2' });

    expect(stockChanges(store)).toEqual([['lot-a', -1, 'administered']]);
  });

  it.each([
    ['marked not administered', (s: Store): Promise<unknown> => administer(s, { type: 'administered-not' })],
    ['cancelled', (s: Store): Promise<unknown> => cancel(s)],
  ])('takes nothing when a pending order is %s', async (_change, change) => {
    await change(store);

    expect(stockChanges(store)).toEqual([]);
  });

  it('takes one dose when an order marked not administered is administered after all', async () => {
    await administer(store, { type: 'administered-not' });

    await administer(store);

    expect(stockChanges(store)).toEqual([['lot-a', -1, 'administered']]);
  });

  describe('an order given from lot A', () => {
    beforeEach(async () => {
      await administer(store);
    });

    it.each([
      ['administered again from lot A', (s: Store): Promise<unknown> => administer(s)],
      [
        'changed to partly administered from lot A',
        (s: Store): Promise<unknown> => administer(s, { type: 'administered-partly' }),
      ],
    ])('takes nothing more when it is %s', async (_change, change) => {
      await change(store);

      expect(stockChanges(store)).toEqual([['lot-a', -1, 'administered']]);
      expect(onHand(store, 'lot-a')).toBe(4);
    });

    it.each([
      ['cancelled', (s: Store): Promise<unknown> => cancel(s, 'pr-2'), 'Practitioner/pr-2'],
      [
        'changed to not administered',
        (s: Store): Promise<unknown> => administer(s, { type: 'administered-not' }),
        'Practitioner/pr-1',
      ],
    ])('puts the dose back on lot A when it is %s, as an undone administration', async (_change, change, performer) => {
      await change(store);

      expect(stockChanges(store)).toEqual([
        ['lot-a', -1, 'administered'],
        ['lot-a', 1, 'administration-reversed'],
      ]);
      const [taken, returned] = administrationEntries(store);
      expect(returned).toMatchObject({
        medicationAdministrationId: 'order-1',
        reversesEntryId: taken.id,
        administrationDeleted: true,
        performerReference: performer,
      });
      expect(onHand(store, 'lot-a')).toBe(5);
    });

    it('moves the dose when it is administered again from lot B', async () => {
      await administer(store, { lot: 'B1' });

      expect(stockChanges(store)).toEqual([
        ['lot-a', -1, 'administered'],
        ['lot-a', 1, 'administration-reversed'],
        ['lot-b', -1, 'administered'],
      ]);
      const [taken, returned] = administrationEntries(store);
      expect(returned).toMatchObject({ reversesEntryId: taken.id, performerReference: 'Practitioner/pr-1' });
      expect(returned.administrationDeleted).toBeUndefined();
      expect([onHand(store, 'lot-a'), onHand(store, 'lot-b')]).toEqual([5, 4]);
    });

    it('puts the dose back when it is administered again with a typed lot that is not in stock', async () => {
      await administer(store, { lot: 'TYPED-9' });

      expect(stockChanges(store)).toEqual([
        ['lot-a', -1, 'administered'],
        ['lot-a', 1, 'administration-reversed'],
      ]);
    });
  });

  describe('an order given with a typed lot that is not in stock', () => {
    beforeEach(async () => {
      await administer(store, { lot: 'TYPED-9' });
    });

    it('took nothing', () => {
      expect(stockChanges(store)).toEqual([]);
    });

    it('takes one dose once it is administered again from lot A', async () => {
      await administer(store);

      expect(stockChanges(store)).toEqual([['lot-a', -1, 'administered']]);
    });

    it('takes nothing when it is cancelled', async () => {
      await cancel(store);

      expect(stockChanges(store)).toEqual([]);
    });
  });
});

describe('vaccine stock - which lot a dose comes off', () => {
  beforeEach(() => {
    vi.mocked(captureException).mockClear();
  });

  it('takes the dose off the only lot with the number even when the expiration date on the order differs', async () => {
    const store = makeStore();
    await placeOrder(store);

    await administer(store, { expDate: '2029-03-31' });

    expect(stockChanges(store)).toEqual([['lot-a', -1, 'administered']]);
  });

  it('tells lots that share a number apart by the expiration date on the order', async () => {
    const store = makeStore([
      TDAP,
      makeLot('lot-a', 'A1'),
      makeLot('lot-a-later', 'A1', { expirationDate: '2028-01-31' }),
    ]);
    await placeOrder(store);

    await administer(store, { expDate: '2028-01-31' });

    expect(stockChanges(store)).toEqual([['lot-a-later', -1, 'administered']]);
  });

  it('takes nothing when lots share the number and the expiration date on the order matches none', async () => {
    const store = makeStore([
      TDAP,
      makeLot('lot-a', 'A1'),
      makeLot('lot-a-later', 'A1', { expirationDate: '2028-01-31' }),
    ]);
    await placeOrder(store);

    await administer(store, { expDate: '2029-03-31' });

    expect(stockChanges(store)).toEqual([]);
  });

  it('takes nothing when more than one lot has both the number and the expiration date on the order', async () => {
    const store = makeStore([TDAP, makeLot('lot-a', 'A1'), makeLot('lot-a-twin', 'A1')]);
    await placeOrder(store);

    await administer(store);

    expect(stockChanges(store)).toEqual([]);
  });

  it('takes nothing for an order placed before the catalog, even from a same-named medication lot', async () => {
    const inHouseTdap = {
      ...makeCatalogVaccine('115', { id: 'med-tdap' }),
      identifier: [
        { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_MEDICATION_TYPE_CODE },
        { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: 'Tdap' },
      ],
    };
    const store = makeStore([
      TDAP,
      makeLot('lot-a', 'A1'),
      inHouseTdap,
      makeLot('med-lot', 'A1', { catalog: inHouseTdap }),
    ]);
    placeLegacyOrder(store);

    await administer(store, { medication: { id: '115', name: 'Tdap' } });

    expect(store.orders.get('order-1')?.status).toBe('completed');
    expect(stockChanges(store)).toEqual([]);
  });

  it('still takes and returns doses for an order whose catalog vaccine was removed since', async () => {
    const store = makeStore();
    await placeOrder(store);
    store.medications.set(TDAP.id, { ...TDAP, status: 'inactive' });

    await administer(store);
    await cancel(store);

    expect(stockChanges(store)).toEqual([
      ['lot-a', -1, 'administered'],
      ['lot-a', 1, 'administration-reversed'],
    ]);
  });

  it('takes nothing once inventory is switched off for the vaccine, and returns the dose it already took', async () => {
    const store = makeStore();
    await placeOrder(store);
    await administer(store);
    store.medications.set(TDAP.id, { ...TDAP, extension: [] });

    await administer(store);

    expect(stockChanges(store)).toEqual([
      ['lot-a', -1, 'administered'],
      ['lot-a', 1, 'administration-reversed'],
    ]);
  });

  it('follows the order as it is read back after the save, not the copy the request built', async () => {
    const store = makeStore();
    await placeOrder(store);
    store.onOrderSaved = (order): void => {
      const vaccine = order.contained?.find((resource) => resource.resourceType === 'Medication') as Medication;
      if (vaccine?.batch) vaccine.batch.lotNumber = 'B1';
    };

    await administer(store);

    expect(stockChanges(store)).toEqual([['lot-b', -1, 'administered']]);
  });

  it('keeps the administration and reports the failure when the stock cannot be read', async () => {
    const store = makeStore();
    await placeOrder(store);
    store.failLedgerReads = true;

    await administer(store);

    expect(store.orders.get('order-1')?.status).toBe('completed');
    expect(stockChanges(store)).toEqual([]);
    expect(captureException).toHaveBeenCalledTimes(1);
  });
});
