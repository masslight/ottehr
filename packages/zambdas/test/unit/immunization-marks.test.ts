// The exception endpoints (Immune / Contraindicated / Declined on a vaccine): saving one, replacing the active
// one, and clearing it. A cleared exception stays in the history with who cleared it and when.
import Oystehr from '@oystehr/sdk';
import { Immunization, Patient } from 'fhir/r4b';
import { DateTime } from 'luxon';
import {
  IMMUNIZATION_MARK_CLEARED_EXTENSION_URL,
  immunizationMarkToRecord,
  isImmunizationMarkCleared,
} from 'utils/lib/fhir/immunization';
import { APIErrorCode } from 'utils/lib/types/errors';
import { describe, expect, it, vi } from 'vitest';
import { clearMark, validateRequestParameters as validateClear } from '../../src/ehr/immunization/clear-mark';
import { buildImmunizationMark } from '../../src/ehr/immunization/records';
import { saveImmunizationMark, validateRequestParameters as validateSave } from '../../src/ehr/immunization/save-mark';
import { createMockZambdaInput } from './validate-request-parameters/helpers';

const { mockGetAllPages } = vi.hoisted(() => ({ mockGetAllPages: vi.fn() }));
vi.mock('utils/lib/fhir/getAllFhirSearchPages', () => ({ getAllFhirSearchPages: mockGetAllPages }));

const maya: Patient = { resourceType: 'Patient', id: 'pat-maya', birthDate: '2026-07-08' };
const nurse = { reference: 'Practitioner/nurse-1', display: 'J. Lopez' };
const doctor = { reference: 'Practitioner/doc-1', display: 'Dr. Patel' };

const declined: Immunization = {
  ...buildImmunizationMark(
    { patientId: 'pat-maya', vaccineGroup: 'rota', mark: 'declined' },
    { reference: 'Patient/pat-maya' },
    nurse,
    DateTime.fromISO('2026-11-10T15:00:00.000Z')
  ),
  id: 'mark-declined',
};

/** A project with the patient and these Immunization records; a transaction answers with what it was sent. */
const fakeFhir = (
  immunizations: Immunization[]
): { oystehr: Oystehr; transaction: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> } => {
  mockGetAllPages.mockReset().mockResolvedValue(immunizations);
  const transaction = vi.fn(async ({ requests }: { requests: { method: string; resource: Immunization }[] }) => ({
    entry: requests.map((request) => ({
      resource: request.method === 'POST' ? { ...request.resource, id: 'mark-new' } : request.resource,
    })),
  }));
  const update = vi.fn(async (resource: Immunization) => resource);
  const get = vi.fn(async ({ resourceType, id }: { resourceType: string; id: string }) => {
    if (resourceType === 'Patient') return maya;
    const found = immunizations.find((immunization) => immunization.id === id);
    if (!found) throw new Error('not found');
    return found;
  });
  return { oystehr: { fhir: { get, transaction, update } } as unknown as Oystehr, transaction, update };
};

