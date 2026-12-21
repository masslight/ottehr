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
  Procedure,
} from 'fhir/r4b';
import {
  isInventoryLot,
  makeInventoryLot,
  makeInventoryStockEntry,
  makeMedicationInventoryExtension,
  parseInventoryLot,
  parseInventoryStockEntry,
  withLotDetails,
  withLotOnHand,
} from 'utils/lib/fhir/medication-inventory';
import { InventoryStockEntry } from 'utils/lib/types/api/config/in-house-medications';
import {
  INVENTORY_MEDICATION_TYPE_CODE,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import {
  AdministerImmunizationOrderResponse,
  CancelImmunizationOrderResponse,
} from 'utils/lib/types/data/immunization/types';
import { VaccineFundingSource } from 'utils/lib/types/data/immunization/vaccine-funding-source';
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
    fundingSource = 'private',
    onHand = 5,
  }: {
    catalog?: Medication & { id: string };
    expirationDate?: string;
    fundingSource?: VaccineFundingSource;
    onHand?: number;
  } = {}
): Medication => {
  const lot = withLotOnHand(
    makeInventoryLot(catalog, {
      locationId: LOCATION_ID,
      lotNumber,
      expirationDate,
      ndc: '58160-0842-11',
      manufacturer: 'GlaxoSmithKline',
      mvx: 'SKB',
      fundingSource,
      unit: 'dose',
    }),
    onHand
  );
  return { ...lot, id, meta: { ...lot.meta, versionId: '1' } };
};

const receivedEntry = (lotId: string, quantity: number, id = `received-${lotId}`): Observation => ({
  ...makeInventoryStockEntry({
    lotReference: `Medication/${lotId}`,
    locationId: LOCATION_ID,
    type: 'received',
    quantity,
    unit: 'dose',
    effectiveDateTime: '2026-11-01T09:00:00Z',
  }),
  id,
});

interface Store {
  oystehr: Oystehr;
  orders: Map<string, MedicationAdministration>;
  medications: Map<string, Medication>;
  ledger: Observation[];
  failLedgerReads: boolean;
  failLotSearches: boolean;
  onOrderSaved?: (order: MedicationAdministration) => void;
  beforeStockWrite?: () => Promise<unknown>;
  afterOrderEntriesRead?: () => void;
}

const makeStore = (medications: Medication[] = [TDAP, makeLot('lot-a', 'A1'), makeLot('lot-b', 'B1')]): Store => {
  const store: Store = {
    oystehr: {} as Oystehr,
    orders: new Map(),
    medications: new Map(medications.map((medication) => [medication.id!, structuredClone(medication)])),
    ledger: medications.filter(isInventoryLot).map((lot) => receivedEntry(lot.id!, parseInventoryLot(lot)!.onHand)),
    failLedgerReads: false,
    failLotSearches: false,
  };
  let created = 0;
  let version = 1;
  const param = (params: { name: string; value: string }[], name: string): string | undefined =>
    params.find((searched) => searched.name === name)?.value;
  const save = (resource: FhirResource): FhirResource => {
    const saved = { ...resource, meta: { ...resource.meta, versionId: String(++version) } };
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
    if (resourceType === 'MedicationAdministration') await new Promise((resolve) => setTimeout(resolve));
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
        if (store.failLotSearches) throw new Error('FHIR unavailable');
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
        const entries = store.ledger
          .filter((entry) => (partOf ? entry.partOf?.[0]?.reference === partOf : entry.subject?.reference === subject))
          .map((entry) => structuredClone(entry));
        if (partOf) store.afterOrderEntriesRead?.();
        return entries;
      }
      return [];
    },
  }));
  const transaction = vi.fn(
    async ({ requests }: { requests: { method: string; url: string; resource: any; ifMatch?: string }[] }) => {
      if (requests.some(({ url }) => url === '/Observation')) await store.beforeStockWrite?.();
      for (const { url, ifMatch } of requests) {
        const [, resourceType, id] = url.split('/');
        const stored = resourceType === 'Medication' ? store.medications.get(id) : store.orders.get(id);
        if (ifMatch && ifMatch !== `W/"${stored?.meta?.versionId}"`) {
          throw Object.assign(new Error('412 Precondition Failed'), { code: 412 });
        }
      }
      return { resourceType: 'Bundle', entry: requests.map((request) => ({ resource: write(request) })) };
    }
  );
  const update = vi.fn(async (resource: FhirResource) => save(resource));
  const create = vi.fn(async (resource: FhirResource) => ({
    ...resource,
    id: `${resource.resourceType}-${++created}`,
  }));
  store.oystehr = { fhir: { get, search, transaction, update, create } } as unknown as Oystehr;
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
    cptCodes,
  }: {
    type?: string;
    lot?: string;
    expDate?: string;
    dose?: string;
    medication?: { id: string; name: string; catalogId?: string };
    cptCodes?: { code: string; display: string }[];
  } = {}
): Promise<AdministerImmunizationOrderResponse> => {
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
        cptCodes,
      },
    })
  );
  return administerImmunizationOrder(store.oystehr, validated, {
    userPractitioner: practitioner,
    medicationAdministration: await store.oystehr.fhir.get<MedicationAdministration>({
      resourceType: 'MedicationAdministration',
      id: 'order-1',
    }),
  });
};

