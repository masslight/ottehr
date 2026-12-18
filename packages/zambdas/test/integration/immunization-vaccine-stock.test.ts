import Oystehr from '@oystehr/sdk';
import { randomUUID } from 'crypto';
import { Medication, Observation } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { M2MClientMockType } from 'utils/lib/auth/user-me.helper';
import { getEncounterLocationId } from 'utils/lib/fhir/encounter';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import {
  INVENTORY_LOT_DRUG_IDENTIFIER_SYSTEM,
  INVENTORY_LOT_LOCATION_TAG_SYSTEM,
  parseInventoryLot,
  parseInventoryStockEntry,
} from 'utils/lib/fhir/medication-inventory';
import {
  InventoryStockEntry,
  InventoryStockWriteResponse,
  ReceiveMedicationShipmentInput,
} from 'utils/lib/types/api/config/in-house-medications';
import { CancelImmunizationOrderResponse } from 'utils/lib/types/data/immunization/types';
import { VaccineFundingSource } from 'utils/lib/types/data/immunization/vaccine-funding-source';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  InsertFullAppointmentDataBaseResult,
  insertInPersonAppointmentBase,
  setupIntegrationTest,
} from '../helpers/integration-test-seed-data-setup';
import { ensureCatalogVaccine } from '../helpers/integration-vaccine-catalog';

