import type { APIGatewayProxyResult } from 'aws-lambda';
import type { Operation } from 'fast-json-patch';
import { Task, TaskOutput } from 'fhir/r4b';
import {
  DOCUMENT_PACKET_REQUEST_TASK_INPUT,
  DocumentPacketTaskPayload,
} from 'utils/lib/types/api/document-packet.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';
import { createMockSecrets } from './validate-request-parameters/helpers';

const mockFhirGet = vi.fn();
const mockFhirPatch = vi.fn();
const mockOystehrClient = { fhir: { get: mockFhirGet, patch: mockFhirPatch } };

vi.mock('../../src/shared/auth', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('mock-token'),
}));

vi.mock('../../src/shared/helpers', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  createClinicalOystehrClient: vi.fn(() => mockOystehrClient),
}));

vi.mock('../../src/shared/sentry', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  wrapHandler: (_name: string, fn: (...args: unknown[]) => unknown) => fn,
}));

const mockSendErrors = vi.fn();
vi.mock('../../src/shared/errors', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  sendErrors: (...args: unknown[]) => mockSendErrors(...args),
}));

const mockResolveDocumentPacketPlan = vi.fn();
vi.mock('../../src/shared/document-packet/resolve-packet-source', () => ({
  resolveDocumentPacketPlan: (...args: unknown[]) => mockResolveDocumentPacketPlan(...args),
}));

const mockDeliverDocumentPacket = vi.fn();
const mockMarkReferralSentIfDelivered = vi.fn();
vi.mock('../../src/shared/document-packet/deliver-document-packet', () => ({
  deliverDocumentPacket: (...args: unknown[]) => mockDeliverDocumentPacket(...args),
  savePcpIfRequested: vi.fn(),
  markReferralSentIfDelivered: (...args: unknown[]) => mockMarkReferralSentIfDelivered(...args),
}));

import { DocumentPacketTooLargeError } from '../../src/shared/document-packet/build-document-packet';
import { index } from '../../src/subscriptions/task/sub-send-document-packet';

const handler = index as unknown as (input: ZambdaInput) => Promise<APIGatewayProxyResult>;

const SIZE_ERROR = new DocumentPacketTooLargeError(
  'Document packet source documents are over 21.3 MB, which exceeds the 20 MB limit. ' +
    'Fax the needed documents individually instead.'
);

const payload: DocumentPacketTaskPayload = {
  source: {
    type: 'medical-record',
    patientId: 'patient-1',
    dateRange: { from: '2026-01-01T00:00:00.000Z', to: '2026-10-14T23:59:59.999Z' },
  },
  recipients: [{ faxNumber: '+12125551234' }],
  senderPractitionerId: 'practitioner-1',
  senderUserId: 'user-1',
};

const task: Task = {
  resourceType: 'Task',
  id: 'task-1',
  status: 'requested',
  intent: 'order',
  input: [{ type: { coding: [DOCUMENT_PACKET_REQUEST_TASK_INPUT] }, valueString: JSON.stringify(payload) }],
};

const runHandler = (packetTask: Task = task): Promise<APIGatewayProxyResult> =>
  handler({ headers: null, body: JSON.stringify(packetTask), secrets: createMockSecrets() });

const describePatch = (operations: Operation[]): string => {
  const status = operations.find((op) => op.path === '/status') as { value: string } | undefined;
  if (status) return `status:${status.value}`;
  const output = operations.find((op) => op.path === '/output') as { value: TaskOutput[] } | undefined;
  return `output:${output?.value[0].type.coding?.[0].code}`;
};

const patchedLabels = (): string[] =>
  mockFhirPatch.mock.calls.map(([{ operations }]) => describePatch(operations as Operation[]));

const failedStatusReason = (): string | undefined => {
  const call = mockFhirPatch.mock.calls.find(
    ([{ operations }]) => describePatch(operations as Operation[]) === 'status:failed'
  );
  const reason = (call?.[0].operations as Operation[] | undefined)?.find((op) => op.path === '/statusReason') as
    | { value: { text: string } }
    | undefined;
  return reason?.value.text;
};

