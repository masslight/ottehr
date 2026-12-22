import { input, password } from '@inquirer/prompts';
import Oystehr, { BatchInputPostRequest, BatchInputPutRequest } from '@oystehr/sdk';
import dotenv from 'dotenv';
import { FhirResource, HealthcareService, Location, Organization, Practitioner, Schedule } from 'fhir/r4b';
import fs from 'fs';
import { SCHEDULE_EXTENSION_URL, SLUG_SYSTEM, TIMEZONE_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { allLicensesForPractitioner } from 'utils/lib/fhir/helpers';
import { isLocationVirtual } from 'utils/lib/fhir/location';
import { makeQualificationForPractitioner } from 'utils/lib/fhir/practitioners';
import {
  LAB_ACCOUNT_NUMBER_SYSTEM,
  LAB_ORG_TYPE_CODING,
  OYSTEHR_LAB_GUID_SYSTEM,
} from 'utils/lib/types/data/labs/labs.constants';
import { FULL_DAY_SCHEDULE } from 'utils/lib/utils/scheduleUtils';
import { isFhirVersionConflictError } from '../packages/zambdas/src/shared/errors';
import { createClinicalOystehrClient } from '../packages/zambdas/src/shared/helpers';

// Default scheduling resources moved out of Terraform into config/runtime-seed/
// (created at runtime by seed-runtime-resources). Derive the lists this e2e setup
// needs directly from that config, the same way the old seed script did. Read it at
// runtime rather than as a static JSON import: a tabula-rasa instance ships no seed
// file, and a static import would fail at module load.
const runtimeSeedLocations = ((): { fhirResources: Record<string, { resource: any }> } => {
  try {
    return JSON.parse(fs.readFileSync('config/runtime-seed/locations-and-schedules.json', 'utf8'));
  } catch {
    return { fhirResources: {} };
  }
})();
const defaultVirtualStates = new Set<string>();
const defaultPhysical: { state: string; city: string; name: string }[] = [];
for (const wrapper of Object.values(runtimeSeedLocations.fhirResources) as any[]) {
  const res = wrapper.resource;
  if (res.resourceType === 'Location' && res.address && res.name) {
    const { state, city } = res.address;
    if (isLocationVirtual(res)) {
      if (state) defaultVirtualStates.add(state);
    } else if (city && state) {
      defaultPhysical.push({ state, city, name: res.name });
    }
  }
}
const virtualDefaultLocations = Array.from(defaultVirtualStates).map((state) => ({ state }));
const allPhysicalDefaultLocations = defaultPhysical;
const defaultGroup = 'Visit Followup Group';

const getEnvironment = (): string => {
  const envFlagIndex = process.argv.findIndex((arg) => arg === '--environment');
  if (envFlagIndex !== -1 && envFlagIndex < process.argv.length - 1) {
    const env = process.argv[envFlagIndex + 1];
    const validEnvironments = [
      'local',
      'demo',
      'development',
      'staging',
      'testing',
      'e2e',
      'e2e2',
      'e2e3',
      'e2e4',
      'e2e5',
    ];
    if (validEnvironments.includes(env)) {
      return env;
    }
    console.warn(`Invalid environment "${env}". Using default "local".`);
  }
  return 'local';
};

const getMode = (): string | undefined => {
  const modeFlagIndex = process.argv.findIndex((arg) => arg === '--mode');
  const mode =
    modeFlagIndex !== -1 && modeFlagIndex < process.argv.length - 1 ? process.argv[modeFlagIndex + 1] : undefined;
  return mode || undefined;
};

const environment = getEnvironment();
const mode = getMode();
console.log(`Using environment: ${environment}`);

const isVirtualEnabled = virtualDefaultLocations.length > 0;

interface EhrConfig {
  TEXT_USERNAME?: string;
  TEXT_PASSWORD?: string;
  AUTH0_CLIENT?: string;
  AUTH0_SECRET?: string;
  AUTH0_CLIENT_TESTS?: string;
  AUTH0_SECRET_TESTS?: string;
  LOCATION?: string;
  LOCATION_ID?: string;
  WEBSITE_URL?: string;
  FHIR_API?: string;
  AUTH0_ENDPOINT?: string;
  AUTH0_AUDIENCE?: string;
  [key: string]: any;
}

interface IntakeConfig {
  PHONE_NUMBER?: string;
  TEXT_USERNAME?: string;
  TEXT_PASSWORD?: string;
  SLUG_ONE?: string;
  STATE_ONE?: string;
  AUTH0_CLIENT?: string;
  AUTH0_SECRET?: string;
  LOCATION?: string;
  LOCATION_ID?: string;
  WEBSITE_URL?: string;
  FHIR_API?: string;
  AUTH0_ENDPOINT?: string;
  AUTH0_AUDIENCE?: string;
  PROJECT_API?: string;
  [key: string]: any;
}

async function getToken(
  ehrZambdaEnv: Record<string, string>,
  auth0ClientId?: string,
  auth0ClientSecret?: string
): Promise<Oystehr> {
  const tokenResponse = await fetch(ehrZambdaEnv.AUTH0_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_id: auth0ClientId || ehrZambdaEnv.AUTH0_CLIENT,
      client_secret: auth0ClientSecret || ehrZambdaEnv.AUTH0_SECRET,
      audience: ehrZambdaEnv.AUTH0_AUDIENCE,
      grant_type: 'client_credentials',
    }),
  });

  const tokenData = await tokenResponse.json();

  const oystehr = createClinicalOystehrClient(tokenData.access_token, ehrZambdaEnv, {
    projectId: ehrZambdaEnv.PROJECT_ID,
    services: {
      fhirApiUrl: ehrZambdaEnv.FHIR_API,
      projectApiUrl: ehrZambdaEnv.PROJECT_API,
    },
  });
  return oystehr;
}

