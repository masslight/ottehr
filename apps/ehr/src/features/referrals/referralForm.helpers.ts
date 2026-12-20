import { FEATURE_FLAGS } from 'src/constants/feature-flags';
import { DEFAULT_SPECIALTY_TRANSFER_OPTIONS, OTHER_SPECIALTY_TRANSFER_OPTION } from 'utils/lib/fhir/disposition';
import { formatPhoneNumberDisplay } from 'utils/lib/helpers/helpers';
import { PacketDocumentKind } from 'utils/lib/types/api/document-packet.types';
import {
  REFERRAL_DEFAULTS,
  ReferralAsk,
  ReferralDeliveryAttempt,
  ReferralDiagnosis,
  ReferralDTO,
  ReferralEarlierDocument,
  ReferralRecipient,
  ReferralScheduler,
  ReferralUrgency,
  SaveReferralInput,
} from 'utils/lib/types/api/referrals/referrals.types';
import { toAddressBookTag } from 'utils/lib/types/data/address-book';
import { formatDateForDisplay } from 'utils/lib/utils/dateUtils';

export const specialtyTag = (specialty: string): string | undefined =>
  specialty && specialty !== OTHER_SPECIALTY_TRANSFER_OPTION ? toAddressBookTag(specialty) || undefined : undefined;

export type PriorAuthorizationAnswer = '' | 'yes' | 'no';

export interface ReferralFormValues {
  specialty: string;
  specialtyOther: string;
  recipientName: string;
  recipientContactId: string;
  recipientFax: string;
  recipientEmail: string;
  recipientPhone: string;
  reason: string;
  diagnoses: ReferralDiagnosis[];
  urgency: ReferralUrgency;
  whatIsAsked: ReferralAsk;
  whoSchedules: ReferralScheduler;
  priorAuthorizationNeeded: PriorAuthorizationAnswer;
  responseRequested: boolean;
  includeDocuments: PacketDocumentKind[];
  earlierDocuments: ReferralEarlierDocument[];
  notesToRecipient: string;
}

export const toReferralFormValues = (
  referral?: ReferralDTO,
  hasVisit = true,
  specialtyOptions: string[] = DEFAULT_SPECIALTY_TRANSFER_OPTIONS
): ReferralFormValues => {
  const listed = !referral || specialtyOptions.includes(referral.specialty);
  return {
    specialty: referral ? (listed ? referral.specialty : OTHER_SPECIALTY_TRANSFER_OPTION) : '',
    specialtyOther: referral && !listed ? referral.specialty : '',
    recipientName: referral?.recipient?.name ?? '',
    recipientContactId: referral?.recipient?.contactId ?? '',
    recipientFax: formatPhoneNumberDisplay(referral?.recipient?.fax),
    recipientEmail: referral?.recipient?.email ?? '',
    recipientPhone: referral?.recipient?.phone ?? '',
    reason: referral?.reason ?? '',
    diagnoses: referral?.diagnoses ?? [],
    urgency: referral?.urgency ?? REFERRAL_DEFAULTS.urgency,
    whatIsAsked: referral?.whatIsAsked ?? REFERRAL_DEFAULTS.whatIsAsked,
    whoSchedules: referral?.whoSchedules ?? REFERRAL_DEFAULTS.whoSchedules,
    priorAuthorizationNeeded:
      referral?.priorAuthorizationNeeded === undefined ? '' : referral.priorAuthorizationNeeded ? 'yes' : 'no',
    responseRequested: referral?.responseRequested ?? REFERRAL_DEFAULTS.responseRequested,
    includeDocuments: referral?.includeDocuments ?? (hasVisit ? [...REFERRAL_DEFAULTS.includeDocuments] : []),
    earlierDocuments: referral?.earlierDocuments ?? [],
    notesToRecipient: referral?.notesToRecipient ?? '',
  };
};

export const toSaveReferralInput = (
  values: ReferralFormValues,
  ids: { patientId: string; encounterId?: string; referralId?: string; unavailableDocuments?: PacketDocumentKind[] }
): SaveReferralInput => ({
  referralId: ids.referralId,
  patientId: ids.patientId,
  encounterId: ids.encounterId,
  specialty: values.specialty === OTHER_SPECIALTY_TRANSFER_OPTION ? values.specialtyOther.trim() : values.specialty,
  recipientContactId: values.recipientContactId || undefined,
  recipientFax: values.recipientContactId ? values.recipientFax.trim() || undefined : undefined,
  reason: values.reason.trim(),
  diagnoses: values.diagnoses,
  urgency: values.urgency,
  whatIsAsked: values.whatIsAsked,
  whoSchedules: values.whoSchedules,
  priorAuthorizationNeeded:
    values.priorAuthorizationNeeded === '' ? undefined : values.priorAuthorizationNeeded === 'yes',
  responseRequested: values.recipientContactId ? values.responseRequested : false,
  includeDocuments: ids.encounterId
    ? values.includeDocuments.filter((kind) => !ids.unavailableDocuments?.includes(kind))
    : [],
  earlierDocumentIds: values.earlierDocuments.map((document) => document.id),
  notesToRecipient: values.notesToRecipient.trim() || undefined,
});

export const NO_RECIPIENT_TEXT = 'No recipient: patient chooses a provider their insurance covers';
export const NO_RECIPIENT_LABEL = 'No recipient';

export const NO_FAX_SEND_TEXT =
  'No fax number. Enter one in the Fax field, or add it to the contact in the Directory for future referrals.';
export const NO_RECIPIENT_SEND_TEXT = 'Pick a recipient with a fax number to send by fax.';
export const NO_FAX_OR_EMAIL_SEND_TEXT =
  'No fax number or email. Enter a fax number in the Fax field, or add a fax number or email to the contact in the Directory for future referrals.';
export const NO_RECIPIENT_FAX_OR_EMAIL_SEND_TEXT = 'Pick a recipient with a fax number or email to send.';

export const CHART_DIAGNOSES_ERROR = 'The referral was saved, but its diagnoses could not be added to the Assessment.';

export const sendBlockedReason = (recipient: Pick<ReferralRecipient, 'fax' | 'email'> | undefined): string => {
  const byEmail = FEATURE_FLAGS.SENDGRID_ENABLED;
  if (!recipient) return byEmail ? NO_RECIPIENT_FAX_OR_EMAIL_SEND_TEXT : NO_RECIPIENT_SEND_TEXT;
  if (recipient.fax?.trim() || (byEmail && recipient.email?.trim())) return '';
  return byEmail ? NO_FAX_OR_EMAIL_SEND_TEXT : NO_FAX_SEND_TEXT;
};

const deliveryStatusText = (
  channel: 'Fax' | 'Email',
  attempt: ReferralDeliveryAttempt | undefined,
  answered: boolean
): string | undefined => {
  if (!attempt) return undefined;
  if (attempt.status === 'sent') {
    const when = attempt.sentAt ? ` ${formatDateForDisplay(attempt.sentAt)}` : '';
    const by = attempt.sentBy ? ` by ${attempt.sentBy.name}` : '';
    return `${channel} sent${when}${by}`;
  }
  if (answered) return undefined;
  if (attempt.status === 'failed') return `${channel} failed, see ${channel} Logs`;
  return attempt.status === 'revoked' ? `${channel} revoked` : `${channel} pending`;
};

export const deliveryStatusTexts = (referral: ReferralDTO): string[] => {
  const answered = referral.responseDocumentReferenceIds.length > 0;
  return [
    deliveryStatusText('Fax', referral.lastFax, answered),
    deliveryStatusText('Email', referral.lastEmail, answered),
  ].filter((text): text is string => !!text);
};