describe('save-immunization-mark', () => {
  it('saves the exception with its note, who recorded it and when', async () => {
    const { oystehr, transaction } = fakeFhir([]);

    const response = await saveImmunizationMark(
      oystehr,
      { patientId: 'pat-maya', vaccineGroup: 'hepb', mark: 'immune', note: 'Titer positive' },
      nurse
    );

    expect(response).toEqual({ markId: 'mark-new' });
    const { requests } = transaction.mock.calls[0][0];
    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('POST');
    expect(immunizationMarkToRecord({ ...requests[0].resource, id: 'mark-new' })).toMatchObject({
      vaccineGroup: { code: 'hepb', display: 'Hep B' },
      mark: 'immune',
      markedBy: { id: 'nurse-1', name: 'J. Lopez' },
      note: 'Titer positive',
    });
  });

  it('clears the exception the vaccine already has in the same transaction, and keeps it in the history', async () => {
    const { oystehr, transaction } = fakeFhir([declined]);

    const response = await saveImmunizationMark(
      oystehr,
      { patientId: 'pat-maya', vaccineGroup: 'rota', mark: 'contraindicated' },
      doctor
    );

    expect(response).toEqual({ markId: 'mark-new' });
    const { requests } = transaction.mock.calls[0][0];
    expect(requests.map((request: { method: string }) => request.method)).toEqual(['PUT', 'POST']);
    expect(requests[0].resource.id).toBe('mark-declined');
    expect(immunizationMarkToRecord(requests[0].resource)).toMatchObject({
      mark: 'declined',
      cleared: { by: { id: 'doc-1', name: 'Dr. Patel' } },
    });
    expect(immunizationMarkToRecord({ ...requests[1].resource, id: 'mark-new' })).toMatchObject({
      mark: 'contraindicated',
      vaccineGroup: { code: 'rota' },
    });
  });

  it('leaves an exception on another vaccine alone', async () => {
    const { oystehr, transaction } = fakeFhir([declined]);

    await saveImmunizationMark(oystehr, { patientId: 'pat-maya', vaccineGroup: 'hepb', mark: 'declined' }, nurse);

    expect(transaction.mock.calls[0][0].requests.map((request: { method: string }) => request.method)).toEqual([
      'POST',
    ]);
  });

  it('takes only a known vaccine and one of the three exceptions', () => {
    const body = { patientId: 'pat-maya', vaccineGroup: 'rota', mark: 'declined' };
    expect(validateSave(createMockZambdaInput(body))).toMatchObject(body);
    expect(() => validateSave(createMockZambdaInput({ ...body, vaccineGroup: 'smallpox' }))).toThrow(
      /Unknown vaccine group/
    );
    expect(() => validateSave(createMockZambdaInput({ ...body, mark: 'refused' }))).toThrow(/Unknown exception/);
    expect(() => validateSave(createMockZambdaInput({ ...body, patientId: undefined }))).toThrow();
  });
});

describe('clear-immunization-mark', () => {
  it('keeps the exception and records who cleared it and when', async () => {
    const { oystehr, update } = fakeFhir([declined]);

    expect(await clearMark(oystehr, { markId: 'mark-declined' }, doctor)).toEqual({ markId: 'mark-declined' });

    const saved = update.mock.calls[0][0] as Immunization;
    expect(saved.id).toBe('mark-declined');
    expect(saved.status).toBe('not-done');
    expect(isImmunizationMarkCleared(saved)).toBe(true);
    expect(
      saved.extension?.filter((extension) => extension.url === IMMUNIZATION_MARK_CLEARED_EXTENSION_URL)
    ).toHaveLength(1);
    expect(immunizationMarkToRecord(saved).cleared?.by).toEqual({ id: 'doc-1', name: 'Dr. Patel' });
  });

  it('refuses an exception that is already cleared, and a record that is not an exception', async () => {
    const { oystehr: first, update } = fakeFhir([declined]);
    await clearMark(first, { markId: 'mark-declined' }, doctor);
    const cleared = update.mock.calls[0][0] as Immunization;

    const { oystehr: second } = fakeFhir([cleared]);
    await expect(clearMark(second, { markId: 'mark-declined' }, doctor)).rejects.toMatchObject({
      code: APIErrorCode.INVALID_INPUT,
      message: 'The exception is already cleared',
    });

    const dose: Immunization = { ...declined, id: 'dose-1', status: 'completed', statusReason: undefined };
    const { oystehr: third } = fakeFhir([dose]);
    await expect(clearMark(third, { markId: 'dose-1' }, doctor)).rejects.toMatchObject({
      message: 'The record is not an immunization exception',
    });
  });

  it('says not found for an id that is not there, and takes only a well-formed id', async () => {
    const { oystehr } = fakeFhir([]);
    await expect(clearMark(oystehr, { markId: 'missing' }, doctor)).rejects.toMatchObject({
      code: APIErrorCode.FHIR_RESOURCE_NOT_FOUND,
    });
    expect(validateClear(createMockZambdaInput({ markId: 'mark-declined' }))).toMatchObject({
      markId: 'mark-declined',
    });
    expect(() => validateClear(createMockZambdaInput({ markId: 'a/b?c' }))).toThrow(/not a valid id/);
  });
});
