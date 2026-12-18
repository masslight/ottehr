import Oystehr from '@oystehr/sdk';
import { Task } from 'fhir/r4b';
import { OUTBOUND_DELIVERY_RETRY_IDENTIFIER_SYSTEM } from 'utils/lib/fhir/constants';
import { makeOutboundDeliveryAttempt } from 'utils/lib/fhir/outbound-delivery';
import { escapeHtml, formatPhoneNumberDisplay } from 'utils/lib/helpers/helpers';
import { BRANDING_CONFIG } from 'utils/lib/ottehr-config/branding';
import { GenericOutreachTemplateData, SENDGRID_CONFIG } from 'utils/lib/ottehr-config/sendgrid';
import { Secrets } from 'utils/lib/secrets';
import { OutboundDeliveryAttemptData, OutboundDeliveryPacketFormat } from 'utils/lib/types/api/action-logs.types';
import { DOCUMENT_LINK_TTL_MINUTES } from 'utils/lib/types/api/document-link.types';
import { EmailSendOptions, getEmailClient } from './communication';
import { makeDocumentLinkUrl, mintDocumentLinkToken, requireDocumentLinkSigningKey } from './document-link-token';
import {
  completeOutboundDeliveryAttempt,
  createOutboundDeliveryAttempt,
  createOutboundDeliveryAttemptIdempotently,
  failOutboundDeliveryAttempt,
  requireOutboundDeliveryValue,
} from './outbound-delivery';

export interface DocumentLinkEmailInput {
  oystehr: Oystehr;
  secrets: Secrets | null;
  patientId: string;
  /** Absent when the packet does not belong to a single visit (a medical record, or a document on no visit). */
  appointmentId?: string;
  email: string;
  recipientName?: string;
  recipientOrganization?: string;
  /** Follow-up voice number for the recipient. Recorded on the attempt; never dialled. */
  recipientPhone?: string;
  /** The packet PDF the link opens. */
  documentReferenceId: string;
  /** What went into the packet, recorded on the attempt so Action Logs can name it. */
  packetPageCount?: number;
  packetParts?: string[];
  /** `zip` when the link opens an archive of the original files (`packetParts` names them) rather than one PDF. */
  packetFormat?: OutboundDeliveryPacketFormat;
  organizationId: string;
  /** The number a recipient who got the email in error is told to call (see `getLocationContactPhone`). */
  contactPhone?: string;
  senderDisplay?: string;
  requesterReference?: string;
  senderId?: string;
  parentAttemptId?: string;
  basedOnReference?: string;
  basedOnVersionId?: string;
}

export interface DocumentLinkEmailClient {
  getFeatureFlag(): boolean;
  sendGenericOutreachEmail(
    to: string,
    templateData: GenericOutreachTemplateData,
    options?: EmailSendOptions
  ): Promise<void>;
}

const NOTICE_STYLE = 'margin: 0 0 1em; font-size: 13px; line-height: 18px; color: #333333;';

const notice = (heading: string, text: string): string =>
  `<p style="${NOTICE_STYLE}"><strong>${heading}</strong><br />${text}</p>`;

/** The link itself: an archive says what the recipient is about to download. */
const documentLinkParagraph = (url: string, archiveFileCount: number | undefined): string => {
  const href = escapeHtml(url);
  if (archiveFileCount === undefined) return `<p><a href="${href}">Open documents</a></p>`;
  const files = `${archiveFileCount} ${archiveFileCount === 1 ? 'file' : 'files'}`;
  return `<p><a href="${href}">Download documents (.zip, ${files})</a></p>`;
};