async function getLocationsForTesting(ehrZambdaEnv: Record<string, string>): Promise<{
  locationId: string;
  locationName: string;
  locationSlug: string;
  virtualLocationState: string | undefined;
}> {
  console.log(`Setting up locations for testing`);
  const oystehr = await getToken(ehrZambdaEnv);

  let firstDefaultLocation = allPhysicalDefaultLocations[0];
  const firstDefaultVirtualLocation = virtualDefaultLocations[0];

  // Tabula-rasa fallback: an instance that ships no seed locations still needs one
  // in-person Location for the e2e suites (EHR specs require LOCATION_ID; the intake suite
  // self-provisions but this setup throws without a location). Synthesize a minimal one so
  // an empty instance is e2e-runnable. Telemed self-gates off (no virtual location →
  // isVirtualEnabled stays false) and the group specs create their own fixtures, so
  // neither is synthesized here. Created before the search below so it's picked up.
  if (!firstDefaultLocation) {
    const synthetic = await ensureSyntheticE2eLocation(oystehr);
    firstDefaultLocation = {
      name: synthetic.name ?? '',
      city: synthetic.address?.city ?? '',
      state: synthetic.address?.state ?? '',
    };
  }

  // Use getAllFhirSearchPages to handle pagination when there are more than 1000 locations
  const locationsAndSchedules = await getAllFhirSearchPages<Location | Schedule>(
    {
      resourceType: 'Location',
      params: [
        {
          name: '_revinclude',
          value: 'Schedule:actor:Location',
        },
      ],
    },
    oystehr
  );

  let defaultGroupLocationsAndPractitioners: Array<Location | Practitioner> = [];
  let defaultGroupSchedules: Schedule[] = [];

  if (defaultGroup) {
    const defaultGroupRelatedResourcesResponse = await oystehr.fhir.search<
      HealthcareService | Location | Practitioner | Schedule
    >({
      resourceType: 'HealthcareService',
      params: [
        {
          name: 'name',
          value: defaultGroup,
        },
        {
          name: '_include',
          value: 'HealthcareService:location',
        },
        {
          name: '_revinclude',
          value: 'PractitionerRole:service',
        },
        {
          name: '_include:iterate',
          value: 'PractitionerRole:practitioner',
        },
        {
          name: '_revinclude:iterate',
          value: 'Schedule:actor:Location',
        },
        {
          name: '_revinclude:iterate',
          value: 'Schedule:actor:Practitioner',
        },
      ],
    });

    const defaultGroupRelatedResources = defaultGroupRelatedResourcesResponse.unbundle();

    defaultGroupLocationsAndPractitioners = defaultGroupRelatedResources.filter(
      (res): res is Location | Practitioner => res.resourceType === 'Location' || res.resourceType === 'Practitioner'
    );

    defaultGroupSchedules = defaultGroupRelatedResources.filter(
      (res): res is Schedule => res.resourceType === 'Schedule'
    );
  }
  const locations = locationsAndSchedules.filter((res): res is Location => res.resourceType === 'Location');
  const schedules = locationsAndSchedules.filter((res): res is Schedule => res.resourceType === 'Schedule');

  const virtualLocations = locations.filter(isLocationVirtual);

  if (locations.length === 0) {
    throw Error('No locations found in FHIR API');
  }

  if (virtualLocations.length === 0 && isVirtualEnabled) {
    throw Error('No virtual locations found in FHIR API');
  }

  const locationResource = locations.find((location) => location.name === firstDefaultLocation.name);

  const locationId = locationResource?.id;
  const locationName = locationResource?.name;
  const locationSlug = locationResource?.identifier?.[0]?.value;

  const virtualLocation = isVirtualEnabled
    ? virtualLocations.find((location) => location.address?.state === firstDefaultVirtualLocation?.state)
    : undefined;
  const virtualLocationState = virtualLocation ? (virtualLocation.address?.state || '').toLowerCase() : undefined;

  if (isVirtualEnabled && !virtualLocation) {
    throw Error('Required virtual location not found');
  }

  if (!locationId) {
    throw Error('Required locationId not found  ');
  }

  if (!locationName) {
    throw Error('Required locationName not found');
  }

  if (!locationSlug) {
    throw Error('Required locationSlug not found');
  }

  if (isVirtualEnabled && !virtualLocationState) {
    throw Error('Required virtual location state not found');
  }

  console.log(`Found location by name '${locationResource.name}' with ID: ${locationId}`);
  console.log(`Location name: ${locationName}, slug: ${locationSlug}`);

  if (isVirtualEnabled && virtualLocation) {
    console.log(
      `Found virtual location by state: ${firstDefaultVirtualLocation?.state} with ID: ${virtualLocation.id}`
    );
    console.log(`Location name: ${virtualLocation.name}, state: ${virtualLocation.address?.state}`);
  }

  console.group('Ensure test location schedules and slots. Only if mode is not SMOKE');
  if (mode !== 'smoke') {
    await Promise.all([
      ensureOwnerResourceSchedulesAndSlots(locationResource, schedules, oystehr),
      ...(virtualLocation ? [ensureOwnerResourceSchedulesAndSlots(virtualLocation, schedules, oystehr)] : []),
      defaultGroupLocationsAndPractitioners.map((owner) =>
        ensureOwnerResourceSchedulesAndSlots(owner, defaultGroupSchedules, oystehr)
      ),
    ]);
    await ensureLocationLabAccount(locationId, ehrZambdaEnv, oystehr);
  }
  console.groupEnd();

  return {
    locationId,
    locationName,
    locationSlug,
    virtualLocationState,
  };
}

