import Oystehr from '@oystehr/sdk';
import { randomUUID } from 'crypto';
import { Location, Medication, Observation } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { M2MClientMockType } from 'utils/lib/auth/user-me.helper';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import {
  INVENTORY_LOT_DRUG_IDENTIFIER_SYSTEM,
  INVENTORY_LOT_LOCATION_TAG_SYSTEM,
  makeInventoryLot,
  makeMedicationInventoryExtension,
  parseInventoryLot,
  parseInventoryStockEntry,
} from 'utils/lib/fhir/medication-inventory';
import {
  InventoryLot,
  InventoryStockEntry,
  InventoryStockWriteResponse,
  ReceiveManufacturerMismatch,
  ReceiveMedicationShipmentInput,
  VACCINE_DEFAULT_INVENTORY,
} from 'utils/lib/types/api/config/in-house-medications';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { VaccineFundingSource } from 'utils/lib/types/data/immunization/vaccine-funding-source';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { performEffect as receiveInProcess } from '../../src/ehr/configuration/in-house-medications/receive-medication-shipment/index';
import { addProcessIdMetaTagToResource, setupIntegrationTest } from '../helpers/integration-test-seed-data-setup';

describe('receive-medication-shipment integration — concurrent receipts into one lot number', () => {
  let oystehr: Oystehr;
  let oystehrZambdas: Oystehr;
  let cleanup: () => Promise<void>;
  let processId: string;
  let callerProfile: string;
  let location: Location & { id: string };
  let vaccine: Medication & { id: string };
  const expirationDate = DateTime.now().plus({ years: 1 }).toISODate();
  const laterExpirationDate = DateTime.now().plus({ years: 2 }).toISODate();

  beforeAll(async () => {
    const setup = await setupIntegrationTest('receive-medication-shipment.test.ts', M2MClientMockType.provider);
    oystehr = setup.oystehr;
    oystehrZambdas = setup.oystehrTestUserM2M;
    cleanup = setup.cleanup;
    processId = setup.processId;
    callerProfile = setup.testUserM2MProfile;

    location = (await oystehr.fhir.create<Location>(
      addProcessIdMetaTagToResource(
        { resourceType: 'Location', status: 'active', name: `IT Inventory Clinic ${randomUUID().slice(0, 8)}` },
        processId
      ) as Location
    )) as Location & { id: string };
    vaccine = (await oystehr.fhir.create<Medication>(
      addProcessIdMetaTagToResource(
        {
          resourceType: 'Medication',
          status: 'active',
          identifier: [
            { system: MEDICATION_TYPE_SYSTEM, value: INVENTORY_VACCINE_TYPE_CODE },
            { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: `IT Vaccine ${randomUUID().slice(0, 8)}` },
          ],
          code: { coding: [{ system: CVX_CODE_SYSTEM_URL, code: `IT-${randomUUID().slice(0, 8)}` }] },
          extension: [makeMedicationInventoryExtension(VACCINE_DEFAULT_INVENTORY)],
        },
        processId
      ) as Medication
    )) as Medication & { id: string };
  }, 60_000);

  afterAll(async () => {
    const failures: string[] = [];
    const attempt = async (step: string, run: () => Promise<unknown>): Promise<void> => {
      try {
        await run();
      } catch (error) {
        failures.push(`${step}: ${error}`);
      }
    };
    if (vaccine?.id) {
      const lotsOfVaccine = (): Promise<Medication[]> =>
        getAllFhirSearchPages<Medication>(
          {
            resourceType: 'Medication',
            params: [{ name: 'identifier', value: `${INVENTORY_LOT_DRUG_IDENTIFIER_SYSTEM}|${vaccine.id}` }],
          },
          oystehr
        );
      const entriesOfLot = (lotId: string): Promise<Observation[]> =>
        getAllFhirSearchPages<Observation>(
          { resourceType: 'Observation', params: [{ name: 'subject', value: `Medication/${lotId}` }] },
          oystehr
        );
      const lotIds: string[] = [];
      await attempt(`find the lots of Medication/${vaccine.id}`, async () => {
        lotIds.push(...(await lotsOfVaccine()).map((lot) => lot.id!));
      });
      for (const lotId of lotIds) {
        let entries: Observation[] = [];
        await attempt(`find the stock entries of lot Medication/${lotId}`, async () => {
          entries = await entriesOfLot(lotId);
        });
        for (const entry of entries) {
          await attempt(`delete stock entry Observation/${entry.id}`, () =>
            oystehr.fhir.delete({ resourceType: 'Observation', id: entry.id! })
          );
        }
        await attempt(`delete lot Medication/${lotId}`, () =>
          oystehr.fhir.delete({ resourceType: 'Medication', id: lotId })
        );
      }
      await attempt(`delete Medication/${vaccine.id}`, () =>
        oystehr.fhir.delete({ resourceType: 'Medication', id: vaccine.id })
      );
      await attempt(`check that no lot or stock entry of Medication/${vaccine.id} remains`, async () => {
        const left = [
          ...(await lotsOfVaccine()).map((lot) => `lot Medication/${lot.id}`),
          ...(await Promise.all(lotIds.map(entriesOfLot))).flat().map((entry) => `stock entry Observation/${entry.id}`),
        ];
        if (left.length) throw new Error(`still has ${left.join(', ')}`);
      });
    }
    if (location?.id) {
      await attempt(`delete Location/${location.id}`, () =>
        oystehr.fhir.delete({ resourceType: 'Location', id: location.id })
      );
    }
    await cleanup();
    if (failures.length) throw new Error(`Cleanup failed:\n${failures.join('\n')}`);
  }, 120_000);

  const newLotNumber = (): string => `IT-${randomUUID().slice(0, 8)}`;

  const shipment = (
    lotNumber: string,
    overrides: Partial<ReceiveMedicationShipmentInput> = {}
  ): ReceiveMedicationShipmentInput => ({
    medicationId: vaccine.id,
    locationId: location.id,
    lotNumber,
    expirationDate,
    quantity: 10,
    ndc: '00006-4681-00',
    mvx: 'MSD',
    fundingSource: 'vfc',
    ...overrides,
  });

  type Received = InventoryStockWriteResponse & { manufacturerMismatch?: ReceiveManufacturerMismatch };

  const receive = async (input: ReceiveMedicationShipmentInput): Promise<Received> =>
    (await oystehrZambdas.zambda.execute({ id: 'receive-medication-shipment', ...input })).output as Received;

  const makeEmptyLot = async (
    lotNumber: string,
    lotExpirationDate: string,
    fundingSource?: VaccineFundingSource
  ): Promise<string> => {
    const lot = await oystehr.fhir.create<Medication>(
      addProcessIdMetaTagToResource(
        makeInventoryLot(vaccine, {
          locationId: location.id,
          lotNumber,
          expirationDate: lotExpirationDate,
          ndc: '00006-4681-00',
          manufacturer: 'Merck and Co., Inc.',
          mvx: 'MSD',
          fundingSource,
          unit: VACCINE_DEFAULT_INVENTORY.countedAs,
        }),
        processId
      ) as Medication
    );
    return lot.id!;
  };

  const storedLots = async (lotNumber: string): Promise<InventoryLot[]> =>
    (
      await getAllFhirSearchPages<Medication>(
        {
          resourceType: 'Medication',
          params: [
            { name: 'identifier', value: `${INVENTORY_LOT_DRUG_IDENTIFIER_SYSTEM}|${vaccine.id}` },
            { name: '_tag', value: `${INVENTORY_LOT_LOCATION_TAG_SYSTEM}|${location.id}` },
          ],
        },
        oystehr
      )
    )
      .flatMap((lot) => parseInventoryLot(lot) ?? [])
      .filter((lot) => lot.lotNumber === lotNumber);

  const storedEntries = async (lots: InventoryLot[]): Promise<InventoryStockEntry[]> =>
    (
      await Promise.all(
        lots.map((lot) =>
          getAllFhirSearchPages<Observation>(
            { resourceType: 'Observation', params: [{ name: 'subject', value: `Medication/${lot.id}` }] },
            oystehr
          )
        )
      )
    )
      .flat()
      .flatMap((entry) => parseInventoryStockEntry(entry) ?? []);

  const sortedQuantities = (entries: InventoryStockEntry[]): number[] =>
    entries.map((entry) => entry.quantity).sort((a, b) => a - b);

  const fulfilledOf = <T>(results: PromiseSettledResult<T>[]): T[] =>
    results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  const rejectedOf = <T>(results: PromiseSettledResult<T>[]): unknown[] =>
    results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));

  const losesFundingCheck = expect.objectContaining({ message: expect.stringContaining('cannot be received as') });

  const beforeTransaction = (run: () => Promise<void>): ReturnType<typeof vi.spyOn> => {
    const transaction = oystehr.fhir.transaction.bind(oystehr.fhir);
    return vi
      .spyOn(oystehr.fhir, 'transaction')
      .mockImplementationOnce(async (...args: Parameters<typeof transaction>) => {
        await run();
        return transaction(...args);
      });
  };

  it('two receipts of the same funding source into an empty lot both land in it, and on hand is their sum', async () => {
    const lotNumber = newLotNumber();
    const lotId = await makeEmptyLot(lotNumber, expirationDate, 'state');

    const results = await Promise.allSettled([
      receive(shipment(lotNumber, { quantity: 4 })),
      receive(shipment(lotNumber, { quantity: 6 })),
    ]);

    expect(rejectedOf(results)).toEqual([]);
    expect(fulfilledOf(results).map((response) => response.lot.id)).toEqual([lotId, lotId]);
    const lots = await storedLots(lotNumber);
    expect(lots).toEqual([expect.objectContaining({ id: lotId, fundingSource: 'vfc', onHand: 10, status: 'active' })]);
    const entries = await storedEntries(lots);
    expect(entries.every((entry) => entry.type === 'received' && entry.lotId === lotId)).toBe(true);
    expect(sortedQuantities(entries)).toEqual([4, 6]);
  });

  it('a VFC and a Private receipt racing into one empty lot: one is refused, and the lot holds only the other', async () => {
    const lotNumber = newLotNumber();
    const lotId = await makeEmptyLot(lotNumber, expirationDate, 'state');

    const results = await Promise.allSettled([
      receive(shipment(lotNumber, { fundingSource: 'vfc', quantity: 4 })),
      receive(shipment(lotNumber, { fundingSource: 'private', quantity: 6 })),
    ]);

    const [accepted, ...otherAccepted] = fulfilledOf(results);
    expect(otherAccepted).toEqual([]);
    expect(rejectedOf(results)).toEqual([losesFundingCheck]);
    const lots = await storedLots(lotNumber);
    expect(lots).toEqual([
      expect.objectContaining({
        id: lotId,
        fundingSource: accepted.lot.fundingSource,
        onHand: accepted.entry.quantity,
      }),
    ]);
    const entries = await storedEntries(lots);
    expect(entries).toEqual([expect.objectContaining({ id: accepted.entry.id, type: 'received' })]);
  });

  it('two first receipts of a new lot number create one lot that holds both', async () => {
    const lotNumber = newLotNumber();

    const results = await Promise.allSettled([
      receive(shipment(lotNumber, { quantity: 4 })),
      receive(shipment(lotNumber, { quantity: 6 })),
    ]);

    expect(rejectedOf(results)).toEqual([]);
    const lots = await storedLots(lotNumber);
    expect(lots).toEqual([expect.objectContaining({ fundingSource: 'vfc', onHand: 10, expirationDate })]);
    expect(fulfilledOf(results).map((response) => response.lot.id)).toEqual([lots[0].id, lots[0].id]);
    expect(sortedQuantities(await storedEntries(lots))).toEqual([4, 6]);
  });

  it('two first receipts of a new lot number with different funding sources create one lot and refuse the other', async () => {
    const lotNumber = newLotNumber();

    const results = await Promise.allSettled([
      receive(shipment(lotNumber, { fundingSource: 'vfc', quantity: 4 })),
      receive(shipment(lotNumber, { fundingSource: 'private', quantity: 6 })),
    ]);

    const [accepted, ...otherAccepted] = fulfilledOf(results);
    expect(otherAccepted).toEqual([]);
    expect(rejectedOf(results)).toEqual([losesFundingCheck]);
    const lots = await storedLots(lotNumber);
    expect(lots).toEqual([
      expect.objectContaining({
        id: accepted.lot.id,
        fundingSource: accepted.lot.fundingSource,
        onHand: accepted.entry.quantity,
      }),
    ]);
    expect(await storedEntries(lots)).toEqual([expect.objectContaining({ id: accepted.entry.id })]);
  });

  it('receipts racing into two expiration dates of one lot number cannot leave it holding two funding sources', async () => {
    const lotNumber = newLotNumber();
    const earlierLotId = await makeEmptyLot(lotNumber, expirationDate);
    const laterLotId = await makeEmptyLot(lotNumber, laterExpirationDate);

    const results = await Promise.allSettled([
      receive(shipment(lotNumber, { fundingSource: 'vfc', quantity: 4 })),
      receive(shipment(lotNumber, { fundingSource: 'private', quantity: 6, expirationDate: laterExpirationDate })),
    ]);

    const [accepted, ...otherAccepted] = fulfilledOf(results);
    expect(otherAccepted).toEqual([]);
    expect(rejectedOf(results)).toEqual([losesFundingCheck]);
    const lots = await storedLots(lotNumber);
    expect(lots.map((lot) => lot.id).sort()).toEqual([earlierLotId, laterLotId].sort());
    const holding = lots.filter((lot) => lot.onHand > 0);
    expect(holding).toEqual([
      expect.objectContaining({
        id: accepted.lot.id,
        fundingSource: accepted.lot.fundingSource,
        onHand: accepted.entry.quantity,
      }),
    ]);
    expect(await storedEntries(lots)).toEqual([
      expect.objectContaining({ id: accepted.entry.id, lotId: accepted.lot.id }),
    ]);
  });

  it('a receipt whose write loses a version conflict re-reads the lot number and is refused when its funding source no longer fits', async () => {
    const lotNumber = newLotNumber();
    const lotId = await makeEmptyLot(lotNumber, expirationDate, 'state');
    let competing: InventoryStockWriteResponse | undefined;
    const transaction = beforeTransaction(async () => {
      competing = await receive(shipment(lotNumber, { fundingSource: 'vfc', quantity: 4 }));
    });

    try {
      await expect(
        receiveInProcess(oystehr, shipment(lotNumber, { fundingSource: 'private', quantity: 6 }), callerProfile)
      ).rejects.toMatchObject({
        message: `Lot ${lotNumber} at this location is VFC stock with 4 on hand, so it cannot be received as Private. Receive it as VFC, or adjust the lot to zero first to change its funding source.`,
      });
      expect(transaction).toHaveBeenCalledTimes(1);
    } finally {
      transaction.mockRestore();
    }

    expect(competing?.lot).toMatchObject({ id: lotId, fundingSource: 'vfc', onHand: 4 });
    const lots = await storedLots(lotNumber);
    expect(lots).toEqual([expect.objectContaining({ id: lotId, fundingSource: 'vfc', onHand: 4 })]);
    expect(await storedEntries(lots)).toEqual([expect.objectContaining({ id: competing?.entry.id, quantity: 4 })]);
  });

  it('a first receipt whose write loses a version conflict re-reads the lot number and adds to the lot created meanwhile', async () => {
    const lotNumber = newLotNumber();
    let competing: InventoryStockWriteResponse | undefined;
    const transaction = beforeTransaction(async () => {
      competing = await receive(shipment(lotNumber, { quantity: 4 }));
    });

    let written: Awaited<ReturnType<typeof receiveInProcess>>;
    try {
      written = await receiveInProcess(oystehr, shipment(lotNumber, { quantity: 6 }), callerProfile);
      expect(transaction).toHaveBeenCalledTimes(2);
    } finally {
      transaction.mockRestore();
    }

    expect(written).toMatchObject({ lot: { id: competing?.lot.id, onHand: 10, fundingSource: 'vfc' } });
    const lots = await storedLots(lotNumber);
    expect(lots).toEqual([expect.objectContaining({ id: competing?.lot.id, onHand: 10 })]);
    expect(sortedQuantities(await storedEntries(lots))).toEqual([4, 6]);
  });

  it('a shipment from another manufacturer is received into the lot, which keeps its manufacturer, and the response says so', async () => {
    const lotNumber = newLotNumber();
    const lotId = await makeEmptyLot(lotNumber, expirationDate, 'vfc');

    const response = await receive(shipment(lotNumber, { mvx: 'PMC', quantity: 6 }));

    expect(response.manufacturerMismatch).toEqual({
      lotManufacturer: { mvx: 'MSD', name: 'Merck and Co., Inc.' },
      shipmentManufacturer: { mvx: 'PMC', name: 'Sanofi Pasteur' },
    });
    const lots = await storedLots(lotNumber);
    expect(lots).toEqual([
      expect.objectContaining({ id: lotId, manufacturer: 'Merck and Co., Inc.', mvx: 'MSD', onHand: 6 }),
    ]);
    expect(await storedEntries(lots)).toEqual([
      expect.objectContaining({ id: response.entry.id, type: 'received', quantity: 6 }),
    ]);
  });

  it('correcting the expiration date of a lot keeps its manufacturer when the shipment is from another one, and the response says so', async () => {
    const lotNumber = newLotNumber();
    const lotId = await makeEmptyLot(lotNumber, expirationDate, 'vfc');

    const response = await receive(
      shipment(lotNumber, {
        expirationDate: laterExpirationDate,
        expirationConflict: 'correct-existing',
        lotId,
        mvx: 'PMC',
        quantity: 6,
      })
    );

    expect(response.manufacturerMismatch).toEqual({
      lotManufacturer: { mvx: 'MSD', name: 'Merck and Co., Inc.' },
      shipmentManufacturer: { mvx: 'PMC', name: 'Sanofi Pasteur' },
    });
    const lots = await storedLots(lotNumber);
    expect(lots).toEqual([
      expect.objectContaining({
        id: lotId,
        expirationDate: laterExpirationDate,
        manufacturer: 'Merck and Co., Inc.',
        mvx: 'MSD',
        onHand: 6,
      }),
    ]);
    expect(sortedQuantities(await storedEntries(lots))).toEqual([0, 6]);
  });

  it('a first receipt whose write loses a version conflict to one that created the lot from another manufacturer keeps that manufacturer, and says so', async () => {
    const lotNumber = newLotNumber();
    let competing: Received | undefined;
    const transaction = beforeTransaction(async () => {
      competing = await receive(shipment(lotNumber, { mvx: 'PFR', quantity: 4 }));
    });

    let written: Awaited<ReturnType<typeof receiveInProcess>>;
    try {
      written = await receiveInProcess(oystehr, shipment(lotNumber, { mvx: 'MSD', quantity: 6 }), callerProfile);
      expect(transaction).toHaveBeenCalledTimes(2);
    } finally {
      transaction.mockRestore();
    }

    expect(competing?.lot).toMatchObject({ manufacturer: 'Pfizer, Inc', mvx: 'PFR', onHand: 4 });
    expect(competing?.manufacturerMismatch).toBeUndefined();
    expect(written).toMatchObject({
      lot: { id: competing?.lot.id, manufacturer: 'Pfizer, Inc', mvx: 'PFR', onHand: 10 },
      manufacturerMismatch: {
        lotManufacturer: { mvx: 'PFR', name: 'Pfizer, Inc' },
        shipmentManufacturer: { mvx: 'MSD', name: 'Merck and Co., Inc.' },
      },
    });
    const lots = await storedLots(lotNumber);
    expect(lots).toEqual([
      expect.objectContaining({ id: competing?.lot.id, manufacturer: 'Pfizer, Inc', mvx: 'PFR', onHand: 10 }),
    ]);
    expect(sortedQuantities(await storedEntries(lots))).toEqual([4, 6]);
  });
});
