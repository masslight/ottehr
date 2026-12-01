import { Organization, ServiceRequest } from 'fhir/r4b';
import { makeReferralServiceRequest, withReferralDetails } from 'utils/lib/fhir/referral';
import { ADDRESS_BOOK_TAG_CODE, ADDRESS_BOOK_TAG_SYSTEM } from 'utils/lib/types/data/address-book';
import { describe, expect, it, vi } from 'vitest';
import { createClinicalDocumentStyles } from '../../src/shared/pdf/clinical-document-theme';
import { composeReferralFormData, ReferralFormInput } from '../../src/shared/pdf/referral-form-pdf';
import {
  composeReferralsForDischargeSummary,
  createReferralsSectionForDischargeSummary,
} from '../../src/shared/pdf/sections/discharge-summary/referrals';
import { composePlanData, createPlanSection } from '../../src/shared/pdf/sections/visit-note/plan';
import { PdfAssets, PdfClient, PdfStyles, PlanData, ReferralsData } from '../../src/shared/pdf/types';
import { AllChartData } from '../../src/shared/pdf/visit-details-pdf/types';
import { EncounterReferral, mapEncounterReferral } from '../../src/shared/referrals/load-encounter-referrals';
import { mapReferralRecipient } from '../../src/shared/referrals/recipient';
import { referralOverdueAt } from '../../src/shared/referrals/referral-task';

const organization: Organization = {
  resourceType: 'Organization',
  id: 'org-1',
  name: 'Riverside Orthopedic Associates',
  meta: { tag: [{ system: ADDRESS_BOOK_TAG_SYSTEM, code: ADDRESS_BOOK_TAG_CODE }] },
  address: [{ line: ['12 Main St', 'Suite 4'], city: 'Springfield', state: 'MA', postalCode: '01101' }],
  telecom: [
    { system: 'phone', value: '(413) 555-0100' },
    { system: 'fax', value: '(413) 555-0101' },
  ],
};

const serviceRequest = (recipientContactId?: string): ServiceRequest =>
  withReferralDetails(
    makeReferralServiceRequest(
      {
        patientId: 'pat-1',
        encounterId: 'enc-1',
        specialty: 'Orthopedics',
        recipientContactId,
        reason: 'Persistent knee pain after fall',
        urgency: 'urgent',
        whatIsAsked: 'evaluate-and-treat',
        whoSchedules: 'patient',
        responseRequested: true,
        includeDocuments: [],
      },
      {
        patientId: 'pat-1',
        encounterId: 'enc-1',
        requester: { reference: 'Practitioner/prac-1', display: 'J. Rivera, MD' },
        recipientDisplay: 'Riverside Orthopedic Associates',
        now: '2026-10-23T15:00:00.000Z',
      }
    ),
    { status: 'sent', sentAt: '2026-10-23T15:05:00.000Z' }
  );

const allChartData: AllChartData = {
  chartData: { patientId: 'pat-1' } as AllChartData['chartData'],
  additionalChartData: { patientId: 'pat-1' } as AllChartData['additionalChartData'],
};

describe('mapEncounterReferral', () => {
  it('reads the referral fields and the address-book recipient', () => {
    const referral = mapEncounterReferral(serviceRequest('org-1'), new Map([['org-1', organization]]));
    expect(referral).toMatchObject({
      specialty: 'Orthopedics',
      reason: 'Persistent knee pain after fall',
      urgency: 'urgent',
      whatIsAsked: 'evaluate-and-treat',
      whoSchedules: 'patient',
      responseRequested: true,
      status: 'sent',
      authoredOn: '2026-10-23T15:00:00.000Z',
      sentAt: '2026-10-23T15:05:00.000Z',
      recipient: {
        name: 'Riverside Orthopedic Associates',
        address: '12 Main St, Suite 4, Springfield, MA 01101',
        phone: '(413) 555-0100',
      },
    });
    expect(mapEncounterReferral(serviceRequest(), new Map()).recipient).toBeUndefined();
  });
});