async function ensureLocationLabAccount(
  locationId: string,
  zambdaEnv: Record<string, string>,
  oystehr: Oystehr
): Promise<void> {
  const location = await oystehr.fhir.get<Location>({ resourceType: 'Location', id: locationId });
  if (location.identifier?.some((identifier) => identifier.system === LAB_ACCOUNT_NUMBER_SYSTEM)) return;

  const labGuid = zambdaEnv['lab-autolab-lab-id'];
  const accountNumber = zambdaEnv['lab-autolab-account-number'];
  if (!labGuid || !accountNumber) {
    console.warn('AutoLab is not configured in this environment — skipping lab account setup');
    return;
  }

  const labOrganizations = (
    await oystehr.fhir.search<Organization>({
      resourceType: 'Organization',
      params: [
        { name: 'type', value: `${LAB_ORG_TYPE_CODING.system}|${LAB_ORG_TYPE_CODING.code}` },
        { name: 'identifier', value: `${OYSTEHR_LAB_GUID_SYSTEM}|${labGuid}` },
      ],
    })
  ).unbundle();
  const labOrganization = labOrganizations[0];
  if (!labOrganization?.id) {
    console.warn('AutoLab organization not found — skipping lab account setup');
    return;
  }

  const labAccount = {
    system: LAB_ACCOUNT_NUMBER_SYSTEM,
    value: accountNumber,
    assigner: { type: 'Organization', reference: `Organization/${labOrganization.id}` },
  };
  try {
    await oystehr.fhir.update<Location>(
      { ...location, identifier: [...(location.identifier ?? []), labAccount] },
      { optimisticLockingVersionId: location.meta?.versionId }
    );
  } catch (error) {
    if (!isFhirVersionConflictError(error)) throw error;
    console.warn('Location was updated by a parallel setup run — skipping lab account setup');
    return;
  }
  console.log(`Added AutoLab account to location '${location.name}'`);
}

