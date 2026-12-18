import { DateTime } from 'luxon';
import { FLAGGED_REASONS_FOR_VISIT } from 'src/constants';
import { inboundFaxMatchPath } from 'src/features/inbound-fax/routes';
import { patientReferralsPath, visitPlanPath } from 'src/features/referrals/referralPaths';
import {
  getManualTaskLink,
  OPEN_DOSESPOT,
  PATIENT_REQUEST_ACTION,
  VIEW_FAX,
} from 'src/features/visits/in-person/hooks/useTasks';
import {
  getDmeOrderDetailsUrl,
  getDrExternalLabEditUrl,
  getExternalLabOrderEditUrl,
  getInPersonVisitDetailsUrl,
  getRadiologyOrderEditUrl,
  getVisitDocumentsUrl,
  withEncounterIdParam,
} from 'src/features/visits/in-person/routing/helpers';
import { formatPhoneNumberDisplay } from 'utils/lib/helpers/helpers';
import { VisitStatusWithoutUnknown } from 'utils/lib/types/api/appointment.types';
import { DME_TASK } from 'utils/lib/types/api/dme.types';
import { JournalItem, JournalKind, JournalRow, JournalVisit } from 'utils/lib/types/api/provider-journal.types';
import { REFERRAL_TASK } from 'utils/lib/types/api/referrals/referrals.types';
import { LAB_ORDER_TASK } from 'utils/lib/types/data/labs/labs.constants';
import { FAX_TASK } from 'utils/lib/types/data/tasks/types';
import { compareDates } from 'utils/lib/utils/dateUtils';

/** Colors from the Provider Journal panel mockup (v15). */
export const JOURNAL_COLORS = {
  line: '#DFE5E9',
  rowLine: '#B4C0CA',
  rowLineDash: '#7F8E9B',
  divider: 'rgba(0,0,0,.08)',
  bar: '#EEF0F2',
  text2: 'rgba(0,0,0,.6)',
  primaryTint: 'rgba(33,105,245,.06)',
  blueDot: '#2F7BEA',
  orangeDot: '#F5A623',
  greenDot: '#2E9E5B',
  purpleDot: '#8E44AD',
  red: '#D32F2F',
  warnTint: '#FFF6DE',
  warnLine: '#F5B82E',
  selected: '#E2F0FF',
  hover: '#FAFBFC',
  disabledIcon: 'rgba(0,0,0,.26)',
  disabledText: 'rgba(0,0,0,.38)',
  disabledLine: 'rgba(0,0,0,.12)',
};

/** A row shows its icon group only while the pointer is over the row or focus is in it. */
export const ROW_ACTIONS_CLASS = 'journal-row-actions';
/** A row icon's width and height, and the gap between two, in px. */
export const ROW_ICON_SIZE = 34;
export const ROW_ICON_GAP = 6;

export type JournalSectionKey = 'cu' | 'td' | 'tdd' | 'rc' | 'np' | 'pa';

export interface JournalRowRef {
  section: JournalSectionKey;
  row: JournalRow;
  /** Selection key, unique across sections. */
  key: string;
}

export const rowRef = (section: JournalSectionKey, row: JournalRow): JournalRowRef => ({
  section,
  row,
  key: `${section}:${row.patient?.patientId ?? row.items[0]?.id ?? row.visit?.encounterId ?? ''}`,
});

export const TASKS_URL = '/tasks';

export const inProgressStatus = (kind: JournalKind): VisitStatusWithoutUnknown =>
  kind === 'provider' ? 'provider' : 'intake';
export const inProgressLabel = (kind: JournalKind): string => (kind === 'provider' ? 'With provider' : 'In intake');
/** A Coming Up look-ahead row: the patient one step before this journal's Ready. */
export const lookaheadLabel = (kind: JournalKind): string =>
  kind === 'provider' ? 'In intake, next up' : 'Arrived, next up';
/** Whose step the row's visit is at: the journal's kind, unless a provider is also the visit's "In:" (intake). */
export const rowRole = (row: JournalRow, kind: JournalKind): JournalKind => row.role ?? kind;
export const isInProgress = (row: JournalRow, kind: JournalKind): boolean =>
  row.visit?.status === inProgressStatus(rowRole(row, kind));