describe('composeReferralsForDischargeSummary', () => {
  const base: EncounterReferral = mapEncounterReferral(serviceRequest('org-1'), new Map([['org-1', organization]]));

  it('prints the recipient contact details, the reason, urgency and the schedule-by date', () => {
    const data = composeReferralsForDischargeSummary({ referrals: [base], timezone: 'America/New_York' });
    expect(data.referrals).toEqual([
      {
        title: 'Orthopedics',
        lines: [
          'Riverside Orthopedic Associates',
          '12 Main St, Suite 4, Springfield, MA 01101',
          'Phone: (413) 555-0100',
          'Reason: Persistent knee pain after fall',
          'Urgency: Urgent',
          // urgent = 7 days after it was sent on 10/23
          'Who schedules: Patient (by 10/30/2026)',
        ],
      },
    ]);
  });

  const scheduleLines = (referral: EncounterReferral, timezone = 'America/New_York'): string[] =>
    composeReferralsForDischargeSummary({ referrals: [referral], timezone }).referrals[0].lines;

  it('counts the schedule-by window from the send, else the hand-over, else when the referral was written', () => {
    const sentLater = { ...base, sentAt: '2026-10-25T15:05:00.000Z', givenToPatientAt: '2026-10-27T15:05:00.000Z' };
    const givenToPatient = { ...base, sentAt: undefined, givenToPatientAt: '2026-10-27T15:05:00.000Z' };
    const notSent = { ...base, sentAt: undefined };
    expect(scheduleLines(sentLater)).toContain('Who schedules: Patient (by 11/01/2026)');
    expect(scheduleLines(givenToPatient)).toContain('Who schedules: Patient (by 11/03/2026)');
    expect(scheduleLines(notSent)).toContain('Who schedules: Patient (by 10/30/2026)');
  });

  it('prints the schedule-by date as the local day of the task due date referralOverdueAt computes', () => {
    const lateEvening = { ...base, sentAt: '2026-10-24T02:30:00.000Z' };
    const dueAt = referralOverdueAt(lateEvening.urgency, lateEvening.sentAt);
    expect(dueAt).toBe('2026-10-31T02:30:00.000Z');
    expect(scheduleLines(lateEvening)).toContain('Who schedules: Patient (by 10/30/2026)');
    expect(scheduleLines(lateEvening, 'UTC')).toContain('Who schedules: Patient (by 10/31/2026)');
  });

  it('tells the patient to choose a specialist in the specialty when there is no recipient, and drops the date when the practice schedules', () => {
    const data = composeReferralsForDischargeSummary({
      referrals: [{ ...base, recipient: undefined, whoSchedules: 'practice' }],
    });
    expect(data.referrals[0].lines).toEqual([
      'Choose a specialist in Orthopedics that your insurance covers and bring this summary.',
      'Reason: Persistent knee pain after fall',
      'Urgency: Urgent',
      'Who schedules: This practice',
    ]);
  });
});

const bold = { fontSize: 12 };
const styles = {
  textStyles: { regularText: {}, alternativeRegularText: {}, subHeader: {}, blockSubHeader: {}, bold },
  lineStyles: { separator: {} },
} as unknown as PdfStyles;

/** A PDF client that records, in order, the text drawn, `<gap>` for a new line and `<separator>` for a rule. */
const recordDrawing = (
  titleStyle: unknown = bold
): { client: PdfClient; drawn: string[]; titles: string[]; styleOf: (text: string) => unknown } => {
  const drawn: string[] = [];
  const titles: string[] = [];
  const styleByText = new Map<string, unknown>();
  const client = {
    drawText: vi.fn((text: string, style: unknown) => {
      drawn.push(text);
      styleByText.set(text, style);
      if (style === titleStyle) titles.push(text);
    }),
    newLine: vi.fn(() => drawn.push('<gap>')),
    drawSeparatedLine: vi.fn(() => drawn.push('<separator>')),
    getTextDimensions: vi.fn().mockReturnValue({ height: 10, width: 100 }),
    getY: vi.fn().mockReturnValue(700),
    addNewPage: vi.fn(),
  } as unknown as PdfClient;
  return { client, drawn, titles, styleOf: (text) => styleByText.get(text) };
};