async function setTestEhrUserCredentials(ehrConfig: EhrConfig): Promise<void> {
  if (!isVirtualEnabled) {
    console.warn('No virtual locations configured — skipping telemed practitioner setup');
    return;
  }

  console.log(`Setting up test EHR provider credentials`);
  const oystehr = await getToken(ehrConfig, ehrConfig.AUTH0_CLIENT_TESTS, ehrConfig.AUTH0_SECRET_TESTS);

  console.log(`Getting e2e test user by email: ${ehrConfig.TEXT_USERNAME}`);
  const users = await oystehr.user.listV2({ email: ehrConfig.TEXT_USERNAME! });
  const user = users.data.find((user) => user.email === ehrConfig.TEXT_USERNAME!);

  if (!user) {
    throw Error('e2e test user not found');
  }

  const practitionersResponse = await oystehr.fhir.search<Practitioner>({
    resourceType: 'Practitioner',
    params: [
      {
        name: '_id',
        value: user.profile.replace(`Practitioner/`, ''),
      },
    ],
  });

  const practitioners = practitionersResponse.unbundle();

  const practitioner = practitioners.at(0);

  if (!practitioner) {
    throw Error('e2e test user profile practitioner not found');
  }

  const firstDefaultVirtualLocation = virtualDefaultLocations[0];

  const licenses = allLicensesForPractitioner(practitioner);
  const qualification = practitioner.qualification || [];
  if (!licenses.find((license) => license.state === firstDefaultVirtualLocation.state)) {
    qualification.push(
      makeQualificationForPractitioner({
        state: firstDefaultVirtualLocation.state,
        number: '1234567890',
        code: 'MD',
        active: true,
      })
    );

    try {
      await oystehr.fhir.update<Practitioner>({
        id: practitioner.id!,
        ...practitioner,
        qualification,
      });
    } catch (error) {
      console.error('Error updating e2e test practitioner qualifications', error);
      throw error;
    }
  }
}

