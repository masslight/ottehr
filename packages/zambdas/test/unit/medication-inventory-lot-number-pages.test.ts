import Oystehr from '@oystehr/sdk';
import { FhirResource, Location, Medication, Observation } from 'fhir/r4b';
import {
  INVENTORY_LOT_DRUG_IDENTIFIER_SYSTEM,
  INVENTORY_LOT_LOCATION_TAG_SYSTEM,
  InventoryLotInput,
  makeInventoryLot,
  makeInventoryStockEntry,
  makeMedicationInventoryExtension,
  withLotOnHand,
} from 'utils/lib/fhir/medication-inventory';
import {
  ReceiveMedicationShipmentResponse,
  VACCINE_DEFAULT_INVENTORY,
} from 'utils/lib/types/api/config/in-house-medications';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { APIErrorCode } from 'utils/lib/types/errors';
import { describe, expect, it, vi } from 'vitest';
import { performEffect as adjustPerformEffect } from '../../src/ehr/configuration/in-house-medications/adjust-medication-inventory/index';
import { performEffect as receivePerformEffect } from '../../src/ehr/configuration/in-house-medications/receive-medication-shipment/index';
import { findInventoryLotsByNumber } from '../../src/shared/medication-inventory';

const SERVER_PAGE_SIZE = 2;
const performer = 'Practitioner/nurse-1';

const catalogVaccine = (id: string, cvx: string, name: string): Medication & { id: string } => ({
  resourceType: 'Medication',
  id,
  meta: { versionId: '1' },
  status: 'active',
  identifier: [
    { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_VACCINE_TYPE_CODE },
    { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: name },
  ],
  code: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: cvx }] },
  extension: [makeMedicationInventoryExtension(VACCINE_DEFAULT_INVENTORY)],
});

const mmr = catalogVaccine('mmr', '03', 'MMR');
const tdap = catalogVaccine('tdap', '115', 'Tdap');

const lotOf = (
  id: string,
  onHand: number,
  overrides: Partial<InventoryLotInput> = {},
  catalog: Medication & { id: string } = mmr
): Medication & { id: string } => {
  const lot = withLotOnHand(
    makeInventoryLot(catalog, {
      locationId: 'loc-a',
      lotNumber: 'Y0112',
      expirationDate: '2027-07-11',
      ndc: '00006-4681-00',
      manufacturer: 'Merck and Co., Inc.',
      mvx: 'MSD',
      fundingSource: 'vfc',
      unit: 'dose',
      ...overrides,
    }),
    onHand
  );
  return { ...lot, id, meta: { ...lot.meta, versionId: '1' } };
};

const received = (lot: Medication & { id: string }, quantity: number): Observation => ({
  ...makeInventoryStockEntry({
    lotReference: `Medication/${lot.id}`,
    locationId: 'loc-a',
    type: 'received',
    quantity,
    unit: 'dose',
    effectiveDateTime: '2026-11-01T10:00:00Z',
  }),
  id: `received-${lot.id}`,
});

const locations: Location[] = [
  { resourceType: 'Location', id: 'loc-a', name: 'Main Street', status: 'active' },
  { resourceType: 'Location', id: 'loc-b', name: 'Oak Avenue', status: 'active' },
];

interface SearchParam {
  name: string;
  value: string | number;
}

interface SearchCall {
  resourceType: string;
  params: SearchParam[];
}

type FakeOystehr = Oystehr & {
  fhir: {
    get: ReturnType<typeof vi.fn>;
    search: ReturnType<typeof vi.fn>;
    transaction: ReturnType<typeof vi.fn>;
  };
};

const valueOf = (params: SearchParam[], name: string): string | undefined =>
  params.find((param) => param.name === name)?.value?.toString();

