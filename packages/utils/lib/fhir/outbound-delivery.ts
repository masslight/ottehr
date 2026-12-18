import { Communication, Task, TaskInput, TaskOutput } from 'fhir/r4b';
import { DateTime } from 'luxon';
import {
  ActionLogChannel,
  ActionLogLinkOpen,
  ActionLogStatus,
  OutboundDeliveryAttemptData,
  OutboundDeliveryPacketFormat,
} from '../types/api/action-logs.types';
import {
  OUTBOUND_DELIVERY_INPUT_CODES,
  OUTBOUND_DELIVERY_INPUT_SYSTEM,
  OUTBOUND_DELIVERY_LINK_OPENED_CLIENT_EXTENSION_URL,
  OUTBOUND_DELIVERY_OUTPUT_CODES,
  OUTBOUND_DELIVERY_OUTPUT_SYSTEM,
  OUTBOUND_DELIVERY_SOURCE_IDENTIFIER_SYSTEM,
  OUTBOUND_DELIVERY_TASK_CODES,
  OUTBOUND_DELIVERY_TASK_SYSTEM,
  OYSTEHR_OUTBOUND_FAX_STATUS_CODES,
  OYSTEHR_OUTBOUND_FAX_STATUS_EXTENSION_URL,
} from './constants';
import { getIdFromReference } from './reference';

const input = (code: string, valueString?: string, reference?: string): TaskInput => ({
  type: { coding: [{ system: OUTBOUND_DELIVERY_INPUT_SYSTEM, code }] },
  ...(valueString?.trim() ? { valueString } : {}),
  ...(reference ? { valueReference: { reference } } : {}),
});

const hasValue = (taskInput: TaskInput): boolean =>
  taskInput.valueString !== undefined || taskInput.valueReference !== undefined;

export function makeOutboundDeliveryAttempt(data: OutboundDeliveryAttemptData): Task {
  const authoredOn = data.authoredOn ?? DateTime.now().toUTC().toISO() ?? new Date().toISOString();
  return {
    resourceType: 'Task',
    status: data.initialStatus ?? 'in-progress',
    intent: 'order',
    code: {
      coding: [
        {
          system: OUTBOUND_DELIVERY_TASK_SYSTEM,
          code: OUTBOUND_DELIVERY_TASK_CODES[data.channel],
          display: data.channel === 'fax' ? 'Outbound fax' : 'Outbound email',
        },
      ],
    },
    for: { reference: `Patient/${data.patientId}` },
    focus: data.appointmentId ? { reference: `Appointment/${data.appointmentId}`, type: 'Appointment' } : undefined,
    requester: data.requesterReference ? { reference: data.requesterReference } : undefined,
    partOf: data.parentAttemptId ? [{ reference: `Task/${data.parentAttemptId}` }] : undefined,
    basedOn: data.basedOnReference ? [{ reference: data.basedOnReference }] : undefined,
    authoredOn,
    executionPeriod: { start: authoredOn },
    identifier: data.sourceIdentifier
      ? [{ system: OUTBOUND_DELIVERY_SOURCE_IDENTIFIER_SYSTEM, value: data.sourceIdentifier }]
      : undefined,
    input: [
      input(OUTBOUND_DELIVERY_INPUT_CODES.recipientAddress, data.recipientAddress),
      ...(data.recipientName ? [input(OUTBOUND_DELIVERY_INPUT_CODES.recipientName, data.recipientName)] : []),
      ...(data.recipientOrganization
        ? [input(OUTBOUND_DELIVERY_INPUT_CODES.recipientOrganization, data.recipientOrganization)]
        : []),
      ...(data.recipientPhone ? [input(OUTBOUND_DELIVERY_INPUT_CODES.recipientPhone, data.recipientPhone)] : []),
      ...(data.packetPageCount !== undefined
        ? [input(OUTBOUND_DELIVERY_INPUT_CODES.packetPageCount, String(data.packetPageCount))]
        : []),
      // One entry per document so the packet composition stays readable without a delimiter convention.
      ...(data.packetParts ?? []).map((part) => input(OUTBOUND_DELIVERY_INPUT_CODES.packetParts, part)),
      ...(data.packetFormat ? [input(OUTBOUND_DELIVERY_INPUT_CODES.packetFormat, data.packetFormat)] : []),
      ...(data.documentReferenceId
        ? [
            input(
              OUTBOUND_DELIVERY_INPUT_CODES.documentReference,
              undefined,
              `DocumentReference/${data.documentReferenceId}`
            ),
          ]
        : []),
      ...(data.senderId ? [input(OUTBOUND_DELIVERY_INPUT_CODES.senderId, data.senderId)] : []),
      ...(data.senderDisplay ? [input(OUTBOUND_DELIVERY_INPUT_CODES.senderDisplay, data.senderDisplay)] : []),
      ...(data.senderOrganizationReference
        ? [input(OUTBOUND_DELIVERY_INPUT_CODES.senderOrganization, undefined, data.senderOrganizationReference)]
        : []),
      ...(data.basedOnVersionId ? [input(OUTBOUND_DELIVERY_INPUT_CODES.basedOnVersion, data.basedOnVersionId)] : []),
    ].filter(hasValue),
    output: data.communicationReference
      ? [
          makeOutboundDeliveryOutput(OUTBOUND_DELIVERY_OUTPUT_CODES.communication, {
            reference: data.communicationReference,
          }),
        ]
      : undefined,
  };
}

