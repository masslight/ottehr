import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import {
  Appointment,
  Encounter,
  FhirResource,
  HealthcareService,
  Location,
  Patient,
  Practitioner,
  PractitionerRole,
  Schedule,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import { SCHEDULE_DISPLAY_NAME_EXTENSION_URL, SERVICE_CATEGORY_SYSTEM } from 'utils/lib/fhir/constants';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getPractitionerRoleAllCategories, parseServiceCategoryAbbreviation } from 'utils/lib/fhir/healthcareService';
import { getFirstName, getFullName, getLastName } from 'utils/lib/fhir/patient';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { resolveServiceCategoryAbbreviation } from 'utils/lib/helpers/helpers';
import {
  GetProviderScheduleViewInput,
  GetProviderScheduleViewInputSchema,
  GetProviderScheduleViewResponse,
  ProviderScheduleDay,
  ProviderScheduleElsewhere,
  ProviderScheduleItem,
  ProviderScheduleProvider,
  ProviderScheduleVisit,
} from 'utils/lib/types/api/schedules/provider-schedule';
import { ALL_EHR_STAFF_ROLES } from 'utils/lib/types/api/user.types';
import { toScheduleTimeRanges } from 'utils/lib/utils/scheduleRanges';
import { getScheduleExtension, getTimezone, ScheduleExtension } from 'utils/lib/utils/scheduleUtils';
import { getInPersonVisitStatus } from 'utils/lib/utils/visitUtils';
import { checkOrCreateM2MClientToken, getUserToken, requireUserWithRole } from '../../../shared/auth';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { fetchServiceCategoryCatalog } from '../../../shared/pdf/service-category-catalog';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { validateWithSchema } from '../../../shared/validation';
import { isCopiedDay, normalRangesForWeekday, resolveDay, WEEKDAYS } from '../shared';

let m2mToken: string;

const ZAMBDA_NAME = 'get-provider-schedule-view';
const ACTOR_CHUNK_SIZE = 50;
const HIDDEN_APPOINTMENT_STATUSES: Appointment['status'][] = ['cancelled', 'entered-in-error'];

/**
 * Hours and visits for the provider-centric Schedule page: per provider (Practitioner) → each active
 * PractitionerRole schedule → each date. Staff roles only. Every FHIR query is built here from validated ids
 * and from ids read off the FHIR results; nothing the client sends goes into a search string.
 */
export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { secrets, ...params } = validateWithSchema(GetProviderScheduleViewInputSchema, input);
  await requireUserWithRole(getUserToken(input), secrets, ALL_EHR_STAFF_ROLES);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  const response = await performEffect(oystehr, params);
  return { statusCode: 200, body: JSON.stringify(response) };
});

interface LoadedSchedule {
  schedule: Schedule & { id: string };
  extension: ScheduleExtension;
  role: PractitionerRole & { id: string };
  timezone: string;
}

