import Oystehr from '@oystehr/sdk';
import { Location, Medication, Observation } from 'fhir/r4b';
import {
  INVENTORY_ENTRY_TYPE_SYSTEM,
  INVENTORY_LOT_IDENTIFIER_SYSTEM,
  InventoryLotInput,
  makeInventoryLot,
  makeInventoryStockEntry,
  makeMedicationInventoryExtension,
  parseInventoryLot,
  parseInventoryStockEntry,
  withLotDetails,
  withLotOnHand,
} from 'utils/lib/fhir/medication-inventory';
import { CODE_SYSTEM_NDC } from 'utils/lib/helpers/rcm/constants';
import {
  AdjustMedicationInventoryInput,
  InHouseMedicationInventory,
  ReceiveMedicationShipmentInputSchema,
  ReceiveMedicationShipmentResponse,
  VACCINE_DEFAULT_INVENTORY,
} from 'utils/lib/types/api/config/in-house-medications';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_MEDICATION_TYPE_CODE,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
  MVX_CODE_SYSTEM_URL,
} from 'utils/lib/types/api/medication-administration.constants';
import { VaccineFundingSource } from 'utils/lib/types/data/immunization/vaccine-funding-source';
import { APIErrorCode } from 'utils/lib/types/errors';
import { describe, expect, it, vi } from 'vitest';
import { performEffect as adjustPerformEffect } from '../../src/ehr/configuration/in-house-medications/adjust-medication-inventory/index';
import { performEffect as getInventoryPerformEffect } from '../../src/ehr/configuration/in-house-medications/get-medication-inventory/index';
import { performEffect as listPerformEffect } from '../../src/ehr/configuration/in-house-medications/list-medication-inventory/index';
import { performEffect as receivePerformEffect } from '../../src/ehr/configuration/in-house-medications/receive-medication-shipment/index';

vi.mock('utils/lib/fhir/getAllFhirSearchPages', () => ({
  getAllFhirSearchPages: vi.fn(async (params: any, oystehr: any) => oystehr.fhir.search(params).unbundle()),
}));

const today = '2026-11-20';
const performer = 'Practitioner/nurse-1';

const vaccine: Medication & { id: string } = {
  resourceType: 'Medication',
  id: 'mmr',
  meta: { versionId: '1' },
  status: 'active',
  identifier: [
    { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_VACCINE_TYPE_CODE },
    { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: 'MMR' },
  ],
  code: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: '03', display: 'measles, mumps and rubella virus vaccine' }] },
  extension: [makeMedicationInventoryExtension(VACCINE_DEFAULT_INVENTORY)],
};

const medicationInventory: InHouseMedicationInventory = {
  countedAs: 'vial',
  eachContains: { amount: 4, unit: 'mg' },
  use: 'single-use',
  reorderLevels: [],
};
const medication: Medication & { id: string } = {
  resourceType: 'Medication',
  id: 'ondansetron',
  meta: { versionId: '1' },
  status: 'active',
  identifier: [
    { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_MEDICATION_TYPE_CODE },
    { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: 'Ondansetron 4 MG/2ML' },
  ],
  extension: [makeMedicationInventoryExtension(medicationInventory)],
};

const retiredConfigVaccine: Medication & { id: string } = {
  resourceType: 'Medication',
  id: 'old',
  identifier: [
    { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_VACCINE_TYPE_CODE },
    { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: 'MMR (M-M-R II)' },
  ],
  extension: [makeMedicationInventoryExtension(VACCINE_DEFAULT_INVENTORY)],
};

const vfcLotInput: InventoryLotInput = {
  locationId: 'loc-a',
  lotNumber: 'Y0112',
  expirationDate: '2027-07-11',
  ndc: '00006-4681-00',
  manufacturer: 'Merck and Co., Inc.',
  mvx: 'MSD',
  fundingSource: 'vfc',
  unit: 'dose',
};

const vaccineLot = (
  id: string,
  onHand: number,
  overrides: Partial<InventoryLotInput> = {}
): Medication & { id: string } => {
  const lot = withLotOnHand(makeInventoryLot(vaccine, { ...vfcLotInput, ...overrides }), onHand);
  return { ...lot, id, meta: { ...lot.meta, versionId: '3' } };
};

const medicationLot: Medication & { id: string } = {
  ...withLotOnHand(
    makeInventoryLot(medication, {
      locationId: 'loc-a',
      lotNumber: 'A123',
      expirationDate: '2027-03-31',
      ndc: '72572-0160-25',
      unit: 'vial',
    }),
    6
  ),
  id: 'med-lot',
};

const received = (lotId: string, quantity: number, unit = 'dose'): Observation => ({
  ...makeInventoryStockEntry({
    lotReference: `Medication/${lotId}`,
    locationId: 'loc-a',
    type: 'received',
    quantity,
    unit,
    effectiveDateTime: '2026-11-01T10:00:00Z',
  }),
  id: `received-${lotId}`,
});