describe('immunization order integration — vaccine stock', () => {
  let oystehrAdmin: Oystehr;
  let oystehrProvider: Oystehr;
  let base: InsertFullAppointmentDataBaseResult;
  let practitionerId: string;
  let catalogId: string;
  let locationId: string | undefined;
  let cleanup: () => Promise<void>;
  const orderIds: string[] = [];
  const expirationDate = DateTime.now().plus({ years: 1 }).toISODate()!;
  const laterExpirationDate = DateTime.now().plus({ years: 2 }).toISODate()!;
  const newLotNumber = (): string => `IT-${randomUUID().slice(0, 8)}`;

  const orderDetails = (): Record<string, unknown> => ({
    medication: { id: '141', name: 'Influenza, split virus, trivalent, preservative', catalogId },
    dose: '0.5',
    units: 'mL',
    orderedProvider: { id: practitionerId, name: 'M2M Client' },
    orderedDateTime: DateTime.now().toUTC().toISO(),
  });

  beforeAll(async () => {
    const setup = await setupIntegrationTest('immunization-vaccine-stock.test.ts', M2MClientMockType.provider);
    oystehrAdmin = setup.oystehr;
    oystehrProvider = setup.oystehrTestUserM2M;
    cleanup = setup.cleanup;
    practitionerId = setup.testUserM2MProfile.replace('Practitioner/', '');
    base = await insertInPersonAppointmentBase(setup.oystehr, setup.processId);
    locationId = getEncounterLocationId(base.encounter);
    catalogId = await ensureCatalogVaccine(oystehrAdmin, '141');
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
    let lots: Medication[] = [];
    if (catalogId && locationId) {
      await attempt(`find the lots of Medication/${catalogId} at Location/${locationId}`, async () => {
        lots = await getAllFhirSearchPages<Medication>(
          {
            resourceType: 'Medication',
            params: [
              { name: 'identifier', value: `${INVENTORY_LOT_DRUG_IDENTIFIER_SYSTEM}|${catalogId}` },
              { name: '_tag', value: `${INVENTORY_LOT_LOCATION_TAG_SYSTEM}|${locationId}` },
            ],
          },
          oystehrAdmin
        );
      });
    }
    for (const lot of lots) {
      let entries: Observation[] = [];
      await attempt(`find the stock entries of lot Medication/${lot.id}`, async () => {
        entries = await getAllFhirSearchPages<Observation>(
          { resourceType: 'Observation', params: [{ name: 'subject', value: `Medication/${lot.id}` }] },
          oystehrAdmin
        );
      });
      for (const entry of entries) {
        await attempt(`delete stock entry Observation/${entry.id}`, () =>
          oystehrAdmin.fhir.delete({ resourceType: 'Observation', id: entry.id! })
        );
      }
      await attempt(`delete lot Medication/${lot.id}`, () =>
        oystehrAdmin.fhir.delete({ resourceType: 'Medication', id: lot.id! })
      );
    }
    for (const orderId of orderIds) {
      await attempt(`delete MedicationAdministration/${orderId}`, () =>
        oystehrAdmin.fhir.delete({ resourceType: 'MedicationAdministration', id: orderId })
      );
    }
    await cleanup();
    if (failures.length) throw new Error(`Cleanup failed:\n${failures.join('\n')}`);
  }, 120_000);

  const receive = async (
    lotNumber: string,
    fundingSource: VaccineFundingSource,
    quantity: number,
    overrides: Partial<ReceiveMedicationShipmentInput> = {}
  ): Promise<string> => {
    const received = await oystehrProvider.zambda.execute({
      id: 'receive-medication-shipment',
      medicationId: catalogId,
      locationId,
      lotNumber,
      expirationDate,
      quantity,
      ndc: '58160-0883-52',
      mvx: 'SKB',
      fundingSource,
      ...overrides,
    });
    return (received.output as InventoryStockWriteResponse).lot.id;
  };

  const placeOrder = async (): Promise<string> => {
    const order = await oystehrProvider.zambda.execute({
      id: 'create-update-immunization-order',
      encounterId: base.encounter.id,
      details: orderDetails(),
    });
    const orderId = (order.output as { orderId: string }).orderId;
    orderIds.push(orderId);
    return orderId;
  };

  const administer = (orderId: string, lotNumber: string): Promise<unknown> =>
    oystehrProvider.zambda.execute({
      id: 'administer-immunization-order',
      orderId,
      type: 'administered',
      details: orderDetails(),
      administrationDetails: {
        mvx: 'SKB',
        ndc: '58160-0883-52',
        lot: lotNumber,
        expDate: expirationDate,
        administeredDateTime: DateTime.now().toUTC().toISO(),
        visGivenDate: DateTime.now().toISODate(),
      },
    });

  const cancel = async (orderId: string): Promise<CancelImmunizationOrderResponse> =>
    (await oystehrProvider.zambda.execute({ id: 'cancel-immunization-order', orderId }))
      .output as CancelImmunizationOrderResponse;

  const lotOnHand = async (lotId: string): Promise<number | undefined> =>
    parseInventoryLot(await oystehrAdmin.fhir.get<Medication>({ resourceType: 'Medication', id: lotId }))?.onHand;

  const orderEntries = async (orderId: string): Promise<InventoryStockEntry[]> =>
    (
      await getAllFhirSearchPages<Observation>(
        {
          resourceType: 'Observation',
          params: [
            { name: 'part-of', value: `MedicationAdministration/${orderId}` },
            { name: '_sort', value: 'date' },
          ],
        },
        oystehrAdmin
      )
    ).flatMap((entry) => parseInventoryStockEntry(entry) ?? []);

  describe('a dose given and undone', () => {
    const lotNumber = newLotNumber();
    let lotId: string;
    let orderId: string;

    beforeAll(async () => {
      lotId = await receive(lotNumber, 'private', 5);
      orderId = await placeOrder();
    }, 60_000);

    it('takes one dose off the lot named on the order when it is administered, and only once', async () => {
      await administer(orderId, lotNumber);
      expect(await lotOnHand(lotId)).toBe(4);

      await administer(orderId, lotNumber);

      expect(await lotOnHand(lotId)).toBe(4);
      expect((await orderEntries(orderId)).map((entry) => [entry.lotId, entry.quantity, entry.type])).toEqual([
        [lotId, -1, 'administered'],
      ]);
    });

    it('puts the dose back on that lot when the order is cancelled', async () => {
      const response = await cancel(orderId);

      expect(await lotOnHand(lotId)).toBe(5);
      const [taken, returned] = await orderEntries(orderId);
      expect(returned).toMatchObject({
        lotId,
        quantity: 1,
        type: 'administration-reversed',
        reversesEntryId: taken.id,
        administrationDeleted: true,
      });
      expect(response).not.toHaveProperty('fundingSourceWarnings');
    });
  });

  describe('a VFC dose undone after its lot number came in again as Private', () => {
    it('warns that the dose went back as Private when the shipment had the same expiration date', async () => {
      const lotNumber = newLotNumber();
      const lotId = await receive(lotNumber, 'vfc', 1);
      const orderId = await placeOrder();
      await administer(orderId, lotNumber);
      await receive(lotNumber, 'private', 5);

      const response = await cancel(orderId);

      expect(response.fundingSourceWarnings).toEqual([
        { type: 'relabelled-lot', lotNumber, takenAs: 'vfc', returnedAs: 'private' },
      ]);
      expect(await lotOnHand(lotId)).toBe(6);
    });

    it('warns that the lot number now holds both when the shipment had another expiration date', async () => {
      const lotNumber = newLotNumber();
      const lotId = await receive(lotNumber, 'vfc', 1);
      const orderId = await placeOrder();
      await administer(orderId, lotNumber);
      await receive(lotNumber, 'private', 5, {
        expirationDate: laterExpirationDate,
        expirationConflict: 'separate-lot',
      });

      const response = await cancel(orderId);

      expect(response.fundingSourceWarnings).toEqual([
        { type: 'mixed-stock', lotNumber, returnedTo: 'vfc', heldAs: 'private', heldOnHand: 5 },
      ]);
      expect(await lotOnHand(lotId)).toBe(1);
    });
  });
});
