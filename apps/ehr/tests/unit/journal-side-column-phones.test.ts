import { JournalRow, JournalVisit } from 'utils/lib/types/api/provider-journal.types';
import { describe, expect, it } from 'vitest';
import { rowRef, sideColumnPhones } from '../../src/features/journal/helpers/journalHelpers';

// Cast: `hasProgressNote` joins the visit with the "Notes to sign" ticket.
const visit = (bookingPhone?: string): JournalVisit =>
  ({
    appointmentId: 'appt-1',
    encounterId: 'enc-1',
    start: '2026-12-18T15:00:00.000Z',
    isTelemed: false,
    isFollowUp: false,
    status: 'arrived',
    bookingPhone,
  }) as JournalVisit;

// `items` joins the row with the "Notes to sign" ticket.
const row = (rowVisit?: JournalVisit): JournalRow =>
  ({
    patient: {
      patientId: 'pat-ava',
      name: 'Ava Chen',
      phones: [
        { number: '(410) 555-0123', recipientResourceUri: 'RelatedPerson/rp-mom' },
        { number: '(410) 555-0124', recipientResourceUri: 'RelatedPerson/rp-dad' },
      ],
    },
    visits: rowVisit ? [rowVisit] : [],
    visit: rowVisit,
    items: [],
  }) as JournalRow;

describe('sideColumnPhones', () => {
  it('shows only the phone that booked the row’s visit, as the account phone writes it', () => {
    expect(sideColumnPhones(rowRef('td', row(visit('+1 410-555-0124'))))).toEqual(['(410) 555-0124']);
  });

  it('shows the booking phone even when it is no longer an account phone', () => {
    expect(sideColumnPhones(rowRef('td', row(visit('(410) 555-0199'))))).toEqual(['(410) 555-0199']);
  });

  it('writes every phone as Ottehr shows phone numbers, whatever form it was saved in', () => {
    expect(sideColumnPhones(rowRef('td', row(visit('+14105550199'))))).toEqual(['(410) 555-0199']);
    const saved = {
      ...row(undefined),
      patient: {
        patientId: 'pat-ava',
        name: 'Ava Chen',
        phones: [{ number: '4105550123', recipientResourceUri: 'RelatedPerson/rp-mom' }],
      },
    } as JournalRow;
    expect(sideColumnPhones(rowRef('pa', saved))).toEqual(['(410) 555-0123']);
  });

  it('falls back to every account phone when staff booked the visit or the row has no visit', () => {
    const all = ['(410) 555-0123', '(410) 555-0124'];
    expect(sideColumnPhones(rowRef('td', row(visit(undefined))))).toEqual(all);
    expect(sideColumnPhones(rowRef('pa', row(undefined)))).toEqual(all);
  });
});