const twoReferrals: ReferralsData['referrals'] = [
  { title: 'Orthopedics', lines: ['Reason: Knee', 'Urgency: Urgent'] },
  { title: 'Cardiology', lines: ['Reason: Palpitations'] },
];

describe('createReferralsSectionForDischargeSummary', () => {
  it('draws each referral as a titled block with a gap before the next, and is omitted when there are none', () => {
    const { client, drawn, titles } = recordDrawing();
    const section = createReferralsSectionForDischargeSummary<{ referrals?: ReferralsData }>();
    const data: ReferralsData = { referrals: twoReferrals };

    section.render(client, data, styles, {} as PdfAssets);

    expect(section.title).toBe('Referrals');
    expect(drawn).toEqual([
      'Orthopedics',
      'Reason: Knee',
      'Urgency: Urgent',
      '<gap>',
      'Cardiology',
      'Reason: Palpitations',
      '<separator>',
    ]);
    expect(titles).toEqual(['Orthopedics', 'Cardiology']);
    expect(section.dataSelector({ referrals: data })).toBe(data);
    expect(section.shouldRender?.(data)).toBe(true);
    expect(section.shouldRender?.({ referrals: [] })).toBe(false);
  });

  it('draws the referral titles 12pt bold in the discharge summary, below the 14pt section title', () => {
    const discharge = createClinicalDocumentStyles({
      fonts: { regular: 'regular-font', bold: 'bold-font' },
    } as unknown as PdfAssets);
    const { client, styleOf } = recordDrawing();

    createReferralsSectionForDischargeSummary<{ referrals?: ReferralsData }>().render(
      client,
      { referrals: twoReferrals },
      discharge,
      {} as PdfAssets
    );

    expect(styleOf('Orthopedics')).toMatchObject({ fontSize: 12, font: 'bold-font' });
    expect(discharge.textStyles.subHeader.fontSize).toBe(14);
  });
});

describe('createPlanSection referrals', () => {
  it('draws each visit-note referral as a titled block under the Referrals heading, with a gap between them', () => {
    const { client, drawn, titles } = recordDrawing();

    createPlanSection().render(client, { referrals: twoReferrals } as unknown as PlanData, styles, {} as PdfAssets);

    expect(drawn).toEqual([
      'Referrals',
      'Orthopedics',
      'Reason: Knee',
      'Urgency: Urgent',
      '<gap>',
      'Cardiology',
      'Reason: Palpitations',
      '<separator>',
    ]);
    expect(titles).toEqual(['Orthopedics', 'Cardiology']);
  });
});

describe('composeReferralFormData', () => {
  it('addresses the form to the organization and to the person with their credential', () => {
    const contact: Organization = {
      ...organization,
      alias: ['Pat Lee, MD'],
      contact: [{ name: { given: ['Pat'], family: 'Lee', suffix: ['MD'] } }],
    };

    const data = composeReferralFormData({
      serviceRequest: serviceRequest('org-1'),
      patient: { resourceType: 'Patient', id: 'pat-1' },
      recipient: mapReferralRecipient(contact),
      timezone: 'America/New_York',
      oystehr: {} as ReferralFormInput['oystehr'],
    });

    expect(data.to.nameLines).toEqual(['Riverside Orthopedic Associates', 'Pat Lee, MD']);
  });
});

describe('composePlanData referrals', () => {
  it('lists each referral with recipient, reason, urgency and what is asked', () => {
    const referral = mapEncounterReferral(serviceRequest('org-1'), new Map([['org-1', organization]]));
    const plan = composePlanData({ allChartData, referrals: [referral, { ...referral, recipient: undefined }] });
    expect(plan.referrals).toEqual([
      {
        title: 'Orthopedics',
        lines: [
          'Recipient: Riverside Orthopedic Associates',
          'Reason: Persistent knee pain after fall',
          'Urgency: Urgent',
          'Asked: Evaluate and treat',
        ],
      },
      {
        title: 'Orthopedics',
        lines: [
          'Recipient: patient to choose',
          'Reason: Persistent knee pain after fall',
          'Urgency: Urgent',
          'Asked: Evaluate and treat',
        ],
      },
    ]);
    expect(composePlanData({ allChartData }).referrals).toEqual([]);
  });
});
