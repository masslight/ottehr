import type { APIGatewayProxyResult } from 'aws-lambda';
import type { Operation } from 'fast-json-patch';
import { Task, TaskInput } from 'fhir/r4b';
import { RcmTaskCodings } from 'utils/lib/fhir/constants';
import { ottehrCodeSystemUrl } from 'utils/lib/fhir/systemUrls';
import {
  INVOICE_TASK_CLAIM_ID_IDENTIFIER_SYSTEM,
  invoiceTaskSourceTag,
  ZERO_BALANCE_BUSINESS_STATUS,
  ZERO_BALANCE_BUSINESS_STATUS_CODE,
} from 'utils/lib/types/api/invoicing.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';

const mockZambdaExecute = vi.fn();
const mockClinicalClient = {
  fhir: {
    search: vi.fn(),
    patch: vi.fn(),
    get: vi.fn(),
  },
  zambda: {
    execute: (...args: unknown[]) => mockZambdaExecute(...args),
  },
};
const mockGetOrCreateCandidApiClient = vi.fn();
const mockSendWarning = vi.fn();

vi.mock('../../src/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('mock-token'),
  };
});

vi.mock('../../src/shared/helpers', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createClinicalOystehrClient: vi.fn(() => mockClinicalClient),
  };
});

vi.mock('../../src/shared/errors', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    sendWarning: (...args: unknown[]) => mockSendWarning(...args),
  };
});

vi.mock('../../src/shared/sentry', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    wrapHandler: (_name: string, fn: (...args: unknown[]) => unknown) => fn,
  };
});

vi.mock('utils/lib/helpers/candidApi', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getOrCreateCandidApiClient: (...args: unknown[]) => mockGetOrCreateCandidApiClient(...args),
  };
});

type ZambdaHandler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;

let handler!: ZambdaHandler;

const billingTask = (overrides: Partial<Task> = {}): Task =>
  ({
    resourceType: 'Task',
    id: 'task-1',
    status: 'requested',
    intent: 'order',
    code: RcmTaskCodings.sendInvoiceToPatient,
    encounter: {
      reference: 'Encounter/enc-1',
    },
    authoredOn: '2026-07-01T00:00:00Z',
    meta: {
      // The handler patches under this version, so it has to be present for the lock to be exercised.
      versionId: '7',
      tag: [invoiceTaskSourceTag('ottehr-billing')],
    },
    identifier: [
      {
        system: INVOICE_TASK_CLAIM_ID_IDENTIFIER_SYSTEM,
        value: 'claim-1',
      },
    ],
    ...overrides,
  }) as Task;

const arItem = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  claimId: 'claim-1',
  patientId: 'pat-1',
  patientName: 'Test, Katie',
  patientDob: '1990-01-15',
  encounterId: 'enc-1',
  appointmentId: 'appt-1',
  serviceDate: '2026-07-01',
  finalizationDate: '2026-07-10T12:00:00.000Z',
  billed: 100,
  allowed: 80,
  insurancePaid: 54.5,
  patientResp: 25.5,
  patientPaid: 0,
  balance: 25.5,
  adjudicated: true,
  ...overrides,
});

/**
 * `task` is the subscription payload; `stored` is what the handler will read back from FHIR right
 * before patching. They differ when a concurrent write has moved the resource on. Pass an array to
 * make successive reads differ — the handler re-reads once per optimistic-locking retry, and the last
 * entry answers every read after that.
 */
const runHandler = (task: Task, stored: Task | Task[] = task): Promise<APIGatewayProxyResult> => {
  const reads = Array.isArray(stored) ? stored : [stored];
  reads.slice(0, -1).forEach((read) => mockClinicalClient.fhir.get.mockResolvedValueOnce(read));
  mockClinicalClient.fhir.get.mockResolvedValue(reads[reads.length - 1]);
  return handler({
    headers: null,
    body: JSON.stringify(task),
    secrets: {
      PROJECT_ID: 'test-project',
      ENVIRONMENT: 'test',
    },
  });
};

