import { Location, Practitioner, PractitionerRole, Schedule } from 'fhir/r4b';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getFullName } from 'utils/lib/fhir/patient';
import { getScheduleExtension } from 'utils/lib/utils/scheduleUtils';
import { createOystehrClientFromConfig, performEffectWithEnvFile } from './helpers';
import { offCapacityDays } from './list-provider-capacity-schedules.helpers';

/**
 * Read-only release check for the provider Schedule page: lists provider (PractitionerRole) schedules with a
 * "Provider Capacity" other than 1 in any hour of Working Hours or a Schedule Override. Writes nothing.
 *
 * Usage: npm run list-provider-capacity-schedules -- <env>    (reads config/.env/<env>.json)
 */
const main = async (): Promise<void> => {
  await performEffectWithEnvFile(async (config) => {
    const oystehr = await createOystehrClientFromConfig(config);
    const resources = await getAllFhirSearchPages<PractitionerRole | Schedule | Practitioner | Location>(
      {
        resourceType: 'PractitionerRole',
        params: [
          { name: '_revinclude', value: 'Schedule:actor' },
          { name: '_include', value: 'PractitionerRole:practitioner' },
          { name: '_include', value: 'PractitionerRole:location' },
        ],
      },
      oystehr
    );
    const byRef = new Map(resources.map((r) => [`${r.resourceType}/${r.id}`, r]));
    let found = 0;
    for (const schedule of resources.filter((r): r is Schedule => r.resourceType === 'Schedule')) {
      const roleRef = schedule.actor?.find((a) => a.reference?.startsWith('PractitionerRole/'))?.reference;
      const role = roleRef ? (byRef.get(roleRef) as PractitionerRole | undefined) : undefined;
      const extension = getScheduleExtension(schedule);
      if (!role || !extension) continue;
      const days = offCapacityDays(extension);
      if (days.length === 0) continue;
      found++;
      const practitioner = byRef.get(role.practitioner?.reference ?? '') as Practitioner | undefined;
      const location = byRef.get(role.location?.[0]?.reference ?? '') as Location | undefined;
      const owner = practitioner
        ? getFullName(practitioner)
        : role.practitioner?.reference ?? `PractitionerRole/${role.id}`;
      console.log(`Schedule/${schedule.id} | ${owner} | ${location?.name ?? 'no location'} | ${days.join('; ')}`);
    }
    console.log(`${found} provider schedule(s) with a Provider Capacity other than 1.`);
  });
};

main().catch((error) => {
  console.log('error', error);
  throw error;
});
