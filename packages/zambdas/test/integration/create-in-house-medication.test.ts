import Oystehr from '@oystehr/sdk';
import { randomUUID } from 'crypto';
import { Basic, Coding, List, ListEntry, Medication } from 'fhir/r4b';
import { M2MClientMockType } from 'utils/lib/auth/user-me.helper';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getCoding, withVersionConflictRetries } from 'utils/lib/fhir/helpers';
import { getMedicationName, getMedicationTypeCode } from 'utils/lib/fhir/medication-administration';
import { getMedicationInventoryConfig, makeMedicationInventoryExtension } from 'utils/lib/fhir/medication-inventory';
import { VACCINE_DEFAULT_INVENTORY } from 'utils/lib/types/api/config/in-house-medications';
import {
  CVX_CODE_SYSTEM_URL,
  INVENTORY_MEDICATION_TYPE_CODE,
  INVENTORY_VACCINE_TYPE_CODE,
  MEDICATION_DISPENSABLE_DRUG_ID,
  MEDICATION_IDENTIFIER_NAME_SYSTEM,
  MEDICATION_TYPE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { CVX_VACCINES } from 'utils/lib/types/data/immunization/cvx-vaccines.generated';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  findVaccineCatalogList,
  performEffect as createInProcess,
} from '../../src/ehr/configuration/in-house-medications/create-in-house-medication/index';
import { addProcessIdMetaTagToResource, setupIntegrationTest } from '../helpers/integration-test-seed-data-setup';
import { ORDER_TEST_VACCINE_CVX } from '../helpers/integration-vaccine-catalog';

// Happy path for create-in-house-medication: create an in-house Medication.
// The created Medication is removed afterwards.
describe('create-in-house-medication integration — happy path', () => {
  let oystehrAdmin: Oystehr;
  let oystehrZambdas: Oystehr;
  let cleanup: () => Promise<void>;
  let medicationId: string | undefined;

  beforeAll(async () => {
    const setup = await setupIntegrationTest('create-in-house-medication.test.ts', M2MClientMockType.provider);
    oystehrAdmin = setup.oystehr;
    oystehrZambdas = setup.oystehrTestUserM2M;
    cleanup = setup.cleanup;
  }, 60_000);

  afterAll(async () => {
    try {
      if (medicationId) await oystehrAdmin.fhir.delete({ resourceType: 'Medication', id: medicationId });
    } finally {
      await cleanup();
    }
  });

  it('creates an in-house medication', async () => {
    const name = `IT Medication ${randomUUID().slice(0, 8)}`;
    const medispanID = `IT-${randomUUID().slice(0, 8)}`;
    const response = await oystehrZambdas.zambda.execute({ id: 'create-in-house-medication', name, medispanID });
    const output = response.output as { id: string };
    expect(output).toBeDefined();
    expect(typeof output.id).toBe('string');
    medicationId = output.id;

    const stored = await oystehrAdmin.fhir.get<Medication>({ resourceType: 'Medication', id: output.id });
    expect(stored.id).toBe(output.id);
    expect(stored.status).toBe('active');
    expect(getMedicationName(stored)).toBe(name);
    expect(getMedicationTypeCode(stored)).toBe(INVENTORY_MEDICATION_TYPE_CODE);
    expect(getCoding(stored.code, MEDICATION_DISPENSABLE_DRUG_ID)?.code).toBe(medispanID);
  });
});