const cancel = async (store: Store, practitionerId = 'pr-1'): Promise<CancelImmunizationOrderResponse> =>
  cancelImmunizationOrder(
    store.oystehr,
    {} as Oystehr,
    { orderId: 'order-1' },
    {
      userPractitionerId: practitionerId,
      medicationAdministration: await store.oystehr.fhir.get<MedicationAdministration>({
        resourceType: 'MedicationAdministration',
        id: 'order-1',
      }),
    }
  );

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

describe('vaccine stock - the order or a lot changes while its stock is being written', () => {
  let store: Store;

  beforeEach(async () => {
    vi.mocked(captureException).mockClear();
    store = makeStore();
    await placeOrder(store);
  });

  const duringTheNextStockWrite = (change: () => Promise<unknown>): void => {
    store.beforeStockWrite = () => {
      store.beforeStockWrite = undefined;
      return change();
    };
  };

  const touchLot = (lotId: string): Promise<unknown> =>
    store.oystehr.fhir.update<Medication>(store.medications.get(lotId) as Medication & { id: string });

  it('takes one dose, from the lot saved last, when another save of the order names another lot', async () => {
    duringTheNextStockWrite(() => administer(store, { lot: 'B1' }));

    await administer(store, { lot: 'A1' });

    expect(stockChanges(store)).toEqual([['lot-b', -1, 'administered']]);
    expect([onHand(store, 'lot-a'), onHand(store, 'lot-b')]).toEqual([5, 4]);
    expect(captureException).not.toHaveBeenCalled();
  });

  it('takes one dose when the same save is sent twice', async () => {
    duringTheNextStockWrite(() => administer(store));

    await administer(store);

    expect(stockChanges(store)).toEqual([['lot-a', -1, 'administered']]);
    expect(onHand(store, 'lot-a')).toBe(4);
  });

  it('takes one dose when another save takes it right after the stock entries of the order were read', async () => {
    store.afterOrderEntriesRead = () => {
      store.afterOrderEntriesRead = undefined;
      const taken = makeInventoryStockEntry({
        lotReference: 'Medication/lot-a',
        locationId: LOCATION_ID,
        type: 'administered',
        quantity: -1,
        unit: 'dose',
        effectiveDateTime: '2026-12-01T15:10:00Z',
        medicationAdministrationId: 'order-1',
      });
      store.ledger.push({ ...taken, id: 'taken-by-another-save' });
      void store.oystehr.fhir.update(store.orders.get('order-1') as MedicationAdministration & { id: string });
    };

    await administer(store);

    expect(stockChanges(store)).toEqual([['lot-a', -1, 'administered']]);
  });

  it('takes nothing when the order is cancelled', async () => {
    duringTheNextStockWrite(() => cancel(store));

    await administer(store);

    expect(store.orders.get('order-1')?.status).toBe('stopped');
    expect(stockChanges(store)).toEqual([]);
    expect(onHand(store, 'lot-a')).toBe(5);
    expect(captureException).not.toHaveBeenCalled();
  });

  it('keeps the dose taken when a save of the order overtakes the return of a cancelled dose', async () => {
    await administer(store);
    const given = structuredClone(store.orders.get('order-1')) as MedicationAdministration & { id: string };
    duringTheNextStockWrite(() => store.oystehr.fhir.update(given));

    await cancel(store);

    expect(store.orders.get('order-1')?.status).toBe('completed');
    expect(stockChanges(store)).toEqual([['lot-a', -1, 'administered']]);
    expect(onHand(store, 'lot-a')).toBe(4);
  });

  it('moves the dose on top of what another order took from the lot', async () => {
    await administer(store);
    duringTheNextStockWrite(() => {
      store.ledger.push(receivedEntry('lot-b', -1, 'taken-by-another-order'));
      return touchLot('lot-b');
    });

    await administer(store, { lot: 'B1' });

    expect(stockChanges(store)).toEqual([
      ['lot-a', -1, 'administered'],
      ['lot-a', 1, 'administration-reversed'],
      ['lot-b', -1, 'administered'],
    ]);
    expect([onHand(store, 'lot-a'), onHand(store, 'lot-b')]).toEqual([5, 3]);
  });

  it('leaves the dose on lot A while lot B cannot be written, and moves it when the order is saved again', async () => {
    await administer(store);
    store.beforeStockWrite = () => touchLot('lot-b');

    expect(await administer(store, { lot: 'B1' })).toEqual({ orderId: 'order-1', stockUpdateFailed: true });

    expect(stockChanges(store)).toEqual([['lot-a', -1, 'administered']]);
    expect([onHand(store, 'lot-a'), onHand(store, 'lot-b')]).toEqual([4, 5]);
    expect(captureException).toHaveBeenCalledTimes(1);

    store.beforeStockWrite = undefined;
    expect(await administer(store, { lot: 'B1' })).toEqual({ orderId: 'order-1' });

    expect([onHand(store, 'lot-a'), onHand(store, 'lot-b')]).toEqual([5, 4]);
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

    const response = await administer(store);

    expect(response).toEqual({ orderId: 'order-1', stockUpdateFailed: true });
    expect(store.orders.get('order-1')?.status).toBe('completed');
    expect(stockChanges(store)).toEqual([]);
    expect(captureException).toHaveBeenCalledTimes(1);
  });

  it('keeps the cancellation and reports the failure when the dose cannot be put back', async () => {
    const store = makeStore();
    await placeOrder(store);
    await administer(store);
    store.failLedgerReads = true;

    const response = await cancel(store);

    expect(response).toEqual({ retainedCptCodes: [], billingReviewRequired: false, stockUpdateFailed: true });
    expect(store.orders.get('order-1')?.status).toBe('stopped');
    expect(onHand(store, 'lot-a')).toBe(4);
    expect(captureException).toHaveBeenCalledTimes(1);
  });
});

