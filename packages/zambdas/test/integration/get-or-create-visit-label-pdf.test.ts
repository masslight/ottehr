import Oystehr from '@oystehr/sdk';
import { DocumentReference } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { M2MClientMockType } from 'utils/lib/auth/user-me.helper';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  InsertFullAppointmentDataBaseResult,
  insertInPersonAppointmentBase,
  setupIntegrationTest,
} from '../helpers/integration-test-seed-data-setup';

const pdfText = async (url: string): Promise<string> => {
  const data = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const pdf = await getDocument({ data }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '));
  }
  return pages.join(' ').replace(/\s+/g, ' ');
};

// get-or-create-visit-label-pdf regenerates the visit label PDF from current data on every call, overwriting the
// visit's single z3 object and keeping exactly one current DocumentReference. FHIR + z3 only; the label
// DocumentReferences are removed afterward.
describe('get-or-create-visit-label-pdf integration', () => {
  let oystehrAdmin: Oystehr;
  let oystehrProvider: Oystehr;
  let base: InsertFullAppointmentDataBaseResult;
  let cleanup: () => Promise<void>;

  const searchLabels = async (status?: string): Promise<DocumentReference[]> =>
    (
      await oystehrAdmin.fhir.search<DocumentReference>({
        resourceType: 'DocumentReference',
        params: [
          { name: 'encounter', value: `Encounter/${base.encounter.id}` },
          { name: 'type', value: 'visit-label' },
          ...(status ? [{ name: 'status', value: status }] : []),
        ],
      })
    ).unbundle();

  const printLabel = async (): Promise<{ documentReference?: DocumentReference; presignedURL: string }> => {
    const response = await oystehrProvider.zambda.execute({
      id: 'get-or-create-visit-label-pdf',
      encounterId: base.encounter.id,
    });
    const labels = response.output as { documentReference?: DocumentReference; presignedURL: string }[];
    expect(labels).toHaveLength(1);
    expect(labels[0].presignedURL).toBeDefined();
    return labels[0];
  };

  beforeAll(async () => {
    const setup = await setupIntegrationTest('get-or-create-visit-label-pdf.test.ts', M2MClientMockType.provider);
    oystehrAdmin = setup.oystehr;
    oystehrProvider = setup.oystehrTestUserM2M;
    cleanup = setup.cleanup;
    base = await insertInPersonAppointmentBase(setup.oystehr, setup.processId);
  }, 60_000);

  afterAll(async () => {
    if (base?.encounter.id) {
      const labels = await searchLabels().catch(() => []);
      await Promise.all(
        labels.map((docRef) =>
          oystehrAdmin.fhir.delete({ resourceType: 'DocumentReference', id: docRef.id! }).catch(() => undefined)
        )
      );
    }
    await cleanup();
  });

  it('reprints with the edited patient name, reusing the same DocumentReference', async () => {
    const first = await printLabel();
    const newMiddleName = `Edited${Date.now()}`;
    expect(await pdfText(first.presignedURL)).not.toContain(newMiddleName);

    await oystehrAdmin.fhir.patch({
      resourceType: 'Patient',
      id: base.patient.id!,
      operations: [
        { op: 'replace', path: '/name/0/given', value: [base.patient.name?.[0]?.given?.[0] ?? 'Test', newMiddleName] },
      ],
    });

    const second = await printLabel();
    expect(await pdfText(second.presignedURL)).toContain(newMiddleName);
    expect(second.documentReference?.id).toBe(first.documentReference?.id);
    expect(await searchLabels('current')).toHaveLength(1);
  });

  it('keeps a single current DocumentReference after the visit is rescheduled', async () => {
    const before = await printLabel();
    const start = DateTime.fromISO(base.appointment.start!).plus({ days: 2 });
    const end = DateTime.fromISO(base.appointment.end ?? base.appointment.start!).plus({ days: 2 });
    await oystehrAdmin.fhir.patch({
      resourceType: 'Appointment',
      id: base.appointment.id!,
      operations: [
        { op: 'replace', path: '/start', value: start.toUTC().toISO() },
        { op: 'replace', path: '/end', value: end.toUTC().toISO() },
      ],
    });

    const after = await printLabel();
    expect(after.documentReference?.id).not.toBe(before.documentReference?.id);
    const current = await searchLabels('current');
    expect(current.map((docRef) => docRef.id)).toEqual([after.documentReference?.id]);
  });
});