describe('a lot and its funding source', () => {
  it('keeps the funding source in the lot extension, with the vaccine CVX code, the box NDC and the MVX code as codings', () => {
    const lot = makeInventoryLot(vaccine, vfcLotInput);
    expect(lot.code?.coding).toEqual([
      { system: CVX_CODE_SYSTEM_URL, code: '03', display: 'measles, mumps and rubella virus vaccine' },
      { system: CODE_SYSTEM_NDC, code: '00006-4681-00' },
      { system: MVX_CODE_SYSTEM_URL, code: 'MSD' },
    ]);
    expect(lot.manufacturer).toEqual({ display: 'Merck and Co., Inc.' });
    expect(lot.extension?.[0].extension).toContainEqual({ url: 'funding-source', valueCode: 'vfc' });
    expect(parseInventoryLot({ ...lot, id: 'lot-1' })).toMatchObject({
      catalogMedicationId: 'mmr',
      lotNumber: 'Y0112',
      manufacturer: 'Merck and Co., Inc.',
      mvx: 'MSD',
      fundingSource: 'vfc',
      unit: 'dose',
      onHand: 0,
    });
  });

  it.each(['vfc', 'private', 'state'] as const)('reads %s back', (fundingSource) => {
    const lot = { ...makeInventoryLot(vaccine, { ...vfcLotInput, fundingSource }), id: 'lot-1' };
    expect(parseInventoryLot(lot)?.fundingSource).toBe(fundingSource);
  });

  it('a medication lot has no MVX code, in FHIR or when read back', () => {
    expect(parseInventoryLot(medicationLot)).not.toHaveProperty('mvx');
    expect(JSON.stringify(medicationLot)).not.toContain(MVX_CODE_SYSTEM_URL);
  });

  it('a medication lot has no funding source, in FHIR or when read back', () => {
    const parsed = parseInventoryLot(medicationLot);
    expect(parsed).toBeDefined();
    expect(parsed).not.toHaveProperty('fundingSource');
    expect(JSON.stringify(medicationLot)).not.toContain('funding-source');
  });

  it('reads a funding source it does not know as none', () => {
    const lot = vaccineLot('lot-1', 5);
    const unknown: Medication = {
      ...lot,
      extension: lot.extension?.map((root) => ({
        ...root,
        extension: root.extension?.map((detail) =>
          detail.url === 'funding-source' ? { url: 'funding-source', valueCode: 'grant' } : detail
        ),
      })),
    };
    expect(parseInventoryLot(unknown)).not.toHaveProperty('fundingSource');
  });

  it('keeps the funding source when on hand changes, as a count or an adjustment does', () => {
    const lot = vaccineLot('lot-1', 8);
    expect(parseInventoryLot(withLotOnHand(lot, 3))).toMatchObject({ fundingSource: 'vfc', onHand: 3 });
    expect(parseInventoryLot(withLotOnHand(lot, 0))).toMatchObject({ fundingSource: 'vfc', status: 'inactive' });
  });

  it('withLotDetails replaces the funding source when given one and keeps it otherwise', () => {
    const lot = vaccineLot('lot-1', 8);
    expect(parseInventoryLot(withLotDetails(lot, { fundingSource: 'private' }))).toMatchObject({
      fundingSource: 'private',
      onHand: 8,
    });
    expect(parseInventoryLot(withLotDetails(lot, { vendor: 'McKesson' }))).toMatchObject({
      fundingSource: 'vfc',
      vendor: 'McKesson',
    });
  });
});

describe('a stock entry and the funding source of its lot', () => {
  const administered = (fundingSource?: VaccineFundingSource): Observation => ({
    ...makeInventoryStockEntry({
      lotReference: 'Medication/lot-1',
      locationId: 'loc-a',
      type: 'administered',
      quantity: -1,
      unit: 'dose',
      effectiveDateTime: '2026-11-01T10:00:00Z',
      medicationAdministrationId: 'order-1',
      fundingSource,
    }),
    id: 'entry-1',
  });

  it.each(['vfc', 'private', 'state'] as const)('keeps %s in the entry details and reads it back', (fundingSource) => {
    const entry = administered(fundingSource);
    expect(entry.extension?.[0].extension).toContainEqual({ url: 'funding-source', valueCode: fundingSource });
    expect(parseInventoryStockEntry(entry)?.fundingSource).toBe(fundingSource);
  });

  it('an entry without a funding source has none, in FHIR or when read back', () => {
    const entry = administered();
    expect(parseInventoryStockEntry(entry)).not.toHaveProperty('fundingSource');
    expect(JSON.stringify(entry)).not.toContain('funding-source');
  });

  it('reads a funding source it does not know as none', () => {
    const entry = administered('vfc');
    const unknown: Observation = {
      ...entry,
      extension: entry.extension?.map((root) => ({
        ...root,
        extension: root.extension?.map((detail) =>
          detail.url === 'funding-source' ? { url: 'funding-source', valueCode: 'grant' } : detail
        ),
      })),
    };
    expect(parseInventoryStockEntry(unknown)).not.toHaveProperty('fundingSource');
  });
});

type MockOystehr = Oystehr & {
  fhir: { get: ReturnType<typeof vi.fn>; search: ReturnType<typeof vi.fn>; transaction: ReturnType<typeof vi.fn> };
};

const activeLocations: Location[] = [{ resourceType: 'Location', id: 'loc-a', name: 'Main Street' }];

const makeMockOystehr = ({
  catalog = [] as Medication[],
  lots = [] as Medication[],
  ledger = [] as Observation[],
} = {}): MockOystehr => {
  const transaction = vi.fn().mockImplementation(({ requests }: { requests: { resource: any }[] }) => ({
    resourceType: 'Bundle',
    entry: requests.map((request, index) => ({
      resource: { ...request.resource, id: request.resource.id ?? `created-${index}` },
    })),
  }));
  const search = vi.fn().mockImplementation(({ resourceType, params }: { resourceType: string; params: any[] }) => ({
    unbundle: () => {
      if (resourceType === 'Location') return activeLocations;
      if (resourceType !== 'Medication') return ledger;
      const isLotSearch = params.some(
        (param) => param.name === 'identifier' && String(param.value).startsWith(INVENTORY_LOT_IDENTIFIER_SYSTEM)
      );
      const tag = params.find((param) => param.name === '_tag')?.value;
      const lotsTagged = tag
        ? lots.filter((lot) => lot.meta?.tag?.some(({ system, code }) => `${system}|${code}` === tag))
        : lots;
      return isLotSearch ? lotsTagged : catalog;
    },
  }));
  return { fhir: { get: vi.fn(), search, transaction } } as unknown as MockOystehr;
};

const receiveBody = {
  medicationId: 'mmr',
  locationId: 'loc-a',
  lotNumber: 'Y0112',
  expirationDate: '2027-07-11',
  quantity: 10,
  ndc: '00006-4681-00',
  mvx: 'MSD',
  fundingSource: 'vfc' as const,
};