export async function createTestEnvFiles(): Promise<void> {
  try {
    const skipPrompts = process.argv.includes('--skip-prompts');

    const zambdaEnv: Record<string, string> = JSON.parse(fs.readFileSync(`config/.env/${environment}.json`, 'utf8'));

    const ehrUiEnv: Record<string, string> = dotenv.parse(fs.readFileSync(`apps/ehr/env/.env.${environment}`, 'utf8'));

    const intakeUiEnv: Record<string, string> = dotenv.parse(
      fs.readFileSync(`apps/intake/env/.env.${environment}`, 'utf8')
    );

    const { locationId, locationName, locationSlug, virtualLocationState } = await getLocationsForTesting(zambdaEnv);

    let existingEhrConfig: EhrConfig = {};
    let existingIntakeConfig: IntakeConfig = {};

    try {
      existingEhrConfig = JSON.parse(fs.readFileSync(`apps/ehr/env/tests.${environment}.json`, 'utf8')) as EhrConfig;
      console.log('Found existing EHR test config file');
    } catch (error) {
      console.log('No existing EHR test config file found');
      throw error;
    }

    try {
      existingIntakeConfig = JSON.parse(
        fs.readFileSync(`apps/intake/env/tests.${environment}.json`, 'utf8')
      ) as IntakeConfig;
      console.log('Found existing Intake test config file');
    } catch (error) {
      console.log('No existing Intake test config file found');
      throw error;
    }

    let ehrTextUsername = '';
    let ehrTextPassword = '';
    let phoneNumber = '';
    let textUsername = '';
    let textPassword = '';

    if (skipPrompts) {
      // Use existing values when in skip mode
      ehrTextUsername = existingEhrConfig.TEXT_USERNAME || '';
      ehrTextPassword = existingEhrConfig.TEXT_PASSWORD || '';
      phoneNumber = existingIntakeConfig.PHONE_NUMBER || '';
      textUsername = existingIntakeConfig.TEXT_USERNAME || '';
      textPassword = existingIntakeConfig.TEXT_PASSWORD || '';

      console.log('Skipping prompts and using existing values where available');
    } else {
      // Prompt for inputs using the new @inquirer/prompts functions
      ehrTextUsername = await input({
        message: 'Enter EHR test user username:',
        default: existingEhrConfig.TEXT_USERNAME || undefined,
      });

      ehrTextPassword = await password({
        message: 'Enter EHR test user password:',
      });

      // TODO: add to DOC; we receive an SMS with a confirmation code from ClickSend service. TextUsername and TextPassword used to get the sms code from ClickSend service.
      phoneNumber = await input({
        message: 'Enter Intake test user phone number:',
        default: existingIntakeConfig.PHONE_NUMBER || undefined,
      });

      textUsername = await input({
        message: 'Enter ClickSend user username:',
        default: existingIntakeConfig.TEXT_USERNAME || undefined,
      });

      textPassword = await password({
        message: 'Enter ClickSend user password for getting sms auth code:',
      });
    }

    const ehrConfig: EhrConfig = {
      TEXT_USERNAME: ehrTextUsername,
      TEXT_PASSWORD: ehrTextPassword,
      AUTH0_CLIENT: zambdaEnv.AUTH0_CLIENT,
      AUTH0_SECRET: zambdaEnv.AUTH0_SECRET,
      AUTH0_CLIENT_TESTS: existingEhrConfig.AUTH0_CLIENT_TESTS,
      AUTH0_SECRET_TESTS: existingEhrConfig.AUTH0_SECRET_TESTS,
      LOCATION: locationName,
      LOCATION_ID: locationId,
      WEBSITE_URL: ehrUiEnv.VITE_APP_OYSTEHR_APPLICATION_REDIRECT_URL,
      FHIR_API: zambdaEnv.FHIR_API,
      AUTH0_ENDPOINT: zambdaEnv.AUTH0_ENDPOINT,
      AUTH0_AUDIENCE: zambdaEnv.AUTH0_AUDIENCE,
      PROJECT_API: ehrUiEnv.VITE_APP_PROJECT_API_URL,
      PROJECT_API_ZAMBDA_URL: ehrUiEnv.VITE_APP_PROJECT_API_ZAMBDA_URL,
      CREATE_APPOINTMENT_ZAMBDA_ID: 'create-appointment',
      GET_ANSWER_OPTIONS_ZAMBDA_ID: 'get-answer-options',
      PROJECT_ID: ehrUiEnv.VITE_APP_PROJECT_ID,
      SLUG_ONE: locationSlug,
      ...(isVirtualEnabled && virtualLocationState && { STATE_ONE: virtualLocationState }),
      EHR_APPLICATION_ID: ehrUiEnv.VITE_APP_OYSTEHR_APPLICATION_ID,
      ...(environment === 'local' && { APP_IS_LOCAL: 'true' }),
    };

    const intakeConfig: IntakeConfig = {
      PHONE_NUMBER: phoneNumber,
      TEXT_USERNAME: textUsername,
      TEXT_PASSWORD: textPassword,
      SLUG_ONE: locationSlug,
      ...(isVirtualEnabled && virtualLocationState && { STATE_ONE: virtualLocationState }),
      AUTH0_CLIENT: zambdaEnv.AUTH0_CLIENT,
      AUTH0_SECRET: zambdaEnv.AUTH0_SECRET,
      AUTH0_CLIENT_TESTS: existingIntakeConfig.AUTH0_CLIENT_TESTS,
      AUTH0_SECRET_TESTS: existingIntakeConfig.AUTH0_SECRET_TESTS,
      LOCATION: locationName,
      LOCATION_ID: locationId,
      WEBSITE_URL: zambdaEnv.WEBSITE_URL,
      FHIR_API: zambdaEnv.FHIR_API,
      AUTH0_ENDPOINT: zambdaEnv.AUTH0_ENDPOINT,
      AUTH0_AUDIENCE: zambdaEnv.AUTH0_AUDIENCE,
      PROJECT_API: intakeUiEnv.VITE_APP_PROJECT_API_URL,
    };

    if (Object.values(intakeConfig).some((value) => value === '')) {
      throw new Error('Intake config contains empty values');
    }

    if (Object.values(ehrConfig).some((value) => value === '')) {
      throw new Error('EHR config contains empty values');
    }

    fs.writeFileSync(`apps/ehr/env/tests.${environment}.json`, JSON.stringify(ehrConfig, null, 2));
    fs.writeFileSync(`apps/intake/env/tests.${environment}.json`, JSON.stringify(intakeConfig, null, 2));

    console.log('Env files for tests created successfully');

    if (!ehrConfig.AUTH0_CLIENT_TESTS) {
      console.warn(
        'Missing AUTH0_CLIENT_TESTS env variable that should be set up manually to alter e2e ehr user credentials'
      );
    } else {
      await setTestEhrUserCredentials(ehrConfig);
    }
  } catch (error) {
    console.error('Error: failed to create env files for tests');
    throw error;
  }
}