export const performEffect = async (
  oystehr: Oystehr,
  input: GetProviderScheduleViewInput
): Promise<GetProviderScheduleViewResponse> => {
  const { startDate, endDate, locationIds, practitionerId, supervisorApprovalEnabled } = input;

  const roleParams = [
    { name: 'active', value: 'true' },
    { name: '_revinclude', value: 'Schedule:actor:PractitionerRole' },
    { name: '_include', value: 'PractitionerRole:practitioner' },
    { name: '_include', value: 'PractitionerRole:location' },
    { name: '_include', value: 'PractitionerRole:service' },
  ];
  if (locationIds) roleParams.push({ name: 'location', value: locationIds.map((id) => `Location/${id}`).join(',') });
  if (practitionerId) roleParams.push({ name: 'practitioner', value: `Practitioner/${practitionerId}` });

  const resources = await getAllFhirSearchPages<FhirResource>(
    { resourceType: 'PractitionerRole', params: roleParams },
    oystehr
  );
  const byRef = new Map(resources.map((r) => [`${r.resourceType}/${r.id}`, r]));
  const roles = resources.filter(
    (r): r is PractitionerRole & { id: string } => r.resourceType === 'PractitionerRole' && !!r.id && r.active !== false
  );
  const roleById = new Map(roles.map((r) => [r.id, r]));

  const loaded: LoadedSchedule[] = [];
  for (const r of resources) {
    if (r.resourceType !== 'Schedule' || !r.id || r.active === false) continue;
    const schedule = r as Schedule & { id: string };
    const role = roleById.get(getIdFromReference(schedule.actor?.[0]?.reference) ?? '');
    const extension = getScheduleExtension(schedule);
    if (!role || !extension) continue;
    loaded.push({ schedule, extension, role, timezone: getTimezone(schedule) });
  }

  const dates = datesBetween(startDate, endDate);
  const visitsBySchedule = await loadVisits(oystehr, loaded, startDate, endDate, supervisorApprovalEnabled ?? false);

  const providers = new Map<string, ProviderScheduleProvider>();
  // Last name, then first name (req 4); names still show first name first.
  const sortKeys = new Map<string, string[]>();
  for (const item of loaded) {
    const practitionerRef = item.role.practitioner?.reference;
    const practitioner = practitionerRef ? (byRef.get(practitionerRef) as Practitioner | undefined) : undefined;
    const locationRef = item.role.location?.[0]?.reference;
    const location = locationRef ? (byRef.get(locationRef) as (Location & { id: string }) | undefined) : undefined;
    if (!practitioner?.id || !location?.id) continue;

    const provider = providers.get(practitioner.id) ?? {
      practitionerId: practitioner.id,
      name: getFullName(practitioner),
      schedules: [],
    };
    providers.set(practitioner.id, provider);
    sortKeys.set(practitioner.id, [getLastName(practitioner) ?? '', getFirstName(practitioner) ?? '', provider.name]);
    provider.schedules.push(
      makeScheduleItem(item, location, byRef, dates, visitsBySchedule.get(item.schedule.id) ?? [])
    );
  }

  if (locationIds && providers.size > 0) {
    const elsewhere = await loadElsewhere(oystehr, [...providers.keys()], locationIds, dates);
    for (const [id, list] of elsewhere) {
      const provider = providers.get(id);
      if (provider) provider.elsewhere = list;
    }
  }

  const byName = (a: ProviderScheduleProvider, b: ProviderScheduleProvider): number => {
    const [keyA, keyB] = [sortKeys.get(a.practitionerId)!, sortKeys.get(b.practitionerId)!];
    return keyA.map((part, i) => part.localeCompare(keyB[i])).find((c) => c !== 0) ?? 0;
  };
  return { providers: [...providers.values()].sort(byName) };
};

/**
 * Working hours of the shown providers at the locations not picked, per date, so the page can show them as
 * "At <office>". Only location names and hours; no visits are loaded. Practitioner ids come from the FHIR results.
 */