/** Today: Ready for provider after the provider did the intake themselves, so they're already with the patient. */
export const isReadyInToday = ({ section, row }: JournalRowRef): boolean => section === 'td' && !!row.waitingSince;

/** "2d 5h", "1h 8m", "5m" — the mockup's rel(). */
export const formatAge = (iso: string, now: DateTime = DateTime.now()): string => {
  const m = Math.max(0, Math.round(now.diff(DateTime.fromISO(iso), 'minutes').minutes));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const mm = m % 60;
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return mm ? `${h}h ${mm}m` : `${h}h`;
  return `${mm}m`;
};

/** "Seen 4d ago" meta: whole days once a day has passed. */
export const formatSeenAgo = (iso: string, now: DateTime = DateTime.now()): string => {
  const days = Math.floor(now.diff(DateTime.fromISO(iso), 'days').days);
  return days >= 1 ? `${days}d` : formatAge(iso, now);
};

export const isToday = (iso: string, now: DateTime = DateTime.now()): boolean =>
  DateTime.fromISO(iso).hasSame(now, 'day');

/** The patient's visits today on this journal, leaving out cancelled and no-show ones. */
export const countTodayVisits = (row: JournalRow, now: DateTime = DateTime.now()): number =>
  row.visits.filter((v) => isToday(v.start, now) && v.status !== 'cancelled' && v.status !== 'no show').length;

/** "Today 2:30 PM" or "Nov 3 10:20 AM", in the browser's timezone. */
export const formatVisitLabel = (iso: string, now: DateTime = DateTime.now()): string => {
  const dt = DateTime.fromISO(iso);
  return dt.hasSame(now, 'day') ? `Today ${dt.toFormat('h:mm a')}` : dt.toFormat('MMM d h:mm a');
};

export const formatVisitDay = (iso: string): string => DateTime.fromISO(iso).toFormat('MMM d');

/** "<visit label> · In Person|Virtual · <serviceCategory>", the tracking board's visit-type words. */
export const visitHeading = (visit: JournalVisit, now?: DateTime): string =>
  [formatVisitLabel(visit.start, now), visit.isTelemed ? 'Virtual' : 'In Person', visit.serviceCategory]
    .filter(Boolean)
    .join(' · ');

export const isFlaggedReason = (reason: string | undefined): boolean =>
  !!reason && FLAGGED_REASONS_FOR_VISIT.includes(reason);

export const itemVisit = (item: JournalItem, row: JournalRow): JournalVisit | undefined =>
  item.encounterId ? row.visits.find((v) => v.encounterId === item.encounterId) : undefined;

/** The started visit (intake or later) of the oldest open item that has one (the mockup's oldestVisit). */
export const oldestItemVisit = (row: JournalRow): JournalVisit | undefined =>
  [...row.items]
    .filter((item) => itemVisit(item, row)?.hasProgressNote)
    .sort((a, b) => compareDates(b.since, a.since))
    .map((item) => itemVisit(item, row))[0];

/**
 * Coming Up / today-done / Past rows use the row's visit; otherwise the oldest open item's started visit, then the
 * row's newest started visit (a to-do on an upcoming booking doesn't point the chart links at the booking).
 */
export const getRowVisit = (ref: JournalRowRef): JournalVisit | undefined => {
  const { section, row } = ref;
  if (section === 'cu' || section === 'tdd' || section === 'pa') return row.visit;
  return oldestItemVisit(row) ?? row.visit ?? row.visits.find((v) => v.hasProgressNote) ?? row.visits[0];
};

const phoneDigits = (phone: string): string => phone.replace(/\D/g, '').slice(-10);

/** The side column's phones: the one that booked the row's visit, else the account phones (staff booked it, or no visit). */
export const sideColumnPhones = (ref: JournalRowRef): string[] => {
  const accountPhones = ref.row.patient?.phones.map((phone) => phone.number) ?? [];
  const booking = getRowVisit(ref)?.bookingPhone;
  // Written as Ottehr shows phone numbers elsewhere, "(410) 555-0199", whatever form they were saved in.
  if (!booking) return accountPhones.map(formatPhoneNumberDisplay);
  return [
    formatPhoneNumberDisplay(accountPhones.find((number) => phoneDigits(number) === phoneDigits(booking)) ?? booking),
  ];
};

