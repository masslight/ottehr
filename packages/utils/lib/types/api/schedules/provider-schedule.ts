import { DateTime } from 'luxon';
import { z } from 'zod';
import type { DOW, ScheduleTimeRange } from '../../../utils/scheduleUtils';
import type { VisitStatusLabel } from '../appointment.types';

/**
 * API contract for the provider-centric Schedule page:
 *   - get-provider-schedule-view: hours and visits per provider, schedule and date (staff roles).
 *   - save-provider-hours: change a provider's hours (Administrator, Manager, Customer Support).
 * Dates are calendar dates "yyyy-MM-dd" in the schedule's timezone; times are "HH:mm" on 10-minute steps.
 */

export const PROVIDER_SCHEDULE_VIEW_MAX_DAYS = 42;
export const PROVIDER_SCHEDULE_VIEW_MAX_LOCATIONS = 50;
export const PROVIDER_SCHEDULE_VIEW_MAX_OWNERS = 100;
export const COPY_FORWARD_MAX_WEEKS = 12;

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date in yyyy-MM-dd format')
  .refine((value) => DateTime.fromISO(value).isValid, 'must be a valid date');

const timeRange = z.object({
  start: z.string().regex(/^\d{2}:\d{2}$/, 'must be "HH:mm"'),
  end: z.string().regex(/^\d{2}:\d{2}$/, 'must be "HH:mm"'),
});

// ── get-provider-schedule-view ───────────────────────────────────────────────

export const GetProviderScheduleViewInputSchema = z
  .object({
    /** First date shown, inclusive. */
    startDate: isoDate,
    /** Last date shown, inclusive; at most PROVIDER_SCHEDULE_VIEW_MAX_DAYS days from startDate. */
    endDate: isoDate,
    /** Only schedules at these Locations. Omitted = every location. */
    locationIds: z.array(z.string().uuid()).min(1).max(PROVIDER_SCHEDULE_VIEW_MAX_LOCATIONS).optional(),
    /**
     * Only these schedule owners: provider (Practitioner) ids and group (HealthcareService) ids. Omitted = every
     * provider and group at the locations. A pooled group's members come back too, so its column can be drawn.
     */
    scheduleOwnerIds: z.array(z.string().uuid()).min(1).max(PROVIDER_SCHEDULE_VIEW_MAX_OWNERS).optional(),
    /** Same flag the Tracking Board passes, so visit statuses match it. */
    supervisorApprovalEnabled: z.boolean().optional(),
  })
  .strict()
  .refine((input) => input.endDate >= input.startDate, { message: 'endDate must not be before startDate' })
  .refine(
    (input) =>
      DateTime.fromISO(input.endDate).diff(DateTime.fromISO(input.startDate), 'days').days <
      PROVIDER_SCHEDULE_VIEW_MAX_DAYS,
    { message: `the date range must be at most ${PROVIDER_SCHEDULE_VIEW_MAX_DAYS} days` }
  );
export type GetProviderScheduleViewInput = z.infer<typeof GetProviderScheduleViewInputSchema>;

export interface ProviderScheduleVisit {
  appointmentId: string;
  patientId: string;
  /** "First Middle Last" */
  patientName: string;
  /** Service category code on the Appointment (for the service's Display Name via list-service-categories). */
  serviceCategoryCode?: string;
  /** Admin "Abbreviation/Short Name", else derived (same rule as the Tracking Board). */
  serviceAbbreviation?: string;
  reasonForVisit?: string;
  /** ISO date-time */
  start: string;
  lengthMinutes: number;
  /** Tracking Board status (getInPersonVisitStatus). */
  status: VisitStatusLabel;
}

export interface ProviderScheduleDay {
  /** yyyy-MM-dd */
  date: string;
  /** Working ranges for the date after Closed Dates and overrides; [] = not working. */
  ranges: ScheduleTimeRange[];
  /** 'closed-date' when a Closed Date entered in Admin covers the date (not editable from Edit hours). */
  closed?: 'closed-date';
  /** True when the date differs from the normal week (a date override, or "Not working" saved for the date). */
  changed: boolean;
  /** True when copy forward set the date (a later copy may replace it; days changed by hand are kept). */
  copied?: boolean;
  /** Visits on this schedule starting on this date, by start time. Cancelled visits are left out. */
  visits: ProviderScheduleVisit[];
  /**
   * A group's own schedule only: how many visits it takes at one time, from the schedule's per-hour count in
   * Admin ("providers"), as stretches inside the day's ranges. Absent on provider schedules (one at a time).
   */
  capacity?: ScheduleCapacityRange[];
}

