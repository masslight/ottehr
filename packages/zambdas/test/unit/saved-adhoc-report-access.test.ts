import Oystehr, { User } from '@oystehr/sdk';
import { Basic } from 'fhir/r4b';
import { BILLING_CLAIMS_DATASET_ID } from 'utils/lib/types/adhoc/datasets/billing-claims';
import { SavedAdHocReportDefinition } from 'utils/lib/types/adhoc/saved/saved.types';
import { RoleType } from 'utils/lib/types/api/user.types';
import { NOT_AUTHORIZED } from 'utils/lib/types/errors';
import { describe, expect, it, vi } from 'vitest';
import {
  makeSavedAdHocReportBasic,
  parseSavedAdHocReportBasic,
  requireAdHocDatasetAccess,
} from '../../src/shared/saved-adhoc-report';

const definition: SavedAdHocReportDefinition = {
  name: 'Patients per provider',
  datasetId: 'encounters-comprehensive',
  criteria: { dateRange: 'last-30-days', options: { vitals: true, charting: false } },
  request: 'patients per provider',
  code: 'return null;',
};

const dateRange = { start: '2026-10-01T00:00:00.000-04:00', end: '2026-10-19T23:59:59.999-04:00' };

const userWith = (...roles: RoleType[]): User =>
  ({ profile: 'Practitioner/user-1', roles: roles.map((name) => ({ name })) }) as unknown as User;

const savedBasic = (roles: RoleType[], saved: SavedAdHocReportDefinition = definition): Basic => ({
  ...makeSavedAdHocReportBasic(saved, roles),
  id: 'report-1',
});

const oystehrWith = (basic?: Basic): Oystehr =>
  ({ fhir: { search: vi.fn(async () => ({ unbundle: () => (basic ? [basic] : []) })) } }) as unknown as Oystehr;

describe('saved ad-hoc report roles', () => {
  it('round-trips the assigned roles and always includes the view roles', () => {
    expect(parseSavedAdHocReportBasic(savedBasic([RoleType.Manager, RoleType.Staff]))?.roles).toEqual([
      RoleType.Administrator,
      RoleType.Manager,
      RoleType.Staff,
    ]);
  });

  it('opens a report saved without roles to the view roles alone', () => {
    expect(parseSavedAdHocReportBasic(savedBasic([]))?.roles).toEqual([RoleType.Administrator]);
  });
});

describe('requireAdHocDatasetAccess', () => {
  const start = { datasetId: definition.datasetId, dateRange, options: { vitals: true }, savedReportId: 'report-1' };
  const manager = userWith(RoleType.Manager);

  it('lets a view role fetch any dataset without a saved report', async () => {
    await expect(
      requireAdHocDatasetAccess(oystehrWith(), userWith(RoleType.Administrator), { datasetId: 'patients', dateRange })
    ).resolves.toBeUndefined();
  });

  it('lets an assigned role fetch the saved report dataset within its layers', async () => {
    await expect(
      requireAdHocDatasetAccess(oystehrWith(savedBasic([RoleType.Manager])), manager, start)
    ).resolves.toBeUndefined();
  });

  it.each([
    ['no saved report is named', savedBasic([RoleType.Manager]), { ...start, savedReportId: undefined }],
    ['the saved report does not exist', undefined, start],
    ['the role is not assigned', savedBasic([RoleType.Staff]), start],
    ['another dataset is requested', savedBasic([RoleType.Manager]), { ...start, datasetId: 'patients' }],
    [
      'a layer the report did not save is requested',
      savedBasic([RoleType.Manager]),
      { ...start, options: { charting: true } },
    ],
  ])('rejects when %s', async (_case, basic, input) => {
    await expect(requireAdHocDatasetAccess(oystehrWith(basic), manager, input)).rejects.toBe(NOT_AUTHORIZED);
  });
});

describe('requireAdHocDatasetAccess for a report saved without layers', () => {
  const manager = userWith(RoleType.Manager);
  const claimsReport = savedBasic([RoleType.Manager], {
    ...definition,
    datasetId: BILLING_CLAIMS_DATASET_ID,
    criteria: { dateRange: 'last-30-days' },
  });
  const start = { datasetId: BILLING_CLAIMS_DATASET_ID, dateRange, savedReportId: 'report-1' };

  it('allows the dataset default layers', async () => {
    await expect(
      requireAdHocDatasetAccess(oystehrWith(claimsReport), manager, { ...start, options: { codes: true } })
    ).resolves.toBeUndefined();
  });

  it('rejects a layer that is not on by default', async () => {
    await expect(
      requireAdHocDatasetAccess(oystehrWith(claimsReport), manager, { ...start, options: { history: true } })
    ).rejects.toBe(NOT_AUTHORIZED);
  });
});