describe('receive-medication-shipment for a vaccine', () => {
  const written = (
    result: ReceiveMedicationShipmentResponse
  ): Exclude<ReceiveMedicationShipmentResponse, { expirationConflict: unknown }> => {
    if ('expirationConflict' in result) throw new Error('expected a write, got an expiration conflict');
    return result;
  };

  it('accepts the three funding sources in the request and nothing else', () => {
    const body = {
      ...receiveBody,
      medicationId: '6f1c2a4e-1111-4b2a-9c3d-000000000001',
      locationId: '6f1c2a4e-2222-4b2a-9c3d-000000000002',
    };
    for (const fundingSource of ['vfc', 'private', 'state']) {
      expect(ReceiveMedicationShipmentInputSchema.safeParse({ ...body, fundingSource }).success).toBe(true);
    }
    expect(ReceiveMedicationShipmentInputSchema.safeParse({ ...body, fundingSource: 'grant' }).success).toBe(false);
    expect(ReceiveMedicationShipmentInputSchema.safeParse({ ...body, fundingSource: undefined }).success).toBe(true);
  });

  it('creates the lot with its funding source, counted in doses, and writes a received entry', async () => {
    const oystehr = makeMockOystehr();
    oystehr.fhir.get.mockResolvedValue(vaccine);

    const result = written(await receivePerformEffect(oystehr, receiveBody, performer));

    const { requests } = oystehr.fhir.transaction.mock.calls[0][0];
    expect(requests.map((r: any) => r.method)).toEqual(['POST', 'POST', 'PUT']);
    expect(result.lot).toMatchObject({
      catalogMedicationId: 'mmr',
      locationId: 'loc-a',
      lotNumber: 'Y0112',
      expirationDate: '2027-07-11',
      ndc: '00006-4681-00',
      manufacturer: 'Merck and Co., Inc.',
      mvx: 'MSD',
      fundingSource: 'vfc',
      onHand: 10,
      unit: 'dose',
      status: 'active',
    });
    expect(result.entry).toMatchObject({ type: 'received', quantity: 10, unit: 'dose', performerReference: performer });
  });

  it('refuses a vaccine lot without a funding source before reading or writing any stock', async () => {
    const oystehr = makeMockOystehr();
    oystehr.fhir.get.mockResolvedValue(vaccine);

    await expect(
      receivePerformEffect(oystehr, { ...receiveBody, fundingSource: undefined }, performer)
    ).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT, message: expect.stringContaining('funding source') });
    expect(oystehr.fhir.search).not.toHaveBeenCalled();
    expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
  });

  it('refuses a vaccine lot without a manufacturer from the list before reading or writing any stock', async () => {
    const oystehr = makeMockOystehr();
    oystehr.fhir.get.mockResolvedValue(vaccine);

    await expect(
      receivePerformEffect(oystehr, { ...receiveBody, mvx: undefined, manufacturer: 'Merck' }, performer)
    ).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message: 'A vaccine lot needs its manufacturer, picked from the manufacturers list.',
    });
    await expect(receivePerformEffect(oystehr, { ...receiveBody, mvx: 'ZZZ' }, performer)).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message: 'MVX ZZZ is not in the manufacturers list.',
    });
    expect(oystehr.fhir.search).not.toHaveBeenCalled();
    expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
  });

  it("names a vaccine lot's manufacturer as the list does, whatever name the request carries", async () => {
    const oystehr = makeMockOystehr();
    oystehr.fhir.get.mockResolvedValue(vaccine);

    const result = written(
      await receivePerformEffect(oystehr, { ...receiveBody, mvx: 'PMC', manufacturer: 'Merck' }, performer)
    );

    expect(result.lot).toMatchObject({ manufacturer: 'Sanofi Pasteur', mvx: 'PMC' });
  });

  it('saves a medication lot manufacturer as typed, with no MVX code even when the request carries one', async () => {
    const oystehr = makeMockOystehr();
    oystehr.fhir.get.mockResolvedValue(medication);

    const result = written(
      await receivePerformEffect(
        oystehr,
        { ...receiveBody, medicationId: 'ondansetron', manufacturer: 'Fresenius Kabi' },
        performer
      )
    );

    expect(result.lot).toMatchObject({ manufacturer: 'Fresenius Kabi' });
    expect(result.lot).not.toHaveProperty('mvx');
  });

  it('gives a medication lot no funding source, even when the request carries one', async () => {
    const oystehr = makeMockOystehr();
    oystehr.fhir.get.mockResolvedValue(medication);

    const result = written(
      await receivePerformEffect(oystehr, { ...receiveBody, medicationId: 'ondansetron' }, performer)
    );

    expect(result.lot).not.toHaveProperty('fundingSource');
    expect(result.lot).toMatchObject({ catalogMedicationId: 'ondansetron', unit: 'vial', onHand: 10 });
    expect(JSON.stringify(oystehr.fhir.transaction.mock.calls[0][0].requests[0].resource)).not.toContain(
      'funding-source'
    );
  });

  it('receives a medication without a funding source, as before', async () => {
    const oystehr = makeMockOystehr();
    oystehr.fhir.get.mockResolvedValue(medication);

    const result = written(
      await receivePerformEffect(
        oystehr,
        { ...receiveBody, medicationId: 'ondansetron', fundingSource: undefined },
        performer
      )
    );

    expect(result.lot).toMatchObject({ onHand: 10, unit: 'vial' });
  });

  it('does not receive stock for a retired config vaccine', async () => {
    const oystehr = makeMockOystehr();
    oystehr.fhir.get.mockResolvedValue(retiredConfigVaccine);

    await expect(receivePerformEffect(oystehr, receiveBody, performer)).rejects.toMatchObject({
      code: APIErrorCode.FHIR_RESOURCE_NOT_FOUND,
    });
    expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
  });

  it('says a vaccine, not a medication, is not set up when its inventory was switched off', async () => {
    const oystehr = makeMockOystehr();
    oystehr.fhir.get.mockResolvedValue({ ...vaccine, extension: undefined });

    await expect(receivePerformEffect(oystehr, receiveBody, performer)).rejects.toMatchObject({
      message: 'This vaccine is not set up for inventory. Save its inventory setup first.',
    });
  });

  describe('into a lot that already exists', () => {
    it('adds to the lot when the funding source is the same', async () => {
      const oystehr = makeMockOystehr({ lots: [vaccineLot('lot-1', 8)], ledger: [received('lot-1', 8)] });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      const result = written(await receivePerformEffect(oystehr, receiveBody, performer));

      const { requests } = oystehr.fhir.transaction.mock.calls[0][0];
      expect(requests.map((r: any) => r.method)).toEqual(['POST', 'PUT', 'PUT']);
      expect(result.lot).toMatchObject({ id: 'lot-1', fundingSource: 'vfc', onHand: 18 });
    });

    it('refuses another funding source while the lot has doses on hand, and writes nothing', async () => {
      const oystehr = makeMockOystehr({ lots: [vaccineLot('lot-1', 8)], ledger: [received('lot-1', 8)] });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      await expect(
        receivePerformEffect(oystehr, { ...receiveBody, fundingSource: 'private' }, performer)
      ).rejects.toMatchObject({
        code: APIErrorCode.INVALID_INPUT,
        message:
          'Lot Y0112 at this location is VFC stock with 8 on hand, so it cannot be received as Private. Receive it as VFC, or adjust the lot to zero first to change its funding source.',
      });
      expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
    });

    it.each([
      { request: 'with the same expiration date', change: {} },
      {
        request: 'with another expiration date, before staff say what it is',
        change: { expirationDate: '2028-01-01' },
      },
      {
        request: 'as a second lot with another expiration date',
        change: { expirationDate: '2028-01-01', expirationConflict: 'separate-lot' as const },
      },
      {
        request: "correcting the lot's expiration date",
        change: { expirationDate: '2028-01-01', expirationConflict: 'correct-existing' as const, lotId: 'lot-1' },
      },
    ])(
      'refuses a shipment $request while a lot with no funding source recorded has doses on hand, and writes nothing',
      async ({ change }) => {
        const oystehr = makeMockOystehr({
          lots: [vaccineLot('lot-1', 8, { fundingSource: undefined })],
          ledger: [received('lot-1', 8)],
        });
        oystehr.fhir.get.mockResolvedValue(vaccine);

        await expect(receivePerformEffect(oystehr, { ...receiveBody, ...change }, performer)).rejects.toMatchObject({
          code: APIErrorCode.INVALID_INPUT,
          message:
            'Lot Y0112 at this location has 8 on hand with no funding source recorded, so it cannot be received as VFC. Adjust the lot to zero first to set its funding source.',
        });
        expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
      }
    );

    it('an empty lot takes the funding source of the shipment received into it', async () => {
      const oystehr = makeMockOystehr({ lots: [vaccineLot('lot-1', 0)], ledger: [] });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      const result = written(
        await receivePerformEffect(oystehr, { ...receiveBody, fundingSource: 'private' }, performer)
      );

      expect(result.lot).toMatchObject({ id: 'lot-1', fundingSource: 'private', onHand: 10 });
    });

    it('an empty lot with no funding source recorded takes the funding source of the shipment received into it', async () => {
      const oystehr = makeMockOystehr({ lots: [vaccineLot('lot-1', 0, { fundingSource: undefined })], ledger: [] });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      const result = written(await receivePerformEffect(oystehr, receiveBody, performer));

      expect(result.lot).toMatchObject({ id: 'lot-1', fundingSource: 'vfc', onHand: 10 });
    });

    it('checks the funding source only against lots of the same number at the location receiving the shipment', async () => {
      const oystehr = makeMockOystehr({
        lots: [
          vaccineLot('lot-a', 8),
          vaccineLot('lot-b1', 5, { locationId: 'loc-b', fundingSource: 'private' }),
          vaccineLot('lot-b2', 3, { locationId: 'loc-b', expirationDate: '2028-01-01', fundingSource: undefined }),
        ],
        ledger: [received('lot-a', 8)],
      });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      const result = written(await receivePerformEffect(oystehr, receiveBody, performer));
      expect(result.lot).toMatchObject({ id: 'lot-a', locationId: 'loc-a', fundingSource: 'vfc', onHand: 18 });

      await expect(
        receivePerformEffect(oystehr, { ...receiveBody, fundingSource: 'private' }, performer)
      ).rejects.toMatchObject({
        code: APIErrorCode.INVALID_INPUT,
        message:
          'Lot Y0112 at this location is VFC stock with 8 on hand, so it cannot be received as Private. Receive it as VFC, or adjust the lot to zero first to change its funding source.',
      });
      expect(oystehr.fhir.transaction).toHaveBeenCalledTimes(1);
    });

    it('correcting the expiration of a lot does not change the funding source of its doses either', async () => {
      const oystehr = makeMockOystehr({ lots: [vaccineLot('lot-1', 8)], ledger: [received('lot-1', 8)] });
      oystehr.fhir.get.mockResolvedValue(vaccine);
      const body = {
        ...receiveBody,
        expirationDate: '2028-01-01',
        expirationConflict: 'correct-existing' as const,
        lotId: 'lot-1',
      };

      await expect(receivePerformEffect(oystehr, { ...body, fundingSource: 'state' }, performer)).rejects.toMatchObject(
        {
          code: APIErrorCode.INVALID_INPUT,
          message: expect.stringContaining('is VFC stock'),
        }
      );
      expect(oystehr.fhir.transaction).not.toHaveBeenCalled();

      const result = written(await receivePerformEffect(oystehr, body, performer));
      expect(result.lot).toMatchObject({ id: 'lot-1', expirationDate: '2028-01-01', fundingSource: 'vfc', onHand: 18 });
    });

    it('a second lot of the same number under another date cannot be another stock while the first has doses', async () => {
      const oystehr = makeMockOystehr({ lots: [vaccineLot('lot-1', 8)], ledger: [received('lot-1', 8)] });
      oystehr.fhir.get.mockResolvedValue(vaccine);
      const body = { ...receiveBody, expirationDate: '2028-01-01', fundingSource: 'private' as const };

      for (const expirationConflict of [undefined, 'separate-lot' as const]) {
        await expect(receivePerformEffect(oystehr, { ...body, expirationConflict }, performer)).rejects.toMatchObject({
          code: APIErrorCode.INVALID_INPUT,
          message:
            'Lot Y0112 at this location is VFC stock with 8 on hand, so it cannot be received as Private. Receive it as VFC, or adjust the lot to zero first to change its funding source.',
        });
      }
      expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
    });

    it('a second lot of the same number under another date is the same stock as the first', async () => {
      const oystehr = makeMockOystehr({ lots: [vaccineLot('lot-1', 8)], ledger: [received('lot-1', 8)] });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      const result = written(
        await receivePerformEffect(
          oystehr,
          { ...receiveBody, expirationDate: '2028-01-01', expirationConflict: 'separate-lot' },
          performer
        )
      );

      expect(oystehr.fhir.transaction.mock.calls[0][0].requests.map((r: any) => r.method)).toEqual([
        'POST',
        'POST',
        'PUT',
      ]);
      expect(result.lot).toMatchObject({ lotNumber: 'Y0112', expirationDate: '2028-01-01', fundingSource: 'vfc' });
    });

    it('a second lot of the same number can be another stock once the first has no doses left', async () => {
      const oystehr = makeMockOystehr({ lots: [vaccineLot('lot-1', 0)], ledger: [] });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      const result = written(
        await receivePerformEffect(
          oystehr,
          {
            ...receiveBody,
            expirationDate: '2028-01-01',
            expirationConflict: 'separate-lot',
            fundingSource: 'private',
          },
          performer
        )
      );

      expect(result.lot).toMatchObject({ lotNumber: 'Y0112', expirationDate: '2028-01-01', fundingSource: 'private' });
    });
  });

  describe('the manufacturer of the lot a shipment goes into', () => {
    const merck = { mvx: 'MSD', name: 'Merck and Co., Inc.' };
    const sanofi = { mvx: 'PMC', name: 'Sanofi Pasteur' };
    const pfizer = { mvx: 'PFR', name: 'Pfizer, Inc' };
    const madeBy = ({ mvx, name }: { mvx: string; name: string }): Partial<InventoryLotInput> => ({
      mvx,
      manufacturer: name,
    });

    const lotWritten = (oystehr: MockOystehr, lotId: string, call = 0): Medication =>
      oystehr.fhir.transaction.mock.calls[call][0].requests.find((r: any) => r.url === `/Medication/${lotId}`)
        ?.resource;
    const mvxCodes = (lot: Medication): (string | undefined)[] =>
      (lot.code?.coding ?? []).filter((coding) => coding.system === MVX_CODE_SYSTEM_URL).map((coding) => coding.code);

    it('receives a shipment from another manufacturer into the lot, keeps the manufacturer the lot has, and says so', async () => {
      const oystehr = makeMockOystehr({ lots: [vaccineLot('lot-1', 8)], ledger: [received('lot-1', 8)] });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      const result = written(await receivePerformEffect(oystehr, { ...receiveBody, mvx: sanofi.mvx }, performer));

      expect(result.lot).toMatchObject({ id: 'lot-1', onHand: 18, manufacturer: merck.name, mvx: merck.mvx });
      expect(result.entry).toMatchObject({ type: 'received', quantity: 10 });
      expect(result.manufacturerMismatch).toEqual({ lotManufacturer: merck, shipmentManufacturer: sanofi });
      expect(lotWritten(oystehr, 'lot-1').manufacturer).toEqual({ display: merck.name });
      expect(mvxCodes(lotWritten(oystehr, 'lot-1'))).toEqual([merck.mvx]);
    });

    it('says nothing about the manufacturer when the shipment is from the one the lot has, and leaves it as it was', async () => {
      const lot = vaccineLot('lot-1', 8);
      const oystehr = makeMockOystehr({ lots: [lot], ledger: [received('lot-1', 8)] });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      const result = written(await receivePerformEffect(oystehr, receiveBody, performer));

      expect(result).not.toHaveProperty('manufacturerMismatch');
      expect(result.lot).toMatchObject({ onHand: 18 });
      expect(lotWritten(oystehr, 'lot-1').manufacturer).toEqual(lot.manufacturer);
      expect(lotWritten(oystehr, 'lot-1').code).toEqual(lot.code);
    });

    it('leaves a lot with no manufacturer recorded without one, and without a warning', async () => {
      const oystehr = makeMockOystehr({
        lots: [vaccineLot('lot-1', 8, { manufacturer: undefined, mvx: undefined })],
        ledger: [received('lot-1', 8)],
      });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      const result = written(await receivePerformEffect(oystehr, { ...receiveBody, mvx: sanofi.mvx }, performer));

      expect(result).not.toHaveProperty('manufacturerMismatch');
      expect(result.lot).toMatchObject({ onHand: 18 });
      expect(result.lot.manufacturer).toBeUndefined();
      expect(result.lot).not.toHaveProperty('mvx');
      expect(lotWritten(oystehr, 'lot-1').manufacturer).toBeUndefined();
      expect(mvxCodes(lotWritten(oystehr, 'lot-1'))).toEqual([]);
    });

    it('leaves a lot that has a manufacturer name but no MVX code as it is, without guessing a code or warning', async () => {
      const oystehr = makeMockOystehr({
        lots: [vaccineLot('lot-1', 8, { manufacturer: 'Merck', mvx: undefined })],
        ledger: [received('lot-1', 8)],
      });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      const result = written(await receivePerformEffect(oystehr, { ...receiveBody, mvx: sanofi.mvx }, performer));

      expect(result).not.toHaveProperty('manufacturerMismatch');
      expect(result.lot).toMatchObject({ onHand: 18, manufacturer: 'Merck' });
      expect(result.lot).not.toHaveProperty('mvx');
      expect(mvxCodes(lotWritten(oystehr, 'lot-1'))).toEqual([]);
    });

    it('creates a new lot under another expiration date with the manufacturer of the shipment, whatever the lot of the same number has, without a warning', async () => {
      const oystehr = makeMockOystehr({
        lots: [vaccineLot('lot-1', 8, madeBy(sanofi))],
        ledger: [received('lot-1', 8)],
      });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      const result = written(
        await receivePerformEffect(
          oystehr,
          { ...receiveBody, expirationDate: '2028-01-01', expirationConflict: 'separate-lot' },
          performer
        )
      );

      expect(result).not.toHaveProperty('manufacturerMismatch');
      expect(result.lot).toMatchObject({ expirationDate: '2028-01-01', manufacturer: merck.name, mvx: merck.mvx });
      expect(lotWritten(oystehr, 'lot-1')).toBeUndefined();
    });

    it('compares the manufacturer only with the lot of the same expiration date, not with another lot of its number', async () => {
      const oystehr = makeMockOystehr({
        lots: [vaccineLot('lot-1', 8), vaccineLot('lot-2', 5, { ...madeBy(sanofi), expirationDate: '2028-01-01' })],
        ledger: [received('lot-1', 8)],
      });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      const result = written(await receivePerformEffect(oystehr, receiveBody, performer));

      expect(result).not.toHaveProperty('manufacturerMismatch');
      expect(result.lot).toMatchObject({ id: 'lot-1', manufacturer: merck.name, mvx: merck.mvx });
      expect(lotWritten(oystehr, 'lot-2')).toBeUndefined();
    });

    it('keeps the manufacturer of the lot whose expiration date staff correct when the shipment is from another one, and says so', async () => {
      const lot = vaccineLot('lot-1', 8, madeBy(sanofi));
      const oystehr = makeMockOystehr({ lots: [lot], ledger: [received('lot-1', 8)] });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      const result = written(
        await receivePerformEffect(
          oystehr,
          { ...receiveBody, expirationDate: '2028-01-01', expirationConflict: 'correct-existing', lotId: 'lot-1' },
          performer
        )
      );

      expect(result.manufacturerMismatch).toEqual({ lotManufacturer: sanofi, shipmentManufacturer: merck });
      expect(result.lot).toMatchObject({
        id: 'lot-1',
        expirationDate: '2028-01-01',
        onHand: 18,
        manufacturer: sanofi.name,
        mvx: sanofi.mvx,
      });
      expect(result.entry).toMatchObject({ type: 'received', quantity: 10 });
      expect(lotWritten(oystehr, 'lot-1').batch?.expirationDate).toBe('2028-01-01');
      expect(lotWritten(oystehr, 'lot-1').manufacturer).toEqual(lot.manufacturer);
      expect(lotWritten(oystehr, 'lot-1').code).toEqual(lot.code);
    });

    it('does not give a lot with no manufacturer recorded the one the shipment is from when staff correct its expiration date', async () => {
      const oystehr = makeMockOystehr({
        lots: [vaccineLot('lot-1', 8, { manufacturer: undefined, mvx: undefined })],
        ledger: [received('lot-1', 8)],
      });
      oystehr.fhir.get.mockResolvedValue(vaccine);

      const result = written(
        await receivePerformEffect(
          oystehr,
          { ...receiveBody, expirationDate: '2028-01-01', expirationConflict: 'correct-existing', lotId: 'lot-1' },
          performer
        )
      );

      expect(result).not.toHaveProperty('manufacturerMismatch');
      expect(result.lot).toMatchObject({ id: 'lot-1', expirationDate: '2028-01-01', onHand: 18 });
      expect(result.lot.manufacturer).toBeUndefined();
      expect(result.lot).not.toHaveProperty('mvx');
      expect(result.entry).toMatchObject({ type: 'received', quantity: 10 });
      expect(lotWritten(oystehr, 'lot-1').manufacturer).toBeUndefined();
      expect(mvxCodes(lotWritten(oystehr, 'lot-1'))).toEqual([]);
    });

    it('after a version conflict, decides on the manufacturer of the lot created meanwhile, and keeps it', async () => {
      const lots: Medication[] = [];
      const ledger: Observation[] = [];
      const oystehr = makeMockOystehr({ lots, ledger });
      oystehr.fhir.get.mockResolvedValue(vaccine);
      oystehr.fhir.transaction.mockImplementationOnce(async () => {
        lots.push(vaccineLot('lot-1', 4, madeBy(pfizer)));
        ledger.push(received('lot-1', 4));
        throw Object.assign(new Error('412 Precondition Failed'), { code: 412 });
      });

      const result = written(await receivePerformEffect(oystehr, receiveBody, performer));

      expect(oystehr.fhir.transaction).toHaveBeenCalledTimes(2);
      expect(result.lot).toMatchObject({ id: 'lot-1', onHand: 14 });
      expect(lotWritten(oystehr, 'lot-1', 1).manufacturer).toEqual({ display: pfizer.name });
      expect(mvxCodes(lotWritten(oystehr, 'lot-1', 1))).toEqual([pfizer.mvx]);
      expect(result.manufacturerMismatch).toEqual({ lotManufacturer: pfizer, shipmentManufacturer: merck });
    });

    it('leaves the manufacturer of a medication lot as it was, whatever the shipment carries', async () => {
      const lot = { ...medicationLot, meta: { ...medicationLot.meta, versionId: '2' } };
      const oystehr = makeMockOystehr({ lots: [lot], ledger: [received('med-lot', 6, 'vial')] });
      oystehr.fhir.get.mockResolvedValue(medication);

      const result = written(
        await receivePerformEffect(
          oystehr,
          {
            ...receiveBody,
            medicationId: 'ondansetron',
            lotNumber: 'A123',
            expirationDate: '2027-03-31',
            manufacturer: 'Fresenius Kabi',
            mvx: sanofi.mvx,
          },
          performer
        )
      );

      expect(result).not.toHaveProperty('manufacturerMismatch');
      expect(result.lot).toMatchObject({ id: 'med-lot', onHand: 16 });
      expect(result.lot.manufacturer).toBeUndefined();
      expect(lotWritten(oystehr, 'med-lot').manufacturer).toBeUndefined();
      expect(mvxCodes(lotWritten(oystehr, 'med-lot'))).toEqual([]);
    });
  });
});