const patchedOperations = (callIndex = 0): Operation[] =>
  mockClinicalClient.fhir.patch.mock.calls[callIndex][0].operations as Operation[];

const patchedInputEntry = (code: string): TaskInput | undefined => {
  const inputOp = patchedOperations().find((op) => op.path === '/input') as { value: TaskInput[] } | undefined;
  return inputOp?.value.find((entry) => entry.type.coding?.some((coding) => coding.code === code));
};

const nonZeroBalanceAr = (): void => {
  mockZambdaExecute.mockResolvedValue({
    output: {
      claims: [arItem()],
      total: 1,
      offset: 0,
      pageSize: 25,
    },
  });
};

describe('sub-refresh-invoice-task', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    mockClinicalClient.fhir.patch.mockResolvedValue({});
    ({ index: handler } = (await import('../../src/subscriptions/task/sub-refresh-invoice-task/index')) as unknown as {
      index: ZambdaHandler;
    });
  });

  it('refreshes a billing-sourced task from patient AR without touching Candid', async () => {
    mockZambdaExecute.mockResolvedValue({
      output: {
        claims: [arItem()],
        total: 1,
        offset: 0,
        pageSize: 25,
      },
    });

    const result = await runHandler(billingTask());

    expect(JSON.parse(result.body).message).toContain('successfully updated');
    expect(mockGetOrCreateCandidApiClient).not.toHaveBeenCalled();
    expect(mockZambdaExecute).toHaveBeenCalledWith({
      id: 'search-billing-patient-ar-claims',
      claimIds: ['claim-1'],
      includeZeroBalance: true,
    });

    expect(patchedInputEntry('amountCents')?.valueString).toBe('2550');
    const authoredOnOp = patchedOperations().find((op) => op.path === '/authoredOn') as
      | {
          op: string;
          value: string;
        }
      | undefined;
    expect(authoredOnOp).toEqual(
      expect.objectContaining({
        op: 'replace',
        value: '2026-07-10T12:00:00.000Z',
      })
    );
    const statusOp = patchedOperations().find((op) => op.path === '/status') as { value: string } | undefined;
    expect(statusOp?.value).toBe('ready');
  });

  it('marks a billing task zero-balance when the claim balance drops to $0', async () => {
    mockZambdaExecute.mockResolvedValue({
      output: {
        claims: [
          arItem({
            balance: 0,
          }),
        ],
        total: 1,
        offset: 0,
        pageSize: 25,
      },
    });

    await runHandler(billingTask());

    const businessStatusOp = patchedOperations().find((op) => op.path === '/businessStatus') as
      | {
          op: string;
          value: {
            coding: {
              code: string;
            }[];
          };
        }
      | undefined;
    expect(businessStatusOp?.op).toBe('add');
    expect(businessStatusOp?.value.coding[0].code).toBe(ZERO_BALANCE_BUSINESS_STATUS_CODE);
  });

  it('fails a billing task whose claim left patient AR', async () => {
    mockZambdaExecute.mockResolvedValue({
      output: {
        claims: [],
        total: 0,
        offset: 0,
        pageSize: 25,
      },
    });

    const result = await runHandler(billingTask());

    expect(JSON.parse(result.body).message).toContain('no patient AR claim');
    expect(patchedOperations()).toEqual([
      {
        op: 'replace',
        path: '/status',
        value: 'failed',
      },
    ]);
  });

  it('skips the businessStatus removal when the stored task no longer carries one', async () => {
    nonZeroBalanceAr();

    // A duplicate delivery: the payload still shows the zero-balance flag an earlier run removed.
    await runHandler(billingTask({ businessStatus: ZERO_BALANCE_BUSINESS_STATUS }), billingTask());

    expect(mockClinicalClient.fhir.patch).toHaveBeenCalledTimes(1);
    expect(patchedOperations().find((op) => op.path === '/businessStatus')).toBeUndefined();
  });

  it('adds rather than replaces paths the stored task is missing', async () => {
    nonZeroBalanceAr();

    await runHandler(billingTask(), billingTask({ authoredOn: undefined }));

    const authoredOnOp = patchedOperations().find((op) => op.path === '/authoredOn') as { op: string } | undefined;
    expect(authoredOnOp?.op).toBe('add');
  });

  it('patches under the version it read', async () => {
    nonZeroBalanceAr();

    await runHandler(billingTask(), billingTask({ meta: { versionId: '9' } }));

    expect(mockClinicalClient.fhir.patch.mock.calls[0][1]).toEqual({ optimisticLockingVersionId: '9' });
  });

  it('recomputes the patch against the winning write when the optimistic lock rejects it', async () => {
    nonZeroBalanceAr();
    mockClinicalClient.fhir.patch.mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 412 }));

    // The read that built the first patch still saw the zero-balance flag; the write that beat us to
    // it had already cleared the flag and recorded a successful send.
    await runHandler(billingTask(), [
      billingTask({ businessStatus: ZERO_BALANCE_BUSINESS_STATUS }),
      billingTask({
        businessStatus: undefined,
        output: [{ type: RcmTaskCodings.sendInvoiceOutputInvoiceId, valueString: 'invoice-1' }],
      }),
    ]);

    expect(patchedOperations(0)).toContainEqual({ op: 'remove', path: '/businessStatus' });

    // The remove is gone because the field is, and the status follows the output the winner wrote
    // rather than the "ready" the first attempt derived.
    const retriedOperations = patchedOperations(1);
    expect(retriedOperations.find((op) => op.path === '/businessStatus')).toBeUndefined();
    expect(retriedOperations).toContainEqual({ op: 'replace', path: '/status', value: 'completed' });
    expect(retriedOperations.some((op) => op.path === '/input')).toBe(true);
  });

  it('reports an unqualified success', async () => {
    nonZeroBalanceAr();

    const result = await runHandler(billingTask({ businessStatus: ZERO_BALANCE_BUSINESS_STATUS }));

    expect(mockClinicalClient.fhir.patch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(result.body).message).toBe('Task was successfully updated.');
  });

  it('propagates patch failures that are not version conflicts', async () => {
    nonZeroBalanceAr();
    mockClinicalClient.fhir.patch.mockRejectedValue(Object.assign(new Error('bad path'), { code: 422 }));

    await expect(runHandler(billingTask({ businessStatus: ZERO_BALANCE_BUSINESS_STATUS }))).rejects.toThrow('bad path');
    // The catch block makes a second patch call to record the error on the task, then re-throws.
    expect(mockClinicalClient.fhir.patch).toHaveBeenCalledTimes(2);
  });

  it('gives up rather than retrying a conflict forever', async () => {
    nonZeroBalanceAr();
    mockClinicalClient.fhir.patch.mockRejectedValue(Object.assign(new Error('conflict'), { code: 412 }));

    await expect(runHandler(billingTask())).rejects.toThrow('conflict');
    // 3 retries from patchWithOptimisticLock (happy path) + 3 from patchWithOptimisticLock inside
    // updateTaskStatusAndOutput (catch block), since the lock is permanently rejected.
    expect(mockClinicalClient.fhir.patch).toHaveBeenCalledTimes(6);
  });

  it('derives the status from the stored task output, not the queued payload', async () => {
    nonZeroBalanceAr();

    // A send completed after this refresh event was queued: the payload predates its output.
    const storedTask = billingTask({
      output: [{ type: RcmTaskCodings.sendInvoiceOutputInvoiceId, valueString: 'invoice-1' }],
    });
    await runHandler(billingTask(), storedTask);

    const statusOp = patchedOperations().find((op) => op.path === '/status') as { value: string } | undefined;
    expect(statusOp?.value).toBe('completed');
  });

  it('derives status completed when the stored task already has a success output', async () => {
    nonZeroBalanceAr();

    const storedTask = billingTask({
      status: 'completed',
      output: [{ type: RcmTaskCodings.sendInvoiceOutputInvoiceId, valueString: 'invoice-1' }],
    });
    await runHandler(billingTask(), storedTask);

    const statusOp = patchedOperations().find((op) => op.path === '/status') as { value: string } | undefined;
    expect(statusOp?.value).toBe('completed');
  });

  it('routes candid and legacy untagged tasks through Candid, not patient AR', async () => {
    mockGetOrCreateCandidApiClient.mockResolvedValue({
      patientAr: {
        v1: {
          itemize: vi.fn(),
        },
      },
    });

    const untaggedTask = billingTask({
      meta: {},
      identifier: undefined,
    });
    const result = await runHandler(untaggedTask);

    expect(mockGetOrCreateCandidApiClient).toHaveBeenCalled();
    expect(mockZambdaExecute).not.toHaveBeenCalled();
    expect(JSON.parse(result.body).message).toContain('no Candid claim');
    expect(mockSendWarning).toHaveBeenCalledWith(expect.stringContaining('no claim id'), 'test', { taskId: 'task-1' });
  });

  it('fails a Candid task whose claim Candid cannot itemize instead of keeping a stale amount', async () => {
    const itemize = vi.fn().mockResolvedValue({ ok: false, error: {} });
    mockGetOrCreateCandidApiClient.mockResolvedValue({ patientAr: { v1: { itemize } } });

    const candidTask = billingTask({
      meta: { versionId: '7' },
      identifier: undefined,
      input: [
        {
          type: { coding: [{ system: ottehrCodeSystemUrl('invoice-task-input'), code: 'claimId' }] },
          valueString: 'candid-claim-1',
        },
      ],
    });
    const result = await runHandler(candidTask);

    expect(JSON.parse(result.body).message).toContain('no Candid claim');
    expect(patchedOperations()).toEqual([{ op: 'replace', path: '/status', value: 'failed' }]);
  });

  it('refreshes a Candid task from its stored claim id without listing the inventory', async () => {
    const itemize = vi.fn().mockResolvedValue({ ok: true, body: { patientBalanceCents: 1234 } });
    const listInventory = vi.fn();
    mockGetOrCreateCandidApiClient.mockResolvedValue({ patientAr: { v1: { itemize, listInventory } } });

    const candidTask = billingTask({
      meta: { versionId: '7' },
      identifier: undefined,
      input: [
        {
          type: { coding: [{ system: ottehrCodeSystemUrl('invoice-task-input'), code: 'claimId' }] },
          valueString: 'candid-claim-1',
        },
      ],
    });
    await runHandler(candidTask);

    expect(itemize).toHaveBeenCalledWith('candid-claim-1');
    expect(listInventory).not.toHaveBeenCalled();
    expect(patchedInputEntry('amountCents')?.valueString).toBe('1234');
  });

  it('accepts a billing task whose dueDate is in the past', async () => {
    // Past-date enforcement was moved to sub-send-invoice-to-patient only; the refresh handler
    // must not reject stale tasks that were created before the due-date came into effect.
    nonZeroBalanceAr();
    const dueDateInput: TaskInput[] = [
      {
        type: { coding: [{ system: ottehrCodeSystemUrl('invoice-task-input'), code: 'dueDate' }] },
        valueString: '2000-01-01',
      },
    ];
    const pastTask = billingTask({ input: dueDateInput });

    const result = await runHandler(pastTask);
    expect(JSON.parse(result.body).message).toContain('successfully updated');
  });

  it('rejects a task whose dueDate has an invalid format', async () => {
    const dueDateInput: TaskInput[] = [
      {
        type: { coding: [{ system: ottehrCodeSystemUrl('invoice-task-input'), code: 'dueDate' }] },
        valueString: 'not-a-date',
      },
    ];
    const badFormatTask = billingTask({ input: dueDateInput });

    await expect(runHandler(badFormatTask)).rejects.toThrow();
    // The catch block records the validation error on the task before re-throwing.
    expect(mockClinicalClient.fhir.patch).toHaveBeenCalledTimes(1);
  });
});