const fakeFhirServer = ({ lots, ledger = [] }: { lots: Medication[]; ledger?: Observation[] }): FakeOystehr => {
  const matches = ({ resourceType, params }: SearchCall): FhirResource[] => {
    if (resourceType === 'Location') return locations;
    if (resourceType === 'Observation') {
      return ledger.filter((entry) => entry.subject?.reference === valueOf(params, 'subject'));
    }
    const identifier = valueOf(params, 'identifier');
    const tag = valueOf(params, '_tag');
    const lotNumber = valueOf(params, 'lot-number')?.replace(/^\|/, '');
    return lots.filter(
      (lot) =>
        lot.identifier?.some(({ system, value }) => `${system}|${value}` === identifier) &&
        lot.meta?.tag?.some(({ system, code }) => `${system}|${code}` === tag) &&
        lot.batch?.lotNumber === lotNumber
    );
  };
  const search = vi.fn(async ({ resourceType, params = [] }: SearchCall) => {
    const all = matches({ resourceType, params });
    const offset = Number(valueOf(params, '_offset') ?? 0);
    const count = Math.min(Number(valueOf(params, '_count') ?? SERVER_PAGE_SIZE), SERVER_PAGE_SIZE);
    const page = all.slice(offset, offset + count);
    return {
      resourceType: 'Bundle',
      type: 'searchset',
      ...(valueOf(params, '_total') ? { total: all.length } : {}),
      entry: page.map((resource) => ({ resource, search: { mode: 'match' } })),
      unbundle: () => page,
    };
  });
  const byId = new Map<string, Medication>([mmr, tdap, ...lots].map((resource) => [resource.id ?? '', resource]));
  const get = vi.fn(async ({ id }: { id: string }) => byId.get(id));
  const transaction = vi.fn(async ({ requests }: { requests: { resource?: { id?: string } }[] }) => ({
    resourceType: 'Bundle',
    entry: requests.map((request, index) => ({
      resource: { ...request.resource, id: request.resource?.id ?? `created-${index}` },
    })),
  }));
  return { fhir: { get, search, transaction } } as unknown as FakeOystehr;
};

const lotSearches = (oystehr: FakeOystehr): SearchCall[] =>
  oystehr.fhir.search.mock.calls
    .map(([call]) => call as SearchCall)
    .filter((call) => call.resourceType === 'Medication');

const shipment = {
  medicationId: 'mmr',
  locationId: 'loc-a',
  lotNumber: 'Y0112',
  expirationDate: '2027-07-11',
  quantity: 10,
  ndc: '00006-4681-00',
  mvx: 'MSD',
  fundingSource: 'vfc' as const,
};

const writtenLot = (response: ReceiveMedicationShipmentResponse): { id: string; onHand: number } => {
  if ('expirationConflict' in response) throw new Error('expected the shipment to be received, not a question');
  return { id: response.lot.id, onHand: response.lot.onHand };
};

const firstPage = (): (Medication & { id: string })[] => [
  lotOf('lot-1', 3, { expirationDate: '2027-01-01' }),
  lotOf('lot-2', 0, { expirationDate: '2027-02-01' }),
];

describe('findInventoryLotsByNumber over several pages of the FHIR search', () => {
  it('returns the lots of the number from every page, asking every page for the same drug, location and number', async () => {
    const lotsOfTheNumber = ['lot-1', 'lot-2', 'lot-3', 'lot-4', 'lot-5'].map((id, index) =>
      lotOf(id, 1, { expirationDate: `2027-0${index + 1}-01` })
    );
    const oystehr = fakeFhirServer({
      lots: [
        lotOf('elsewhere', 4, { locationId: 'loc-b' }),
        ...lotsOfTheNumber.slice(0, 3),
        lotOf('other-number', 4, { lotNumber: 'Y0999' }),
        ...lotsOfTheNumber.slice(3),
        lotOf('other-drug', 4, {}, tdap),
      ],
    });

    const found = await findInventoryLotsByNumber(oystehr, {
      catalogMedicationId: 'mmr',
      locationId: 'loc-a',
      lotNumber: 'Y0112',
    });

    expect(found.map((lot) => lot.id)).toEqual(['lot-1', 'lot-2', 'lot-3', 'lot-4', 'lot-5']);
    const searches = lotSearches(oystehr);
    expect(searches.map(({ params }) => valueOf(params, '_offset'))).toEqual(['0', '2', '4']);
    for (const { params } of searches) {
      expect(params).toEqual(
        expect.arrayContaining([
          { name: 'identifier', value: `${INVENTORY_LOT_DRUG_IDENTIFIER_SYSTEM}|mmr` },
          { name: '_tag', value: `${INVENTORY_LOT_LOCATION_TAG_SYSTEM}|loc-a` },
          { name: 'lot-number', value: '|Y0112' },
        ])
      );
    }
  });
});

