import type { APIGatewayProxyResult } from 'aws-lambda';
import { Invoice, Patient, PlanDefinition, Task } from 'fhir/r4b';
import { buildBillingInvoice } from 'utils/lib/fhir/billing-invoice';
import { OutreachAction, TriggerEvent } from 'utils/lib/types/api/scheduled-outreach.types';
import { BILLING_OUTREACH_TASK_CODE_SYSTEM } from 'utils/lib/types/data/billing/billing.constants';
import { APIErrorCode } from 'utils/lib/types/errors';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { index as getConfigIndex } from '../../../src/billing/get-billing-outreach-config/index';
import { index as getHistoryIndex } from '../../../src/billing/get-billing-outreach-history/index';
import { index as listTasksIndex } from '../../../src/billing/list-billing-outreach-tasks/index';
import { index as saveConfigIndex } from '../../../src/billing/save-billing-outreach-config/index';
import { createBillingClient, SOURCE_IDENTIFIER_SYSTEM } from '../../../src/billing/shared';
import { index as invoiceDueIndex } from '../../../src/cron/produce-billing-invoice-due-outreach/index';
import { index as promoterIndex } from '../../../src/cron/promote-billing-outreach-tasks/index';
import { OUTREACH_TASK_TAG_SYSTEM } from '../../../src/rcm/scheduled-outreach/producers/shared/produce-outreach-tasks';
import { buildPlanDefinitionFromActions } from '../../../src/rcm/scheduled-outreach-config/helpers';
import { saveOutreachConfig } from '../../../src/rcm/scheduled-outreach-config/save-outreach-config';
import type { ZambdaInput } from '../../../src/shared/types/common';

const mockSearch = vi.fn();
const mockPatch = vi.fn();
const mockTransaction = vi.fn();
const mockExecute = vi.fn();
const mockBillingClient = {
  fhir: { search: mockSearch, patch: mockPatch, transaction: mockTransaction },
  zambda: { execute: mockExecute },
};

vi.mock('utils/lib/ottehr-config/feature-flags', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    FEATURE_FLAGS_CONFIG: {
      ...(actual.FEATURE_FLAGS_CONFIG as Record<string, unknown>),
      ottehrBillingInvoicingEnabled: true,
      automatedPatientOutreachEnabled: true,
    },
  };
});

vi.mock('../../../src/shared/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('mock-token'),
}));

vi.mock('../../../src/shared/sentry', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  wrapHandler: (_name: string, fn: (...args: unknown[]) => unknown) => fn,
}));

vi.mock('../../../src/billing/shared', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createBillingClient: vi.fn(() => mockBillingClient),
}));

vi.mock('../../../src/rcm/scheduled-outreach-config/save-outreach-config', () => ({
  saveOutreachConfig: vi.fn(),
}));

type ZambdaHandler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;
const getConfig = getConfigIndex as ZambdaHandler;
const saveConfig = saveConfigIndex as ZambdaHandler;
const promoter = promoterIndex as ZambdaHandler;
const invoiceDue = invoiceDueIndex as ZambdaHandler;
const listTasks = listTasksIndex as ZambdaHandler;
const getHistory = getHistoryIndex as ZambdaHandler;

const gateOn = { BILLING_INTEGRATION: 'ottehr', INVOICING_IN_BILLING_APP: 'true' };
const gateOff = { ...gateOn, INVOICING_IN_BILLING_APP: 'false' };

const action: OutreachAction = {
  id: 'action-1',
  trigger: { event: 'invoice-due', daysAfter: 7 },
  actionType: 'log',
};
const planDefinition = { ...buildPlanDefinitionFromActions([action]), id: 'plan-1' } as PlanDefinition;
const draftTask: Task = {
  resourceType: 'Task',
  id: 'task-1',
  status: 'draft',
  intent: 'order',
  executionPeriod: { start: '2024-01-01T00:00:00Z' },
};
const TASK_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CLAIM_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const BILLING_PATIENT_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const CLINICAL_PATIENT_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const failedTask: Task = {
  ...draftTask,
  id: TASK_ID,
  status: 'failed',
  for: { reference: 'Patient/billing-pat-1' },
  focus: { reference: 'Invoice/inv-1' },
  meta: { tag: [{ system: OUTREACH_TASK_TAG_SYSTEM, code: 'invoice-due' }] },
  output: [{ type: { text: 'error' }, valueString: 'Card declined' }],
};

