import Oystehr, { User } from '@oystehr/sdk';
import { applyPatch, deepClone } from 'fast-json-patch';
import { Patient, QuestionnaireResponseItem } from 'fhir/r4b';
import { CRITICAL_CHANGE_SYSTEM } from 'utils/lib/fhir/helpers';
import { PATIENT_RECORD_QUESTIONNAIRE } from 'utils/lib/ottehr-config/patient-record';
import { describe, expect, it, vi } from 'vitest';
import {
  getPatientAccountPatchOperations,
  patchPatientFromAccountItems,
} from '../../src/ehr/patient-account/update/helpers';

const USER = { id: 'user-1', email: 'editor@example.com' } as User;

const patient: Patient = {
  resourceType: 'Patient',
  id: 'patient-1',
  meta: { tag: [{ system: 'unrelated', code: 'kept' }] },
  name: [{ use: 'official', given: ['Jane'], family: 'Doe' }],
};

const nameSection = (first: string, last: string): QuestionnaireResponseItem[] => [
  {
    linkId: 'patient-info-section',
    item: [
      { linkId: 'patient-first-name', answer: [{ valueString: first }] },
      { linkId: 'patient-last-name', answer: [{ valueString: last }] },
    ],
  },
];

const operationsFor = (items: QuestionnaireResponseItem[]): ReturnType<typeof getPatientAccountPatchOperations> =>
  getPatientAccountPatchOperations(items, PATIENT_RECORD_QUESTIONNAIRE(), patient, USER);

describe('getPatientAccountPatchOperations', () => {
  it('tags a Patient name change with the staff editor', () => {
    const ops = operationsFor(nameSection('Janet', 'Doe')).patient.patchOpsForDirectUpdate;
    const updated = applyPatch(deepClone(patient), ops).newDocument as Patient;

    expect(updated.name?.[0]).toMatchObject({ given: ['Janet'], family: 'Doe' });
    expect(updated.meta?.tag?.[0]).toEqual({ system: 'unrelated', code: 'kept' });
    expect(updated.meta?.tag?.find((tag) => tag.system === CRITICAL_CHANGE_SYSTEM)).toMatchObject({
      display: 'Staff editor@example.com',
      code: 'user-1',
    });
  });
});

describe('patchPatientFromAccountItems', () => {
  it('rebuilds the patch from a fresh read when the Patient changed since it was read', async () => {
    const concurrentTag = { system: 'concurrent', code: 'added' };
    const v1: Patient = { ...patient, meta: { ...patient.meta, versionId: 'v1' } };
    const v2: Patient = { ...patient, meta: { versionId: 'v2', tag: [...(patient.meta?.tag ?? []), concurrentTag] } };
    const versionConflict = Object.assign(new Error('Test operation failed for {"path":"/meta/versionId"}'), {
      code: 422,
    });
    const get = vi.fn().mockResolvedValueOnce(v1).mockResolvedValueOnce(v2);
    const patch = vi.fn().mockRejectedValueOnce(versionConflict).mockResolvedValueOnce(v2);
    const oystehr = { fhir: { get, patch } } as unknown as Oystehr;

    await patchPatientFromAccountItems(
      oystehr,
      'patient-1',
      nameSection('Janet', 'Doe'),
      PATIENT_RECORD_QUESTIONNAIRE(),
      USER
    );

    expect(patch.mock.calls.map((call) => call[0].operations[0])).toEqual([
      { op: 'test', path: '/meta/versionId', value: 'v1' },
      { op: 'test', path: '/meta/versionId', value: 'v2' },
    ]);
    const retried = applyPatch(deepClone(v2), patch.mock.calls[1][0].operations).newDocument as Patient;
    expect(retried.name?.[0]).toMatchObject({ given: ['Janet'] });
    expect(retried.meta?.tag).toContainEqual(concurrentTag);
    expect(retried.meta?.tag?.find((tag) => tag.system === CRITICAL_CHANGE_SYSTEM)).toMatchObject({ code: 'user-1' });
  });
});
