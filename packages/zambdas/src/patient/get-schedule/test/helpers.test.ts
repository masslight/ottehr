import { HealthcareService, Location, PractitionerRole, Schedule } from 'fhir/r4b';
import { SCHEDULE_AT_LOCATION_EXTENSION_URL, TIMEZONE_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { describe, expect, it } from 'vitest';
import { getSharedScheduleTimezone, isEntryAtBookableLocation, isEntryAtLocation } from '../helpers';

const bookable = (id: string): Location => ({ resourceType: 'Location', id, status: 'active' });
const deactivated = (id: string): Location => ({ resourceType: 'Location', id, status: 'inactive' });

/** Mirrors the handler's map: membership means the server-side lookup confirmed it bookable. */
const mapOf = (...locations: Location[]): Map<string, Location> => new Map(locations.map((loc) => [loc.id!, loc]));

const prAt = (...locationIds: string[]): { owner: PractitionerRole } => ({
  owner: {
    resourceType: 'PractitionerRole',
    id: 'pr-1',
    location: locationIds.map((id) => ({ reference: `Location/${id}` })),
  },
});

describe('isEntryAtBookableLocation', () => {
  describe('Location-actored schedules', () => {
    it('keeps a schedule at a bookable Location', () => {
      expect(isEntryAtBookableLocation({ owner: bookable('loc-1') }, mapOf())).toBe(true);
    });

    it('drops a schedule at a deactivated Location', () => {
      expect(isEntryAtBookableLocation({ owner: deactivated('loc-1') }, mapOf())).toBe(false);
    });

    it('judges the owner directly rather than by map membership', () => {
      // Location owners carry their own status, so they never depend on the paired-Location map —
      // which is only populated for PractitionerRole-derived references.
      expect(isEntryAtBookableLocation({ owner: bookable('loc-1') }, mapOf(deactivated('loc-9')))).toBe(true);
    });
  });

  describe('PractitionerRole-actored schedules', () => {
    it('keeps a provider with at least one bookable Location', () => {
      expect(isEntryAtBookableLocation(prAt('loc-1'), mapOf(bookable('loc-1')))).toBe(true);
    });

    it('keeps a provider who still has one bookable Location among several', () => {
      // Partial deactivation must not take the provider offline — the surviving Location can still
      // host them, and the picker narrows to it.
      expect(isEntryAtBookableLocation(prAt('loc-1', 'loc-2'), mapOf(bookable('loc-2')))).toBe(true);
    });

    it('drops a provider whose every Location is deactivated', () => {
      // The reported bug: a group of providers at one Location kept vending slots after that
      // Location was deactivated, because pruning the qualifying-id set left it empty and an empty
      // set takes neither narrowing branch.
      expect(isEntryAtBookableLocation(prAt('loc-1'), mapOf())).toBe(false);
      expect(isEntryAtBookableLocation(prAt('loc-1', 'loc-2'), mapOf())).toBe(false);
    });

    it('keeps a provider with no Location references at all', () => {
      // Nothing to deactivate. Dropping these would silently take Location-less provider schedules
      // out of booking, which is a behavior change well beyond deactivating a Location.
      expect(isEntryAtBookableLocation(prAt(), mapOf())).toBe(true);
    });

    it('ignores a malformed Location reference rather than treating it as bookable', () => {
      const owner = {
        owner: { resourceType: 'PractitionerRole', id: 'pr-1', location: [{ display: 'no reference here' }] },
      };
      expect(isEntryAtBookableLocation(owner, mapOf(bookable('loc-1')))).toBe(false);
    });
  });

  it('passes through owners that have no Location of their own', () => {
    // HealthcareService / Practitioner owners are rare in the current model and have nothing to
    // judge; the surrounding narrowing logic treats them the same way.
    const hs: { owner: HealthcareService } = { owner: { resourceType: 'HealthcareService', id: 'hs-1' } };
    expect(isEntryAtBookableLocation(hs, mapOf())).toBe(true);
  });
});

describe('isEntryAtLocation', () => {
  const groupAt = (...locationIds: string[]): { owner: HealthcareService } => ({
    owner: {
      resourceType: 'HealthcareService',
      id: 'hs-1',
      location: locationIds.map((id) => ({ reference: `Location/${id}` })),
    },
  });

  it('places a Location-owned schedule only at that Location', () => {
    expect(isEntryAtLocation({ owner: bookable('loc-1') }, 'loc-1')).toBe(true);
    expect(isEntryAtLocation({ owner: bookable('loc-1') }, 'loc-2')).toBe(false);
  });

  it('places a provider schedule at each Location the provider lists', () => {
    expect(isEntryAtLocation(prAt('loc-1', 'loc-2'), 'loc-2')).toBe(true);
    expect(isEntryAtLocation(prAt('loc-1'), 'loc-2')).toBe(false);
    expect(isEntryAtLocation(prAt(), 'loc-1')).toBe(false);
  });

  it("places a group's own schedule at each Location the group lists", () => {
    // The reported bug: Add Visit's "Where to book" sent the group's office and got
    // NO_SCHEDULES_AT_LOCATION, because only Location and provider schedules counted as being there.
    expect(isEntryAtLocation(groupAt('loc-1', 'loc-2'), 'loc-1')).toBe(true);
  });

  it("does not place a group's own schedule at a Location the group doesn't list", () => {
    expect(isEntryAtLocation(groupAt('loc-1'), 'loc-2')).toBe(false);
    expect(isEntryAtLocation(groupAt(), 'loc-1')).toBe(false);
  });

  it('passes Practitioner-owned schedules through, as before', () => {
    expect(isEntryAtLocation({ owner: { resourceType: 'Practitioner', id: 'p-1' } }, 'loc-1')).toBe(true);
  });

  it("places a group's schedule only at the office Admin set it up at", () => {
    // The reported bug: a group with a Northside and a Riverside schedule offered both at Northside,
    // so a 1:00 start from the Riverside schedule was booked as Northside.
    const scheduleAt = (locationId: string): Schedule => ({
      resourceType: 'Schedule',
      actor: [{ reference: 'HealthcareService/hs-1' }],
      extension: [{ url: SCHEDULE_AT_LOCATION_EXTENSION_URL, valueReference: { reference: `Location/${locationId}` } }],
    });
    const riverside = { ...groupAt('loc-1', 'loc-2'), schedule: scheduleAt('loc-2') };
    expect(isEntryAtLocation(riverside, 'loc-1')).toBe(false);
    expect(isEntryAtLocation(riverside, 'loc-2')).toBe(true);
  });
});

describe('getSharedScheduleTimezone', () => {
  const scheduleIn = (timezone?: string): { schedule: Schedule } => ({
    schedule: {
      resourceType: 'Schedule',
      actor: [],
      extension: timezone ? [{ url: TIMEZONE_EXTENSION_URL, valueString: timezone }] : [],
    },
  });

  it('returns the timezone of a single schedule', () => {
    expect(getSharedScheduleTimezone([scheduleIn('America/Chicago')])).toBe('America/Chicago');
  });

  it('returns the shared timezone when several schedules agree', () => {
    expect(getSharedScheduleTimezone([scheduleIn('America/Chicago'), scheduleIn('America/Chicago')])).toBe(
      'America/Chicago'
    );
  });

  it('returns undefined when schedules disagree', () => {
    expect(getSharedScheduleTimezone([scheduleIn('America/Chicago'), scheduleIn('America/Denver')])).toBeUndefined();
  });

  it('returns undefined when there are no schedules', () => {
    expect(getSharedScheduleTimezone([])).toBeUndefined();
    expect(getSharedScheduleTimezone([{}])).toBeUndefined();
  });

  it('treats a schedule without a timezone as the default zone the slots are computed in', () => {
    expect(getSharedScheduleTimezone([scheduleIn(), scheduleIn('America/New_York')])).toBe('America/New_York');
    expect(getSharedScheduleTimezone([scheduleIn(), scheduleIn('America/Chicago')])).toBeUndefined();
  });
});
