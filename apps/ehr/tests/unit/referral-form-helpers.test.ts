import {
  deliveryStatusTexts,
  NO_FAX_OR_EMAIL_SEND_TEXT,
  NO_FAX_SEND_TEXT,
  NO_RECIPIENT_FAX_OR_EMAIL_SEND_TEXT,
  NO_RECIPIENT_SEND_TEXT,
  sendBlockedReason,
  specialtyTag,
  toReferralFormValues,
  toSaveReferralInput,
} from 'src/features/referrals/referralForm.helpers';
import { ActionLogStatus } from 'utils/lib/types/api/action-logs.types';
import { ReferralDeliveryAttempt, ReferralDTO } from 'utils/lib/types/api/referrals/referrals.types';
import { SearchAddressBookInputSchema } from 'utils/lib/types/data/address-book';
import { formatDateForDisplay } from 'utils/lib/utils/dateUtils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const flags = vi.hoisted(() => ({ sendgridEnabled: true }));

vi.mock('src/constants/feature-flags', async (importOriginal) => {
  const actual = await importOriginal<typeof import('src/constants/feature-flags')>();
  return {
    ...actual,
    FEATURE_FLAGS: {
      ...actual.FEATURE_FLAGS,
      get SENDGRID_ENABLED() {
        return flags.sendgridEnabled;
      },
    },
  };
});

const referral: ReferralDTO = {
  id: 'referral-1',
  patientId: 'patient-1',
  encounterId: 'encounter-1',
  specialty: 'Rheumatology',
  recipient: { contactId: 'c1', name: 'Riverside', organizationName: 'Riverside', fax: '+12125554321' },
  reason: 'Joint pain',
  diagnoses: [{ code: 'M25.50', display: 'Pain in unspecified joint' }],
  urgency: 'routine',
  whatIsAsked: 'evaluate-and-treat',
  whoSchedules: 'patient',
  responseRequested: false,
  includeDocuments: ['progress-note', 'lab-results'],
  earlierDocuments: [],
  referringProvider: { id: 'p1', name: 'Jordan Rivera, MD' },
  status: 'not-sent',
  createdAt: '2026-11-01T15:00:00.000Z',
  responseDocumentReferenceIds: [],
};

describe('specialtyTag', () => {
  it.each([
    ['Orthopedics', 'orthopedics'],
    ['OB/GYN', 'ob gyn'],
    ['Allergy & Immunology', 'allergy immunology'],
  ])('filters the directory for %s by a tag the search accepts', (specialty, tag) => {
    expect(specialtyTag(specialty)).toBe(tag);
    expect(SearchAddressBookInputSchema.safeParse({ tag }).success).toBe(true);
  });

  it.each([['Other'], [''], ['&/']])('does not filter for %j', (specialty) => {
    expect(specialtyTag(specialty)).toBeUndefined();
  });
});

describe('sendBlockedReason', () => {
  describe('with email sending on', () => {
    beforeEach(() => {
      flags.sendgridEnabled = true;
    });

    it('asks for a recipient first', () => {
      expect(sendBlockedReason(undefined)).toBe(NO_RECIPIENT_FAX_OR_EMAIL_SEND_TEXT);
    });

    it('asks for a fax number or an email when the recipient has neither, even blank ones', () => {
      expect(sendBlockedReason({})).toBe(NO_FAX_OR_EMAIL_SEND_TEXT);
      expect(sendBlockedReason({ fax: '  ', email: ' ' })).toBe(NO_FAX_OR_EMAIL_SEND_TEXT);
    });

    it.each([
      ['a fax number', { fax: '(212) 555-4321' }],
      ['an email and no fax number', { email: 'referrals@riverside.example' }],
      ['both', { fax: '(212) 555-4321', email: 'referrals@riverside.example' }],
    ])('gives no reason when the recipient has %s', (_, recipient) => {
      expect(sendBlockedReason(recipient)).toBe('');
    });
  });

  describe('with email sending off', () => {
    beforeEach(() => {
      flags.sendgridEnabled = false;
    });

    it('asks for a recipient with a fax number', () => {
      expect(sendBlockedReason(undefined)).toBe(NO_RECIPIENT_SEND_TEXT);
    });

    it('asks for a fax number even when the recipient has an email', () => {
      expect(sendBlockedReason({ email: 'referrals@riverside.example' })).toBe(NO_FAX_SEND_TEXT);
      expect(sendBlockedReason({ fax: '  ' })).toBe(NO_FAX_SEND_TEXT);
    });

    it('gives no reason when the recipient has a fax number', () => {
      expect(sendBlockedReason({ fax: '(212) 555-4321' })).toBe('');
    });
  });
});