describe('receive-medication-shipment when the lots of its number span several search pages', () => {
  it('refuses a shipment under another funding source than a lot with doses that is only on a later page', async () => {
    const oystehr = fakeFhirServer({
      lots: [
        ...firstPage(),
        lotOf('lot-3', 2, { expirationDate: '2027-03-01' }),
        lotOf('lot-4', 4, { expirationDate: '2027-04-01', fundingSource: 'private' }),
      ],
    });

    await expect(receivePerformEffect(oystehr, shipment, performer)).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message: expect.stringContaining('Lot Y0112 at this location is Private stock with 4 on hand'),
    });
    expect(lotSearches(oystehr).map(({ params }) => valueOf(params, '_offset'))).toEqual(['0', '2']);
    expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
  });

  it.each([
    {
      held: { fundingSource: 'private' as const },
      message: 'Lot Y0112 at this location is Private stock with -2 on hand',
    },
    {
      held: { fundingSource: undefined },
      message: 'Lot Y0112 at this location has -2 on hand with no funding source recorded',
    },
  ])('refuses a shipment beside a lot below zero on a later page: $message', async ({ held, message }) => {
    const oystehr = fakeFhirServer({
      lots: [
        ...firstPage(),
        lotOf('lot-3', 2, { expirationDate: '2027-03-01' }),
        lotOf('lot-4', 0, { expirationDate: '2027-04-01' }),
        lotOf('lot-5', -2, { expirationDate: '2027-05-01', ...held }),
      ],
    });

    await expect(receivePerformEffect(oystehr, shipment, performer)).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message: expect.stringContaining(message),
    });
    expect(lotSearches(oystehr).map(({ params }) => valueOf(params, '_offset'))).toEqual(['0', '2', '4']);
    expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
  });

  it('receives the shipment when the lot under another funding source on a later page has no doses left', async () => {
    const sameDate = lotOf('lot-1', 3);
    const oystehr = fakeFhirServer({
      lots: [
        sameDate,
        lotOf('lot-2', 0, { expirationDate: '2027-02-01' }),
        lotOf('lot-3', 2, { expirationDate: '2027-03-01' }),
        lotOf('lot-4', 0, { expirationDate: '2027-04-01', fundingSource: 'private' }),
      ],
      ledger: [received(sameDate, 3)],
    });

    const result = writtenLot(await receivePerformEffect(oystehr, shipment, performer));

    expect(result).toEqual({ id: 'lot-1', onHand: 13 });
    expect(lotSearches(oystehr).map(({ params }) => valueOf(params, '_offset'))).toEqual(['0', '2']);
  });

  it('adds the shipment to the lot of its number and expiration date when that lot is only on a later page', async () => {
    const sameDate = lotOf('lot-3', 5);
    const oystehr = fakeFhirServer({ lots: [...firstPage(), sameDate], ledger: [received(sameDate, 5)] });

    const result = writtenLot(await receivePerformEffect(oystehr, shipment, performer));

    expect(result).toEqual({ id: 'lot-3', onHand: 15 });
  });

  it('corrects the expiration date of the lot staff confirmed when that lot is only on a later page', async () => {
    const confirmed = lotOf('lot-3', 5);
    const oystehr = fakeFhirServer({ lots: [...firstPage(), confirmed], ledger: [received(confirmed, 5)] });

    const result = writtenLot(
      await receivePerformEffect(
        oystehr,
        { ...shipment, expirationDate: '2027-09-30', expirationConflict: 'correct-existing', lotId: 'lot-3' },
        performer
      )
    );

    expect(result).toEqual({ id: 'lot-3', onHand: 15 });
    const { requests } = oystehr.fhir.transaction.mock.calls[0][0];
    const lotWrite = requests.find((request: { url: string }) => request.url === '/Medication/lot-3');
    expect(lotWrite.resource.batch.expirationDate).toBe('2027-09-30');
  });

  it('refuses to move a lot onto the expiration date of another lot of its number that is only on a later page', async () => {
    const oystehr = fakeFhirServer({ lots: [...firstPage(), lotOf('lot-3', 5)] });

    await expect(
      receivePerformEffect(oystehr, { ...shipment, expirationConflict: 'correct-existing', lotId: 'lot-1' }, performer)
    ).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message: 'Lot Y0112 changed after it was shown. Cancel and receive the shipment again to review it.',
    });
    expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
  });

  it('ignores a lot of the same number at another location, wherever the search pages fall', async () => {
    const sameDate = lotOf('lot-1', 3);
    const oystehr = fakeFhirServer({
      lots: [
        lotOf('lot-2', 1, { expirationDate: '2027-02-01' }),
        lotOf('elsewhere', 6, { locationId: 'loc-b', fundingSource: 'private' }),
        lotOf('lot-3', 1, { expirationDate: '2027-03-01' }),
        sameDate,
      ],
      ledger: [received(sameDate, 3)],
    });

    const result = writtenLot(await receivePerformEffect(oystehr, shipment, performer));

    expect(result).toEqual({ id: 'lot-1', onHand: 13 });
    const searches = lotSearches(oystehr);
    expect(searches.map(({ params }) => valueOf(params, '_offset'))).toEqual(['0', '2']);
    for (const { params } of searches) {
      expect(params).toContainEqual({ name: '_tag', value: `${INVENTORY_LOT_LOCATION_TAG_SYSTEM}|loc-a` });
    }
  });
});

