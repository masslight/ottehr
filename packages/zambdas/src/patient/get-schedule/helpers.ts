import { HealthcareService, Location, PractitionerRole, Schedule } from 'fhir/r4b';
import { isLocationBookable } from 'utils/lib/fhir/location';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { Timezone } from 'utils/lib/types/common';
import { getScheduleAtLocationId, getTimezone } from 'utils/lib/utils/scheduleUtils';

/** Just enough of a schedule-list entry to decide where it can be delivered. */
interface ScheduleOwnerEntry {
  schedule?: Schedule;
  owner: { resourceType: string; id?: string };
}

/**
 * Whether a schedule can still be delivered somewhere bookable.
 *
 * Deactivating a Location must stop it vending slots, and pruning the *qualifying Location ids*
 * isn't enough on its own: an empty set takes neither the `atLocationSlug` branch nor the
 * multi-Location picker branch, so the schedules fall straight through and vend anyway. The
 * schedules themselves have to be dropped, which is what this predicate decides.
 *
 * @param bookableLocationById Locations already confirmed bookable — membership IS the check, since
 * the lookup that populates it filters deactivated Locations out at the server.
 */
export const isEntryAtBookableLocation = (
  entry: ScheduleOwnerEntry,
  bookableLocationById: Map<string, Location>
): boolean => {
  if (entry.owner.resourceType === 'Location') {
    return isLocationBookable(entry.owner as Location);
  }

  if (entry.owner.resourceType === 'PractitionerRole') {
    const locationRefs = (entry.owner as PractitionerRole).location ?? [];
    // A provider with no Location at all has none to deactivate. Keeping it preserves how
    // Location-less provider schedules already behave; dropping it here would quietly break them.
    if (locationRefs.length === 0) return true;
    return locationRefs.some((ref) => {
      const id = getIdFromReference(ref.reference);
      return id ? bookableLocationById.has(id) : false;
    });
  }

  // HealthcareService / Practitioner owners have no Location of their own to judge, so they pass
  // through — the same treatment the surrounding narrowing logic gives them.
  return true;
};

/**
 * The offices a group's own schedule books at: the one Admin's Add schedule set it up at, or, for a
 * schedule made before that was stored, each Location the group lists.
 */
export const groupScheduleLocationIds = (entry: ScheduleOwnerEntry): string[] => {
  const office = entry.schedule && getScheduleAtLocationId(entry.schedule);
  if (office) return [office];
  return ((entry.owner as HealthcareService).location ?? [])
    .map((ref) => getIdFromReference(ref.reference))
    .filter((id): id is string => !!id);
};

/**
 * Whether a schedule operates at `locationId`. A provider is at each Location on its role, and a
 * group's own schedule is at its office (`groupScheduleLocationIds`).
 */
export const isEntryAtLocation = (entry: ScheduleOwnerEntry, locationId: string): boolean => {
  if (entry.owner.resourceType === 'Location') return entry.owner.id === locationId;
  if (entry.owner.resourceType === 'HealthcareService') return groupScheduleLocationIds(entry).includes(locationId);
  if (entry.owner.resourceType === 'PractitionerRole') {
    return ((entry.owner as PractitionerRole).location ?? []).some(
      (ref) => getIdFromReference(ref.reference) === locationId
    );
  }
  // Practitioner owners have no Location of their own to filter on, so they pass through.
  return true;
};

/**
 * The timezone to show the booking page in: the one every matched schedule shares, or undefined when
 * they disagree (or there are none), leaving the patient app to fall back.
 *
 * Deliberately not "only when there is exactly one schedule": a Location with several schedules in
 * the same zone would then get no timezone, and the patient app would fall back to America/New_York.
 */
export const getSharedScheduleTimezone = (entries: { schedule?: Schedule }[]): Timezone | undefined => {
  const timezones = new Set(entries.flatMap(({ schedule }) => (schedule ? [getTimezone(schedule)] : [])));
  return timezones.size === 1 ? [...timezones][0] : undefined;
};
