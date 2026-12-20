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
  AdjustMedicationInventoryInput,
  InventoryLot,
  InventoryStockEntry,
  InventoryStockWriteResponse,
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
import { performEffect as adjustInProcess } from '../../src/ehr/configuration/in-house-medications/adjust-medication-inventory/index';
import { performEffect as receiveInProcess } from '../../src/ehr/configuration/in-house-medications/receive-medication-shipment/index';
import { addProcessIdMetaTagToResource, setupIntegrationTest } from '../helpers/integration-test-seed-data-setup';

describe('adjust-medication-inventory integration — stock raised in one lot number under two funding sources', () => {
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
    const setup = await setupIntegrationTest('adjust-medication-inventory.test.ts', M2MClientMockType.provider);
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

  const makeEmptyLot = async (
    lotNumber: string,
    lotExpirationDate: string,
    fundingSource: VaccineFundingSource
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

  const adjust = async (input: AdjustMedicationInventoryInput): Promise<InventoryStockWriteResponse> =>
    (await oystehrZambdas.zambda.execute({ id: 'adjust-medication-inventory', ...input }))
      .output as InventoryStockWriteResponse;

  const addTo = (lotId: string, quantity: number): AdjustMedicationInventoryInput => ({
    action: 'adjust',
    lotId,
    direction: 'add',
    quantity,
  });

  const shipment = (
    lotNumber: string,
    overrides: Partial<ReceiveMedicationShipmentInput> = {}
  ): ReceiveMedicationShipmentInput => ({
    medicationId: vaccine.id,
    locationId: location.id,
    lotNumber,
    expirationDate,
    quantity: 4,
    ndc: '00006-4681-00',
    mvx: 'MSD',
    fundingSource: 'vfc',
    ...overrides,
  });

  const receive = async (input: ReceiveMedicationShipmentInput): Promise<InventoryStockWriteResponse> =>
    (await oystehrZambdas.zambda.execute({ id: 'receive-medication-shipment', ...input }))
      .output as InventoryStockWriteResponse;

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

  const fulfilledOf = <T>(results: PromiseSettledResult<T>[]): T[] =>
    results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  const rejectedOf = <T>(results: PromiseSettledResult<T>[]): unknown[] =>
    results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));

  const beforeTransaction = (run: () => Promise<void>): ReturnType<typeof vi.spyOn> => {
    const transaction = oystehr.fhir.transaction.bind(oystehr.fhir);
    return vi
      .spyOn(oystehr.fhir, 'transaction')
      .mockImplementationOnce(async (...args: Parameters<typeof transaction>) => {
        await run();
        return transaction(...args);
      });
  };

  it('an Adjust Add and a Count racing to fill two empty lots of one number under different funding sources: one is refused, and only the other holds stock', async () => {
    const lotNumber = newLotNumber();
    const vfcLotId = await makeEmptyLot(lotNumber, expirationDate, 'vfc');
    const privateLotId = await makeEmptyLot(lotNumber, laterExpirationDate, 'private');

    const results = await Promise.allSettled([
      adjust(addTo(vfcLotId, 4)),
      adjust({ action: 'count', lotId: privateLotId, counted: 6 }),
    ]);

    const [accepted, ...otherAccepted] = fulfilledOf(results);
    expect(otherAccepted).toEqual([]);
    expect(rejectedOf(results)).toEqual([
      expect.objectContaining({ message: expect.stringContaining('stock cannot be added to it') }),
    ]);
    const lots = await storedLots(lotNumber);
    expect(lots.map((lot) => lot.id).sort()).toEqual([vfcLotId, privateLotId].sort());
    expect(lots.filter((lot) => lot.onHand !== 0)).toEqual([
      expect.objectContaining({
        id: accepted.lot.id,
        fundingSource: accepted.lot.fundingSource,
        onHand: accepted.entry.quantity,
      }),
    ]);
    expect(await storedEntries(lots)).toEqual([expect.objectContaining({ id: accepted.entry.id })]);
  });

  it('two Adjust Adds racing into two lots of one number under the same funding source both land', async () => {
    const lotNumber = newLotNumber();
    const earlierLotId = await makeEmptyLot(lotNumber, expirationDate, 'vfc');
    const laterLotId = await makeEmptyLot(lotNumber, laterExpirationDate, 'vfc');

    const results = await Promise.allSettled([adjust(addTo(earlierLotId, 4)), adjust(addTo(laterLotId, 6))]);

    expect(rejectedOf(results)).toEqual([]);
    const lots = await storedLots(lotNumber);
    expect(lots.map((lot) => [lot.id, lot.onHand]).sort()).toEqual(
      [
        [earlierLotId, 4],
        [laterLotId, 6],
      ].sort()
    );
  });

  it.each([
    {
      write: 'an Adjust Add',
      competitor: 'a receipt',
      run: (lotId: string): Promise<unknown> => adjustInProcess(oystehr, addTo(lotId, 6), callerProfile),
      compete: async (lotNumber: string): Promise<unknown> => receive(shipment(lotNumber)),
      refusal: (lotNumber: string): string =>
        `Lot ${lotNumber} at this location is VFC stock with 4 on hand, so Private stock cannot be added to it. Add the stock to the VFC lot, or adjust that lot to zero first.`,
    },
    {
      write: 'a Count above on hand',
      competitor: 'an Adjust Add',
      run: (lotId: string): Promise<unknown> =>
        adjustInProcess(oystehr, { action: 'count', lotId, counted: 6 }, callerProfile),
      compete: async (_lotNumber: string, vfcLotId: string): Promise<unknown> => adjust(addTo(vfcLotId, 4)),
      refusal: (lotNumber: string): string =>
        `Lot ${lotNumber} at this location is VFC stock with 4 on hand, so Private stock cannot be added to it. Add the stock to the VFC lot, or adjust that lot to zero first.`,
    },
    {
      write: 'a receipt',
      competitor: 'an Adjust Add',
      run: (_lotId: string, lotNumber: string): Promise<unknown> =>
        receiveInProcess(
          oystehr,
          shipment(lotNumber, { fundingSource: 'private', quantity: 6, expirationDate: laterExpirationDate }),
          callerProfile
        ),
      compete: async (_lotNumber: string, vfcLotId: string): Promise<unknown> => adjust(addTo(vfcLotId, 4)),
      refusal: (lotNumber: string): string =>
        `Lot ${lotNumber} at this location is VFC stock with 4 on hand, so it cannot be received as Private. Receive it as VFC, or adjust the lot to zero first to change its funding source.`,
    },
  ])(
    '$write into the Private lot that loses a version conflict to $competitor into the VFC lot re-reads the lot number and is refused',
    async ({ run, compete, refusal }) => {
      const lotNumber = newLotNumber();
      const vfcLotId = await makeEmptyLot(lotNumber, expirationDate, 'vfc');
      const privateLotId = await makeEmptyLot(lotNumber, laterExpirationDate, 'private');
      const transaction = beforeTransaction(async () => {
        await compete(lotNumber, vfcLotId);
      });

      try {
        await expect(run(privateLotId, lotNumber)).rejects.toMatchObject({ message: refusal(lotNumber) });
        expect(transaction).toHaveBeenCalledTimes(1);
      } finally {
        transaction.mockRestore();
      }

      const lots = await storedLots(lotNumber);
      expect(lots.map((lot) => [lot.id, lot.fundingSource, lot.onHand]).sort()).toEqual(
        [
          [vfcLotId, 'vfc', 4],
          [privateLotId, 'private', 0],
        ].sort()
      );
      expect(await storedEntries(lots)).toEqual([expect.objectContaining({ lotId: vfcLotId, quantity: 4 })]);
    }
  );
});
