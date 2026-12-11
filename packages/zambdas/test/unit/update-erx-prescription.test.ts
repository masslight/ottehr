import { APIGatewayProxyResult } from 'aws-lambda';
import { Operation } from 'fast-json-patch';
import { Annotation, MedicationRequest, MedicationStatement, Provenance } from 'fhir/r4b';
import {
  ERX_MEDICATION_META_TAG_CODE,
  FHIR_EXTENSION,
  MEDICATION_STATEMENT_STATUS_PROVENANCE_CODING,
  PRESCRIBED_MEDICATION_META_TAG_CODE,
} from 'utils/lib/fhir/constants';
import { UpdateErxPrescriptionResponse } from 'utils/lib/types/api/erx.types';
import { RoleType } from 'utils/lib/types/api/user.types';
import { APIErrorCode, NOT_AUTHORIZED } from 'utils/lib/types/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZambdaInput } from '../../src/shared/types/common';
import { createMockSecrets, createMockZambdaInput } from './validate-request-parameters/helpers';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  search: vi.fn(),
  get: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('../../src/shared/auth', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('mock-token'),
  // As auth.ts's own, with the signed-in user mocked (its getUser call is internal to the module).
  requireUserWithRole: async (_token: string, _secrets: unknown, allowed: string[]) => {
    const user = await mocks.getUser();
    if (!user?.roles?.some((role: { name: string }) => allowed.includes(role.name))) throw NOT_AUTHORIZED;
    return user;
  },
}));
vi.mock('../../src/shared/helpers', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  createClinicalOystehrClient: vi.fn(() => ({
    fhir: { search: mocks.search, get: mocks.get, transaction: mocks.transaction },
  })),
}));
vi.mock('../../src/shared/sentry', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  wrapHandler: (_name: string, fn: (...args: unknown[]) => unknown) => fn,
}));

import { index } from '../../src/ehr/update-erx-prescription';

const INVALID = { code: APIErrorCode.INVALID_INPUT };
const MR_ID = '5f1c3c3e-7a1e-4f3b-9d1e-2a6b8c9d0e1f';
const OTHER_MR_ID = '0b1f0d2e-3c4b-4a5d-8e6f-7a8b9c0d1e2f';
const ENCOUNTER = 'Encounter/enc-1';
const MARKER = 'Patient could not confirm dosage';
const userWith = (role: RoleType): unknown => ({
  id: 'user-1',
  name: 'jamie@example.com',
  profile: 'Practitioner/prac-1',
  roles: [{ name: role }],
});

const medicationRequest: MedicationRequest = {
  resourceType: 'MedicationRequest',
  id: MR_ID,
  status: 'active',
  intent: 'order',
  meta: { tag: [{ code: ERX_MEDICATION_META_TAG_CODE }] },
  subject: { reference: 'Patient/pat-1' },
  encounter: { reference: ENCOUNTER },
};
const statementFor = (basedOnId: string, overrides: Partial<MedicationStatement> = {}): MedicationStatement => ({
  resourceType: 'MedicationStatement',
  id: `ms-${basedOnId}`,
  status: 'active',
  meta: { tag: [{ code: PRESCRIBED_MEDICATION_META_TAG_CODE }] },
  basedOn: [{ reference: `MedicationRequest/${basedOnId}` }],
  subject: { reference: 'Patient/pat-1' },
  context: { reference: ENCOUNTER },
  ...overrides,
});
const staffNote = (text: string): Annotation => ({
  text,
  authorReference: { reference: 'Practitioner/prac-2', display: 'Lee, Sam' },
  extension: [{ url: FHIR_EXTENSION.MedicationStatement.staffNote.url, valueBoolean: true }],
});