const pastDueInvoice = (id: string, subject: string | undefined): Invoice => ({
  ...buildBillingInvoice({
    status: 'issued',
    date: '2024-01-01T00:00:00Z',
    dueDate: '2024-01-02',
    recipient: { reference: 'Patient/billing-pat-1' },
    subject: subject ? { reference: subject } : undefined,
    claims: [{ claimId: 'claim-1', amountCents: 9000 }],
  }),
  id,
});
let invoices: Invoice[] = [];

const saveInput = (actions: OutreachAction[], secrets: Record<string, string>): ZambdaInput => ({
  headers: null,
  body: JSON.stringify({ actions }),
  secrets,
});

describe('billing outreach', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invoices = [];
    mockSearch.mockImplementation(async ({ resourceType }: { resourceType: string }) => ({
      unbundle: () =>
        resourceType === 'PlanDefinition' ? [planDefinition] : resourceType === 'Invoice' ? invoices : [draftTask],
    }));
    mockTransaction.mockImplementation(async ({ requests }: { requests: { resource: Task }[] }) => ({
      entry: [{ resource: { ...requests[0].resource, id: 'task-new' }, response: { status: '201 Created' } }],
    }));
  });

  describe('get-billing-outreach-config', () => {
    it('returns the config read with the billing client', async () => {
      const result = await getConfig({ headers: null, body: null, secrets: gateOn });

      expect(JSON.parse(result.body).actions).toMatchObject([{ id: 'action-1', actionType: 'log' }]);
      expect(mockSearch).toHaveBeenCalledWith(expect.objectContaining({ resourceType: 'PlanDefinition' }));
    });

    it('rejects while the gate is off, without reading or creating a config', async () => {
      await expect(getConfig({ headers: null, body: null, secrets: gateOff })).rejects.toMatchObject({
        code: APIErrorCode.MISCONFIGURED_ENVIRONMENT,
      });
      expect(createBillingClient).not.toHaveBeenCalled();
    });
  });

  describe('save-billing-outreach-config', () => {
    it('saves with the billing client and the billing Task code system', async () => {
      const actions: OutreachAction[] = [
        action,
        { ...action, id: 'action-2', trigger: { event: 'invoice-issued', daysAfter: 0 } },
      ];
      const response = { planDefinition, actions };
      vi.mocked(saveOutreachConfig).mockResolvedValue(response as Awaited<ReturnType<typeof saveOutreachConfig>>);

      const result = await saveConfig(saveInput(actions, gateOn));

      expect(JSON.parse(result.body)).toEqual(response);
      expect(saveOutreachConfig).toHaveBeenCalledWith(
        mockBillingClient,
        actions,
        undefined,
        BILLING_OUTREACH_TASK_CODE_SYSTEM
      );
    });

    it.each<TriggerEvent>(['date-of-visit', 'discharge-time', 'patient-birthday'])(
      'rejects the %s trigger event',
      async (event) => {
        const otherAction: OutreachAction = { ...action, id: 'action-2', trigger: { event, daysAfter: 1 } };

        await expect(saveConfig(saveInput([action, otherAction], gateOn))).rejects.toMatchObject({
          code: APIErrorCode.INVALID_INPUT,
          message: expect.stringContaining('Billing outreach does not support'),
        });
        expect(saveOutreachConfig).not.toHaveBeenCalled();
      }
    );

    it('rejects while the gate is off', async () => {
      await expect(saveConfig(saveInput([action], gateOff))).rejects.toMatchObject({
        code: APIErrorCode.MISCONFIGURED_ENVIRONMENT,
      });
      expect(saveOutreachConfig).not.toHaveBeenCalled();
    });
  });

  describe('promote-billing-outreach-tasks', () => {
    it('promotes due Tasks with the billing client', async () => {
      const result = await promoter({ headers: null, body: null, secrets: gateOn });

      expect(JSON.parse(result.body)).toMatchObject({ promoted: 1, total: 1 });
      expect(mockPatch).toHaveBeenCalledTimes(1);
      expect(mockPatch).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'task-1',
          operations: [{ op: 'replace', path: '/status', value: 'requested' }],
        })
      );
    });

    it('does nothing while the gate is off', async () => {
      const result = await promoter({ headers: null, body: null, secrets: gateOff });

      expect(JSON.parse(result.body)).toEqual({ disabled: true });
      expect(createBillingClient).not.toHaveBeenCalled();
    });
  });

  describe('produce-billing-invoice-due-outreach', () => {
    it('produces invoice-due outreach for issued invoices with the billing client', async () => {
      invoices = [pastDueInvoice('inv-1', 'Patient/billing-pat-1')];

      const result = await invoiceDue({ headers: null, body: null, secrets: gateOn });

      expect(JSON.parse(result.body)).toEqual({ invoicesEvaluated: 1, tasksCreated: 1, tasksSkipped: 0, errors: 0 });
      expect(createBillingClient).toHaveBeenCalled();
      expect(mockSearch).toHaveBeenCalledWith(
        expect.objectContaining({
          resourceType: 'Invoice',
          params: expect.arrayContaining([{ name: 'status', value: 'issued' }]),
        })
      );
    });

    it('rejects after the run when an invoice fails', async () => {
      invoices = [pastDueInvoice('inv-1', undefined), pastDueInvoice('inv-2', 'Patient/billing-pat-1')];

      await expect(invoiceDue({ headers: null, body: null, secrets: gateOn })).rejects.toThrow(
        'produce-billing-invoice-due-outreach: 1 invoice(s) failed'
      );
      expect(mockSearch).toHaveBeenCalledWith(
        expect.objectContaining({
          resourceType: 'Task',
          params: expect.arrayContaining([{ name: 'focus', value: 'Invoice/inv-2' }]),
        })
      );
    });

    it('does nothing while the gate is off', async () => {
      const result = await invoiceDue({ headers: null, body: null, secrets: gateOff });

      expect(JSON.parse(result.body)).toEqual({ disabled: true });
      expect(createBillingClient).not.toHaveBeenCalled();
    });
  });

  describe('list-billing-outreach-tasks', () => {
    it('lists Tasks with their invoice, read with the billing client', async () => {
      const patient = { resourceType: 'Patient', id: 'billing-pat-1', name: [{ given: ['Sam'], family: 'Patient' }] };
      invoices = [pastDueInvoice('inv-1', 'Patient/billing-pat-1')];
      mockSearch.mockImplementation(async ({ resourceType }: { resourceType: string }) => ({
        total: 1,
        unbundle: () => (resourceType === 'Invoice' ? invoices : [failedTask, patient]),
      }));

      const result = await listTasks({ headers: null, body: JSON.stringify({ status: 'failed' }), secrets: gateOn });

      expect(JSON.parse(result.body)).toMatchObject({
        totalCount: 1,
        tasks: [
          {
            id: TASK_ID,
            status: 'failed',
            patientName: 'Sam Patient',
            errorMessage: 'Card declined',
            invoice: { id: 'inv-1', amount: 90, dueDate: '2024-01-02', claimId: 'claim-1' },
          },
        ],
      });
    });

    it('searches by claim ID through the invoices of that claim', async () => {
      invoices = [pastDueInvoice('inv-1', 'Patient/billing-pat-1')];
      mockSearch.mockImplementation(async ({ resourceType }: { resourceType: string }) => ({
        total: 0,
        unbundle: () => (resourceType === 'Invoice' ? invoices : []),
      }));

      await listTasks({ headers: null, body: JSON.stringify({ searchText: CLAIM_ID }), secrets: gateOn });

      expect(mockSearch).toHaveBeenCalledWith(
        expect.objectContaining({
          resourceType: 'Task',
          params: expect.arrayContaining([{ name: 'focus', value: `Invoice/${CLAIM_ID},Invoice/inv-1` }]),
        })
      );
    });

    it('filters by action, trigger, due date and created date', async () => {
      mockSearch.mockImplementation(async () => ({ total: 0, unbundle: () => [] }));
      const body = {
        status: 'draft,failed',
        actionType: 'charge-card,log',
        triggerEvent: 'invoice-due',
        dueDateFrom: '2026-11-01T00:00:00.000-05:00',
        dueDateTo: '2026-11-30T23:59:59.999-05:00',
        createdFrom: '2026-10-01T00:00:00.000Z',
        createdTo: '2026-10-31T23:59:59.999Z',
      };

      await listTasks({ headers: null, body: JSON.stringify(body), secrets: gateOn });

      expect(mockSearch).toHaveBeenCalledWith(
        expect.objectContaining({
          resourceType: 'Task',
          params: expect.arrayContaining([
            { name: 'status', value: 'draft,failed' },
            {
              name: 'code',
              value: `${BILLING_OUTREACH_TASK_CODE_SYSTEM}|charge-card,${BILLING_OUTREACH_TASK_CODE_SYSTEM}|log`,
            },
            { name: '_tag', value: `${OUTREACH_TASK_TAG_SYSTEM}|invoice-due` },
            { name: 'period', value: `ge${body.dueDateFrom}` },
            { name: 'period', value: `le${body.dueDateTo}` },
            { name: 'authored-on', value: `ge${body.createdFrom}` },
            { name: 'authored-on', value: `le${body.createdTo}` },
          ]),
        })
      );
    });

    it('rejects a date filter that is not a timestamp', async () => {
      await expect(
        listTasks({ headers: null, body: JSON.stringify({ dueDateFrom: '2026-11-01' }), secrets: gateOn })
      ).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT });
      expect(mockSearch).not.toHaveBeenCalled();
    });

    it('rejects a date filter that ends before it starts', async () => {
      const midnightInNewYork = '2026-11-01T00:00:00.000-05:00';
      const twoHoursEarlier = '2026-11-01T03:00:00.000Z';
      await expect(
        listTasks({
          headers: null,
          body: JSON.stringify({ dueDateFrom: midnightInNewYork, dueDateTo: twoHoursEarlier }),
          secrets: gateOn,
        })
      ).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT });
      await expect(
        listTasks({
          headers: null,
          body: JSON.stringify({ createdFrom: midnightInNewYork, createdTo: twoHoursEarlier }),
          secrets: gateOn,
        })
      ).rejects.toMatchObject({ code: APIErrorCode.INVALID_INPUT });
      expect(mockSearch).not.toHaveBeenCalled();
    });

    it('accepts a date filter whose offsets differ but whose times are in order', async () => {
      mockSearch.mockImplementation(async () => ({ total: 0, unbundle: () => [] }));
      await listTasks({
        headers: null,
        body: JSON.stringify({ dueDateFrom: '2026-11-01T03:00:00.000Z', dueDateTo: '2026-11-01T00:00:00.000-05:00' }),
        secrets: gateOn,
      });
      expect(mockSearch).toHaveBeenCalled();
    });
  });

  describe('get-billing-outreach-history', () => {
    const historyInput = (secrets: Record<string, string>): ZambdaInput => ({
      headers: null,
      body: JSON.stringify({ patientId: BILLING_PATIENT_ID, medium: 'email' }),
      secrets,
    });
    const billingPatient = (extension?: Patient['extension']): Patient => ({
      resourceType: 'Patient',
      id: BILLING_PATIENT_ID,
      extension,
    });
    const returnPatient = (patient: Patient): void => {
      mockSearch.mockImplementation(async () => ({ unbundle: () => [patient] }));
    };

    it("reads the clinical patient's messages through the clinical zambda", async () => {
      const messages = [{ content: 'Your invoice is ready', isFromPatient: false }];
      mockExecute.mockResolvedValue({ output: { messages } });
      returnPatient(
        billingPatient([
          { url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: `Patient/${CLINICAL_PATIENT_ID}` } },
        ])
      );

      const result = await getHistory(historyInput(gateOn));

      expect(JSON.parse(result.body)).toEqual({ messages });
      expect(mockSearch).toHaveBeenCalledWith({
        resourceType: 'Patient',
        params: [{ name: '_id', value: BILLING_PATIENT_ID }],
      });
      expect(mockExecute).toHaveBeenCalledWith({
        id: 'get-billing-patient-messages',
        patientId: CLINICAL_PATIENT_ID,
        medium: 'email',
      });
    });

    it('returns no messages for a patient created in billing alone', async () => {
      returnPatient(billingPatient());

      const result = await getHistory(historyInput(gateOn));

      expect(JSON.parse(result.body)).toEqual({ messages: [] });
      expect(mockExecute).not.toHaveBeenCalled();
    });

    it('rejects while the gate is off', async () => {
      await expect(getHistory(historyInput(gateOff))).rejects.toMatchObject({
        code: APIErrorCode.MISCONFIGURED_ENVIRONMENT,
      });
      expect(createBillingClient).not.toHaveBeenCalled();
    });
  });
});
