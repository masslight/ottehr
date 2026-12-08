import { applyPatch, deepClone } from 'fast-json-patch';
import { Appointment, Coding, Patient } from 'fhir/r4b';
import { CRITICAL_CHANGE_SYSTEM } from 'utils/lib/fhir/helpers';
import { describe, expect, it } from 'vitest';
import { ActivityName, formatActivityLogs } from '../../src/helpers/activityLogsUtils';
import { getEditPatientInformationOperations } from '../../src/helpers/editPatientInformation';

const USER = { id: 'user-1', email: 'editor@example.com' };

const appointment: Appointment = {
  resourceType: 'Appointment',
  status: 'booked',
  participant: [],
  created: '2026-01-01T00:00:00Z',
};

const patientWithTags = (tag?: Coding[]): Patient => ({
  resourceType: 'Patient',
  id: 'patient-1',
  meta: { versionId: 'v1', lastUpdated: '2026-01-01T00:00:00Z', ...(tag ? { tag } : {}) },
  name: [{ given: ['Jane'], family: 'Doe' }],
  birthDate: '1990-01-01',
});

const renameAndLog = (before: Patient): { after: Patient; nameChangeBy: unknown } => {
  const updatedPatientData: Patient = { ...before, name: [{ given: ['Janet'], family: 'Doe' }] };
  const operations = getEditPatientInformationOperations({
    currentPatient: before,
    updatedPatientData,
    fieldsToUpdate: ['name'],
    user: USER,
  });
  const after = applyPatch(deepClone(before), operations).newDocument as Patient;
  after.meta = { ...after.meta, versionId: 'v2', lastUpdated: '2026-01-02T00:00:00Z' };
  const logs = formatActivityLogs({
    appointment,
    appointmentHistory: [],
    patientHistory: [after, before],
    paperworkStartedFlag: undefined,
    faxesSent: undefined,
    timezone: 'America/New_York',
  });
  const nameChange = logs.find((log) => log.activityName === ActivityName.nameChange);
  return { after, nameChangeBy: nameChange && { by: nameChange.activityBy, code: nameChange.activityByCode } };
};

describe('getEditPatientInformationOperations', () => {
  it('attributes a name change to the editor on a patient without tags', () => {
    const { after, nameChangeBy } = renameAndLog(patientWithTags());
    expect(after.name).toEqual([{ given: ['Janet'], family: 'Doe' }]);
    expect(nameChangeBy).toEqual({ by: 'Staff editor@example.com', code: 'user-1' });
  });

  it('replaces the previous editor and keeps unrelated tags', () => {
    const unrelated = { system: 'unrelated', code: 'kept' };
    const { after, nameChangeBy } = renameAndLog(
      patientWithTags([
        unrelated,
        { system: CRITICAL_CHANGE_SYSTEM, display: 'Staff previous@example.com', version: '2025-01-01T00:00:00Z' },
      ])
    );
    expect(nameChangeBy).toEqual({ by: 'Staff editor@example.com', code: 'user-1' });
    expect(after.meta?.tag).toHaveLength(2);
    expect(after.meta?.tag?.[0]).toEqual(unrelated);
  });

  it('patches only the requested fields', () => {
    const operations = getEditPatientInformationOperations({
      currentPatient: patientWithTags(),
      updatedPatientData: { ...patientWithTags(), birthDate: '1991-02-02' },
      fieldsToUpdate: ['birthDate'],
      user: USER,
    });
    expect(operations.map((op) => op.path)).toEqual(['/birthDate', '/meta/tag']);
  });

  it('skips fields the form left undefined instead of sending value-less operations', () => {
    const operations = getEditPatientInformationOperations({
      currentPatient: { ...patientWithTags(), contact: [{ name: { family: 'Kept' } }] },
      updatedPatientData: patientWithTags(),
      fieldsToUpdate: ['name', 'contact'],
      user: USER,
    });
    expect(operations.map((op) => op.path)).toEqual(['/name', '/meta/tag']);
  });
});