describe('vaccine stock - the CPT codes given with the dose', () => {
  const TDAP_CPT = { code: '90715', display: 'Tdap vaccine' };
  let store: Store;

  beforeEach(async () => {
    vi.mocked(captureException).mockClear();
    store = makeStore();
    await placeOrder(store);
  });

  const addedCptCodes = (): (string | undefined)[] =>
    vi
      .mocked(store.oystehr.fhir.create)
      .mock.calls.flatMap(([resource]) =>
        resource.resourceType === 'Procedure' ? [(resource as Procedure).code?.coding?.[0]?.code] : []
      );

  it('looks the CPT codes of the visit up while the stock is being written', async () => {
    let cptCodesLookedUp = false;
    store.beforeStockWrite = async () => {
      cptCodesLookedUp = vi
        .mocked(store.oystehr.fhir.search)
        .mock.calls.some(([{ resourceType }]) => resourceType === 'Procedure');
    };

    const response = await administer(store, { cptCodes: [TDAP_CPT] });

    expect(cptCodesLookedUp).toBe(true);
    expect(response).toEqual({ orderId: 'order-1' });
    expect(stockChanges(store)).toEqual([['lot-a', -1, 'administered']]);
    expect(addedCptCodes()).toEqual(['90715']);
  });

  it('adds the CPT codes and reports the failure when the stock cannot be read', async () => {
    store.failLedgerReads = true;

    const response = await administer(store, { cptCodes: [TDAP_CPT] });

    expect(response).toEqual({ orderId: 'order-1', stockUpdateFailed: true });
    expect(addedCptCodes()).toEqual(['90715']);
    expect(captureException).toHaveBeenCalledTimes(1);
  });
});