createTestEnvFiles().catch((error) => {
  console.error(error?.message);
  console.error(error?.stack);
  process.exit(1);
});

const SYNTHETIC_E2E_LOCATION_SLUG = 'e2e-fallback-in-person';
const SYNTHETIC_E2E_LOCATION_NAME = 'E2E Fallback Location';

/**
 * Idempotently ensure a minimal in-person Location exists for e2e when the runtime seed
 * defines none (a tabula-rasa instance). The suites only consume a physical Location's
 * name + address + slug (EHR reads LOCATION_ID; intake self-provisions), so this stands in
 * for a seeded default; its Schedule is added by ensureOwnerResourceSchedulesAndSlots. It
 * carries no service-mode coding, so it's in-person and telemed stays gated off.
 */
async function ensureSyntheticE2eLocation(oystehr: Oystehr): Promise<Location> {
  const existing = (
    await oystehr.fhir.search<Location>({
      resourceType: 'Location',
      params: [{ name: 'identifier', value: `${SLUG_SYSTEM}|${SYNTHETIC_E2E_LOCATION_SLUG}` }],
    })
  ).unbundle();
  if (existing[0]) {
    console.log(`Using existing synthetic e2e Location ${existing[0].id}`);
    return existing[0];
  }
  const created = await oystehr.fhir.create<Location>({
    resourceType: 'Location',
    status: 'active',
    name: SYNTHETIC_E2E_LOCATION_NAME,
    address: {
      use: 'work',
      type: 'physical',
      line: ['1 Test Way'],
      city: 'Testville',
      state: 'NY',
      postalCode: '10001',
    },
    identifier: [{ system: SLUG_SYSTEM, value: SYNTHETIC_E2E_LOCATION_SLUG }],
    extension: [{ url: TIMEZONE_EXTENSION_URL, valueString: 'America/New_York' }],
  });
  console.log(`Created synthetic e2e Location ${created.id} (runtime seed defines no locations)`);
  return created;
}

