import { Task } from 'fhir/r4b';
import { z } from 'zod';
import { Secrets } from '../../secrets';
import { RoleType } from './user.types';

export const ACTION_LOGS_PAGE_SIZE = 10;
export const ACTION_LOGS_DISPLAY_WINDOW_DAYS = 30;
export const GLOBAL_ACTION_LOG_VIEWER_ROLES = [
  RoleType.Administrator,
  RoleType.Manager,
  RoleType.CustomerSupport,
  RoleType.Staff,
];
export const PATIENT_ACTION_LOG_VIEWER_ROLES = [
  ...GLOBAL_ACTION_LOG_VIEWER_ROLES,
  RoleType.Provider,
  RoleType.Clinician,
];

export const ActionLogChannelSchema = z.enum(['fax', 'email']);
export type ActionLogChannel = z.infer<typeof ActionLogChannelSchema>;

export const GetActionLogsInputSchema = z.object({
  channel: ActionLogChannelSchema,
  patientId: z.string().uuid().optional(),
  patientName: z.string().trim().optional(),
  visitId: z.string().uuid().optional(),
  // Start of the searched calendar day in the searcher's own timezone (offset required), e.g.
  // "2026-07-21T00:00:00.000-04:00" — lets the server match against the same local day the
  // frontend displays, instead of assuming the day boundary lines up with UTC.
  visitDate: z.string().datetime({ offset: true }).optional(),
  pageIndex: z.number().int().nonnegative().default(0),
});

export type GetActionLogsInput = z.input<typeof GetActionLogsInputSchema>;
export type GetActionLogsInputParsed = z.infer<typeof GetActionLogsInputSchema>;

export const GetActionLogsInputValidatedSchema = GetActionLogsInputSchema.extend({
  secrets: z.custom<Secrets>().nullable(),
});
export type GetActionLogsInputValidated = z.infer<typeof GetActionLogsInputValidatedSchema>;

export type ActionLogStatus = 'sent' | 'failed' | 'pending' | 'revoked';

export interface ActionLogLinkOpen {
  openedAt: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface ActionLogEntry {
  attemptId: string;
  channel: ActionLogChannel;
  status: ActionLogStatus;
  recipientAddress: string;
  recipientName?: string;
  /** The address the attempt was sent from — for faxes, the sending organization's fax number. */
  senderAddress?: string;
  patientName?: string;
  appointmentId?: string;
  visitDate?: string;
  documentReferenceId?: string;
  documentTitle?: string;
  canRetry: boolean;
  /** A sent document link that staff can revoke, which stops it opening and stops it re-sending. */
  canRevoke: boolean;
  opens?: ActionLogLinkOpen[];
}

export interface GetActionLogsOutput {
  logs: ActionLogEntry[];
  totalCount: number;
}

export const RetryActionLogInputSchema = z.object({
  attemptId: z.string().uuid(),
});
export type RetryActionLogInput = z.infer<typeof RetryActionLogInputSchema>;
export const RetryActionLogInputValidatedSchema = RetryActionLogInputSchema.extend({
  secrets: z.custom<Secrets>().nullable(),
});
export type RetryActionLogInputValidated = z.infer<typeof RetryActionLogInputValidatedSchema>;

export interface RetryActionLogOutput {
  attemptId: string;
}

export const RevokeActionLogInputSchema = z.object({
  attemptId: z.string().uuid(),
});
export type RevokeActionLogInput = z.infer<typeof RevokeActionLogInputSchema>;
export const RevokeActionLogInputValidatedSchema = RevokeActionLogInputSchema.extend({
  secrets: z.custom<Secrets>().nullable(),
});
export type RevokeActionLogInputValidated = z.infer<typeof RevokeActionLogInputValidatedSchema>;

export interface RevokeActionLogOutput {
  attemptId: string;
  /** The attempt plus every later attempt in its resend chain. */
  revokedCount: number;
}

export type OutboundDeliveryPacketFormat = 'zip';

export interface OutboundDeliveryAttemptData {
  channel: ActionLogChannel;
  patientId: string;
  appointmentId?: string;
  recipientAddress: string;
  recipientName?: string;
  recipientOrganization?: string;
  recipientPhone?: string;
  documentReferenceId?: string;
  packetPageCount?: number;
  packetParts?: string[];
  packetFormat?: OutboundDeliveryPacketFormat;
  communicationReference?: string;
  requesterReference?: string;
  senderOrganizationReference?: string;
  senderId?: string;
  senderDisplay?: string;
  parentAttemptId?: string;
  basedOnReference?: string;
  basedOnVersionId?: string;
  authoredOn?: string;
  sourceIdentifier?: string;
  initialStatus?: Task['status'];
}