/** The visit Progress Note and Visit Details open: a Today row's chart links open today's visit, not an older to-do's. */
export const getChartVisit = (ref: JournalRowRef): JournalVisit | undefined => {
  const visit = getRowVisit(ref);
  return visit && ref.section === 'td' ? ref.row.visit ?? visit : visit;
};

/** Distinct visits among the row's open items, newest first. */
export const itemVisits = (row: JournalRow): JournalVisit[] => {
  const seen = new Set<string>();
  const visits: JournalVisit[] = [];
  row.items.forEach((item) => {
    const visit = itemVisit(item, row);
    if (visit && !seen.has(visit.encounterId)) {
      seen.add(visit.encounterId);
      visits.push(visit);
    }
  });
  return visits.sort((a, b) => compareDates(a.start, b.start));
};

const chartUrl = (appointmentId: string, path: string): string => `/in-person/${appointmentId}/${path}`;

export const reviewAndSignUrl = (visit: Pick<JournalVisit, 'appointmentId' | 'encounterId' | 'isFollowUp'>): string =>
  withEncounterIdParam(
    chartUrl(visit.appointmentId, 'review-and-sign'),
    visit.isFollowUp ? visit.encounterId : undefined
  );

/** The visit's eRX page; one chart serves in-person and virtual visits, as Progress Note does. */
export const erxUrl = (visit: Pick<JournalVisit, 'appointmentId' | 'encounterId' | 'isFollowUp'>): string =>
  withEncounterIdParam(chartUrl(visit.appointmentId, 'erx'), visit.isFollowUp ? visit.encounterId : undefined);

export const visitDetailsUrl = (visit: JournalVisit): string => getInPersonVisitDetailsUrl(visit.appointmentId);

export const patientRecordUrl = (patientId: string): string => `/patient/${patientId}`;

export const followUpUrl = (patientId: string, encounterId?: string): string =>
  `/patient/${patientId}/followup/add${encounterId ? `?encounter=${encodeURIComponent(encounterId)}` : ''}`;

/** The task's button on the Tasks page (useTasks fhirTaskToTask `action`), first in the journal's task menu. */
export interface TaskMenuAction {
  label: string;
  href?: string;
  /** "Open DoseSpot" signs the signed-in user into the e-prescribing service instead of opening a page. */
  dosespot?: boolean;
}

export const taskMenuAction = (item: JournalItem): TaskMenuAction | undefined => {
  const link = journalItemLink(item);
  const href = link === TASKS_URL ? undefined : link;
  const button = (label: string): TaskMenuAction | undefined => (href ? { label, href } : undefined);
  switch (item.kind) {
    case 'unsigned-note':
      return undefined;
    case 'external-lab':
      return button(item.code === LAB_ORDER_TASK.code.matchUnsolicitedResult ? 'Match' : 'Go to Lab Test');
    case 'radiology':
      return button('Go to Order');
    case 'patient-request': {
      const visitButton = item.appointmentId && item.code ? PATIENT_REQUEST_ACTION[item.code]?.name : undefined;
      return button(visitButton ?? 'Patient Record');
    }
    case 'fax':
      return button(item.code === FAX_TASK.code.matchInboundFax && !item.faxFiled ? 'Match' : VIEW_FAX);
    case 'erx':
      return { label: OPEN_DOSESPOT, dosespot: true };
    case 'text-message':
      return item.patientId ? { label: 'Patient Record', href: patientRecordUrl(item.patientId) } : undefined;
    case 'task': {
      if (item.category === DME_TASK.category) return button('Go to Order');
      if (item.category === REFERRAL_TASK.category) return button('Go to task');
      // The Tasks page builds Go to task only for tasks made with New Task; a result, a Support Chat request or the
      // eRX task gets its own button from its own ticket.
      if (!item.category?.startsWith('manual')) return undefined;
      // A manual task has "Go to task" only when the Tasks page builds it a link.
      const taskLink = getManualTaskLink({
        category: item.category ?? '',
        appointmentId: item.appointmentId,
        encounterId: item.encounterId,
        isFollowUp: !!item.isFollowUpVisit,
        orderId: item.orderId,
        progressNoteSection: item.progressNoteSection,
        documentReferenceId: item.documentReferenceId,
        patientId: item.patientId,
      });
      return taskLink ? { label: 'Go to task', href: taskLink } : undefined;
    }
  }
};

