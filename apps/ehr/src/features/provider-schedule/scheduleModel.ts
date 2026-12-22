import { DateTime } from 'luxon';
import { VisitStatusLabel } from 'utils/lib/types/api/appointment.types';
import {
  ProviderScheduleDay,
  ProviderScheduleGroup,
  ProviderScheduleItem,
  ProviderScheduleProvider,
  ProviderScheduleVisit,
} from 'utils/lib/types/api/schedules/provider-schedule';
import { MinuteRange, rangesToMinutes, SCHEDULE_RANGE_STEP_MINUTES } from 'utils/lib/utils/scheduleRanges';

/**
 * Pure helpers for the Schedule page: one provider's day across their schedules (and locations), open time,
 * Find room, booking warnings and visit lanes. Times are minutes after midnight in the browser's timezone
 * (Add Visit passes `locationTime` to keep the schedule's timezone, as its slot list does).
 */

export const STEP = SCHEDULE_RANGE_STEP_MINUTES;
const MINUTES_PER_DAY = 24 * 60;

// ── Ranges ─────────────────────────────────────────────────────────────────

export const mergeRanges = (ranges: MinuteRange[]): MinuteRange[] =>
  [...ranges]
    .sort((a, b) => a.start - b.start)
    .reduce<MinuteRange[]>((out, r) => {
      const last = out[out.length - 1];
      if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
      else out.push({ ...r });
      return out;
    }, []);

export const subtractRanges = (from: MinuteRange[], remove: MinuteRange[]): MinuteRange[] =>
  remove.reduce<MinuteRange[]>(
    (out, cut) =>
      out.flatMap((r) =>
        cut.end <= r.start || cut.start >= r.end
          ? [r]
          : [
              ...(r.start < cut.start ? [{ start: r.start, end: cut.start }] : []),
              ...(r.end > cut.end ? [{ start: cut.end, end: r.end }] : []),
            ]
      ),
    from.map((r) => ({ ...r }))
  );

export const totalMinutes = (ranges: MinuteRange[]): number => ranges.reduce((sum, r) => sum + (r.end - r.start), 0);

export const sameMinuteRanges = (a: MinuteRange[], b: MinuteRange[]): boolean =>
  a.length === b.length && a.every((r, i) => r.start === b[i].start && r.end === b[i].end);

/** The rest of the "Check the times." warning, after its bold first sentence. */
export const BAD_TIMES_DETAIL =
  "Minutes must be 00, 10, 20, 30, 40 or 50. Each end must be after its start, and hours can't overlap.";

/** Which times are bad, for their red outline: one off the 10-minute steps on its own, and both times of a
 * stretch that ends before it starts or overlaps another. */
export const badTimes = (ranges: MinuteRange[]): { start: boolean; end: boolean }[] =>
  ranges.map((r, i) => {
    const wholeStretch = r.end <= r.start || ranges.some((o, j) => j !== i && r.start < o.end && o.start < r.end);
    return { start: wholeStretch || r.start % STEP !== 0, end: wholeStretch || r.end % STEP !== 0 };
  });

/** A time off the 10-minute steps, end before start, or two stretches overlapping (req 30). */
export const hasBadRanges = (ranges: MinuteRange[]): boolean => {
  if (ranges.some((r) => r.start % STEP !== 0 || r.end % STEP !== 0 || r.end <= r.start)) return true;
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  return sorted.some((r, i) => i > 0 && r.start < sorted[i - 1].end);
};

// ── Formatting ─────────────────────────────────────────────────────────────