describe('create-in-house-medication integration — one catalog entry per CVX under concurrent adds', () => {
  const CONCURRENT_ADDS = 6;
  const CVX_CLAIM_SYSTEM = 'INTEGRATION_TEST_CVX_CLAIM_SYSTEM';
  let oystehrAdmin: Oystehr;
  let oystehrZambdas: Oystehr;
  let cleanup: () => Promise<void>;
  let processId: string;
  let catalogListId: string;
  // the immunization order tests keep their vaccines in the catalog, so these tests leave those codes alone
  const unclaimedCvx = CVX_VACCINES.map((vaccine) => vaccine.cvx).filter(
    (cvx) => !(ORDER_TEST_VACCINE_CVX as readonly string[]).includes(cvx)
  );
  const claims = new Map<string, string>();
  const owned = new Set<string>();

  const catalogVaccines = async (cvx: string): Promise<Medication[]> =>
    getAllFhirSearchPages<Medication>(
      {
        resourceType: 'Medication',
        params: [
          { name: 'identifier', value: `${MEDICATION_TYPE_SYSTEM}|${INVENTORY_VACCINE_TYPE_CODE}` },
          { name: 'code', value: `${CVX_CODE_SYSTEM_URL}|${cvx}` },
        ],
      },
      oystehrAdmin
    );

  const listedCvx = (entry: ListEntry): string | undefined =>
    entry.item.identifier?.system === CVX_CODE_SYSTEM_URL ? entry.item.identifier.value : undefined;

  const catalogListing = async (cvx: string): Promise<string[]> =>
    ((await oystehrAdmin.fhir.get<List>({ resourceType: 'List', id: catalogListId })).entry ?? [])
      .filter((entry) => listedCvx(entry) === cvx)
      .map((entry) => entry.item.reference ?? '');

  const editCatalogList = async (edit: (entry: ListEntry[]) => ListEntry[]): Promise<void> =>
    withVersionConflictRetries(async () => {
      const list = await oystehrAdmin.fhir.get<List>({ resourceType: 'List', id: catalogListId });
      const before = list.entry ?? [];
      const entry = edit(before);
      if (entry.length === before.length && entry.every((listing, index) => listing === before[index])) return;
      await oystehrAdmin.fhir.update<List>(
        { ...list, entry: entry.length ? entry : undefined },
        { optimisticLockingVersionId: list.meta?.versionId }
      );
    });

  const listingOf = (cvx: string, medicationId: string): ListEntry => ({
    item: { reference: `Medication/${medicationId}`, identifier: { system: CVX_CODE_SYSTEM_URL, value: cvx } },
  });

  const own = <T extends Medication>(medication: T): T => {
    if (medication.id) owned.add(medication.id);
    return medication;
  };

  const seed = async (type: string, code: Coding): Promise<Medication & { id: string }> => {
    const medication = (await oystehrAdmin.fhir.create<Medication>(
      addProcessIdMetaTagToResource(
        {
          resourceType: 'Medication',
          status: 'active',
          identifier: [
            { system: MEDICATION_TYPE_SYSTEM, value: type },
            { system: MEDICATION_IDENTIFIER_NAME_SYSTEM, value: `IT Seeded ${randomUUID().slice(0, 8)}` },
          ],
          code: { coding: [code] },
          extension: [makeMedicationInventoryExtension(VACCINE_DEFAULT_INVENTORY)],
        },
        processId
      ) as Medication
    )) as Medication & { id: string };
    return own(medication);
  };

  const seedVaccine = (cvx: string): Promise<Medication & { id: string }> =>
    seed(INVENTORY_VACCINE_TYPE_CODE, { system: CVX_CODE_SYSTEM_URL, code: cvx });

  const reread = (medication: Medication): Promise<Medication> =>
    oystehrAdmin.fhir.get<Medication>({ resourceType: 'Medication', id: medication.id! });

  const reserveCvx = async (): Promise<string> => {
    while (unclaimedCvx.length) {
      const [cvx] = unclaimedCvx.splice(Math.floor(Math.random() * unclaimedCvx.length), 1);
      const claim = await oystehrAdmin.fhir.create<Basic>(
        addProcessIdMetaTagToResource(
          { resourceType: 'Basic', code: { coding: [{ system: CVX_CLAIM_SYSTEM, code: cvx }] } },
          processId
        ) as Basic
      );
      claims.set(cvx, claim.id!);
      const claimsOnCvx = (
        await oystehrAdmin.fhir.search<Basic>({
          resourceType: 'Basic',
          params: [{ name: 'code', value: `${CVX_CLAIM_SYSTEM}|${cvx}` }],
        })
      ).unbundle();
      const exclusive = claimsOnCvx.length === 1 && claimsOnCvx[0].id === claim.id;
      if (exclusive && !(await catalogVaccines(cvx)).length && !(await catalogListing(cvx)).length) return cvx;
      await oystehrAdmin.fhir.delete({ resourceType: 'Basic', id: claim.id! });
      claims.delete(cvx);
    }
    throw new Error(
      `No CVX left to reserve: each of the ${CVX_VACCINES.length} is in this project's vaccine catalog or claimed by another test`
    );
  };

  const addVaccine = async (cvx: string): Promise<Medication> =>
    own(
      (await oystehrZambdas.zambda.execute({ id: 'create-in-house-medication', vaccine: { cvx } })).output as Medication
    );

  const addConcurrently = (cvx: string): Promise<PromiseSettledResult<Medication>[]> =>
    Promise.allSettled(Array.from({ length: CONCURRENT_ADDS }, () => addVaccine(cvx)));

  const returnedIds = (results: PromiseSettledResult<Medication>[]): unknown[] =>
    results.map((result) => (result.status === 'fulfilled' ? result.value.id : result.reason));

  beforeAll(async () => {
    const setup = await setupIntegrationTest('create-in-house-medication.test.ts', M2MClientMockType.provider);
    oystehrAdmin = setup.oystehr;
    oystehrZambdas = setup.oystehrTestUserM2M;
    cleanup = setup.cleanup;
    processId = setup.processId;
    catalogListId = (await findVaccineCatalogList(oystehrAdmin)).id!;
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
    for (const id of owned) {
      await attempt(`delete Medication/${id}`, () => oystehrAdmin.fhir.delete({ resourceType: 'Medication', id }));
    }
    if (owned.size) {
      const ownedReferences = new Set([...owned].map((id) => `Medication/${id}`));
      await attempt("remove the vaccine catalog List entries naming this test's Medications", () =>
        editCatalogList((entry) => entry.filter((listing) => !ownedReferences.has(listing.item.reference ?? '')))
      );
    }
    for (const [cvx, claimId] of claims) {
      await attempt(`check that reserved CVX ${cvx} has nothing left in the vaccine catalog`, async () => {
        const left = [
          ...(await catalogVaccines(cvx)).map((medication) => `Medication/${medication.id}`),
          ...(await catalogListing(cvx)).map((reference) => `a List entry naming ${reference}`),
        ];
        if (left.length) throw new Error(`still has ${left.join(', ')}`);
      });
      await attempt(`release the claim on CVX ${cvx} (Basic/${claimId})`, () =>
        oystehrAdmin.fhir.delete({ resourceType: 'Basic', id: claimId })
      );
    }
    await cleanup();
    if (failures.length) throw new Error(`Cleanup failed:\n${failures.join('\n')}`);
  }, 120_000);

  it('concurrent adds of a vaccine not yet in the catalog all get the one entry that persists, round after round', async () => {
    for (let round = 0; round < 3; round++) {
      const cvx = await reserveCvx();

      const results = await addConcurrently(cvx);

      const stored = await catalogVaccines(cvx);
      expect(stored).toHaveLength(1);
      const [entry] = stored;
      expect(returnedIds(results)).toEqual(Array(CONCURRENT_ADDS).fill(entry.id));
      expect(getMedicationInventoryConfig(entry)).toEqual(VACCINE_DEFAULT_INVENTORY);
      const reread = await oystehrAdmin.fhir.get<Medication>({ resourceType: 'Medication', id: entry.id! });
      expect(reread.status).toBe('active');
      expect(await catalogListing(cvx)).toEqual([`Medication/${entry.id}`]);
    }
  });

  it('concurrent adds of a vaccine already active in the catalog return that entry and write nothing', async () => {
    const cvx = await reserveCvx();
    const existing = await addVaccine(cvx);

    const results = await addConcurrently(cvx);

    expect(returnedIds(results)).toEqual(Array(CONCURRENT_ADDS).fill(existing.id));
    const stored = await catalogVaccines(cvx);
    expect(stored.map((medication) => medication.id)).toEqual([existing.id]);
    expect(stored[0].meta?.versionId).toBe(existing.meta?.versionId);
  });

  it('concurrent adds of a deactivated vaccine reactivate that entry and make no other', async () => {
    const cvx = await reserveCvx();
    const existing = await addVaccine(cvx);
    await oystehrAdmin.fhir.patch({
      resourceType: 'Medication',
      id: existing.id!,
      operations: [{ op: 'replace', path: '/status', value: 'inactive' }],
    });

    const results = await addConcurrently(cvx);

    expect(returnedIds(results)).toEqual(Array(CONCURRENT_ADDS).fill(existing.id));
    const stored = await catalogVaccines(cvx);
    expect(stored.map((medication) => medication.id)).toEqual([existing.id]);
    expect(stored[0].status).toBe('active');
    expect(await catalogListing(cvx)).toEqual([`Medication/${existing.id}`]);
  });

  it('concurrent adds of different vaccines each leave exactly one entry, and the catalog List keeps all of them', async () => {
    const cvxs = [await reserveCvx(), await reserveCvx(), await reserveCvx()];

    const results = await Promise.allSettled(cvxs.map(addVaccine));

    for (const [index, cvx] of cvxs.entries()) {
      const stored = await catalogVaccines(cvx);
      expect(stored).toHaveLength(1);
      expect(returnedIds([results[index]])).toEqual([stored[0].id]);
      expect(await catalogListing(cvx)).toEqual([`Medication/${stored[0].id}`]);
    }
  });

  it('a transaction that loses the race on the catalog List writes nothing, and the retry adds its own vaccine', async () => {
    const [cvx, otherCvx] = [await reserveCvx(), await reserveCvx()];
    let competing: Medication | undefined;
    let firstAttemptError: unknown;
    const transaction = oystehrAdmin.fhir.transaction.bind(oystehrAdmin.fhir);
    const spy = vi
      .spyOn(oystehrAdmin.fhir, 'transaction')
      .mockImplementationOnce(async (...args: Parameters<typeof transaction>) => {
        competing = await addVaccine(otherCvx);
        try {
          return await transaction(...args);
        } catch (error) {
          firstAttemptError = error;
          throw error;
        }
      });

    let created: Medication;
    try {
      created = own(await createInProcess(oystehrAdmin, { vaccine: { cvx } }));
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }

    expect(firstAttemptError).toMatchObject({ code: 412 });
    expect((await catalogVaccines(cvx)).map((medication) => medication.id)).toEqual([created.id]);
    expect((await catalogVaccines(otherCvx)).map((medication) => medication.id)).toEqual([competing?.id]);
    expect(await catalogListing(cvx)).toEqual([`Medication/${created.id}`]);
    expect(await catalogListing(otherCvx)).toEqual([`Medication/${competing?.id}`]);
  });

  it('refuses to add a vaccine the catalog already holds twice, and deletes neither entry', async () => {
    const cvx = await reserveCvx();
    const seeded = await Promise.all([seedVaccine(cvx), seedVaccine(cvx)]);

    await expect(addVaccine(cvx)).rejects.toMatchObject({ message: expect.stringContaining('more than once') });

    const stored = await catalogVaccines(cvx);
    expect(stored.map((medication) => medication.id).sort()).toEqual(seeded.map((medication) => medication.id).sort());
    expect(await catalogListing(cvx)).toEqual([]);
  });

  it('an active vaccine the catalog List already names is returned with no write at all', async () => {
    const cvx = await reserveCvx();
    const existing = await addVaccine(cvx);
    const writes = (['transaction', 'patch', 'update', 'create'] as const).map((method) =>
      vi.spyOn(oystehrAdmin.fhir, method)
    );

    try {
      expect((await createInProcess(oystehrAdmin, { vaccine: { cvx } })).id).toBe(existing.id);
      for (const write of writes) expect(write).not.toHaveBeenCalled();
    } finally {
      writes.forEach((write) => write.mockRestore());
    }
    expect(await reread(existing)).toEqual(existing);
  });

  it('an active vaccine the catalog List does not name yet is listed, and returned unchanged', async () => {
    const cvx = await reserveCvx();
    const seeded = await seedVaccine(cvx);

    const returned = await addVaccine(cvx);

    expect(returned).toEqual(seeded);
    expect(await reread(seeded)).toEqual(seeded);
    expect((await catalogVaccines(cvx)).map((medication) => medication.id)).toEqual([seeded.id]);
    expect(await catalogListing(cvx)).toEqual([`Medication/${seeded.id}`]);
  });

  it('concurrent adds of an active vaccine the List does not name yet each return only once it is listed, and list it once', async () => {
    const [cvx, otherCvx] = [await reserveCvx(), await reserveCvx()];
    const other = await addVaccine(otherCvx);
    const seeded = await seedVaccine(cvx);

    const results = await Promise.allSettled(
      Array.from({ length: CONCURRENT_ADDS }, async () => {
        const returned = await addVaccine(cvx);
        return { id: returned.id, listedWhenReturned: await catalogListing(cvx) };
      })
    );

    expect(results.map((result) => (result.status === 'fulfilled' ? result.value : result.reason))).toEqual(
      Array(CONCURRENT_ADDS).fill({ id: seeded.id, listedWhenReturned: [`Medication/${seeded.id}`] })
    );
    expect(await reread(seeded)).toEqual(seeded);
    expect((await catalogVaccines(cvx)).map((medication) => medication.id)).toEqual([seeded.id]);
    expect(await catalogListing(cvx)).toEqual([`Medication/${seeded.id}`]);
    expect(await catalogListing(otherCvx)).toEqual([`Medication/${other.id}`]);
  });

  it('a listing that loses to another add of the same vaccine re-reads the List, sees it listed, and writes no more', async () => {
    const cvx = await reserveCvx();
    const seeded = await seedVaccine(cvx);
    let competing: Medication | undefined;
    let firstAttemptError: unknown;
    const transaction = oystehrAdmin.fhir.transaction.bind(oystehrAdmin.fhir);
    const spy = vi
      .spyOn(oystehrAdmin.fhir, 'transaction')
      .mockImplementationOnce(async (...args: Parameters<typeof transaction>) => {
        competing = await addVaccine(cvx);
        try {
          return await transaction(...args);
        } catch (error) {
          firstAttemptError = error;
          throw error;
        }
      });

    try {
      expect((await createInProcess(oystehrAdmin, { vaccine: { cvx } })).id).toBe(seeded.id);
      expect(spy).toHaveBeenCalledOnce();
    } finally {
      spy.mockRestore();
    }

    expect(firstAttemptError).toMatchObject({ code: 412 });
    expect(competing?.id).toBe(seeded.id);
    expect(await catalogListing(cvx)).toEqual([`Medication/${seeded.id}`]);
    expect(await reread(seeded)).toEqual(seeded);
  });

  it('refuses a vaccine the catalog List names twice, and changes nothing', async () => {
    const cvx = await reserveCvx();
    const seeded = await seedVaccine(cvx);
    await editCatalogList((entry) => [...entry, listingOf(cvx, seeded.id), listingOf(cvx, seeded.id)]);

    await expect(addVaccine(cvx)).rejects.toMatchObject({ message: expect.stringContaining('conflicting entry') });

    expect(await reread(seeded)).toEqual(seeded);
    expect((await catalogVaccines(cvx)).map((medication) => medication.id)).toEqual([seeded.id]);
    expect(await catalogListing(cvx)).toEqual([`Medication/${seeded.id}`, `Medication/${seeded.id}`]);
  });

  it('refuses a vaccine the catalog List maps to another Medication, and changes neither', async () => {
    const cvx = await reserveCvx();
    const seeded = await seedVaccine(cvx);
    const unrelated = await seed(INVENTORY_MEDICATION_TYPE_CODE, {
      system: MEDICATION_DISPENSABLE_DRUG_ID,
      code: `IT-${randomUUID().slice(0, 8)}`,
    });
    await editCatalogList((entry) => [...entry, listingOf(cvx, unrelated.id)]);

    await expect(addVaccine(cvx)).rejects.toMatchObject({ message: expect.stringContaining('conflicting entry') });

    expect(await reread(seeded)).toEqual(seeded);
    expect(await reread(unrelated)).toEqual(unrelated);
    expect((await catalogVaccines(cvx)).map((medication) => medication.id)).toEqual([seeded.id]);
    expect(await catalogListing(cvx)).toEqual([`Medication/${unrelated.id}`]);
  });
});
