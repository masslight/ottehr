import { HealthcareService, Location, PractitionerRole } from 'fhir/r4b';
import { isLocationBookable } from 'utils/lib/fhir/location';
import { getIdFromReference } from 'utils/lib/fhir/reference';

/** Just enough of a schedule-list entry to decide where it can be delivered. */
interface ScheduleOwnerEntry {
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
 * Whether a schedule operates at `locationId`. A provider is at each Location on its role, and a
 * group that books on its own schedule is at each Location the group lists, which is where Admin's
 * Add schedule records the group's office.
 */
export const isEntryAtLocation = (entry: ScheduleOwnerEntry, locationId: string): boolean => {
  if (entry.owner.resourceType === 'Location') return entry.owner.id === locationId;
  if (entry.owner.resourceType === 'PractitionerRole' || entry.owner.resourceType === 'HealthcareService') {
    return ((entry.owner as PractitionerRole | HealthcareService).location ?? []).some(
      (ref) => getIdFromReference(ref.reference) === locationId
    );
  }
  // Practitioner owners have no Location of their own to filter on, so they pass through.
  return true;
};
