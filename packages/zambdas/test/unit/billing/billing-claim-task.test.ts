import { APIGatewayProxyResult } from 'aws-lambda';
import { applyPatch } from 'fast-json-patch';
import { Task } from 'fhir/r4b';
import { FRIENDLY_PATIENT_ID_SYSTEM_BASE } from 'utils/lib/fhir/constants';
import { BILLING_CLAIM_TASK_CODING } from 'utils/lib/types/data/billing/billing.constants';
import { INVALID_INPUT_ERROR } from 'utils/lib/types/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { index as createTask } from '../../../src/billing/create-billing-claim-task/index';
import { index as searchTasks } from '../../../src/billing/search-billing-claim-tasks';
import * as payers from '../../../src/billing/search-billing-claim-tasks/payers';
import { index as updateTask } from '../../../src/billing/update-billing-claim-task';
import { ZambdaInput } from '../../../src/shared/types/common';
import { wrapTaskHandler } from '../../../src/subscriptions/task/helpers';
import { index as runTask } from '../../../src/subscriptions/task/sub-billing-claim-task/index';

const { clinical, billing, createClaim } = vi.hoisted(() => ({
  clinical: { fhir: { search: vi.fn(), patch: vi.fn() } },
  billing: { fhir: { search: vi.fn(), create: vi.fn(), patch: vi.fn() }, zambda: { execute: vi.fn() } },
  createClaim: vi.fn(),
}));
vi.mock('../../../src/shared/auth', async (original) => ({
  ...(await original<object>()),
  checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('token'),
}));
vi.mock('../../../src/shared/helpers', async (original) => ({
  ...(await original<object>()),
  createClinicalOystehrClient: vi.fn(() => clinical),
}));
vi.mock('../../../src/billing/shared', async (original) => ({
  ...(await original<object>()),
  createBillingClient: vi.fn(() => billing),
}));
vi.mock('../../../src/billing/create-billing-claim-from-encounter/handler', () => ({
  createClaimFromEncounter: createClaim,
}));
vi.mock('../../../src/shared/errors', () => ({ sendErrors: vi.fn() }));

const encounterId = 'ed184c50-8001-4e45-89b9-ef848dfda958';
const patientId = '3f0c8a2e-6b1d-4c7a-9e2f-5d4b7a1c9e30';
const task: Task = {
  resourceType: 'Task',
  id: '6e13dbad-28d0-4d5b-8554-59ed0077ca35',
  meta: { versionId: '3' },
  intent: 'order',
  status: 'requested',
  code: { coding: [BILLING_CLAIM_TASK_CODING] },
  authoredOn: '2026-09-01T12:00:00Z',
  encounter: { reference: `Encounter/${encounterId}` },
};
const input = (body: unknown): ZambdaInput => ({
  headers: null,
  body: JSON.stringify(body),
  secrets: { ENVIRONMENT: 'local', PROJECT_ID: 'project-1' },
});
const invoke = (handler: typeof createTask, body: unknown): Promise<APIGatewayProxyResult> =>
  (handler as (input: ZambdaInput) => Promise<APIGatewayProxyResult>)(input(body));
const statuses = (): string[] => billing.fhir.patch.mock.calls.map(([request]) => request.operations[0].value);