const clock = (minutes: number): string => {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}`;
};

/** 580 → "9:40 AM", as the Tracking Board writes times */
export const formatTime = (minutes: number): string =>
  `${clock(minutes)} ${minutes % MINUTES_PER_DAY < 720 ? 'AM' : 'PM'}`;

/** [{510,720},{830,990}] → "8:30–12:00, 1:50–4:30" */
export const formatRanges = (ranges: MinuteRange[]): string =>
  ranges.map((r) => `${formatTime(r.start)} – ${formatTime(r.end)}`).join(', ');

/** "2026-11-19" → "Thu, Nov 19" */
export const formatDate = (isoDate: string): string => DateTime.fromISO(isoDate).toFormat('ccc, LLL d');

export const formatShortDate = (isoDate: string): string => DateTime.fromISO(isoDate).toFormat('LLL d');

/**
 * Minutes to add to a schedule's wall-clock time on `date` to get the browser's (Chicago → Denver: -60).
 * Stored hours stay in the location's timezone; the Schedule page shows them in the browser's.
 */
export const browserShift = (date: string, timezone: string): number => {
  const noon = DateTime.fromISO(`${date}T12:00`, { zone: timezone });
  return noon.toLocal().offset - noon.offset;
};

export const shiftRanges = (ranges: MinuteRange[], by: number): MinuteRange[] =>
  ranges.map((r) => ({ start: r.start + by, end: r.end + by }));

// ── Dates and now ──────────────────────────────────────────────────────────

export interface Now {
  /** yyyy-MM-dd in the schedule's timezone */
  date: string;
  minutes: number;
}

export const nowIn = (timezone: string, now: DateTime = DateTime.now()): Now => {
  const local = now.setZone(timezone);
  return { date: local.toISODate()!, minutes: local.hour * 60 + local.minute };
};

/** Minutes after midnight of `isoDate` in `timezone` for an ISO date-time. */
export const minutesOnDate = (isoDateTime: string, isoDate: string, timezone: string): number => {
  const at = DateTime.fromISO(isoDateTime).setZone(timezone);
  const midnight = DateTime.fromISO(isoDate, { zone: timezone }).startOf('day');
  return Math.round(at.diff(midnight, 'minutes').minutes);
};

export const mondayOf = (isoDate: string): string => DateTime.fromISO(isoDate).startOf('week').toISODate()!;

export const datesFrom = (startDate: string, count: number): string[] =>
  Array.from({ length: count }, (_, i) => DateTime.fromISO(startDate).plus({ days: i }).toISODate()!);

// ── One provider's day ─────────────────────────────────────────────────────

export interface ScheduleOnDay {
  schedule: ProviderScheduleItem;
  day: ProviderScheduleDay;
  ranges: MinuteRange[];
}

/** A provider's schedules at one location on one date. */
export interface LocationPart {
  locationId: string;
  locationName: string;
  schedules: ScheduleOnDay[];
  ranges: MinuteRange[];
  /** With a Find room visit type: hours of the schedules here that offer it (F2). */
  fitRanges?: MinuteRange[];
}

/** The Find room visit type (a service) and whether any of the day's schedules offers it. */
export interface FitService {
  id: string;
  name: string;
}

export interface PlacedVisit {
  visit: ProviderScheduleVisit;
  schedule: ProviderScheduleItem;
  start: number;
  end: number;
  /** In a pooled group's column: the member the visit is booked with. */
  member?: { practitionerId: string; name: string; initials: string };
}

/** How many visits a group takes at one time during a stretch. */
export interface CapacityRange extends MinuteRange {
  count: number;
}

export interface GroupInfo {
  /** HealthcareService id */
  id: string;
  strategy: 'owns' | 'pools-providers';
  /** A pooled group's members' days (same date); empty for a group with its own schedule. */
  members: ProviderDay[];
  /** A group with its own schedule: the visit length its "N more" counts in (groupVisitLength). */
  visitLength?: number;
}

export interface ServiceWindow extends MinuteRange {
  locationId: string;
  /** "Well visits only" when the provider offers more at other times that day; unset for a plain tint. */
  label?: string;
  /** Service (HealthcareService) ids the open schedules offer then. */
  serviceIds: string[];
}

export interface ProviderDay {
  provider: ProviderScheduleProvider;
  date: string;
  timezone: string;
  parts: LocationPart[];
  /** Hours across every part. */
  ranges: MinuteRange[];
  visits: PlacedVisit[];
  /** Any schedule's hours differ from its normal week. */
  changed: boolean;
  /** Time only some services can be booked, for the "X only" label and the service's tint. */
  serviceWindows: ServiceWindow[];
  /** Working time at offices that aren't picked: unavailable here, shown as "At <office>". */
  elsewhere: { locationName: string; ranges: MinuteRange[] }[];
  /** Set while Find room has a visit type (F2). */
  fit?: FitService & { offers: boolean };
  /**
   * A group's column: visits it takes at one time (its own schedule's per-hour count, or how many pooled members
   * have hours). Providers have none (one at a time).
   */
  capacity?: CapacityRange[];
  group?: GroupInfo;
}

/** Whether a schedule offers a service: "Offers all services" or the service is listed on it. */
export const scheduleOffers = (schedule: ProviderScheduleItem, serviceId?: string): boolean =>
  schedule.allServices || (!!serviceId && schedule.services.some((s) => s.id === serviceId));

export const buildProviderDay = (
  provider: ProviderScheduleProvider,
  date: string,
  locationTime = false,
  fitService?: FitService
): ProviderDay => {
  const shift = (timezone = provider.schedules[0]?.timezone): number =>
    locationTime || !timezone ? 0 : browserShift(date, timezone);
  const byLocation = new Map<string, LocationPart>();
  const visits: PlacedVisit[] = [];
  const seenVisits = new Set<string>();
  const capacity: CapacityRange[] = [];
  let changed = false;
  for (const schedule of provider.schedules) {
    const day = schedule.days.find((d) => d.date === date);
    if (!day) continue;
    if (day.changed) changed = true;
    const ranges = shiftRanges(rangesToMinutes(day.ranges), shift(schedule.timezone));
    for (const c of day.capacity ?? []) {
      const [range] = shiftRanges(rangesToMinutes([c]), shift(schedule.timezone));
      capacity.push({ ...range, count: c.count });
    }
    const part = byLocation.get(schedule.locationId) ?? {
      locationId: schedule.locationId,
      locationName: schedule.locationName,
      schedules: [],
      ranges: [],
    };
    part.schedules.push({ schedule, day, ranges });
    part.ranges = mergeRanges([...part.ranges, ...ranges]);
    if (fitService) {
      // Each schedule's own hours count, not the provider's merged ones (F2).
      part.fitRanges = mergeRanges([
        ...(part.fitRanges ?? []),
        ...(scheduleOffers(schedule, fitService.id) ? ranges : []),
      ]);
    }
    byLocation.set(schedule.locationId, part);
    for (const visit of day.visits) {
      if (seenVisits.has(visit.appointmentId)) continue;
      seenVisits.add(visit.appointmentId);
      const start = minutesOnDate(visit.start, date, locationTime ? schedule.timezone : DateTime.local().zoneName);
      visits.push({ visit, schedule, start, end: start + Math.max(visit.lengthMinutes, STEP) });
    }
  }
  const parts = [...byLocation.values()].sort((a, b) => (a.ranges[0]?.start ?? 9999) - (b.ranges[0]?.start ?? 9999));
  const elsewhere = new Map<string, MinuteRange[]>();
  for (const e of provider.elsewhere ?? []) {
    if (e.date !== date) continue;
    elsewhere.set(
      e.locationName,
      mergeRanges([...(elsewhere.get(e.locationName) ?? []), ...shiftRanges(rangesToMinutes(e.ranges), shift())])
    );
  }
  return {
    provider,
    date,
    timezone: (locationTime && provider.schedules[0]?.timezone) || DateTime.local().zoneName,
    parts,
    ranges: mergeRanges(parts.flatMap((p) => p.ranges)),
    visits: visits.sort((a, b) => a.start - b.start),
    changed,
    serviceWindows: parts.flatMap(serviceWindows),
    elsewhere: [...elsewhere].map(([locationName, ranges]) => ({ locationName, ranges })),
    ...(fitService && {
      fit: {
        ...fitService,
        offers: provider.schedules.some((s) => scheduleOffers(s, fitService.id)),
      },
    }),
    ...(capacity.length && { capacity: capacity.sort((a, b) => a.start - b.start) }),
  };
};

/** "Avery Lin" → "AL" */
export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase())
    .join('');

/**
 * A pooled group's day (strategy pools-providers): its members' hours and visits together. Open time is where a
 * member is free, so the capacity at a time is how many members have hours then.
 */
export const buildPoolDay = (
  group: { groupId: string; name: string },
  date: string,
  members: ProviderDay[],
  fitService?: FitService
): ProviderDay => {
  const byLocation = new Map<string, LocationPart>();
  for (const part of members.flatMap((m) => m.parts)) {
    const merged = byLocation.get(part.locationId) ?? { ...part, schedules: [], ranges: [], fitRanges: undefined };
    merged.schedules = [...merged.schedules, ...part.schedules];
    merged.ranges = mergeRanges([...merged.ranges, ...part.ranges]);
    if (fitService) merged.fitRanges = mergeRanges([...(merged.fitRanges ?? []), ...(part.fitRanges ?? [])]);
    byLocation.set(part.locationId, merged);
  }
  const parts = [...byLocation.values()].sort((a, b) => (a.ranges[0]?.start ?? 9999) - (b.ranges[0]?.start ?? 9999));
  const ranges = mergeRanges(parts.flatMap((p) => p.ranges));
  const capacity: CapacityRange[] = [];
  for (const r of ranges) {
    for (let t = r.start; t < r.end; t += STEP) {
      const count = members.filter((m) => m.ranges.some((mr) => t >= mr.start && t < mr.end)).length;
      const last = capacity[capacity.length - 1];
      if (last && last.end === t && last.count === count) last.end = t + STEP;
      else capacity.push({ start: t, end: t + STEP, count });
    }
  }
  const visits = members.flatMap((m) =>
    m.visits.map((v) => ({
      ...v,
      member: { practitionerId: m.provider.practitionerId, name: m.provider.name, initials: initials(m.provider.name) },
    }))
  );
  return {
    provider: { practitionerId: group.groupId, name: group.name, schedules: [] },
    date,
    timezone: members[0]?.timezone ?? DateTime.local().zoneName,
    parts,
    ranges,
    visits: visits.sort((a, b) => a.start - b.start),
    changed: false,
    serviceWindows: [],
    elsewhere: [],
    ...(fitService && { fit: { ...fitService, offers: members.some((m) => m.fit?.offers) } }),
    capacity,
    group: { id: group.groupId, strategy: 'pools-providers', members },
  };
};

/** A group's Day column: its own schedule's day, or its pooled members' days together. */
export const buildGroupDay = (
  group: ProviderScheduleGroup,
  date: string,
  providers: ProviderScheduleProvider[],
  fitService?: FitService,
  visitLength = DEFAULT_GROUP_VISIT_LENGTH
): ProviderDay =>
  group.strategy === 'owns'
    ? {
        ...buildProviderDay(
          { practitionerId: group.groupId, name: group.name, schedules: group.schedules },
          date,
          false,
          fitService
        ),
        group: { id: group.groupId, strategy: 'owns', members: [], visitLength },
      }
    : buildPoolDay(
        group,
        date,
        group.memberPractitionerIds.flatMap((id) => {
          const member = providers.find((p) => p.practitionerId === id);
          return member ? [buildProviderDay(member, date, false, fitService)] : [];
        }),
        fitService
      );

/** When none of a group's services has a usual length ("Duration (minutes)") set, its visits count as 15 min. */
export const DEFAULT_GROUP_VISIT_LENGTH = 15;

/**
 * The length a group's "N more" counts in: the shortest usual length among the services its schedules offer
 * (every service when one offers all), else DEFAULT_GROUP_VISIT_LENGTH.
 */
export const groupVisitLength = (
  group: ProviderScheduleGroup,
  services: { id: string; durationMinutes?: number }[]
): number => {
  const lengths = services.flatMap((s) =>
    s.durationMinutes && s.durationMinutes > 0 && group.schedules.some((sc) => scheduleOffers(sc, s.id))
      ? [s.durationMinutes]
      : []
  );
  return lengths.length ? Math.min(...lengths) : DEFAULT_GROUP_VISIT_LENGTH;
};

/** Visits the day takes at `minute`: a group's count there, 1 for a provider. */
export const capacityAt = (day: ProviderDay, minute: number): number =>
  day.capacity ? day.capacity.find((c) => minute >= c.start && minute < c.end)?.count ?? 0 : 1;

/** A no-show still shows (faded) but its time counts as open again, like a cancelled visit's (not shown at all). */
export const holdsTime = (v: PlacedVisit): boolean => v.visit.status !== 'no show';

/** "N booked": the day's visits that hold time. */
export const bookedCount = (day: ProviderDay): number => day.visits.filter(holdsTime).length;

/** One provider's Month: "15 booked · 1 no-show", so the count matches the visits it lists ("" with none). */
export const bookedText = (day: ProviderDay): string => {
  const booked = bookedCount(day);
  const noShows = day.visits.length - booked;
  return [booked > 0 && `${booked} booked`, noShows > 0 && `${noShows} no-show`].filter(Boolean).join(' · ');
};

/**
 * Visits at `minute` (for a pooled group, members busy then). A member with no hours then adds no capacity, so
 * their visit (a day-off booking) takes none of the other members' room.
 */
export const busyAt = (day: ProviderDay, minute: number): number => {
  const overlapping = day.visits.filter((v) => holdsTime(v) && v.start <= minute && v.end > minute);
  if (day.group?.strategy !== 'pools-providers') return overlapping.length;
  const working = (id: string | undefined): boolean =>
    !!day.group?.members
      .find((m) => m.provider.practitionerId === id)
      ?.ranges.some((r) => minute >= r.start && minute < r.end);
  return new Set(overlapping.filter((v) => working(v.member?.practitionerId)).map((v) => v.member!.practitionerId))
    .size;
};

/** Stretches with how many more visits a group's column takes, from now on ("N open"). */
export const freeSegments = (day: ProviderDay, now: Now): CapacityRange[] => {
  if (!day.capacity || day.date < now.date) return [];
  const earliest = day.date === now.date ? Math.ceil(now.minutes / STEP) * STEP : 0;
  const out: CapacityRange[] = [];
  for (const r of day.ranges) {
    for (let t = Math.max(r.start, earliest); t < r.end; t += STEP) {
      const count = capacityAt(day, t) - busyAt(day, t);
      if (count <= 0) continue;
      const last = out[out.length - 1];
      if (last && last.end === t && last.count === count) last.end = t + STEP;
      else out.push({ start: t, end: t + STEP, count });
    }
  }
  return out;
};

/** A free stretch's shade in a group's Day column: darker where less is open, the same way as Month. */
export const freeShade = (day: ProviderDay, f: CapacityRange): number =>
  0.08 + 0.32 * (1 - f.count / Math.max(f.count, capacityAt(day, f.start)));

export const isNotWorking = (day: ProviderDay): boolean => day.ranges.length === 0;

/** Why a day's hours can't be edited from Hours mode, or undefined when they can. */
export const editDayHint = (day: ProviderDay, now: Now): string | undefined =>
  day.date < now.date ? "Past days can't be edited." : undefined;

export const PAST_WEEK_HINT = "Past weeks can't be edited.";

/** "At Riverside 1:00–5:00" for the provider's time at offices that aren't picked; '' when none. */
export const elsewhereText = (day: ProviderDay): string =>
  day.elsewhere.map((e) => `At ${e.locationName} ${formatRanges(e.ranges)}`).join(' · ');

/** The office that isn't picked where the provider is at `minute`, if any. */
export const elsewhereAt = (day: ProviderDay, minute: number): string | undefined =>
  day.elsewhere.find((e) => e.ranges.some((r) => minute >= r.start && minute < r.end))?.locationName;

/** One schedule's hours on a date. */
export const rangesOnDate = (schedule: ProviderScheduleItem, date: string): MinuteRange[] =>
  rangesToMinutes(schedule.days.find((d) => d.date === date)?.ranges ?? []);

// The practice's visit type names keep their casing ("Massage: 90 minutes").
const pluralService = (name: string): string => {
  const trimmed = name.trim();
  return trimmed.endsWith('s') ? trimmed : `${trimmed}s`;
};

/** ["Well visit"] → "Well visits" */
export const serviceListText = (names: string[]): string => {
  const plural = names.map(pluralService);
  return plural.length <= 1 ? plural.join('') : `${plural.slice(0, -1).join(', ')} and ${plural[plural.length - 1]}`;
};

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Time when the open schedules at a location offer specific services: labelled "Well visits only" when the
 * provider offers more there at other times (req 17), or unlabelled when one service is all they offer there,
 * so the hours can take that service's tint. Schedules that offer all services give no windows.
 */
export const serviceWindows = (part: LocationPart): ServiceWindow[] => {
  if (part.schedules.some((s) => s.schedule.allServices)) return [];
  const allServiceIds = new Set(part.schedules.flatMap((s) => s.schedule.services.map((svc) => svc.id)));
  const out: ServiceWindow[] = [];
  for (const range of part.ranges) {
    for (let t = range.start; t < range.end; t += STEP) {
      const open = part.schedules.filter((s) => s.ranges.some((r) => t >= r.start && t < r.end));
      const services = [...new Map(open.flatMap((s) => s.schedule.services).map((svc) => [svc.id, svc])).values()];
      const only = services.length > 0 && services.length < allServiceIds.size;
      if (!only && services.length !== 1) continue;
      const label = only ? `${capitalize(serviceListText(services.map((svc) => svc.name)))} only` : undefined;
      const last = out[out.length - 1];
      if (last && last.end === t && last.label === label) last.end = t + STEP;
      else
        out.push({
          start: t,
          end: t + STEP,
          locationId: part.locationId,
          ...(label && { label }),
          serviceIds: services.map((s) => s.id),
        });
    }
  }
  return out;
};

export interface ServiceColor {
  /** Left edge and text. */
  edge: string;
  /** Block fill. */
  fill: string;
}

/** Fixed palette for visit types, used in service name order (C1); it cycles past the end. */
export const SERVICE_PALETTE: ServiceColor[] = [
  { edge: '#1976D2', fill: '#E3F2FD' },
  { edge: '#2E7D32', fill: '#E8F5E9' },
  { edge: '#7B1FA2', fill: '#F3E5F5' },
  { edge: '#00897B', fill: '#E0F2F1' },
  { edge: '#C2185B', fill: '#FCE4EC' },
  { edge: '#EF6C00', fill: '#FFF3E0' },
  { edge: '#5D4037', fill: '#EFEBE9' },
  { edge: '#455A64', fill: '#ECEFF1' },
];

/** Each service, A to Z by name (then id) as Admin lists them, gets the next palette color, keyed by code. */
export const assignServiceColors = (
  services: { id?: string; code: string; name: string }[]
): Map<string, ServiceColor> =>
  new Map(
    [...services]
      .sort(
        (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || (a.id ?? '').localeCompare(b.id ?? '')
      )
      .map((s, i) => [s.code, SERVICE_PALETTE[i % SERVICE_PALETTE.length]])
  );

// ── Open time and Find room ────────────────────────────────────────────────

export interface Gap extends MinuteRange {
  locationId: string;
  locationName: string;
}

const gapsIn = (day: ProviderDay, now: Now, hours: (part: LocationPart) => MinuteRange[]): Gap[] => {
  if (day.date < now.date) return [];
  // A group's column is busy only where it has no room left; a provider's wherever a visit sits.
  const busy = day.capacity
    ? subtractRanges(
        day.ranges,
        freeSegments(day, { date: day.date, minutes: 0 }).map(({ start, end }) => ({ start, end }))
      )
    : day.visits.filter(holdsTime).map((v) => ({ start: v.start, end: v.end }));
  const earliest = day.date === now.date ? Math.ceil(now.minutes / STEP) * STEP : 0;
  return day.parts
    .flatMap((part) =>
      subtractRanges(hours(part), busy).map((r) => ({
        start: Math.max(r.start, earliest),
        end: r.end,
        locationId: part.locationId,
        locationName: part.locationName,
      }))
    )
    .filter((g) => g.end - g.start >= STEP)
    .sort((a, b) => a.start - b.start);
};

/**
 * Open time still bookable: hours minus booked visits, nothing in the past (past days have none; today starts
 * at the next 10-minute step).
 */
export const openGaps = (day: ProviderDay, now: Now): Gap[] => gapsIn(day, now, (part) => part.ranges);

/** Open time Find room may offer: with a visit type, only on the schedules that offer it (F2). */
export const fitGaps = (day: ProviderDay, now: Now): Gap[] =>
  day.fit && !day.fit.offers ? [] : gapsIn(day, now, (part) => part.fitRanges ?? part.ranges);

export const minutesOpen = (day: ProviderDay, now: Now): number => totalMinutes(openGaps(day, now));

/** The first 10-minute row in a gap: after a visit that ends at 8:45, the first start is 8:50. */
export const firstRow = (gap: Gap): number => Math.ceil(gap.start / STEP) * STEP;

export const fittingGaps = (gaps: Gap[], length: number): Gap[] =>
  length > 0 ? gaps.filter((g) => g.end - firstRow(g) >= length) : [];

/** Find room start for a click in a fitting gap: the clicked row, moved up so the visit fits, on a row (req 18). */
export const fitStart = (gap: Gap, minute: number, length: number): number =>
  Math.max(firstRow(gap), Math.min(minute, Math.floor((gap.end - length) / STEP) * STEP));

/** How many visits of `length` fit back to back in the open gaps, from each gap's first row (req 19). */
export const fitCount = (gaps: Gap[], length: number): number =>
  length > 0 ? gaps.reduce((sum, g) => sum + Math.floor((g.end - firstRow(g)) / length), 0) : 0;

// ── Groups in Week and Month ───────────────────────────────────────────────

/** Visits of `length` that fit back to back in stretches taking `count` at a time, each place counted on its own. */
const placesFit = (stretches: CapacityRange[], length: number): number => {
  let sum = 0;
  for (let place = 1; place <= Math.max(0, ...stretches.map((s) => s.count)); place++) {
    sum += mergeRanges(stretches.filter((s) => s.count >= place).map(({ start, end }) => ({ start, end }))).reduce(
      (n, r) => n + Math.floor((r.end - r.start) / length),
      0
    );
  }
  return sum;
};

/**
 * Visits of `length` a group still takes from now on: its own schedule's free places, or the sum over a pooled
 * group's members (each counted like a provider).
 */
export const groupFitCount = (day: ProviderDay, now: Now, length: number): number => {
  if (length <= 0 || (day.fit && !day.fit.offers)) return 0;
  if (day.group?.strategy === 'pools-providers')
    return day.group.members.reduce((n, m) => n + fitCount(fitGaps(m, now), length), 0);
  return placesFit(freeSegments(day, now), length);
};

/** A pooled group's minutes open: its members' together. */
export const groupMinutesOpen = (day: ProviderDay, now: Now): number =>
  (day.group?.members ?? []).reduce((n, m) => n + minutesOpen(m, now), 0);

/** The length a group's own schedule counts in: Find room's when on, else its service length. */
const groupLength = (day: ProviderDay, fitLength: number): number =>
  fitLength || day.group?.visitLength || DEFAULT_GROUP_VISIT_LENGTH;

const isPool = (day: ProviderDay): boolean => day.group?.strategy === 'pools-providers';

/** What a group has left: "27 more" (visits that still fit) or "240 min open" (pooled); '' on past days. */
export const groupLeftText = (day: ProviderDay, now: Now, fitLength: number): string =>
  day.date < now.date
    ? ''
    : isPool(day)
    ? `${groupMinutesOpen(day, now)} min open`
    : `${groupFitCount(day, now, groupLength(day, fitLength))} more`;

/** A group's Week cell: "45 booked · 27 more" or "3 providers · 240 min open". */
export const groupCountText = (day: ProviderDay, now: Now, fitLength: number): string =>
  [
    isPool(day) ? `${day.group?.members.length ?? 0} providers` : `${bookedCount(day)} booked`,
    groupLeftText(day, now, fitLength),
  ]
    .filter(Boolean)
    .join(' · ');

/** A group's Month number: visits that still fit, or a pooled group's minutes open. */
export const groupLeft = (day: ProviderDay, now: Now, fitLength: number): number =>
  isPool(day) ? groupMinutesOpen(day, now) : groupFitCount(day, now, groupLength(day, fitLength));

/** 0 (empty) to 1 (full), for a group's Month shade. */
export const groupFullness = (day: ProviderDay, now: Now, fitLength: number): number => {
  if (isPool(day)) {
    const hours = (day.group?.members ?? []).reduce((n, m) => n + totalMinutes(m.ranges), 0);
    return 1 - groupMinutesOpen(day, now) / Math.max(1, hours);
  }
  const length = groupLength(day, fitLength);
  return 1 - groupFitCount(day, now, length) / Math.max(1, placesFit(day.capacity ?? [], length));
};

/** "Own schedule · 2 at a time" or "Pooled · 3 providers", under a group's name in Week and Month. */
export const groupKindText = (days: ProviderDay[]): string => {
  const pool = days[0]?.group?.strategy === 'pools-providers';
  if (pool) return `Pooled · ${days[0].group!.members.length} providers`;
  const most = Math.max(0, ...days.flatMap((d) => d.capacity ?? []).map((c) => c.count));
  return `Own schedule${most > 1 ? ` · ${most} at a time` : ''}`;
};

/** "Doesn't offer sick visits" for a column or cell that Find room skips (F2). */
export const noOfferText = (fit: FitService): string => `Doesn't offer ${serviceListText([fit.name])}`;