describe('deliveryStatusTexts', () => {
  const SENT_AT = '2026-11-02T15:00:00.000Z';
  const SENT_ON = formatDateForDisplay(SENT_AT);
  const attempt = (status: ActionLogStatus): ReferralDeliveryAttempt => ({
    attemptId: 'attempt-1',
    status,
    sentAt: SENT_AT,
    sentBy: { id: 'p2', name: 'Sam Staff, RN' },
  });
  const answered: Partial<ReferralDTO> = { status: 'response-received', responseDocumentReferenceIds: ['doc-1'] };

  it('says nothing about a referral that was never faxed or emailed', () => {
    expect(deliveryStatusTexts(referral)).toEqual([]);
  });

  it('says when and by whom the referral was faxed and emailed, fax first', () => {
    expect(
      deliveryStatusTexts({ ...referral, status: 'sent', lastEmail: attempt('sent'), lastFax: attempt('sent') })
    ).toEqual([`Fax sent ${SENT_ON} by Sam Staff, RN`, `Email sent ${SENT_ON} by Sam Staff, RN`]);
  });

  it('leaves the sender out when the attempt recorded none', () => {
    expect(
      deliveryStatusTexts({
        ...referral,
        status: 'sent',
        lastFax: { attemptId: 'attempt-1', status: 'sent', sentAt: SENT_AT },
      })
    ).toEqual([`Fax sent ${SENT_ON}`]);
  });

  it.each([
    ['a failed fax', { lastFax: attempt('failed') }, 'Fax failed, see Fax Logs'],
    ['a pending fax', { lastFax: attempt('pending') }, 'Fax pending'],
    ['a failed email', { lastEmail: attempt('failed') }, 'Email failed, see Email Logs'],
    ['a pending email', { lastEmail: attempt('pending') }, 'Email pending'],
    ['a revoked email link', { lastEmail: attempt('revoked') }, 'Email revoked'],
  ])('reports %s while the referral waits for its response', (_, attempts, text) => {
    expect(deliveryStatusTexts({ ...referral, status: 'sent', ...attempts })).toEqual([text]);
  });

  it.each(['pending', 'failed', 'revoked'] as const)(
    'drops a %s fax or email once a response is filed against the referral',
    (status) => {
      expect(
        deliveryStatusTexts({ ...referral, ...answered, lastFax: attempt(status), lastEmail: attempt(status) })
      ).toEqual([]);
    }
  );

  it('keeps a delivered fax and email in the history after the response', () => {
    expect(
      deliveryStatusTexts({ ...referral, ...answered, lastFax: attempt('sent'), lastEmail: attempt('sent') })
    ).toEqual([`Fax sent ${SENT_ON} by Sam Staff, RN`, `Email sent ${SENT_ON} by Sam Staff, RN`]);
  });
});

describe('toReferralFormValues', () => {
  it('shows a specialty that is not on the configured list as Other with its text', () => {
    expect(toReferralFormValues(referral, true, ['Orthopedics'])).toMatchObject({
      specialty: 'Other',
      specialtyOther: 'Rheumatology',
    });
  });

  it('selects a specialty that is on the configured list', () => {
    expect(toReferralFormValues(referral, true, ['Rheumatology'])).toMatchObject({
      specialty: 'Rheumatology',
      specialtyOther: '',
    });
  });

  it('formats the fax for the masked Fax field', () => {
    expect(toReferralFormValues(referral).recipientFax).toBe('(212) 555-4321');
  });

  it("keeps the recipient's email, blank when the contact has none", () => {
    const emailed = { ...referral, recipient: { ...referral.recipient!, email: 'referrals@riverside.example' } };
    expect(toReferralFormValues(emailed).recipientEmail).toBe('referrals@riverside.example');
    expect(toReferralFormValues(referral).recipientEmail).toBe('');
  });

  it.each([
    [true, 'yes'],
    [false, 'no'],
    [undefined, ''],
  ] as const)('shows a prior authorization answer of %s as %j', (priorAuthorizationNeeded, answer) => {
    expect(toReferralFormValues({ ...referral, priorAuthorizationNeeded }).priorAuthorizationNeeded).toBe(answer);
  });

  it('starts a new referral with no diagnoses and no prior authorization answer', () => {
    expect(toReferralFormValues()).toMatchObject({ diagnoses: [], priorAuthorizationNeeded: '' });
  });
});

describe('toSaveReferralInput', () => {
  const values = toReferralFormValues(referral, true, ['Rheumatology']);

  it('leaves out the kinds the visit has no documents of', () => {
    expect(
      toSaveReferralInput(values, {
        patientId: 'patient-1',
        encounterId: 'encounter-1',
        unavailableDocuments: ['lab-results'],
      }).includeDocuments
    ).toEqual(['progress-note']);
  });

  it('keeps every chosen kind while availability is unknown', () => {
    expect(
      toSaveReferralInput(values, { patientId: 'patient-1', encounterId: 'encounter-1' }).includeDocuments
    ).toEqual(['progress-note', 'lab-results']);
  });

  it.each([
    ['yes', true],
    ['no', false],
    ['', undefined],
  ] as const)('sends a prior authorization answer of %j as %s', (answer, priorAuthorizationNeeded) => {
    expect(
      toSaveReferralInput({ ...values, priorAuthorizationNeeded: answer }, { patientId: 'patient-1' })
        .priorAuthorizationNeeded
    ).toBe(priorAuthorizationNeeded);
  });
});
