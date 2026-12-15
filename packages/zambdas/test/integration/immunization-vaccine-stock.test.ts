import Oystehr from '@oystehr/sdk';
import { randomUUID } from 'crypto';
import { Medication, Observation } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { M2MClientMockType } from 'utils/lib/auth/user-me.helper';
import { getEncounterLocationId } from 'utils/lib/fhir/encounter';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { parseInventoryLot, parseInventoryStockEntry } from 'utils/lib/fhir/medication-inventory';
import { InventoryStockEntry, InventoryStockWriteResponse } from 'utils/lib/types/api/config/in-house-medications';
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
  let lotId: string | undefined;
  let orderId: string | undefined;
  let cleanup: () => Promise<void>;
  const lotNumber = `IT-${randomUUID().slice(0, 8)}`;
  const expirationDate = DateTime.now().plus({ years: 1 }).toISODate()!;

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
    catalogId = await ensureCatalogVaccine(oystehrAdmin, '141');

    const received = await oystehrProvider.zambda.execute({
      id: 'receive-medication-shipment',
      medicationId: catalogId,
      locationId: getEncounterLocationId(base.encounter),
      lotNumber,
      expirationDate,
      quantity: 5,
      ndc: '58160-0883-52',
      mvx: 'SKB',
      fundingSource: 'private',
    });
    lotId = (received.output as InventoryStockWriteResponse).lot.id;

    const order = await oystehrProvider.zambda.execute({
      id: 'create-update-immunization-order',
      encounterId: base.encounter.id,
      details: orderDetails(),
    });
    orderId = (order.output as { orderId: string }).orderId;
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
    if (lotId) {
      const lot = lotId;
      let entries: Observation[] = [];
      await attempt(`find the stock entries of lot Medication/${lot}`, async () => {
        entries = await getAllFhirSearchPages<Observation>(
          { resourceType: 'Observation', params: [{ name: 'subject', value: `Medication/${lot}` }] },
          oystehrAdmin
        );
      });
      for (const entry of entries) {
        await attempt(`delete stock entry Observation/${entry.id}`, () =>
          oystehrAdmin.fhir.delete({ resourceType: 'Observation', id: entry.id! })
        );
      }
      await attempt(`delete lot Medication/${lot}`, () =>
        oystehrAdmin.fhir.delete({ resourceType: 'Medication', id: lot })
      );
    }
    if (orderId) {
      const order = orderId;
      await attempt(`delete MedicationAdministration/${order}`, () =>
        oystehrAdmin.fhir.delete({ resourceType: 'MedicationAdministration', id: order })
      );
    }
    await cleanup();
    if (failures.length) throw new Error(`Cleanup failed:\n${failures.join('\n')}`);
  }, 120_000);

  const administer = (): Promise<unknown> =>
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

  const lotOnHand = async (): Promise<number | undefined> =>
    parseInventoryLot(await oystehrAdmin.fhir.get<Medication>({ resourceType: 'Medication', id: lotId! }))?.onHand;

  const orderEntries = async (): Promise<InventoryStockEntry[]> =>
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

  it('takes one dose off the lot named on the order when it is administered, and only once', async () => {
    await administer();
    expect(await lotOnHand()).toBe(4);

    await administer();

    expect(await lotOnHand()).toBe(4);
    expect((await orderEntries()).map((entry) => [entry.lotId, entry.quantity, entry.type])).toEqual([
      [lotId, -1, 'administered'],
    ]);
  });

  it('puts the dose back on that lot when the order is cancelled', async () => {
    await oystehrProvider.zambda.execute({ id: 'cancel-immunization-order', orderId });

    expect(await lotOnHand()).toBe(5);
    const [taken, returned] = await orderEntries();
    expect(returned).toMatchObject({
      lotId,
      quantity: 1,
      type: 'administration-reversed',
      reversesEntryId: taken.id,
      administrationDeleted: true,
    });
  });
});