/** Find room's length buttons, the same for every practice; a picked type's other usual length joins them. */
export const FIND_ROOM_LENGTHS = [10, 20, 30, 40];

// ── Booking ────────────────────────────────────────────────────────────────

/** The location a clicked time books at: the one whose hours hold it, else the nearest stretch's location. */
export const partForTime = (day: ProviderDay, minute: number): LocationPart | undefined => {
  const inside = day.parts.find((p) => p.ranges.some((r) => minute >= r.start && minute < r.end));
  if (inside) return inside;
  let best: { part: LocationPart; distance: number } | undefined;
  for (const part of day.parts) {
    for (const r of part.ranges) {
      const distance = minute < r.start ? r.start - minute : minute - r.end + 1;
      if (!best || distance < best.distance) best = { part, distance };
    }
  }
  return best?.part ?? day.parts[0];
};

export type TimeKind = 'open' | 'blocked' | 'before' | 'after';

export const timeKind = (ranges: MinuteRange[], minute: number): TimeKind => {
  if (ranges.some((r) => minute >= r.start && minute < r.end)) return 'open';
  if (ranges.length === 0 || minute < ranges[0].start) return 'before';
  if (minute >= ranges[ranges.length - 1].end) return 'after';
  return 'blocked';
};

/** A time that has already started: past days, and earlier today. */
export const isPastTime = (day: ProviderDay, minute: number, now: Now): boolean =>
  day.date < now.date || (day.date === now.date && minute < now.minutes);