async function ensureOwnerResourceSchedulesAndSlots(
  owner: Location | Practitioner,
  schedules: Schedule[],
  oystehr: Oystehr
): Promise<void> {
  const ownerSchedules = schedules.filter(
    (schedule) => schedule.actor?.[0]?.reference === `${owner.resourceType}/${owner.id}`
  );

  const schedulePostRequests: BatchInputPostRequest<Schedule>[] = [];
  const ownerUpdateRequests: BatchInputPutRequest<Location | Practitioner | Schedule>[] = [];
  const scheduleUpdateRequests: BatchInputPutRequest<Schedule>[] = [];

  if (ownerSchedules.length === 0) {
    schedulePostRequests.push(createScheduleRequest(owner));
  } else {
    ownerSchedules.forEach((schedule) => {
      const extension = schedule.extension ?? [];
      const existingScheduleExtension = extension.find((ext) => ext.url === SCHEDULE_EXTENSION_URL);
      const existingTimezoneExtension = extension.find((ext) => ext.url === TIMEZONE_EXTENSION_URL);

      if (
        !existingScheduleExtension ||
        existingScheduleExtension.valueString !== FULL_DAY_SCHEDULE ||
        !existingTimezoneExtension
      ) {
        scheduleUpdateRequests.push({
          method: 'PUT',
          url: `/Schedule/${schedule.id}`,
          resource: {
            ...schedule,
            extension: [
              ...extension.filter((ext) => ext.url !== SCHEDULE_EXTENSION_URL && ext.url !== TIMEZONE_EXTENSION_URL),
              { url: SCHEDULE_EXTENSION_URL, valueString: FULL_DAY_SCHEDULE },
              {
                url: TIMEZONE_EXTENSION_URL,
                valueString: existingTimezoneExtension ? existingTimezoneExtension.valueString : 'America/New_York',
              },
            ],
          },
        });
      }
    });
  }

  const extension = owner.extension ?? [];

  const timezoneExtension = extension.find((ext) => ext.url === TIMEZONE_EXTENSION_URL);

  if (!timezoneExtension) {
    ownerUpdateRequests.push({
      method: 'PUT',
      url: `/${owner.resourceType}/${owner.id}`,
      resource: {
        ...owner,
        extension: [
          ...extension.filter((ext) => ext.url !== TIMEZONE_EXTENSION_URL),
          { url: TIMEZONE_EXTENSION_URL, valueString: 'America/New_York' },
        ],
      },
    });
  }

  if (schedulePostRequests.length > 0 || ownerUpdateRequests.length > 0 || scheduleUpdateRequests.length > 0) {
    await oystehr.fhir.transaction<FhirResource>({
      requests: [...schedulePostRequests, ...ownerUpdateRequests, ...scheduleUpdateRequests],
    });
    console.log(
      `Updated/created resources for ensuring schedules for owner resource ${owner.resourceType} ${owner.id}}`
    );
  }
}

function createScheduleRequest(owner: Location | Practitioner | Schedule): BatchInputPostRequest<Schedule> {
  const ownerSchedule: Schedule = {
    resourceType: 'Schedule',
    active: true,
    extension: [
      {
        url: SCHEDULE_EXTENSION_URL,
        valueString: FULL_DAY_SCHEDULE,
      },
      {
        url: TIMEZONE_EXTENSION_URL,
        valueString: 'America/New_York',
      },
    ],
    actor: [
      {
        reference: `${owner.resourceType}/${owner.id}`,
      },
    ],
  };

  const createScheduleRequest: BatchInputPostRequest<Schedule> = {
    method: 'POST',
    url: '/Schedule',
    resource: ownerSchedule,
  };
  return createScheduleRequest;
}