describe('adjust-medication-inventory when the lots of its number span several search pages', () => {
  it('refuses to add stock to a vaccine lot when a lot under another funding source is only on a later page', async () => {
    const oystehr = fakeFhirServer({
      lots: [
        lotOf('lot-1', 0, { expirationDate: '2027-01-01' }),
        lotOf('lot-2', 1, { expirationDate: '2027-02-01' }),
        lotOf('lot-3', 1, { expirationDate: '2027-03-01' }),
        lotOf('lot-4', 4, { expirationDate: '2027-04-01', fundingSource: 'private' }),
      ],
    });

    await expect(
      adjustPerformEffect(oystehr, { action: 'adjust', lotId: 'lot-1', direction: 'add', quantity: 3 }, performer)
    ).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message: expect.stringContaining('Lot Y0112 at this location is Private stock with 4 on hand'),
    });
    expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
  });

  it.each([
    {
      held: { fundingSource: 'private' as const },
      message:
        'Lot Y0112 at this location is Private stock with -2 on hand, so VFC stock cannot be added to it. Adjust that lot to zero first.',
    },
    {
      held: { fundingSource: undefined },
      message:
        'Lot Y0112 at this location has -2 on hand with no funding source recorded, so VFC stock cannot be added to it. Adjust that stock to zero first.',
    },
  ])(
    'refuses to add stock beside a lot below zero on a later page, past an empty one: $message',
    async ({ held, message }) => {
      const oystehr = fakeFhirServer({
        lots: [
          lotOf('lot-1', 0, { expirationDate: '2027-01-01' }),
          lotOf('lot-2', 1, { expirationDate: '2027-02-01' }),
          lotOf('lot-3', 1, { expirationDate: '2027-03-01' }),
          lotOf('lot-4', 0, { expirationDate: '2027-04-01', fundingSource: 'private' }),
          lotOf('lot-5', -2, { expirationDate: '2027-05-01', ...held }),
        ],
      });

      await expect(
        adjustPerformEffect(oystehr, { action: 'adjust', lotId: 'lot-1', direction: 'add', quantity: 3 }, performer)
      ).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT, message });
      expect(lotSearches(oystehr).map(({ params }) => valueOf(params, '_offset'))).toEqual(['0', '2', '4']);
      expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
    }
  );
});