export function getOutboundDeliveryChannel(task: Task): ActionLogChannel | undefined {
  const code = task.code?.coding?.find((coding) => coding.system === OUTBOUND_DELIVERY_TASK_SYSTEM)?.code;
  return code === OUTBOUND_DELIVERY_TASK_CODES.fax || code === OUTBOUND_DELIVERY_TASK_CODES.email ? code : undefined;
}

export function getOutboundDeliveryInput(task: Task, code: string): TaskInput | undefined {
  return task.input?.find(
    (item) =>
      item.type.coding?.some((coding) => coding.system === OUTBOUND_DELIVERY_INPUT_SYSTEM && coding.code === code)
  );
}

/** Every input entry carrying `code`. Use for repeating codes such as the document packet part list. */
export function getOutboundDeliveryInputs(task: Task, code: string): TaskInput[] {
  return (task.input ?? []).filter(
    (item) =>
      item.type.coding?.some((coding) => coding.system === OUTBOUND_DELIVERY_INPUT_SYSTEM && coding.code === code)
  );
}

export function getOutboundDeliveryOutput(task: Task, code: string): TaskOutput | undefined {
  return task.output?.find(
    (item) =>
      item.type.coding?.some((coding) => coding.system === OUTBOUND_DELIVERY_OUTPUT_SYSTEM && coding.code === code)
  );
}

export interface OutboundDeliveryRecipientSnapshot {
  address?: string;
  name?: string;
  organization?: string;
  phone?: string;
  documentReferenceId?: string;
  communicationId?: string;
}

export function getOutboundDeliveryRecipientSnapshot(task: Task): OutboundDeliveryRecipientSnapshot {
  return {
    address: getOutboundDeliveryInput(task, OUTBOUND_DELIVERY_INPUT_CODES.recipientAddress)?.valueString,
    name: getOutboundDeliveryInput(task, OUTBOUND_DELIVERY_INPUT_CODES.recipientName)?.valueString,
    organization: getOutboundDeliveryInput(task, OUTBOUND_DELIVERY_INPUT_CODES.recipientOrganization)?.valueString,
    phone: getOutboundDeliveryInput(task, OUTBOUND_DELIVERY_INPUT_CODES.recipientPhone)?.valueString,
    documentReferenceId: getIdFromReference(
      getOutboundDeliveryInput(task, OUTBOUND_DELIVERY_INPUT_CODES.documentReference)?.valueReference?.reference,
      'DocumentReference'
    ),
    communicationId: getIdFromReference(
      getOutboundDeliveryOutput(task, OUTBOUND_DELIVERY_OUTPUT_CODES.communication)?.valueReference?.reference,
      'Communication'
    ),
  };
}

/** The organization the attempt was sent from, recorded on the attempt when it was created. */
export function getOutboundDeliverySenderOrganizationId(task: Task): string | undefined {
  return getIdFromReference(
    getOutboundDeliveryInput(task, OUTBOUND_DELIVERY_INPUT_CODES.senderOrganization)?.valueReference?.reference,
    'Organization'
  );
}

/** An emailed document link, as opposed to a visit-note email: only link emails record the sending organization. */
export const isDocumentLinkAttempt = (task: Task): boolean =>
  getOutboundDeliveryChannel(task) === 'email' && Boolean(getOutboundDeliverySenderOrganizationId(task));

export interface OutboundDeliveryPacketSnapshot {
  pageCount?: number;
  parts: string[];
  format?: OutboundDeliveryPacketFormat;
}