describe('sub-send-document-packet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFhirGet.mockResolvedValue({});
    mockFhirPatch.mockResolvedValue({});
  });

  it('saves the too-large reason before the task is marked failed, without reporting an error', async () => {
    const events: string[] = [];
    mockFhirPatch.mockImplementation(async ({ operations }: { operations: Operation[] }) => {
      const label = describePatch(operations);
      events.push(`${label} started`);
      await new Promise((resolve) => setTimeout(resolve, 0));
      events.push(`${label} saved`);
      return {};
    });
    mockResolveDocumentPacketPlan.mockRejectedValue(SIZE_ERROR);

    const result = await runHandler();

    expect(result.statusCode).toBe(200);
    expect(mockSendErrors).not.toHaveBeenCalled();
    expect(events).toEqual([
      'status:in-progress started',
      'status:in-progress saved',
      'output:failure-reason started',
      'output:failure-reason saved',
      'status:failed started',
      'status:failed saved',
    ]);
    expect(failedStatusReason()).toBe(SIZE_ERROR.message);
  });

  it('records no reason when a lookup fails before the packet turns out too large', async () => {
    let rejectPlan!: (error: unknown) => void;
    mockResolveDocumentPacketPlan.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectPlan = reject;
      })
    );
    mockFhirGet.mockRejectedValue(new Error('Organization lookup failed'));

    await runHandler();
    rejectPlan(SIZE_ERROR);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(patchedLabels()).toEqual(['status:in-progress', 'status:failed']);
    expect(failedStatusReason()).toBe('Organization lookup failed');
    expect(mockSendErrors).toHaveBeenCalledTimes(1);
  });

  it('keeps the size error as the failure when saving the reason fails', async () => {
    mockFhirPatch.mockImplementation(async ({ operations }: { operations: Operation[] }) => {
      if (describePatch(operations) === 'output:failure-reason') throw new Error('Task patch failed');
      return {};
    });
    mockResolveDocumentPacketPlan.mockRejectedValue(SIZE_ERROR);

    await runHandler();

    expect(patchedLabels()).toEqual(['status:in-progress', 'output:failure-reason', 'status:failed']);
    expect(failedStatusReason()).toBe(SIZE_ERROR.message);
    expect(mockSendErrors).not.toHaveBeenCalled();
  });

  it('records too-large when the final packet exceeds the limit during delivery', async () => {
    const finalSizeError = new DocumentPacketTooLargeError(
      'Document packet is 20.1 MB, which exceeds the 20 MB limit. Fax the needed documents individually instead.'
    );
    mockResolveDocumentPacketPlan.mockResolvedValue({ patient: { resourceType: 'Patient', id: 'patient-1' } });
    mockDeliverDocumentPacket.mockRejectedValue(finalSizeError);

    await runHandler();

    expect(mockDeliverDocumentPacket).toHaveBeenCalled();
    expect(patchedLabels()).toEqual(['status:in-progress', 'output:failure-reason', 'status:failed']);
    expect(failedStatusReason()).toBe(finalSizeError.message);
    expect(mockSendErrors).not.toHaveBeenCalled();
  });

  it.each([
    { recipients: [{ email: 'a@example.com' }], needsPdf: false },
    { recipients: [{ email: 'a@example.com' }, { faxNumber: '+12125551234' }], needsPdf: true },
  ])(
    'asks for the merged PDF only when a recipient gets a fax (needsPdf: $needsPdf)',
    async ({ recipients, needsPdf }) => {
      mockResolveDocumentPacketPlan.mockResolvedValue({ patient: { resourceType: 'Patient', id: 'patient-1' } });
      mockDeliverDocumentPacket.mockResolvedValue([]);
      const documentsPayload: DocumentPacketTaskPayload = {
        ...payload,
        source: { type: 'documents', patientId: 'patient-1', documentReferenceIds: ['doc-1'] },
        recipients,
      };

      await runHandler({
        ...task,
        input: [
          { type: { coding: [DOCUMENT_PACKET_REQUEST_TASK_INPUT] }, valueString: JSON.stringify(documentsPayload) },
        ],
      });

      expect(mockResolveDocumentPacketPlan).toHaveBeenCalledWith(expect.objectContaining({ needsPdf }));
    }
  );

  it('gives delivery a deadline for the email archive that leaves time before the zambda times out', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(5_000_000);
    mockResolveDocumentPacketPlan.mockResolvedValue({ patient: { resourceType: 'Patient', id: 'patient-1' } });
    mockDeliverDocumentPacket.mockResolvedValue([]);
    try {
      await runHandler(task);
    } finally {
      vi.mocked(Date.now).mockRestore();
    }

    const [{ archiveDeadlineAt }] = mockDeliverDocumentPacket.mock.calls[0] as any;
    expect(archiveDeadlineAt - 5_000_000).toBeGreaterThan(0);
    expect(archiveDeadlineAt - 5_000_000).toBeLessThan(300_000);
  });

  it('marks a referral Sent only as the version its packet was built from', async () => {
    const referralPayload: DocumentPacketTaskPayload = {
      ...payload,
      source: { type: 'referral', referralId: 'referral-1' },
    };
    const results = [{ faxNumber: '+12125551234', status: 'sent' }];
    mockResolveDocumentPacketPlan.mockResolvedValue({
      patient: { resourceType: 'Patient', id: 'patient-1' },
      basedOnReference: 'ServiceRequest/referral-1',
      basedOnVersionId: '3',
    });
    mockDeliverDocumentPacket.mockResolvedValue(results);

    await runHandler({
      ...task,
      input: [{ type: { coding: [DOCUMENT_PACKET_REQUEST_TASK_INPUT] }, valueString: JSON.stringify(referralPayload) }],
    });

    expect(mockMarkReferralSentIfDelivered).toHaveBeenCalledWith('referral-1', '3', results, expect.anything());
  });
});