const fhir = (found: {
  medicationRequests?: MedicationRequest[];
  statements?: MedicationStatement[];
  provenances?: Provenance[];
}): void => {
  mocks.search.mockImplementation(async ({ resourceType }: { resourceType: string }) => ({
    unbundle: () =>
      resourceType === 'MedicationRequest'
        ? found.medicationRequests ?? [medicationRequest]
        : resourceType === 'MedicationStatement'
        ? found.statements ?? [statementFor(MR_ID)]
        : found.provenances ?? [],
  }));
};
const call = async (body: unknown): Promise<UpdateErxPrescriptionResponse> => {
  const result = await (index as (input: ZambdaInput) => Promise<APIGatewayProxyResult>)(
    createMockZambdaInput(body, { secrets: createMockSecrets() })
  );
  return JSON.parse(result.body);
};
const written = (): { operations: Operation[]; provenance?: Provenance } => {
  const requests = mocks.transaction.mock.calls[0][0].requests as {
    method: string;
    url: string;
    resource: { data?: string } & Partial<Provenance>;
  }[];
  const patch = requests.find((request) => request.method === 'PATCH')!;
  expect(patch.url).toBe(`/MedicationStatement/ms-${MR_ID}`);
  return {
    operations: JSON.parse(decodeURIComponent(escape(atob(patch.resource.data!)))),
    provenance: requests.find((request) => request.method === 'POST')?.resource as Provenance | undefined,
  };
};