/** Where an item's page is: Review & Sign for an unsigned note, the Tasks page button's page for a task. */
export const journalItemLink = (item: JournalItem): string => {
  const { appointmentId, patientId } = item;
  // Chart links need ?encounterId= when the visit is a scheduled follow-up.
  const chart = (url: string): string => withEncounterIdParam(url, item.isFollowUpVisit ? item.encounterId : undefined);
  const patientUrl = patientId ? patientRecordUrl(patientId) : undefined;
  switch (item.kind) {
    case 'unsigned-note':
      if (appointmentId && item.followUpEncounterId) {
        return withEncounterIdParam(chartUrl(appointmentId, 'follow-up-note'), item.followUpEncounterId);
      }
      return appointmentId ? chart(chartUrl(appointmentId, 'review-and-sign')) : TASKS_URL;
    case 'external-lab':
      // Same pages as the Tasks page (useTasks fhirTaskToTask).
      if (item.code === LAB_ORDER_TASK.code.matchUnsolicitedResult && item.diagnosticReportId) {
        return `/unsolicited-results/${item.diagnosticReportId}/match`;
      }
      if (item.isReflex && appointmentId && item.diagnosticReportId) {
        return chart(getDrExternalLabEditUrl(appointmentId, item.diagnosticReportId));
      }
      // A preliminary result opens its own report, as on the Tasks page: the order page drops it once a final arrives.
      if (item.code === LAB_ORDER_TASK.code.reviewPreliminaryResult && item.diagnosticReportId) {
        return `/unsolicited-results/${item.diagnosticReportId}/review`;
      }
      if (item.orderId && appointmentId) return chart(getExternalLabOrderEditUrl(appointmentId, item.orderId));
      if (item.diagnosticReportId) return `/unsolicited-results/${item.diagnosticReportId}/review`;
      return TASKS_URL;
    case 'radiology':
      return item.orderId && appointmentId ? chart(getRadiologyOrderEditUrl(appointmentId, item.orderId)) : TASKS_URL;
    case 'patient-request':
      if (appointmentId) {
        if (item.code === 'prescription-refill') return chart(chartUrl(appointmentId, 'erx'));
        if (item.code === 'school-work-note') return chart(chartUrl(appointmentId, 'plan'));
        if (item.code === 'follow-up') return chart(chartUrl(appointmentId, 'review-and-sign'));
      }
      return patientUrl ?? TASKS_URL;
    case 'fax':
      if (appointmentId) return chart(getVisitDocumentsUrl(appointmentId));
      if (patientId) {
        return `/patient/${patientId}/docs${item.folderId ? `?folderId=${encodeURIComponent(item.folderId)}` : ''}`;
      }
      // The Tasks page's Match button (useTasks fhirTaskToTask).
      if (item.code === FAX_TASK.code.matchInboundFax && item.communicationId) {
        return inboundFaxMatchPath(item.communicationId);
      }
      return TASKS_URL;
    case 'task': {
      // The Tasks page's Go to Order for a DME "Dispense" task (useTasks fhirTaskToTask).
      if (item.category === DME_TASK.category && item.orderId && appointmentId) {
        return chart(getDmeOrderDetailsUrl(appointmentId, item.orderId));
      }
      // The Tasks page's Go to task for a referral task: the visit's Plan, else the patient's Referrals tab.
      if (item.category === REFERRAL_TASK.category) {
        if (appointmentId) return chart(visitPlanPath(appointmentId, item.orderId));
        return patientId ? patientReferralsPath(patientId, item.orderId) : TASKS_URL;
      }
      const taskLink = getManualTaskLink({
        category: item.category ?? '',
        appointmentId,
        encounterId: item.encounterId,
        isFollowUp: !!item.isFollowUpVisit,
        orderId: item.orderId,
        progressNoteSection: item.progressNoteSection,
        documentReferenceId: item.documentReferenceId,
        patientId,
      });
      if ((item.documentReferenceId || item.orderId || item.progressNoteSection) && taskLink) return taskLink;
      if (appointmentId) return chart(chartUrl(appointmentId, 'review-and-sign'));
      return patientUrl ?? TASKS_URL;
    }
    case 'erx':
    case 'text-message':
      return TASKS_URL;
  }
};