export interface ScheduleCapacityRange extends ScheduleTimeRange {
  count: number;
}

export interface ProviderScheduleService {
  /** HealthcareService id of the service category. */
  id: string;
  name: string;
  abbreviation?: string;
}

export interface ProviderScheduleItem {
  scheduleId: string;
  /** Unset on a group's own schedule (its actor is the group). */
  practitionerRoleId?: string;
  locationId: string;
  locationName: string;
  /** Admin-set schedule name, when set (fall back to the services or location in the UI). */
  displayName?: string;
  /** True when the schedule offers every service ("Offers all services"). */
  allServices: boolean;
  services: ProviderScheduleService[];
  timezone: string;
  /** Normal week ranges per weekday ([] = not working). */
  normalWeek: Record<DOW, ScheduleTimeRange[]>;
  days: ProviderScheduleDay[];
}

/** Working hours on one date at a location that isn't picked; shown as "At <office>" (no visits, no patient data). */
export interface ProviderScheduleElsewhere {
  /** yyyy-MM-dd */
  date: string;
  locationName: string;
  ranges: ScheduleTimeRange[];
}

export interface ProviderScheduleProvider {
  practitionerId: string;
  name: string;
  schedules: ProviderScheduleItem[];
  /** Only when locations are picked: the provider's working hours at their other locations. */
  elsewhere?: ProviderScheduleElsewhere[];
}

/** A provider group shown as its own Day column (strategies "owns" and "pools-providers" only). */
export interface ProviderScheduleGroup {
  /** HealthcareService id */
  groupId: string;
  name: string;
  strategy: 'owns' | 'pools-providers';
  /** "owns": the group's own schedules at the picked locations, each day with its `capacity`. Empty for pools. */
  schedules: ProviderScheduleItem[];
  /** "pools-providers": members with a schedule at the picked locations; their data is under `providers`. */
  memberPractitionerIds: string[];
}

export interface GetProviderScheduleViewResponse {
  providers: ProviderScheduleProvider[];
  /** Groups at the picked locations, A to Z. */
  groups: ProviderScheduleGroup[];
}

// ── save-provider-hours ──────────────────────────────────────────────────────

const dayRanges = z.object({ date: isoDate, ranges: z.array(timeRange).max(24) });
const dowRanges = z.array(timeRange).max(24);

export const SaveProviderHoursInputSchema = z.discriminatedUnion('action', [
  /** One date's hours as a date override; ranges [] = "Not working" (one-day closure). Matching the normal week removes the change. */
  z
    .object({
      action: z.literal('set-date'),
      scheduleId: z.string().uuid(),
      date: isoDate,
      ranges: z.array(timeRange).max(24),
    })
    .strict(),
  /** Put one date back to the normal week (removes its override and "Not working" closure). */
  z.object({ action: z.literal('reset-date'), scheduleId: z.string().uuid(), date: isoDate }).strict(),
  /**
   * Save each given date of one week (as set-date), then optionally copy the week's hours to the same weekdays
   * of the next 1–12 weeks, keeping dates already changed and skipping Closed Dates and Not working days.
   */
  z
    .object({
      action: z.literal('save-week'),
      scheduleId: z.string().uuid(),
      days: z.array(dayRanges).min(1).max(7),
      copyForwardWeeks: z.number().int().min(1).max(COPY_FORWARD_MAX_WEEKS).optional(),
    })
    .strict(),
  /** Set the normal week (Admin's Schedule tab). Weekdays left out keep their hours. */
  z
    .object({
      action: z.literal('set-normal-week'),
      scheduleId: z.string().uuid(),
      week: z
        .object({
          monday: dowRanges,
          tuesday: dowRanges,
          wednesday: dowRanges,
          thursday: dowRanges,
          friday: dowRanges,
          saturday: dowRanges,
          sunday: dowRanges,
        })
        .partial()
        .strict(),
    })
    .strict(),
]);
export type SaveProviderHoursInput = z.infer<typeof SaveProviderHoursInputSchema>;

export interface SaveProviderHoursResponse {
  /** The named Schedule when the save wrote it (only the named schedule is ever written). */
  updatedScheduleIds: string[];
  /** Dates written (yyyy-MM-dd). Empty for set-normal-week. */
  savedDates: string[];
  /**
   * Dates not written, with why: a Closed Date, a past date, or (copy forward) already changed by hand or the
   * source day is set to Not working.
   */
  skipped: { date: string; reason: 'closed-date' | 'past' | 'already-changed' | 'not-working' }[];
}
