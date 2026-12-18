import { z } from 'zod';
import { VisitStatusLabel } from './appointment.types';

export const GetProviderJournalInputSchema = z.object({
  /** The Provider or Clinician whose journal is shown. The server checks the role; the picker is not trusted. */
  practitionerId: z.string().uuid(),
  /** The browser's IANA timezone; "today" is computed in it. */
  timezone: z.string().min(1),
});
export type GetProviderJournalInput = z.infer<typeof GetProviderJournalInputSchema>;

export const GetJournalPhoneLabelsInputSchema = z.object({
  patientId: z.string().uuid(),
});
export type GetJournalPhoneLabelsInput = z.infer<typeof GetJournalPhoneLabelsInputSchema>;

export interface GetJournalPhoneLabelsResponse {
  /** The patient's account phones that have a label; read when the side column opens, not with the journal. */
  labels: { recipientResourceUri: string; signer: string }[];
}

/** Provider = visits where they are the attender; clinician = visits where they are the admitter (intake). */
export type JournalKind = 'provider' | 'clinician';

export interface JournalVisit {
  appointmentId: string;
  encounterId: string;
  /** ISO start. */
  start: string;
  isTelemed: boolean;
  isFollowUp: boolean;
  status: VisitStatusLabel;
  serviceCategory?: string;
  reasonForVisit?: string;
}

export interface JournalPhone {
  number: string;
  /** `RelatedPerson/<id>` of the account phone, the SMS recipient the chat uses. */
  recipientResourceUri: string;
}

export interface JournalPatient {
  patientId: string;
  name: string;
  /** Shown next to the name, as on the tracking board. */
  birthDate?: string;
  firstName?: string;
  lastName?: string;
  phones: JournalPhone[];
}

export interface JournalRow {
  patient: JournalPatient;
  /** This journal's visits for the patient, newest first: the past week's, plus the 90-day window's on a row with a to-do. */
  visits: JournalVisit[];
  /** Coming Up: the visit about to be seen; Today/Past: the visit of the day. */
  visit?: JournalVisit;
  /** Coming Up only. */
  room?: string;
  /** Coming Up, and Today for Ready for provider after this person's own intake: ISO time the visit became ready. */
  waitingSince?: string;
  /** Coming Up: "In intake, next up" (provider journal) or "Arrived, next up" (clinician journal). */
  lookahead?: boolean;
  /**
   * Coming Up and Today rows: whose step the visit is at, "provider" ("Pr:") or "clinician" ("In:"). It
   * differs from the journal's kind when a provider is also the visit's "In:" and does its intake.
   */
  role?: JournalKind;
}

export interface GetProviderJournalResponse {
  kind: JournalKind;
  comingUp: JournalRow[];
  /** Seen today with something to do, or currently in the room. */
  today: JournalRow[];
  /** Seen today, nothing to do ("+ N more patients seen today, nothing to do"). */
  todayDone: JournalRow[];
  seenTodayCount: number;
  /** Last 7 days (not today), nothing left to do. */
  past: JournalRow[];
}
