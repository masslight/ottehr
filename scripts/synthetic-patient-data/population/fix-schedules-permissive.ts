// Makes the in-person Schedules (Los Angeles + New York) fully open 24/7 with
// huge per-hour capacity. Required for the population build: the runner books a
// throwaway near-future "scaffold" slot per visit (Phase 15 then backdates it to
// the real date), and the per-visit scaffold offset marches those slots across
// arbitrary future clock times. Any slot that lands in a CLOSED hour / non-
// working day / over-capacity hour is rejected by create-appointment with 4019
// "slot unavailable". A 24/7 high-capacity schedule guarantees every scaffold
// booking succeeds.
//
// Schedule capacity/hours ONLY gate new bookings — they do NOT affect the
// backdated historical visits (Phase 15 patches FHIR directly). Safe for synth.
//
// Each schedule's original config is backed up to schedule-backup-<locId>.json.
//
//   npx env-cmd -f packages/zambdas/.env/synth.json npx tsx fix-schedules-permissive.ts [--ensure-locations]
//   npx env-cmd -f packages/zambdas/.env/synth.json npx tsx fix-schedules-permissive.ts --restore

import Oystehr from '@oystehr/sdk';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { createOystehrFromEnv } from '../shared/oystehr-client';
import { ensureSynthLocations } from '../shared/synth-locations';

const SCHEDULE_EXT_URL = 'https://fhir.zapehr.com/r4/StructureDefinitions/schedule';
const RESTORE = process.argv.includes('--restore');
const ENSURE_LOCATIONS = process.argv.includes('--ensure-locations');
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

function open247(): string {
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, capacity: 1000 }));
  const day = { open: 0, close: 23, openingBuffer: 0, closingBuffer: 0, workingDay: true, hours };
  const schedule: Record<string, unknown> = {};
  for (const d of DAYS) schedule[d] = day;
  return JSON.stringify({ schedule, scheduleOverrides: {} });
}

async function getSchedule(o: Oystehr, locId: string): Promise<any> {
  const sb = await o.fhir.search({ resourceType: 'Schedule', params: [{ name: 'actor', value: `Location/${locId}` }] });
  return sb.unbundle().find((r: any) => r.resourceType === 'Schedule');
}

(async () => {
  const o = await createOystehrFromEnv();
  const locs = await ensureSynthLocations(o, {
    create: ENSURE_LOCATIONS && !RESTORE,
    dry: false,
    missingHint: 'Re-run with --ensure-locations to create/repair it.',
  });

  for (const { name, locationId } of locs) {
    const loc = { name, id: locationId };
    const sched = await getSchedule(o, loc.id);
    if (!sched) {
      console.log(`  ${loc.name}: no schedule found, skipping`);
      continue;
    }
    const idx = (sched.extension || []).findIndex((e: any) => e.url === SCHEDULE_EXT_URL);
    if (idx < 0) {
      console.log(`  ${loc.name}: no schedule-json extension, skipping`);
      continue;
    }
    const backup = resolve(__dirname, `schedule-backup-${loc.id}.json`);

    if (RESTORE) {
      if (!existsSync(backup)) {
        console.log(`  ${loc.name}: no backup, skipping`);
        continue;
      }
      sched.extension[idx].valueString = readFileSync(backup, 'utf-8');
      await o.fhir.update(sched);
      console.log(`  ${loc.name}: restored from backup`);
      continue;
    }

    if (!existsSync(backup)) writeFileSync(backup, sched.extension[idx].valueString ?? '{}');
    sched.extension[idx].valueString = open247();
    await o.fhir.update(sched);
    console.log(`  ${loc.name}: set 24/7 open, capacity 1000/hr (backup → ${backup.split('/').pop()})`);
  }
  console.log(
    RESTORE ? 'Restore complete.' : 'Schedules permissive. Scaffold bookings will succeed at any future time.'
  );
})().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