/**
 * "Check before booking" warnings (req 13) for a visit at `start`. The booking card doesn't know the length,
 * so it checks the 10-minute row clicked; Add Visit passes the service's length (req 41, 43). With `now`, a
 * past time warns too; staff may still book it.
 */
export const bookingWarnings = (
  day: ProviderDay,
  start: number,
  length: number = STEP,
  serviceId?: string,
  now?: Now
): string[] => {
  const name = day.provider.name;
  const end = start + length;
  // A group with room for 2 isn't double-booked by its second visit.
  const steps = Array.from({ length: Math.ceil(length / STEP) }, (_, i) => start + i * STEP);
  const full = !day.capacity || steps.some((t) => busyAt(day, t) >= capacityAt(day, t));
  const warnings = [
    ...(now && isPastTime(day, start, now) ? ['This time is in the past.'] : []),
    ...(full ? day.visits : [])
      .filter((v) => holdsTime(v) && v.start < end && v.end > start)
      .map((v) => `Overlaps ${v.visit.patientName}'s visit at ${formatTime(v.start)} (${v.end - v.start} min).`),
  ];
  const ranges = day.ranges;
  const kind = timeKind(ranges, start);
  if (isNotWorking(day)) {
    // A day off, or a day at another office (the "is at <office>" line below says where).
    const location = partForTime(day, start)?.locationName;
    warnings.push(`${name} isn't working${location ? ` at ${location}` : ''} that day.`);
  } else if (kind === 'blocked') {
    const before = [...ranges].reverse().find((r) => r.end <= start)!;
    const after = ranges.find((r) => r.start > start)!;
    warnings.push(`Blocked on ${name}'s schedule (${formatTime(before.end)} – ${formatTime(after.start)}).`);
  } else if (kind === 'before') {
    warnings.push(`Before ${name}'s hours (starts at ${formatTime(ranges[0].start)}).`);
  } else if (kind === 'after') {
    warnings.push(`After ${name}'s hours (ends at ${formatTime(ranges[ranges.length - 1].end)}).`);
  } else if (kind === 'open' && length > STEP) {
    const range = ranges.find((r) => start >= r.start && start < r.end)!;
    if (end > range.end) {
      const next = ranges.find((r) => r.start >= range.end);
      warnings.push(
        next
          ? `Runs ${Math.min(end, next.start) - range.end} min into blocked time (${formatTime(
              range.end
            )} – ${formatTime(next.start)}).`
          : `Ends at ${formatTime(end)}, ${end - range.end} min past ${name}'s hours.`
      );
    }
  }
  for (const e of day.elsewhere) {
    for (const r of e.ranges.filter((range) => range.start < end && range.end > start)) {
      warnings.push(`${name} is at ${e.locationName} then (${formatTime(r.start)} – ${formatTime(r.end)}).`);
    }
  }
  if (serviceId) {
    const window = day.serviceWindows.find((w) => w.label && start >= w.start && start < w.end);
    if (window?.label && !window.serviceIds.includes(serviceId)) {
      warnings.push(`${formatTime(window.start)} – ${formatTime(window.end)} is for ${window.label}.`);
    }
  }
  // The same line once (two visits by one patient at one time).
  return [...new Set(warnings)];
};

