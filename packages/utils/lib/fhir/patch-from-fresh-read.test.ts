import Oystehr from '@oystehr/sdk';
import { Patient } from 'fhir/r4b';
import { describe, expect, it, vi } from 'vitest';
import { patchFromFreshRead } from './resourcePatch';

const versionConflict = (): Error =>
  Object.assign(new Error('Test operation failed for {"op":"test","path":"/meta/versionId"}'), { code: 422 });

const patientAt = (versionId: string): Patient => ({ resourceType: 'Patient', id: 'p1', meta: { versionId } });

const clientWith = (get: ReturnType<typeof vi.fn>, patch: ReturnType<typeof vi.fn>): Oystehr =>
  ({ fhir: { get, patch } }) as unknown as Oystehr;

const setGender = (): [{ op: 'add'; path: string; value: string }] => [{ op: 'add', path: '/gender', value: 'other' }];

describe('patchFromFreshRead', () => {
  it('guards the patch with the version it read', async () => {
    const patch = vi.fn().mockResolvedValue(patientAt('v2'));
    await patchFromFreshRead<Patient>(
      clientWith(vi.fn().mockResolvedValue(patientAt('v1')), patch),
      'Patient',
      'p1',
      setGender
    );

    expect(patch).toHaveBeenCalledWith({
      resourceType: 'Patient',
      id: 'p1',
      operations: [{ op: 'test', path: '/meta/versionId', value: 'v1' }, ...setGender()],
    });
  });

  it('rebuilds the operations from a fresh read after a version conflict', async () => {
    const get = vi.fn().mockResolvedValueOnce(patientAt('v1')).mockResolvedValueOnce(patientAt('v2'));
    const patch = vi.fn().mockRejectedValueOnce(versionConflict()).mockResolvedValueOnce(patientAt('v3'));
    const build = vi.fn((_current: Patient) => setGender());

    await expect(patchFromFreshRead<Patient>(clientWith(get, patch), 'Patient', 'p1', build)).resolves.toEqual(
      patientAt('v3')
    );
    expect(build.mock.calls.map(([current]) => current.meta?.versionId)).toEqual(['v1', 'v2']);
  });

  it('gives up after the last attempt and rethrows other errors at once', async () => {
    const get = vi.fn().mockResolvedValue(patientAt('v1'));
    const conflicting = vi.fn().mockRejectedValue(versionConflict());
    await expect(
      patchFromFreshRead<Patient>(clientWith(get, conflicting), 'Patient', 'p1', setGender)
    ).rejects.toMatchObject({ code: 422 });
    expect(conflicting).toHaveBeenCalledTimes(2);

    const invalid = vi.fn().mockRejectedValue(Object.assign(new Error('Invalid resource'), { code: 422 }));
    await expect(patchFromFreshRead<Patient>(clientWith(get, invalid), 'Patient', 'p1', setGender)).rejects.toThrow(
      'Invalid resource'
    );
    expect(invalid).toHaveBeenCalledTimes(1);
  });

  it('returns the current resource without patching when there is nothing to change', async () => {
    const patch = vi.fn();
    await expect(
      patchFromFreshRead<Patient>(
        clientWith(vi.fn().mockResolvedValue(patientAt('v1')), patch),
        'Patient',
        'p1',
        () => []
      )
    ).resolves.toEqual(patientAt('v1'));
    expect(patch).not.toHaveBeenCalled();
  });
});