const loadElsewhere = async (
  oystehr: Oystehr,
  practitionerIds: string[],
  pickedLocationIds: string[],
  dates: string[]
): Promise<Map<string, ProviderScheduleElsewhere[]>> => {
  const picked = new Set(pickedLocationIds.map((id) => `Location/${id}`));
  const resources: FhirResource[] = [];
  for (let i = 0; i < practitionerIds.length; i += ACTOR_CHUNK_SIZE) {
    resources.push(
      ...(await getAllFhirSearchPages<FhirResource>(
        {
          resourceType: 'PractitionerRole',
          params: [
            {
              name: 'practitioner',
              value: practitionerIds
                .slice(i, i + ACTOR_CHUNK_SIZE)
                .map((id) => `Practitioner/${id}`)
                .join(','),
            },
            { name: 'active', value: 'true' },
            { name: '_revinclude', value: 'Schedule:actor:PractitionerRole' },
            { name: '_include', value: 'PractitionerRole:location' },
          ],
        },
        oystehr
      ))
    );
  }
  const byRef = new Map(resources.map((r) => [`${r.resourceType}/${r.id}`, r]));
  const result = new Map<string, ProviderScheduleElsewhere[]>();
  for (const r of resources) {
    if (r.resourceType !== 'Schedule' || r.active === false) continue;
    const role = byRef.get(r.actor?.[0]?.reference ?? '') as PractitionerRole | undefined;
    const locationRef = role?.location?.[0]?.reference;
    const practitionerId = getIdFromReference(role?.practitioner?.reference);
    const extension = getScheduleExtension(r);
    if (!role || role.active === false || !locationRef || picked.has(locationRef) || !practitionerId || !extension) {
      continue;
    }
    const locationName = (byRef.get(locationRef) as Location | undefined)?.name ?? '';
    const list = result.get(practitionerId) ?? [];
    for (const date of dates) {
      const { ranges } = resolveDay(extension, date);
      if (ranges.length) list.push({ date, locationName, ranges: toScheduleTimeRanges(ranges) });
    }
    result.set(practitionerId, list);
  }
  return result;
};

const makeScheduleItem = (
  item: LoadedSchedule,
  location: Location & { id: string },
  byRef: Map<string, FhirResource>,
  dates: string[],
  visits: { date: string; visit: ProviderScheduleVisit }[]
): ProviderScheduleItem => {
  const { schedule, extension, role, timezone } = item;
  const services = (role.healthcareService ?? []).flatMap((ref) => {
    const hs = ref.reference ? (byRef.get(ref.reference) as HealthcareService | undefined) : undefined;
    return hs?.id ? [{ id: hs.id, name: hs.name ?? '', abbreviation: parseServiceCategoryAbbreviation(hs) }] : [];
  });
  const displayName = role.extension
    ?.find((ext) => ext.url === SCHEDULE_DISPLAY_NAME_EXTENSION_URL)
    ?.valueString?.trim();
  const normalWeek = Object.fromEntries(
    WEEKDAYS.map((weekday) => [weekday, toScheduleTimeRanges(normalRangesForWeekday(extension, weekday))])
  ) as ProviderScheduleItem['normalWeek'];

  const days: ProviderScheduleDay[] = dates.map((date) => {
    const resolved = resolveDay(extension, date);
    return {
      date,
      ranges: toScheduleTimeRanges(resolved.ranges),
      ...(resolved.closedDate && { closed: 'closed-date' as const }),
      changed: resolved.changed,
      ...(isCopiedDay(extension, date) && { copied: true }),
      visits: visits.filter((v) => v.date === date).map((v) => v.visit),
    };
  });

  return {
    scheduleId: schedule.id,
    practitionerRoleId: role.id,
    locationId: location.id,
    locationName: location.name ?? '',
    ...(displayName && { displayName }),
    allServices: getPractitionerRoleAllCategories(role),
    services,
    timezone,
    normalWeek,
    days,
  };
};

const datesBetween = (startDate: string, endDate: string): string[] => {
  const out: string[] = [];
  for (let d = DateTime.fromISO(startDate); d.toISODate()! <= endDate; d = d.plus({ days: 1 }))
    out.push(d.toISODate()!);
  return out;
};