describe('vaccine stock - a dose whose lot was corrected after it was given', () => {
  const CORRECTED = '2027-08-31';
  const OTHER = '2027-09-30';
  const GIVEN = ['lot-a', -1, 'administered'];
  const RETURNED = ['lot-a', 1, 'administration-reversed'];

  const givenThenCorrected = async (otherLotExpiration: string): Promise<Store> => {
    const store = makeStore([
      TDAP,
      makeLot('lot-a', 'A1'),
      makeLot('lot-a-other', 'A1', { expirationDate: OTHER }),
      makeLot('lot-b', 'B1'),
    ]);
    await placeOrder(store);
    await administer(store);
    for (const [lotId, expirationDate] of [
      ['lot-a', CORRECTED],
      ['lot-a-other', otherLotExpiration],
    ]) {
      const lot = store.medications.get(lotId)!;
      store.medications.set(lotId, { ...lot, batch: { ...lot.batch, expirationDate } });
    }
    return store;
  };

  it.each([
    ['no lot has the expiration date on the order any more', OTHER],
    ['another lot with the number has the expiration date on the order', '2027-07-31'],
  ])('keeps the dose on its lot when the order is administered again unchanged and %s', async (_case, expiration) => {
    const store = await givenThenCorrected(expiration);

    await administer(store);

    expect(stockChanges(store)).toEqual([GIVEN]);
    expect([onHand(store, 'lot-a'), onHand(store, 'lot-a-other')]).toEqual([4, 5]);
  });

  it.each([
    ['no lot has the expiration date on the order any more', OTHER],
    ['another lot with the number has the expiration date on the order', '2027-07-31'],
  ])(
    'keeps the dose on its lot when a save of the order overtakes its cancellation and %s',
    async (_case, expiration) => {
      const store = await givenThenCorrected(expiration);
      const given = structuredClone(store.orders.get('order-1')) as MedicationAdministration & { id: string };
      store.beforeStockWrite = () => {
        store.beforeStockWrite = undefined;
        return store.oystehr.fhir.update(given);
      };

      await cancel(store);

      expect(store.orders.get('order-1')?.status).toBe('completed');
      expect(stockChanges(store)).toEqual([GIVEN]);
      expect([onHand(store, 'lot-a'), onHand(store, 'lot-a-other')]).toEqual([4, 5]);
    }
  );

  it.each([
    ['another lot with the same number', { expDate: OTHER }, [GIVEN, RETURNED, ['lot-a-other', -1, 'administered']]],
    ['a lot with another number', { lot: 'B1' }, [GIVEN, RETURNED, ['lot-b', -1, 'administered']]],
    ['an expiration date that no lot with the number has', { expDate: '2029-03-31' }, [GIVEN, RETURNED]],
    ['the corrected expiration date of its own lot', { expDate: CORRECTED }, [GIVEN]],
  ])('follows the order when it is administered again with %s', async (_case, change, expected) => {
    const store = await givenThenCorrected(OTHER);

    await administer(store, change);

    expect(stockChanges(store)).toEqual(expected);
  });
});