describe('update-erx-prescription', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue(userWith(RoleType.Staff));
    mocks.get.mockResolvedValue({
      resourceType: 'Practitioner',
      id: 'prac-1',
      name: [{ given: ['Jamie'], family: 'Rivera' }],
    });
    mocks.transaction.mockResolvedValue({ resourceType: 'Bundle', type: 'transaction-response' });
    fhir({});
  });

  describe('validation', () => {
    it('refuses a missing or malformed prescription id, before looking anything up', async () => {
      await expect(call({ status: 'stopped' })).rejects.toMatchObject(INVALID);
      await expect(call({ medicationRequestId: 'MedicationRequest?_id=x', status: 'stopped' })).rejects.toMatchObject(
        INVALID
      );
      expect(mocks.search).not.toHaveBeenCalled();
    });

    it('refuses a request with neither a status nor a note, a status it does not know, and a long note', async () => {
      await expect(call({ medicationRequestId: MR_ID })).rejects.toMatchObject(INVALID);
      await expect(call({ medicationRequestId: MR_ID, status: 'completed' })).rejects.toMatchObject(INVALID);
      await expect(call({ medicationRequestId: MR_ID, note: 'x'.repeat(161) })).rejects.toMatchObject(INVALID);
      expect(mocks.search).not.toHaveBeenCalled();
    });
  });

  describe('who may', () => {
    it('refuses Billing Admin and a patient before looking anything up', async () => {
      mocks.getUser.mockResolvedValue(userWith(RoleType.BillingAdmin));
      await expect(call({ medicationRequestId: MR_ID, status: 'stopped' })).rejects.toEqual(NOT_AUTHORIZED);
      mocks.getUser.mockResolvedValue({ id: 'u', name: '+15555550123', profile: 'Patient/p', roles: [] });
      await expect(call({ medicationRequestId: MR_ID, status: 'stopped' })).rejects.toEqual(NOT_AUTHORIZED);
      expect(mocks.search).not.toHaveBeenCalled();
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it('lets every chart role, Customer Support included', async () => {
      for (const role of [
        RoleType.Administrator,
        RoleType.Manager,
        RoleType.CustomerSupport,
        RoleType.Staff,
        RoleType.Provider,
        RoleType.Clinician,
      ]) {
        mocks.getUser.mockResolvedValue(userWith(role));
        await expect(call({ medicationRequestId: MR_ID, status: 'stopped' })).resolves.toMatchObject({
          statement: { status: 'stopped' },
        });
      }
    });
  });

  describe('finding the statement', () => {
    it('looks the prescription up by its id and the eRx tag only', async () => {
      await call({ medicationRequestId: MR_ID, status: 'stopped' });
      expect(mocks.search).toHaveBeenCalledWith({
        resourceType: 'MedicationRequest',
        params: [
          { name: '_id', value: MR_ID },
          { name: '_tag', value: ERX_MEDICATION_META_TAG_CODE },
        ],
      });
      expect(mocks.search).toHaveBeenCalledWith({
        resourceType: 'MedicationStatement',
        params: [
          { name: 'context', value: ENCOUNTER },
          { name: '_tag', value: PRESCRIBED_MEDICATION_META_TAG_CODE },
        ],
      });
    });

    it('gives a missing prescription the same error as a refused role, and writes nothing', async () => {
      mocks.getUser.mockResolvedValue(userWith(RoleType.BillingAdmin));
      const refused = await call({ medicationRequestId: MR_ID, status: 'stopped' }).catch((error) => error);
      mocks.getUser.mockResolvedValue(userWith(RoleType.Staff));
      fhir({ medicationRequests: [] });
      const missing = await call({ medicationRequestId: MR_ID, status: 'stopped' }).catch((error) => error);
      expect(refused).toEqual(NOT_AUTHORIZED);
      expect(missing).toEqual(refused);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it('never touches a statement based on another prescription, or one without the prescribed tag', async () => {
      fhir({ statements: [statementFor(OTHER_MR_ID), statementFor(MR_ID, { meta: { tag: [{ code: 'other' }] } })] });
      await expect(call({ medicationRequestId: MR_ID, status: 'stopped' })).rejects.toEqual(NOT_AUTHORIZED);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    // The same error as a missing id, so the reply never tells a caller the id is a real eRx prescription.
    it('gives a real prescription without a statement the same error as a missing one, and writes nothing', async () => {
      fhir({ statements: [] });
      const noStatement = await call({ medicationRequestId: MR_ID, note: 'x' }).catch((error) => error);
      fhir({ medicationRequests: [] });
      const missing = await call({ medicationRequestId: MR_ID, note: 'x' }).catch((error) => error);
      expect(noStatement).toEqual(NOT_AUTHORIZED);
      expect(noStatement).toEqual(missing);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });
  });

  describe('writing', () => {
    it('patches the status and records who changed it in one transaction', async () => {
      const response = await call({ medicationRequestId: MR_ID, status: 'stopped' });
      const { operations, provenance } = written();
      expect(operations).toEqual([{ op: 'replace', path: '/status', value: 'stopped' }]);
      expect(provenance).toMatchObject({
        resourceType: 'Provenance',
        activity: { coding: [MEDICATION_STATEMENT_STATUS_PROVENANCE_CODING] },
        target: [{ reference: `MedicationStatement/ms-${MR_ID}` }],
        agent: [{ who: { reference: 'Practitioner/prac-1', display: 'Rivera, Jamie' } }],
      });
      expect(response.statement).toMatchObject({
        id: `ms-${MR_ID}`,
        status: 'stopped',
        statusChanges: [{ status: 'stopped', by: 'Rivera, Jamie', at: provenance!.recorded }],
      });
      expect(response.statement.note).toBeUndefined();
    });

    it('writes nothing when the status is already what was asked, and answers who last changed it', async () => {
      const earlier: Provenance = {
        resourceType: 'Provenance',
        activity: { coding: [MEDICATION_STATEMENT_STATUS_PROVENANCE_CODING] },
        target: [{ reference: `MedicationStatement/ms-${MR_ID}/_history/2` }],
        recorded: '2026-10-20T15:00:00.000Z',
        agent: [{ who: { reference: 'Practitioner/prac-2', display: 'Lee, Sam' } }],
      };
      fhir({ statements: [statementFor(MR_ID, { status: 'stopped' })], provenances: [earlier] });
      const response = await call({ medicationRequestId: MR_ID, status: 'stopped' });
      expect(mocks.transaction).not.toHaveBeenCalled();
      expect(response.statement).toEqual({
        id: `ms-${MR_ID}`,
        status: 'stopped',
        statusChanges: [{ status: 'stopped', by: 'Lee, Sam', at: '2026-10-20T15:00:00.000Z' }],
      });
    });

    // Each switch writes one, only when the status changes, so they alternate back from the current status.
    it('answers every time staff switched it, oldest first', async () => {
      const switched = (recorded: string, display: string): Provenance => ({
        resourceType: 'Provenance',
        activity: { coding: [MEDICATION_STATEMENT_STATUS_PROVENANCE_CODING] },
        target: [{ reference: `MedicationStatement/ms-${MR_ID}` }],
        recorded,
        agent: [{ who: { display } }],
      });
      fhir({
        statements: [statementFor(MR_ID, { status: 'active' })],
        provenances: [
          switched('2026-10-22T15:00:00.000Z', 'Lee, Sam'),
          switched('2026-10-20T15:00:00.000Z', 'Rivera, Jamie'),
          switched('2026-10-21T15:00:00.000Z', 'Lee, Sam'),
        ],
      });
      const response = await call({ medicationRequestId: MR_ID, status: 'stopped' });
      expect(response.statement.statusChanges?.map(({ status, by }) => `${status} ${by}`)).toEqual([
        'active Rivera, Jamie',
        'stopped Lee, Sam',
        'active Lee, Sam',
        'stopped Rivera, Jamie',
      ]);
    });

    it('adds the note as its own marked annotation beside an intake marker note', async () => {
      fhir({ statements: [statementFor(MR_ID, { note: [{ text: MARKER }] })] });
      const response = await call({ medicationRequestId: MR_ID, note: '  Mom says finished 11/14 ' });
      const { operations, provenance } = written();
      expect(provenance).toBeUndefined();
      expect(operations).toEqual([
        {
          op: 'add',
          path: '/note/-',
          value: expect.objectContaining({
            text: 'Mom says finished 11/14',
            authorReference: { reference: 'Practitioner/prac-1', display: 'Rivera, Jamie' },
            extension: [{ url: FHIR_EXTENSION.MedicationStatement.staffNote.url, valueBoolean: true }],
          }),
        },
      ]);
      expect(response.statement.note).toBe('Mom says finished 11/14');
    });

    it('replaces the one staff note, and an empty note removes it', async () => {
      fhir({ statements: [statementFor(MR_ID, { note: [{ text: MARKER }, staffNote('Old')] })] });
      await call({ medicationRequestId: MR_ID, note: 'New' });
      expect(written().operations).toEqual([
        { op: 'replace', path: '/note/1', value: expect.objectContaining({ text: 'New' }) },
      ]);
      mocks.transaction.mockClear();
      const response = await call({ medicationRequestId: MR_ID, note: '' });
      expect(written().operations).toEqual([{ op: 'remove', path: '/note/1' }]);
      expect(response.statement.note).toBeUndefined();
    });

    it('removes the whole note list when the staff note was the only one', async () => {
      fhir({ statements: [statementFor(MR_ID, { note: [staffNote('Old')] })] });
      await call({ medicationRequestId: MR_ID, note: '   ' });
      expect(written().operations).toEqual([{ op: 'remove', path: '/note' }]);
    });

    it('saves a status and a note together', async () => {
      const response = await call({ medicationRequestId: MR_ID, status: 'stopped', note: 'Rash' });
      const { operations, provenance } = written();
      expect(operations).toEqual([
        { op: 'replace', path: '/status', value: 'stopped' },
        { op: 'add', path: '/note', value: [expect.objectContaining({ text: 'Rash' })] },
      ]);
      expect(provenance).toBeDefined();
      expect(response.statement).toMatchObject({
        status: 'stopped',
        note: 'Rash',
        statusChanges: [{ status: 'stopped', by: 'Rivera, Jamie' }],
      });
    });
  });
});