/** Visits on the loaded schedules in the date range, keyed by schedule id, each with its local date. */
const loadVisits = async (
  oystehr: Oystehr,
  loaded: LoadedSchedule[],
  startDate: string,
  endDate: string,
  supervisorApprovalEnabled: boolean
): Promise<Map<string, { date: string; visit: ProviderScheduleVisit }[]>> => {
  const result = new Map<string, { date: string; visit: ProviderScheduleVisit }[]>();
  if (loaded.length === 0) return result;

  const zones = [...new Set(loaded.map((l) => l.timezone))];
  const from = DateTime.min(...zones.map((zone) => DateTime.fromISO(startDate, { zone }).startOf('day')))!;
  const to = DateTime.max(
    ...zones.map((zone) => DateTime.fromISO(endDate, { zone }).plus({ days: 1 }).startOf('day'))
  )!;
  const scheduleByRoleRef = new Map(loaded.map((l) => [`PractitionerRole/${l.role.id}`, l]));
  const roleRefs = [...scheduleByRoleRef.keys()];

  const resources: FhirResource[] = [];
  for (let i = 0; i < roleRefs.length; i += ACTOR_CHUNK_SIZE) {
    resources.push(
      ...(await getAllFhirSearchPages<FhirResource>(
        {
          resourceType: 'Appointment',
          params: [
            { name: 'actor', value: roleRefs.slice(i, i + ACTOR_CHUNK_SIZE).join(',') },
            { name: 'date', value: `ge${from.toUTC().toISO()}` },
            { name: 'date', value: `lt${to.toUTC().toISO()}` },
            { name: '_include', value: 'Appointment:patient' },
            { name: '_revinclude', value: 'Encounter:appointment' },
          ],
        },
        oystehr
      ))
    );
  }

  const patients = new Map(
    resources.filter((r): r is Patient => r.resourceType === 'Patient').map((p) => [`Patient/${p.id}`, p])
  );
  const encounterByAppointment = new Map<string, Encounter>();
  for (const r of resources) {
    if (r.resourceType !== 'Encounter') continue;
    const appointmentId = getIdFromReference(r.appointment?.[0]?.reference);
    if (appointmentId) encounterByAppointment.set(appointmentId, r);
  }
  const catalog = await fetchServiceCategoryCatalog(oystehr);

  for (const r of resources) {
    if (r.resourceType !== 'Appointment' || !r.id || !r.start || HIDDEN_APPOINTMENT_STATUSES.includes(r.status))
      continue;
    const appointment = r as Appointment & { id: string; start: string };
    const owner = appointment.participant
      .map((p) => scheduleByRoleRef.get(p.actor?.reference ?? ''))
      .find((l): l is LoadedSchedule => !!l);
    const patientRef = appointment.participant.find((p) => p.actor?.reference?.startsWith('Patient/'))?.actor
      ?.reference;
    const patient = patientRef ? patients.get(patientRef) : undefined;
    if (!owner || !patient?.id) continue;

    const start = DateTime.fromISO(appointment.start).setZone(owner.timezone);
    const date = start.toISODate()!;
    if (date < startDate || date > endDate) continue;
    const end = appointment.end ? DateTime.fromISO(appointment.end) : undefined;
    const serviceCategoryCode = appointment.serviceCategory
      ?.flatMap((cc) => cc.coding ?? [])
      .find((c) => c.system === SERVICE_CATEGORY_SYSTEM)?.code;
    const encounter = encounterByAppointment.get(appointment.id);

    const visit: ProviderScheduleVisit = {
      appointmentId: appointment.id,
      patientId: patient.id,
      patientName: getFullName(patient),
      ...(serviceCategoryCode && {
        serviceCategoryCode,
        serviceAbbreviation: resolveServiceCategoryAbbreviation(serviceCategoryCode, catalog),
      }),
      ...(appointment.description && { reasonForVisit: appointment.description }),
      start: appointment.start,
      lengthMinutes: end ? Math.round(end.diff(start, 'minutes').minutes) : appointment.minutesDuration ?? 0,
      status: encounter ? getInPersonVisitStatus(appointment, encounter, supervisorApprovalEnabled) : 'unknown',
    };
    const list = result.get(owner.schedule.id) ?? [];
    list.push({ date, visit });
    result.set(owner.schedule.id, list);
  }
  for (const list of result.values()) {
    list.sort((a, b) => DateTime.fromISO(a.visit.start).toMillis() - DateTime.fromISO(b.visit.start).toMillis());
  }
  return result;
};