describe('vaccine stock - funding-source warnings when a dose goes back', () => {
  const VFC_LOT = makeLot('lot-a', 'A1', { fundingSource: 'vfc', onHand: 1 });
  const LATER_EXPIRATION = '2028-01-31';

  const addLot = (store: Store, lot: Medication): void => {
    store.medications.set(lot.id!, lot);
    store.ledger.push(receivedEntry(lot.id!, parseInventoryLot(lot)!.onHand));
  };

  const receiveInto = (store: Store, lotId: string, fundingSource: VaccineFundingSource, onHand: number): void => {
    const lot = store.medications.get(lotId)!;
    store.ledger.push(receivedEntry(lotId, onHand - parseInventoryLot(lot)!.onHand, `restocked-${lotId}`));
    store.medications.set(lotId, withLotOnHand(withLotDetails(lot, { fundingSource }), onHand));
  };

  const givenFrom = async (lots: Medication[]): Promise<Store> => {
    const store = makeStore([TDAP, ...lots]);
    await placeOrder(store);
    await administer(store);
    return store;
  };

  it('records the funding source of the lot on the dose it takes', async () => {
    const store = await givenFrom([VFC_LOT]);

    expect(administrationEntries(store).map((entry) => [entry.type, entry.fundingSource])).toEqual([
      ['administered', 'vfc'],
    ]);
  });

  it('records the funding source a shipment gave the lot while the dose was being taken, and undoing it warns of nothing', async () => {
    const store = makeStore([TDAP, makeLot('lot-a', 'A1', { fundingSource: 'vfc', onHand: 0 })]);
    await placeOrder(store);
    const transaction = vi.mocked(store.oystehr.fhir.transaction);
    transaction.mockImplementationOnce(transaction.getMockImplementation()!).mockImplementationOnce(async () => {
      receiveInto(store, 'lot-a', 'private', 5);
      throw Object.assign(new Error('412 Precondition Failed'), { code: 412 });
    });

    await administer(store);

    expect(administrationEntries(store).map((entry) => [entry.type, entry.fundingSource])).toEqual([
      ['administered', 'private'],
    ]);
    expect(onHand(store, 'lot-a')).toBe(4);

    const response = await cancel(store);

    expect(response).not.toHaveProperty('fundingSourceWarnings');
    expect(onHand(store, 'lot-a')).toBe(5);
  });

  it('warns when the dose goes back to a lot that a shipment of another funding source has relabelled', async () => {
    const store = await givenFrom([VFC_LOT]);
    receiveInto(store, 'lot-a', 'private', 5);

    const response = await cancel(store);

    expect(response.fundingSourceWarnings).toEqual([
      { type: 'relabelled-lot', lotNumber: 'A1', takenAs: 'vfc', returnedAs: 'private' },
    ]);
    expect(onHand(store, 'lot-a')).toBe(6);
    expect(administrationEntries(store).map((entry) => [entry.type, entry.fundingSource])).toEqual([
      ['administered', 'vfc'],
      ['administration-reversed', undefined],
    ]);
  });

  it('warns when the dose goes back while another lot with the number holds stock of another funding source', async () => {
    const store = await givenFrom([VFC_LOT]);
    addLot(store, makeLot('lot-a-later', 'A1', { expirationDate: LATER_EXPIRATION, onHand: 5 }));

    const response = await cancel(store);

    expect(response.fundingSourceWarnings).toEqual([
      { type: 'mixed-stock', lotNumber: 'A1', returnedTo: 'vfc', heldAs: 'private', heldOnHand: 5 },
    ]);
    expect(onHand(store, 'lot-a')).toBe(1);
  });

  it('gives both warnings when the relabelled lot it goes back to sits beside stock of its old funding source', async () => {
    const store = await givenFrom([VFC_LOT]);
    receiveInto(store, 'lot-a', 'private', 0);
    addLot(store, makeLot('lot-a-later', 'A1', { expirationDate: LATER_EXPIRATION, fundingSource: 'vfc', onHand: 3 }));

    const response = await cancel(store);

    expect(response.fundingSourceWarnings).toEqual([
      { type: 'relabelled-lot', lotNumber: 'A1', takenAs: 'vfc', returnedAs: 'private' },
      { type: 'mixed-stock', lotNumber: 'A1', returnedTo: 'private', heldAs: 'vfc', heldOnHand: 3 },
    ]);
  });

  it('warns about the lot the dose goes back to when it is administered again from another lot', async () => {
    const store = await givenFrom([VFC_LOT, makeLot('lot-b', 'B1')]);
    receiveInto(store, 'lot-a', 'private', 5);

    const response = await administer(store, { lot: 'B1' });

    expect(response.fundingSourceWarnings).toEqual([
      { type: 'relabelled-lot', lotNumber: 'A1', takenAs: 'vfc', returnedAs: 'private' },
    ]);
    expect(stockChanges(store)).toEqual([
      ['lot-a', -1, 'administered'],
      ['lot-a', 1, 'administration-reversed'],
      ['lot-b', -1, 'administered'],
    ]);
  });

  it('does not report a failed stock update when the dose went back and only the funding-source check failed', async () => {
    const store = await givenFrom([VFC_LOT]);
    store.failLotSearches = true;
    vi.mocked(captureException).mockClear();

    const response = await cancel(store);

    expect(response).toEqual({ retainedCptCodes: [], billingReviewRequired: false });
    expect(onHand(store, 'lot-a')).toBe(1);
    expect(captureException).toHaveBeenCalledTimes(1);
  });

  it('warns once: undoing the dose again writes nothing and warns about nothing', async () => {
    const store = await givenFrom([VFC_LOT]);
    receiveInto(store, 'lot-a', 'private', 5);
    await administer(store, { type: 'administered-not' });

    const response = await administer(store, { type: 'administered-not' });

    expect(response).not.toHaveProperty('fundingSourceWarnings');
    expect(onHand(store, 'lot-a')).toBe(6);
  });

  it('does not warn when the lot and every other lot with the number keep the funding source of the dose', async () => {
    const store = await givenFrom([
      makeLot('lot-a', 'A1'),
      makeLot('lot-a-later', 'A1', { expirationDate: LATER_EXPIRATION }),
    ]);

    const response = await cancel(store);

    expect(response).not.toHaveProperty('fundingSourceWarnings');
    expect(onHand(store, 'lot-a')).toBe(5);
  });

  it('does not warn about another lot with the number that holds no stock', async () => {
    const store = await givenFrom([VFC_LOT]);
    addLot(store, makeLot('lot-a-later', 'A1', { expirationDate: LATER_EXPIRATION, onHand: 0 }));

    const response = await cancel(store);

    expect(response).not.toHaveProperty('fundingSourceWarnings');
  });

  it('does not warn about other stock when the lot the dose goes back to is still at or below zero', async () => {
    const store = await givenFrom([
      makeLot('lot-a', 'A1', { fundingSource: 'vfc', onHand: 0 }),
      makeLot('lot-a-later', 'A1', { expirationDate: LATER_EXPIRATION, onHand: 5 }),
    ]);
    expect(onHand(store, 'lot-a')).toBe(-1);

    const response = await cancel(store);

    expect(response).not.toHaveProperty('fundingSourceWarnings');
    expect(onHand(store, 'lot-a')).toBe(0);
  });

  it('does not warn when a dose is taken from a lot beside stock of another funding source', async () => {
    const store = makeStore([
      TDAP,
      makeLot('lot-a', 'A1', { fundingSource: 'vfc' }),
      makeLot('lot-a-later', 'A1', { expirationDate: LATER_EXPIRATION }),
    ]);
    await placeOrder(store);

    const response = await administer(store);

    expect(response).not.toHaveProperty('fundingSourceWarnings');
    expect(stockChanges(store)).toEqual([['lot-a', -1, 'administered']]);
  });
});