describe('billing claim tasks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clinical.fhir.search.mockImplementation(async ({ resourceType }) => ({
      unbundle: () =>
        resourceType === 'Encounter'
          ? [{ resourceType: 'Encounter', id: encounterId, subject: { reference: 'Patient/patient-1' } }]
          : [],
    }));
    billing.fhir.create.mockImplementation(async (resource) => ({ ...resource, id: task.id }));
    billing.fhir.search.mockImplementation(async ({ resourceType }) => ({
      unbundle: () => (resourceType === 'Task' ? [{ ...task, status: 'failed' }] : []),
    }));
    billing.fhir.patch.mockResolvedValue(undefined);
    billing.zambda.execute.mockResolvedValue({ output: { encounters: {}, patientNames: {} } });
    createClaim.mockResolvedValue({ claimId: 'claim-1' });
  });

  it('creates a billing-owned task with clinical references and a creation timestamp', async () => {
    billing.fhir.search.mockResolvedValue({ unbundle: () => [] });
    const response = await invoke(createTask, { encounterId, patientId });
    expect(response.statusCode).toBe(200);
    expect(billing.fhir.create.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        resourceType: 'Task',
        status: 'requested',
        code: { coding: [BILLING_CLAIM_TASK_CODING] },
        for: { reference: `Patient/${patientId}` },
        encounter: task.encounter,
        authoredOn: expect.any(String),
      })
    );
    const { ifNoneExist } = billing.fhir.create.mock.calls[0][1];
    expect(ifNoneExist).toContainEqual({ name: 'encounter', value: task.encounter?.reference });
    expect(clinical.fhir.search).not.toHaveBeenCalled();
    expect(createClaim).not.toHaveBeenCalled();
  });

  it('reuses the failed task when the encounter is signed again', async () => {
    expect(JSON.parse((await invoke(createTask, { encounterId, patientId })).body)).toEqual({ taskId: task.id });
    const filters = billing.fhir.search.mock.lastCall![0].params;
    expect(filters.find(({ name }: { name: string }) => name === 'status').value.split(',')).toContain('failed');
    expect(billing.fhir.create).not.toHaveBeenCalled();
  });

  it('completes a retry when the claim was already saved', async () => {
    billing.fhir.search.mockResolvedValueOnce({ unbundle: () => [{ resourceType: 'Claim', id: 'existing' }] });
    expect((await invoke(runTask, task)).statusCode).toBe(200);
    expect(statuses()).toEqual(['in-progress', 'completed']);
    expect(createClaim).not.toHaveBeenCalled();
    expect(billing.fhir.patch.mock.lastCall![0].operations[1].value.text).toContain('Claim already exists');
  });

  it.each(['Claim', 'Task'])('reuses an existing %s instead of enqueueing again', async (type) => {
    billing.fhir.search.mockImplementation(async ({ resourceType }) => ({
      unbundle: () => (resourceType === type ? [{ resourceType, id: 'existing' }] : []),
    }));
    const response = await invoke(createTask, { encounterId, patientId });
    expect(JSON.parse(response.body)).toEqual({ [type === 'Claim' ? 'claimId' : 'taskId']: 'existing' });
    expect(billing.fhir.create).not.toHaveBeenCalled();
  });

  it.each([new Error('Unable to create claim'), INVALID_INPUT_ERROR('Service facility not found')])(
    'shows a failed task even without clinical records and retries it: $message',
    async (error) => {
      createClaim.mockRejectedValueOnce(error);
      expect((await invoke(runTask, task)).statusCode).toBeGreaterThanOrEqual(400);
      expect(statuses()).toEqual(['in-progress', 'failed']);
      const reason = error instanceof Error ? error.message : JSON.stringify(error);
      expect(billing.fhir.patch.mock.lastCall?.[0].operations[1].value.text).toBe(reason);

      const failedTask = { ...task, status: 'failed', statusReason: { text: reason } };
      billing.fhir.search.mockImplementation(async ({ resourceType }) => ({
        unbundle: () => (resourceType === 'Task' ? [failedTask] : []),
        total: 1,
      }));
      const listed = JSON.parse((await invoke(searchTasks, {})).body);
      expect(listed.tasks).toMatchObject([{ id: task.id, status: 'failed', error: error.message }]);

      expect((await invoke(updateTask, { taskId: task.id, action: 'retry' })).statusCode).toBe(200);
      const [request, options] = billing.fhir.patch.mock.lastCall!;
      expect(options).toEqual({ optimisticLockingVersionId: '3' });
      expect(applyPatch(structuredClone(failedTask), request.operations, true).newDocument).toEqual(task);
      expect(billing.fhir.create).not.toHaveBeenCalled();
      expect((await invoke(runTask, task)).statusCode).toBe(200);
      expect(statuses()).toEqual(['in-progress', 'failed', 'requested', 'in-progress', 'completed']);
      expect(createClaim).toHaveBeenCalledTimes(2);
      expect(createClaim).toHaveBeenCalledWith({ encounterId, secrets: input(null).secrets });
      expect(clinical.fhir.patch).not.toHaveBeenCalled();
    }
  );

  it.each([
    undefined,
    { code: { coding: [{ ...BILLING_CLAIM_TASK_CODING, code: 'send-claim' }] } },
    { code: { coding: [{ ...BILLING_CLAIM_TASK_CODING, system: 'https://example.com/other-task' }] } },
    { status: 'in-progress' },
    { status: 'completed' },
  ])('rejects missing, unrelated, or nonfailed retry tasks: %j', async (overrides) => {
    billing.fhir.search.mockResolvedValueOnce({
      unbundle: () => (overrides ? [{ ...task, status: 'failed', ...overrides }] : []),
    });
    expect((await invoke(updateTask, { taskId: task.id, action: 'retry' })).statusCode).toBe(400);
    expect(billing.fhir.patch).not.toHaveBeenCalled();
  });

  it('joins EHR visit summaries and patient names by ID with one lookup, never reading clinical FHIR', async () => {
    const first = { ...task, for: { reference: 'Patient/p1' } };
    const second = {
      ...task,
      id: 'task-2',
      for: { reference: 'Patient/p2' },
      encounter: { reference: 'Encounter/e2' },
    };
    billing.fhir.search.mockResolvedValueOnce({
      unbundle: () => [first, second, { ...first, id: 'task-3' }],
      total: 3,
    });
    billing.zambda.execute.mockResolvedValueOnce({
      output: {
        encounters: {
          [encounterId]: {
            date: '2026-09-01T09:00:00Z',
            appointmentId: 'a1',
            insurancePayers: [{ reference: 'Organization/clinical-payer', name: 'Acclaim' }],
          },
          e2: { date: '2026-09-02T12:00:00Z', insurancePayers: [] },
        },
        patientNames: { p1: 'Smith, Amy', p2: 'Jones, Ben' },
      },
    });
    const response = await invoke(searchTasks, {});
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body).tasks).toMatchObject([
      {
        id: task.id,
        patientName: 'Smith, Amy',
        encounterDate: '2026-09-01T09:00:00Z',
        appointmentId: 'a1',
        payerNames: ['Acclaim'],
      },
      { id: 'task-2', patientName: 'Jones, Ben', encounterDate: '2026-09-02T12:00:00Z', payerNames: [] },
      { id: 'task-3', patientName: 'Smith, Amy', encounterDate: '2026-09-01T09:00:00Z', appointmentId: 'a1' },
    ]);
    expect(billing.zambda.execute).toHaveBeenCalledTimes(1);
    expect(billing.zambda.execute).toHaveBeenCalledWith({
      id: 'get-encounter-billing-summaries',
      encounterIds: [encounterId, 'e2'],
      patientIds: ['p1', 'p2'],
    });
    expect(clinical.fhir.search).not.toHaveBeenCalled();
    expect(billing.fhir.search.mock.calls.map(([request]) => request.resourceType)).toEqual(['Task']);
    expect(clinical.fhir.patch).not.toHaveBeenCalled();
    expect(billing.fhir.patch).not.toHaveBeenCalled();
  });

  it('applies status, creation dates, patient, and pagination filters even on an empty page', async () => {
    const filters = {
      status: 'failed',
      createdFrom: '2026-09-01',
      createdTo: '2026-09-17',
      patientId: encounterId,
      patientIdentifier: '1000123',
      offset: 50,
      pageSize: 10,
    };
    billing.fhir.search.mockResolvedValueOnce({ unbundle: () => [], total: 38 });
    const response = await invoke(searchTasks, filters);
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ tasks: [], total: 38, offset: 50, pageSize: 10 });
    expect(billing.zambda.execute).not.toHaveBeenCalled();
    expect(billing.fhir.search.mock.lastCall?.[0].params).toEqual(
      expect.arrayContaining([
        { name: 'code', value: `${BILLING_CLAIM_TASK_CODING.system}|${BILLING_CLAIM_TASK_CODING.code}` },
        { name: 'status', value: 'failed' },
        { name: 'authored-on', value: 'ge2026-09-01' },
        { name: 'authored-on', value: 'le2026-09-17' },
        { name: 'subject', value: `Patient/${encounterId}` },
        { name: 'subject:Patient.identifier', value: `${FRIENDLY_PATIENT_ID_SYSTEM_BASE}/project-1|1000123` },
        { name: '_count', value: '10' },
        { name: '_offset', value: '50' },
      ])
    );
  });

  it.each([
    { patientName: ' Amy  Smith ', terms: ['Amy', 'Smith'] },
    { patientName: 'Smith, Amy', terms: ['Smith', 'Amy'] },
    { patientName: 'mit', terms: ['mit'] },
    { patientName: 'A|B', terms: ['A\\|B'] },
  ])('filters by full or partial patient name before pagination: $patientName', async ({ patientName, terms }) => {
    billing.fhir.search.mockResolvedValueOnce({ unbundle: () => [], total: 0 });
    const response = await invoke(searchTasks, { patientName, offset: 25 });
    expect(response.statusCode).toBe(200);
    const filters = billing.fhir.search.mock.lastCall?.[0].params;
    expect(filters.filter(({ name }: { name: string }) => name === 'subject:Patient.name:contains')).toEqual(
      terms.map((value) => ({ name: 'subject:Patient.name:contains', value }))
    );
  });

  it('bounds payer search to 1,000 tasks and reports incomplete results', async () => {
    const payerLookup = vi.spyOn(payers, 'getClaimTaskPayerNames');
    payerLookup.mockResolvedValue(new Map([[encounterId, ['Acclaim']]]));
    billing.fhir.search.mockImplementation(async ({ params }) => {
      const offset = Number(params.find(({ name }: { name: string }) => name === '_offset').value);
      const tasks = Array.from({ length: Math.min(100, 1002 - offset) }, (_, i) => ({
        ...task,
        id: `task-${offset + i}`,
        encounter: offset + i >= 999 ? task.encounter : undefined,
      }));
      return { unbundle: () => tasks, link: [{ relation: 'next', url: 'next' }] };
    });
    const result = JSON.parse((await invoke(searchTasks, { payerName: 'accl', offset: 0, pageSize: 1 })).body);
    payerLookup.mockRestore();
    expect(result).toMatchObject({ total: 1, tasks: [{ id: 'task-999' }], incomplete: true });
    expect(billing.fhir.search).toHaveBeenCalledTimes(10);
  });

  it('preserves the clinical client and error format for existing task handlers', async () => {
    const error = INVALID_INPUT_ERROR('Existing failure');
    const legacyHandler = wrapTaskHandler('legacy-task', vi.fn().mockRejectedValue(error));
    expect((await invoke(legacyHandler, task)).statusCode).toBe(400);
    expect(clinical.fhir.patch.mock.lastCall?.[0].operations[1].value.text).toBe(JSON.stringify(error));
    expect(billing.fhir.patch).not.toHaveBeenCalled();
  });
});