describe('list-medication-inventory with vaccines', () => {
  const privateLot = vaccineLot('lot-2', 10, {
    lotNumber: 'Y0200',
    expirationDate: '2028-01-11',
    fundingSource: 'private',
  });
  const oystehrWithStock = (): MockOystehr =>
    makeMockOystehr({
      catalog: [medication, vaccine, retiredConfigVaccine],
      lots: [vaccineLot('lot-1', 8), privateLot, medicationLot],
    });

  it('lists vaccines beside medications, each marked with its type, and never a retired config vaccine', async () => {
    const oystehr = oystehrWithStock();

    const { drugs } = await listPerformEffect(oystehr, { view: 'location', locationId: 'loc-a', today });

    expect(drugs.map((drug) => [drug.name, drug.type, drug.countedAs, drug.onHand])).toEqual([
      ['MMR', 'vaccine', 'dose', 18],
      ['Ondansetron 4 MG/2ML', 'medication', 'vial', 6],
    ]);
    const catalogSearch = oystehr.fhir.search.mock.calls
      .map(([call]) => call)
      .find(
        (call) =>
          call.resourceType === 'Medication' &&
          !call.params.some((param: any) => String(param.value).startsWith(INVENTORY_LOT_IDENTIFIER_SYSTEM))
      );
    expect(catalogSearch.params).toEqual([
      { name: 'identifier', value: `${INVENTORY_MEDICATION_TYPE_CODE},${INVENTORY_VACCINE_TYPE_CODE}` },
    ]);
  });

  it('gives each vaccine lot its funding source at a location, and a medication lot none', async () => {
    const { drugs } = await listPerformEffect(oystehrWithStock(), { view: 'location', locationId: 'loc-a', today });

    expect(drugs[0].lots.map((lot) => [lot.lotNumber, lot.fundingSource, lot.onHand, lot.unit])).toEqual([
      ['Y0112', 'vfc', 8, 'dose'],
      ['Y0200', 'private', 10, 'dose'],
    ]);
    expect(drugs[1].lots).toHaveLength(1);
    expect(drugs[1].lots[0]).not.toHaveProperty('fundingSource');
  });

  it('shows a vaccine per location in the all-locations view, without lots', async () => {
    const { drugs } = await listPerformEffect(oystehrWithStock(), { view: 'all-locations', today });

    expect(drugs[0]).toMatchObject({ name: 'MMR', type: 'vaccine', onHand: 18, lots: [] });
    expect(drugs[0].locations).toEqual([
      { locationId: 'loc-a', locationName: 'Main Street', onHand: 18, earliestExpiration: '2027-07-11', markers: [] },
    ]);
  });

  it('leaves out a vaccine whose inventory was switched off', async () => {
    const oystehr = makeMockOystehr({ catalog: [{ ...vaccine, extension: undefined }, medication], lots: [] });

    const { drugs } = await listPerformEffect(oystehr, { view: 'location', locationId: 'loc-a', today });

    expect(drugs.map((drug) => drug.name)).toEqual(['Ondansetron 4 MG/2ML']);
  });
});