/** "Overlaps Priya Nair's Well hours (11:00 AM–12:00 PM)." for each stretch `ranges` share with another schedule's. */
export const scheduleOverlapWarnings = (
  providerName: string,
  ranges: MinuteRange[],
  others: { label: string; ranges: MinuteRange[] }[]
): string[] =>
  others.flatMap((other) =>
    subtractRanges(mergeRanges(ranges), subtractRanges(mergeRanges(ranges), other.ranges)).map(
      (r) => `Overlaps ${providerName}'s ${other.label} hours (${formatTime(r.start)} – ${formatTime(r.end)}).`
    )
  );

/** Visits left outside a day's hours (req 31). */
export const visitsOutside = (visits: PlacedVisit[], ranges: MinuteRange[]): PlacedVisit[] =>
  visits.filter((v) => holdsTime(v) && !ranges.some((r) => v.start >= r.start && v.end <= r.end));

// ── Drawing ────────────────────────────────────────────────────────────────

export interface LaidOutVisit extends PlacedVisit {
  lane: number;
  lanes: number;
  doubleBooked: boolean;
}

/**
 * Overlapping visits sit side by side, each narrower (req 10). A visit is double-booked when the visits at its
 * start are more than the day takes at one time (1 for a provider; a group's count). Outside a group's hours its
 * count is 0, so a visit running past them isn't double-booked (the "past hours" warning covers that).
 */