export function buildDocumentLinkEmail(input: {
  senderDisplay?: string;
  contactPhone?: string;
  url: string;
  /** Present when the link downloads a zip of this many files rather than opening one PDF. */
  archiveFileCount?: number;
}): GenericOutreachTemplateData {
  // The practice's brand name; the Organization's name is a generated "<project> Organization".
  const practiceName = BRANDING_CONFIG.projectName;
  const practice = escapeHtml(practiceName);
  const senderName = input.senderDisplay ? escapeHtml(input.senderDisplay) : undefined;
  const sender = senderName ? `${senderName} at ${practice}` : practice;
  const contact = input.contactPhone
    ? `${practice} at ${escapeHtml(formatPhoneNumberDisplay(input.contactPhone))}`
    : 'the sender';
  return {
    'subject-text': `Documents from ${practiceName}`,
    // The footer's website is the patient portal, which third-party recipients have no use for.
    'hide-copyright': true,
    content:
      `<p>${sender} sent you information from their Electronic Health Record system.</p>` +
      documentLinkParagraph(input.url, input.archiveFileCount) +
      `<p>This link expires in ${DOCUMENT_LINK_TTL_MINUTES} minutes. If it has expired, opening it will send you a new link.</p>` +
      '<hr style="height: 1px; border-width: 0px; background-color: #dfe5e9; margin: 32px 0 24px" />' +
      notice(
        'Do Not Share This Email',
        'This email contains a secure link. Please do not share this email or link with others.'
      ) +
      notice(
        'How This Email Originated',
        `This is not an automated email. ${senderName ?? 'A staff member'} sent you these documents from within ` +
          "the practice's EHR."
      ) +
      notice(
        'Important Notice',
        'This email is intended only for the person to whom it is addressed and may contain privileged and ' +
          'confidential information, including protected health information. If you are not the intended ' +
          'recipient, any disclosure, copying, distribution, or use of its contents is strictly prohibited. If you ' +
          `received this email in error, please delete it and contact ${contact}.`
      ),
  };
}

/**
 * Records the outbound delivery attempt, then emails a link to the packet and settles the attempt's outcome.
 * A re-send claims the one successor of its parent attempt first; when another request already holds that claim,
 * its attempt is returned and nothing is emailed, so concurrent opens of one expired link send one new link.
 */
export async function sendDocumentLinkEmailAttempt(
  input: DocumentLinkEmailInput,
  existingEmailClient?: DocumentLinkEmailClient
): Promise<Task> {
  const emailClient = existingEmailClient ?? getEmailClient(input.secrets, input.oystehr);
  // A disabled template makes the client log the email, link included, instead of sending it.
  if (!emailClient.getFeatureFlag() || SENDGRID_CONFIG.templates.genericOutreach.disabled) {
    throw new Error('Document link email delivery is disabled');
  }
  requireDocumentLinkSigningKey(input.secrets);
  requireOutboundDeliveryValue(input.email, 'Email recipient');
  requireOutboundDeliveryValue(input.documentReferenceId, 'Document packet DocumentReference');

  const data: OutboundDeliveryAttemptData = {
    channel: 'email',
    patientId: input.patientId,
    appointmentId: input.appointmentId,
    recipientAddress: input.email,
    recipientName: input.recipientName,
    recipientOrganization: input.recipientOrganization,
    recipientPhone: input.recipientPhone,
    documentReferenceId: input.documentReferenceId,
    packetPageCount: input.packetPageCount,
    packetParts: input.packetParts,
    packetFormat: input.packetFormat,
    requesterReference: input.requesterReference,
    senderOrganizationReference: `Organization/${input.organizationId}`,
    parentAttemptId: input.parentAttemptId,
    basedOnReference: input.basedOnReference,
    basedOnVersionId: input.basedOnVersionId,
    senderId: input.senderId,
    senderDisplay: input.senderDisplay,
  };
  const claim = input.parentAttemptId
    ? await createOutboundDeliveryAttemptIdempotently(input.oystehr, makeOutboundDeliveryAttempt(data), {
        system: OUTBOUND_DELIVERY_RETRY_IDENTIFIER_SYSTEM,
        value: `Task/${input.parentAttemptId}`,
      })
    : { status: 'created' as const, attempt: await createOutboundDeliveryAttempt(input.oystehr, data) };
  if (claim.status === 'existing') return claim.attempt;
  const attempt = claim.attempt;
  if (!attempt.id) throw new Error('Outbound email attempt was created without an id');

  try {
    const token = await mintDocumentLinkToken(attempt.id, input.secrets);
    await emailClient.sendGenericOutreachEmail(
      input.email,
      buildDocumentLinkEmail({
        senderDisplay: input.senderDisplay,
        contactPhone: input.contactPhone,
        url: makeDocumentLinkUrl(token, input.secrets),
        archiveFileCount: input.packetFormat === 'zip' ? input.packetParts?.length ?? 0 : undefined,
      }),
      // Click tracking would route the link (a live credential) through SendGrid's redirect service and logs.
      { disableClickTracking: true }
    );
  } catch (error) {
    await failOutboundDeliveryAttempt(input.oystehr, attempt.id, error);
    throw error;
  }

  try {
    return await completeOutboundDeliveryAttempt(input.oystehr, attempt.id);
  } catch (patchError) {
    console.error(`Email was accepted but Task/${attempt.id} could not be marked completed`, patchError);
    throw new Error(`Email was accepted but its outbound attempt could not be completed: ${attempt.id}`);
  }
}