describe('adjust-medication-inventory on a vaccine lot', () => {
  it('counts the lot in doses and leaves its funding source as it was', async () => {
    const oystehr = makeMockOystehr({ ledger: [received('lot-1', 8)] });
    oystehr.fhir.get.mockResolvedValue(vaccineLot('lot-1', 8));

    const result = await adjustPerformEffect(oystehr, { action: 'count', lotId: 'lot-1', counted: 7 }, performer);

    const { requests } = oystehr.fhir.transaction.mock.calls[0][0];
    expect(requests.map((r: any) => r.method)).toEqual(['POST', 'PUT']);
    expect(parseInventoryLot(requests[1].resource)).toMatchObject({ fundingSource: 'vfc', onHand: 7, unit: 'dose' });
    expect(result.lot).toMatchObject({ id: 'lot-1', fundingSource: 'vfc', onHand: 7 });
    expect(result.entry).toMatchObject({ type: 'count', quantity: -1, unit: 'dose' });
  });

  it('adjusts the lot to zero and keeps the funding source on the empty lot', async () => {
    const oystehr = makeMockOystehr({ ledger: [received('lot-1', 8)] });
    oystehr.fhir.get.mockResolvedValue(vaccineLot('lot-1', 8));

    const result = await adjustPerformEffect(
      oystehr,
      { action: 'adjust', lotId: 'lot-1', direction: 'remove', quantity: 8, reason: 'expired' },
      performer
    );

    expect(result.lot).toMatchObject({ fundingSource: 'vfc', onHand: 0, status: 'inactive' });
  });

  const oystehrWithLots = (
    lots: Medication[],
    ledger: Observation[] = [],
    catalog: Medication = vaccine
  ): MockOystehr => {
    const oystehr = makeMockOystehr({ lots, ledger });
    oystehr.fhir.get.mockImplementation(async ({ id }: { id: string }) =>
      id === catalog.id ? catalog : lots.find((lot) => lot.id === id)
    );
    return oystehr;
  };
  const catalogGuard = { method: 'PUT', url: '/Medication/mmr', resource: vaccine, ifMatch: 'W/"1"' };
  const addThree: AdjustMedicationInventoryInput = { action: 'adjust', lotId: 'lot-1', direction: 'add', quantity: 3 };
  const countThree: AdjustMedicationInventoryInput = { action: 'count', lotId: 'lot-1', counted: 3 };
  const privateLot = (onHand: number): Medication =>
    vaccineLot('lot-2', onHand, { expirationDate: '2028-01-01', fundingSource: 'private' });

  it.each([
    ['an Adjust Add', addThree],
    ['a Count above on hand', countThree],
  ])(
    'refuses %s while another lot of its number holds stock of another funding source, and writes nothing',
    async (_label, request) => {
      const oystehr = oystehrWithLots([vaccineLot('lot-1', 0), privateLot(5)]);

      await expect(adjustPerformEffect(oystehr, request, performer)).rejects.toMatchObject({
        code: APIErrorCode.INVALID_INPUT,
        message:
          'Lot Y0112 at this location is Private stock with 5 on hand, so VFC stock cannot be added to it. Add the stock to the Private lot, or adjust that lot to zero first.',
      });
      expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
    }
  );

  it.each<[string, AdjustMedicationInventoryInput, number]>([
    ['removes stock', { action: 'adjust', lotId: 'lot-1', direction: 'remove', quantity: 2, reason: 'expired' }, -2],
    ['counts less than on hand', { action: 'count', lotId: 'lot-1', counted: 6 }, -2],
    ['counts what is on hand', { action: 'count', lotId: 'lot-1', counted: 8 }, 0],
  ])(
    '%s beside another funding source without checking the lot number or taking the catalog guard',
    async (_label, request, quantity) => {
      const oystehr = oystehrWithLots([vaccineLot('lot-1', 8), privateLot(5)], [received('lot-1', 8)]);

      const result = await adjustPerformEffect(oystehr, request, performer);

      expect(oystehr.fhir.transaction.mock.calls[0][0].requests.map((r: any) => r.method)).toEqual(['POST', 'PUT']);
      expect(result.entry).toMatchObject({ quantity });
      expect(oystehr.fhir.get).not.toHaveBeenCalledWith({ resourceType: 'Medication', id: 'mmr' });
      expect(oystehr.fhir.search).not.toHaveBeenCalledWith(expect.objectContaining({ resourceType: 'Medication' }));
    }
  );

  describe('a lot that is below zero beside another funding source', () => {
    const administered: Observation = {
      ...makeInventoryStockEntry({
        lotReference: 'Medication/lot-1',
        locationId: 'loc-a',
        type: 'administered',
        quantity: -3,
        unit: 'dose',
        effectiveDateTime: '2026-11-02T10:00:00Z',
      }),
      id: 'administered-lot-1',
    };
    const belowZero = (): MockOystehr =>
      oystehrWithLots([vaccineLot('lot-1', -2), privateLot(5)], [received('lot-1', 1), administered]);

    it('can be counted back up to zero', async () => {
      const oystehr = belowZero();

      const result = await adjustPerformEffect(oystehr, { action: 'count', lotId: 'lot-1', counted: 0 }, performer);

      expect(oystehr.fhir.transaction.mock.calls[0][0].requests.map((r: any) => r.method)).toEqual(['POST', 'PUT']);
      expect(result.lot).toMatchObject({ onHand: 0, fundingSource: 'vfc' });
    });

    it('cannot be counted above zero, and is not told to add the stock to the other lot, which would be refused too', async () => {
      const oystehr = belowZero();

      await expect(
        adjustPerformEffect(oystehr, { action: 'count', lotId: 'lot-1', counted: 1 }, performer)
      ).rejects.toMatchObject({
        code: APIErrorCode.INVALID_INPUT,
        message:
          'Lot Y0112 at this location is Private stock with 5 on hand, so VFC stock cannot be added to it. Adjust that lot to zero first.',
      });
      expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['is empty under another funding source', privateLot(0)],
    ['holds stock of the same funding source', vaccineLot('lot-2', 5, { expirationDate: '2028-01-01' })],
  ])('adds stock while the other lot of its number %s, guarded by the catalog drug', async (_label, other) => {
    for (const request of [addThree, countThree]) {
      const oystehr = oystehrWithLots([vaccineLot('lot-1', 0), other]);

      const result = await adjustPerformEffect(oystehr, request, performer);

      const { requests } = oystehr.fhir.transaction.mock.calls[0][0];
      expect(requests.map((r: any) => r.method)).toEqual(['POST', 'PUT', 'PUT']);
      expect(requests[2]).toEqual(catalogGuard);
      expect(result.lot).toMatchObject({ id: 'lot-1', fundingSource: 'vfc', onHand: 3 });
    }
  });

  it('refuses stock beside a lot of its number that holds doses with no funding source recorded', async () => {
    const noFundingSource = vaccineLot('lot-2', 4, { expirationDate: '2028-01-01', fundingSource: undefined });
    const oystehr = oystehrWithLots([vaccineLot('lot-1', 0), noFundingSource]);

    await expect(adjustPerformEffect(oystehr, addThree, performer)).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message:
        'Lot Y0112 at this location has 4 on hand with no funding source recorded, so VFC stock cannot be added to it. Adjust that stock to zero first.',
    });
    expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
  });

  it('adds no stock to a lot with no funding source recorded, and still lets it be adjusted to zero', async () => {
    const noFundingSource = vaccineLot('lot-1', 4, { fundingSource: undefined });
    const message =
      'Lot Y0112 at this location has no funding source recorded, so stock cannot be added to it. Adjust it to zero if it holds stock, then receive the doses as a shipment to record their funding source.';

    for (const request of [addThree, { ...countThree, counted: 5 }]) {
      const oystehr = oystehrWithLots([noFundingSource], [received('lot-1', 4)]);
      await expect(adjustPerformEffect(oystehr, request, performer)).rejects.toMatchObject({
        code: APIErrorCode.INVALID_INPUT,
        message,
      });
      expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
    }

    const oystehr = oystehrWithLots([noFundingSource], [received('lot-1', 4)]);
    const result = await adjustPerformEffect(oystehr, { action: 'count', lotId: 'lot-1', counted: 0 }, performer);
    expect(result.lot).toMatchObject({ onHand: 0 });
    expect(result.lot).not.toHaveProperty('fundingSource');
  });

  it('re-reads the catalog drug and the lots of its number after a version conflict, and refuses once another funding source holds stock', async () => {
    const lots = [vaccineLot('lot-1', 0), privateLot(0)];
    const oystehr = oystehrWithLots(lots);
    oystehr.fhir.transaction.mockImplementationOnce(async () => {
      lots[1] = privateLot(6);
      throw Object.assign(new Error('412 Precondition Failed'), { code: 412 });
    });

    await expect(adjustPerformEffect(oystehr, addThree, performer)).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message: expect.stringContaining('is Private stock with 6 on hand'),
    });
    expect(oystehr.fhir.transaction).toHaveBeenCalledTimes(1);
    expect(oystehr.fhir.transaction.mock.calls[0][0].requests[2]).toEqual(catalogGuard);
    const catalogReads = oystehr.fhir.get.mock.calls.filter(([query]) => query.id === 'mmr');
    expect(catalogReads).toHaveLength(2);
  });
});