export function getOutboundDeliveryPacketSnapshot(task: Task): OutboundDeliveryPacketSnapshot {
  const rawPageCount = getOutboundDeliveryInput(task, OUTBOUND_DELIVERY_INPUT_CODES.packetPageCount)?.valueString;
  const pageCount = rawPageCount === undefined ? undefined : Number(rawPageCount);
  return {
    pageCount: pageCount !== undefined && Number.isFinite(pageCount) ? pageCount : undefined,
    parts: getOutboundDeliveryInputs(task, OUTBOUND_DELIVERY_INPUT_CODES.packetParts).flatMap((entry) =>
      entry.valueString ? [entry.valueString] : []
    ),
    ...(getOutboundDeliveryInput(task, OUTBOUND_DELIVERY_INPUT_CODES.packetFormat)?.valueString === 'zip'
      ? { format: 'zip' as const }
      : {}),
  };
}

export function getOutboundDeliveryAttemptStatus(task: Task, communication?: Communication): ActionLogStatus {
  if (getOutboundDeliveryChannel(task) === 'email') {
    if (task.status === 'cancelled') return 'revoked';
    if (task.status === 'completed') return 'sent';
    if (task.status === 'failed') return 'failed';
    return 'pending';
  }

  const faxStatus = communication?.extension
    ?.find((extension) => extension.url === OYSTEHR_OUTBOUND_FAX_STATUS_EXTENSION_URL)
    ?.valueCodeableConcept?.coding?.[0]?.code?.toUpperCase();
  if (faxStatus === OYSTEHR_OUTBOUND_FAX_STATUS_CODES.delivered) return 'sent';
  if (faxStatus === OYSTEHR_OUTBOUND_FAX_STATUS_CODES.stopped) return 'failed';
  if (!faxStatus && communication?.status === 'completed') return 'sent';
  // Legacy/backfilled attempts are marked completed at creation time; their Communication may
  // predate the fax status extension or may no longer be resolvable, so fall back to the Task.
  if (!faxStatus && task.status === 'completed') return 'sent';
  if (task.status === 'failed') return 'failed';
  return 'pending';
}

export function makeLinkOpenedOutput(openedAt: string, client?: { ip?: string; userAgent?: string }): TaskOutput {
  const clientText = [client?.ip && `ip=${client.ip}`, client?.userAgent && `ua=${client.userAgent}`]
    .filter(Boolean)
    .join('; ');
  return {
    ...makeOutboundDeliveryOutput(OUTBOUND_DELIVERY_OUTPUT_CODES.linkOpened, { valueDateTime: openedAt }),
    ...(clientText && {
      extension: [{ url: OUTBOUND_DELIVERY_LINK_OPENED_CLIENT_EXTENSION_URL, valueString: clientText }],
    }),
  };
}

const LINK_OPENED_CLIENT_PATTERN = /^(?:ip=([^;]*))?(?:;\s*)?(?:ua=(.*))?$/s;

export function getOutboundDeliveryLinkOpens(task: Task): ActionLogLinkOpen[] {
  return (task.output ?? [])
    .filter(
      (item) =>
        item.valueDateTime &&
        item.type.coding?.some(
          (coding) =>
            coding.system === OUTBOUND_DELIVERY_OUTPUT_SYSTEM &&
            coding.code === OUTBOUND_DELIVERY_OUTPUT_CODES.linkOpened
        )
    )
    .map((item) => {
      const clientText = item.extension?.find(
        (extension) => extension.url === OUTBOUND_DELIVERY_LINK_OPENED_CLIENT_EXTENSION_URL
      )?.valueString;
      const [, ipAddress, userAgent] = LINK_OPENED_CLIENT_PATTERN.exec(clientText ?? '') ?? [];
      return {
        openedAt: item.valueDateTime!,
        ...(ipAddress?.trim() && { ipAddress: ipAddress.trim() }),
        ...(userAgent?.trim() && { userAgent: userAgent.trim() }),
      };
    })
    .sort((a, b) => DateTime.fromISO(b.openedAt).toMillis() - DateTime.fromISO(a.openedAt).toMillis());
}

export function makeOutboundDeliveryOutput(
  code: (typeof OUTBOUND_DELIVERY_OUTPUT_CODES)[keyof typeof OUTBOUND_DELIVERY_OUTPUT_CODES],
  value: { valueString?: string; reference?: string; valueDateTime?: string }
): TaskOutput {
  return {
    type: { coding: [{ system: OUTBOUND_DELIVERY_OUTPUT_SYSTEM, code }] },
    ...(value.valueString ? { valueString: value.valueString } : {}),
    ...(value.reference ? { valueReference: { reference: value.reference } } : {}),
    ...(value.valueDateTime ? { valueDateTime: value.valueDateTime } : {}),
  };
}
