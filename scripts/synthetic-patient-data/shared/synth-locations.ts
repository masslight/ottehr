import Oystehr from '@oystehr/sdk';
import { randomUUID } from 'crypto';
import type { Location, Schedule } from 'fhir/r4b';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { IN_PERSON_LOCATIONS } from '../population/archetypes';
import { searchClinicalLocationsByName } from './locations';

interface SynthLocationSeed {
  location: Location;
  schedule: Schedule;
}

export interface SynthLocation {
  name: string;
  locationId: string;
  scheduleId: string;
}

export interface EnsureSynthLocationsOptions {
  create: boolean;
  dry: boolean;
  missingHint: string;
}

const SEEDS: SynthLocationSeed[] = JSON.parse(readFileSync(resolve(__dirname, 'synth-locations.json'), 'utf-8'));

const seedFor = (name: string): SynthLocationSeed => {
  const seed = SEEDS.find((s) => s.location.name === name);
  if (!seed) throw new Error(`shared/synth-locations.json has no definition for in-person location "${name}".`);
  return seed;
};

const findSchedule = async (o: Oystehr, locationId: string): Promise<Schedule | undefined> =>
  (
    await o.fhir.search<Schedule>({
      resourceType: 'Schedule',
      params: [
        { name: 'actor', value: `Location/${locationId}` },
        { name: '_count', value: '1' },
      ],
    })
  ).unbundle()[0];

const createLocationWithSchedule = async (o: Oystehr, seed: SynthLocationSeed): Promise<SynthLocation> => {
  const locationFullUrl = `urn:uuid:${randomUUID()}`;
  const bundle = await o.fhir.transaction<Location | Schedule>({
    requests: [
      { method: 'POST', url: '/Location', resource: seed.location, fullUrl: locationFullUrl },
      { method: 'POST', url: '/Schedule', resource: { ...seed.schedule, actor: [{ reference: locationFullUrl }] } },
    ],
  });
  const created = (bundle.entry ?? []).flatMap((entry) => (entry.resource ? [entry.resource] : []));
  const location = created.find((r): r is Location => r.resourceType === 'Location');
  const schedule = created.find((r): r is Schedule => r.resourceType === 'Schedule');
  if (!location?.id || !schedule?.id) throw new Error(`Creating location "${seed.location.name}" returned no ids.`);
  return { name: seed.location.name!, locationId: location.id, scheduleId: schedule.id };
};

const createSchedule = async (o: Oystehr, seed: SynthLocationSeed, locationId: string): Promise<string> => {
  const schedule = await o.fhir.create<Schedule>({
    ...seed.schedule,
    actor: [{ reference: `Location/${locationId}` }],
  });
  return schedule.id!;
};

async function ensureOne(o: Oystehr, name: string, opts: EnsureSynthLocationsOptions): Promise<SynthLocation | null> {
  const fail = (problem: string): never => {
    throw new Error(`${problem} ${opts.missingHint}`);
  };
  const candidates = await searchClinicalLocationsByName(o, name);
  let location = candidates.find((l) => l.status !== 'inactive');
  const inactive = candidates.find((l) => l.status === 'inactive');

  if (!location && inactive?.id) {
    if (!opts.create) fail(`In-person location "${name}" is inactive (Location/${inactive.id}).`);
    if (opts.dry) {
      console.log(`[locations] dry: would reactivate "${name}" (Location/${inactive.id}).`);
      return null;
    }
    location = await o.fhir.patch<Location>({
      resourceType: 'Location',
      id: inactive.id,
      operations: [{ op: 'replace', path: '/status', value: 'active' }],
    });
    console.log(`[locations] reactivated "${name}" (Location/${inactive.id}).`);
  }

  if (!location?.id) {
    if (!opts.create) fail(`Required in-person location "${name}" is missing.`);
    if (opts.dry) {
      console.log(`[locations] dry: would create "${name}" with its Schedule.`);
      return null;
    }
    const created = await createLocationWithSchedule(o, seedFor(name));
    console.log(`[locations] created "${name}" (Location/${created.locationId}, Schedule/${created.scheduleId}).`);
    return created;
  }

  const schedule = await findSchedule(o, location.id);
  if (schedule?.id) return { name, locationId: location.id, scheduleId: schedule.id };
  if (!opts.create) fail(`In-person location "${name}" has no Schedule — slot booking would fail.`);
  if (opts.dry) {
    console.log(`[locations] dry: would create a Schedule for "${name}" (Location/${location.id}).`);
    return null;
  }
  const scheduleId = await createSchedule(o, seedFor(name), location.id);
  console.log(`[locations] created Schedule/${scheduleId} for "${name}" (Location/${location.id}).`);
  return { name, locationId: location.id, scheduleId };
}

export async function ensureSynthLocations(o: Oystehr, opts: EnsureSynthLocationsOptions): Promise<SynthLocation[]> {
  const ensured: SynthLocation[] = [];
  for (const name of IN_PERSON_LOCATIONS) {
    const result = await ensureOne(o, name, opts);
    if (result) ensured.push(result);
  }
  return ensured;
}