describe('adjust-medication-inventory on a medication lot', () => {
  it('adds stock as before, without a lot-number check or a catalog guard', async () => {
    const sameNumber = {
      ...medicationLot,
      id: 'med-lot-2',
      batch: { lotNumber: 'A123', expirationDate: '2028-01-01' },
    };
    const oystehr = makeMockOystehr({ lots: [medicationLot, sameNumber], ledger: [received('med-lot', 6, 'vial')] });
    oystehr.fhir.get.mockImplementation(async ({ id }: { id: string }) =>
      id === medication.id ? medication : medicationLot
    );

    const result = await adjustPerformEffect(
      oystehr,
      { action: 'adjust', lotId: 'med-lot', direction: 'add', quantity: 3 },
      performer
    );

    expect(oystehr.fhir.transaction.mock.calls[0][0].requests.map((r: any) => r.method)).toEqual(['POST', 'PUT']);
    expect(oystehr.fhir.search).not.toHaveBeenCalledWith(expect.objectContaining({ resourceType: 'Medication' }));
    expect(result.lot).toMatchObject({ id: 'med-lot', onHand: 9 });
  });
});

describe('get-medication-inventory for a vaccine', () => {
  it('returns the manufacturer of the last lot received by name and MVX code, so the next shipment starts on it', async () => {
    const lot = vaccineLot('lot-1', 8);
    const search = vi.fn().mockImplementation(({ resourceType }: { resourceType: string }) =>
      resourceType === 'Medication'
        ? {
            resourceType: 'Bundle',
            total: 1,
            entry: [{ resource: { resourceType: 'Medication', id: 'lot-1' }, search: { mode: 'match' } }],
            unbundle: () => [{ resourceType: 'Medication', id: 'lot-1' }],
          }
        : { unbundle: () => [received('lot-1', 8), lot] }
    );
    const oystehr = { fhir: { search } } as unknown as Oystehr;

    const response = await getInventoryPerformEffect(oystehr, { medicationId: 'mmr' });

    expect(response.lastReceivedLot).toMatchObject({
      id: 'lot-1',
      lotNumber: 'Y0112',
      ndc: '00006-4681-00',
      manufacturer: 'Merck and Co., Inc.',
      mvx: 'MSD',
    });
    expect(response.lastReceivedLot).not.toHaveProperty('fundingSource');
  });

  it('returns the manufacturer of the lot received most recently when its lots came from different manufacturers', async () => {
    const lots = [
      vaccineLot('lot-1', 8),
      vaccineLot('lot-2', 5, { lotNumber: 'U7001', manufacturer: 'Sanofi Pasteur', mvx: 'PMC' }),
    ];
    const search = vi.fn().mockImplementation(({ resourceType }: { resourceType: string }) =>
      resourceType === 'Medication'
        ? {
            resourceType: 'Bundle',
            total: lots.length,
            entry: lots.map(({ id }) => ({ resource: { resourceType: 'Medication', id }, search: { mode: 'match' } })),
            unbundle: () => lots.map(({ id }) => ({ resourceType: 'Medication', id })),
          }
        : { unbundle: () => [received('lot-2', 5), lots[1]] }
    );
    const oystehr = { fhir: { search } } as unknown as Oystehr;

    const response = await getInventoryPerformEffect(oystehr, { medicationId: 'mmr' });

    expect(response.lastReceivedLot).toMatchObject({ id: 'lot-2', manufacturer: 'Sanofi Pasteur', mvx: 'PMC' });
    const receiptSearch = search.mock.calls.find(([query]) => query.resourceType === 'Observation')?.[0];
    expect(receiptSearch.params).toEqual(
      expect.arrayContaining([
        { name: 'subject', value: 'Medication/lot-1,Medication/lot-2' },
        { name: 'code', value: `${INVENTORY_ENTRY_TYPE_SYSTEM}|received` },
        { name: '_sort', value: '-date' },
        { name: '_count', value: '1' },
      ])
    );
  });
});