export const layoutVisits = (visits: PlacedVisit[], day?: ProviderDay): LaidOutVisit[] => {
  const out: LaidOutVisit[] = [];
  let cluster: PlacedVisit[] = [];
  let clusterEnd = -1;
  const over = (v: PlacedVisit): boolean =>
    !holdsTime(v)
      ? false
      : day?.capacity
      ? Array.from({ length: (v.end - v.start) / STEP }, (_, i) => v.start + i * STEP).some((t) => {
          const count = capacityAt(day, t);
          return count > 0 && busyAt(day, t) > count;
        })
      : cluster.filter(holdsTime).length > 1;
  const flush = (): void => {
    const laneEnds: number[] = [];
    const lanes = cluster.map((v) => {
      let lane = laneEnds.findIndex((e) => e <= v.start);
      if (lane < 0) lane = laneEnds.push(0) - 1;
      laneEnds[lane] = v.end;
      return lane;
    });
    cluster.forEach((v, i) => out.push({ ...v, lane: lanes[i], lanes: laneEnds.length, doubleBooked: over(v) }));
    cluster = [];
  };
  for (const v of [...visits].sort((a, b) => a.start - b.start)) {
    if (cluster.length && v.start >= clusterEnd) flush();
    cluster.push(v);
    clusterEnd = Math.max(clusterEnd, v.end);
  }
  if (cluster.length) flush();
  return out;
};