/** Lower case without accents ("García" → "garcia"), as Oystehr's name search ignores accents. */
const fold = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const APOSTROPHES = /['’]/g;

/**
 * Search: every typed word starts a word of the patient's name, e.g. "gus pen". Ignores case and accents;
 * hyphens split words ("lopez" finds García-López) and apostrophes are optional ("obrien", "brien": O'Brien).
 */
export const matchesSearch = (name: string | undefined, query: string): boolean => {
  const typed = fold(query)
    .replace(APOSTROPHES, '')
    .split(/[\s-]+/)
    .filter(Boolean);
  if (!typed.length) return true;
  if (!name) return false;
  const words = fold(name)
    .split(/[\s-]+/)
    .flatMap((word) => [word.replace(APOSTROPHES, ''), ...word.split(APOSTROPHES)]);
  return typed.every((t) => words.some((word) => word.startsWith(t)));
};

export const rowMatchesSearch = (row: JournalRow, query: string): boolean => matchesSearch(row.patient?.name, query);

/** The Patients page prefilled from the search text. */
export const patientsSearchUrl = (query: string): string => {
  const words = query.trim().split(/\s+/).filter(Boolean);
  const params = new URLSearchParams();
  if (words.length > 1) params.set('givenNames', words.slice(0, -1).join(' '));
  params.set('lastName', words[words.length - 1] ?? '');
  return `/patients?${params.toString()}`;
};

const SUMMARY_CATEGORIES: { matches: (item: JournalItem) => boolean; one: string; many: string }[] = [
  { matches: (i) => i.kind === 'unsigned-note', one: 'unsigned note', many: 'unsigned notes' },
  {
    matches: (i) => i.kind === 'external-lab' || i.kind === 'radiology',
    one: 'result to review',
    many: 'results to review',
  },
  { matches: (i) => i.kind === 'task' && !!i.isCallTask, one: 'follow-up call', many: 'follow-up calls' },
  { matches: (i) => i.kind === 'text-message' && !!i.unread, one: 'unread text', many: 'unread texts' },
  { matches: (i) => i.kind === 'text-message' && !i.unread, one: 'text', many: 'texts' },
  { matches: (i) => i.kind === 'patient-request', one: 'patient request', many: 'patient requests' },
  { matches: (i) => i.kind === 'fax', one: 'fax', many: 'faxes' },
  { matches: (i) => i.kind === 'task' && !i.isCallTask, one: 'task', many: 'tasks' },
];

/**
 * "3 actions to take: 2 unsigned notes, 1 result to review" or "Nothing waiting", with an optional lead. A task
 * someone else holds isn't this person's action.
 */
export const summarizeItems = (allItems: JournalItem[], lead?: string): string => {
  const items = allItems.filter((item) => !item.assignedTo);
  const parts = SUMMARY_CATEGORIES.map(({ matches, one, many }) => {
    const n = items.filter(matches).length;
    return n ? `${n} ${n === 1 ? one : many}` : '';
  }).filter(Boolean);
  const body = items.length
    ? `${items.length} action${items.length === 1 ? '' : 's'} to take: ${parts.join(', ')}`
    : 'Nothing waiting';
  return lead ? `${lead} · ${body}` : body;
};

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

export const journalTitle = (ownerName: string, isMe: boolean): string =>
  isMe ? 'My Journal' : `${ownerName}'s Journal`;