const NOT_ARRIVED: VisitStatusLabel[] = ['pending', 'cancelled', 'no show', 'unknown'];

/** Arrived, or any later Tracking Board status (req 45). */
export const isArrived = (status: VisitStatusLabel): boolean => !NOT_ARRIVED.includes(status);

/** Day grid hours (req 44): earliest start to latest end among the shown days, on whole hours; 8am–6pm when none. */
export const gridBounds = (days: ProviderDay[]): MinuteRange => {
  const all = (d: ProviderDay): MinuteRange[] => [...d.ranges, ...d.elsewhere.flatMap((e) => e.ranges), ...d.visits];
  const starts = days.flatMap((d) => all(d).map((r) => r.start));
  const ends = days.flatMap((d) => all(d).map((r) => r.end));
  if (!starts.length) return { start: 8 * 60, end: 18 * 60 };
  return {
    start: Math.max(0, Math.floor(Math.min(...starts) / 60) * 60),
    end: Math.min(MINUTES_PER_DAY, Math.ceil(Math.max(...ends) / 60) * 60),
  };
};

/** "Sick + follow-up", else the services, else the location. */
export const scheduleLabel = (schedule: ProviderScheduleItem): string =>
  schedule.displayName ||
  (schedule.allServices ? 'All services' : schedule.services.map((s) => s.name).join(', ')) ||
  schedule.locationName;
