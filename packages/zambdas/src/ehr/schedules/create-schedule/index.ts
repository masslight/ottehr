import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Extension, HealthcareService, Location, Schedule } from 'fhir/r4b';
import {
  SCHEDULE_AT_LOCATION_EXTENSION_URL,
  SCHEDULE_DISPLAY_NAME_EXTENSION_URL,
  SCHEDULE_EXTENSION_URL,
  TIMEZONE_EXTENSION_URL,
} from 'utils/lib/fhir/constants';
import { Secrets } from 'utils/lib/secrets';
import { CreateScheduleParams } from 'utils/lib/types/api/schedules';
import { ADMIN_TIER_ROLES } from 'utils/lib/types/api/user.types';
import {
  APIErrorCode,
  FHIR_RESOURCE_NOT_FOUND,
  INVALID_INPUT_ERROR,
  INVALID_RESOURCE_ID_ERROR,
  MISSING_REQUEST_BODY,
  MISSING_REQUIRED_PARAMETERS,
} from 'utils/lib/types/errors';
import { ScheduleExtension } from 'utils/lib/utils/scheduleUtils';
import { isValidUUID } from 'utils/lib/validation/helper';
import { callerHasRole, checkOrCreateM2MClientToken } from '../../../shared/auth';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { validateUpdateScheduleParameters } from '../shared';

let m2mToken: string;

const ZAMBDA_NAME = 'create-schedule';

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  console.group('validateRequestParameters');
  const validatedParameters = validateRequestParameters(input);
  console.groupEnd();
  const { secrets } = validatedParameters;
  if (!(await callerHasRole(input.headers?.Authorization, secrets, ADMIN_TIER_ROLES))) {
    throw { code: APIErrorCode.NOT_AUTHORIZED, message: 'You are not permitted to create schedules.' };
  }
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);
  const effectInput = await complexValidation(validatedParameters, oystehr);

  const updatedSchedule = await performEffect(effectInput, oystehr);

  return {
    statusCode: 200,
    body: JSON.stringify(updatedSchedule),
  };
});

const performEffect = async (input: EffectInput, oystehr: Oystehr): Promise<Schedule> => {
  const { schedule, addLocationToGroup } = input;

  const created = await oystehr.fhir.create<Schedule>(schedule);
  if (addLocationToGroup) {
    // The Schedule page shows a group's own schedule at the group's locations, so the office joins them.
    const { group, locationId } = addLocationToGroup;
    await oystehr.fhir.patch<HealthcareService>({
      resourceType: 'HealthcareService',
      id: group.id!,
      operations: [
        {
          op: group.location ? 'replace' : 'add',
          path: '/location',
          value: [...(group.location ?? []), { reference: `Location/${locationId}` }],
        },
      ],
    });
  }
  return created;
};

interface BasicInput extends CreateScheduleParams {
  secrets: Secrets | null;
}

const validateRequestParameters = (input: ZambdaInput): BasicInput => {
  if (!input.body) {
    throw MISSING_REQUEST_BODY;
  }

  const { ownerId, ownerType, displayName, locationId } = JSON.parse(input.body);

  if (!ownerId) {
    throw MISSING_REQUIRED_PARAMETERS(['ownerId']);
  }
  if (!ownerType) {
    throw MISSING_REQUIRED_PARAMETERS(['ownerType']);
  }
  if (typeof ownerId !== 'string' || !isValidUUID(ownerId)) {
    throw INVALID_RESOURCE_ID_ERROR('ownerId');
  }
  if (typeof ownerType !== 'string' || !['Location', 'HealthcareService'].includes(ownerType)) {
    throw INVALID_INPUT_ERROR('"ownerType" must be a string and one of: "Location", "HealthcareService"');
  }
  // A group's own schedule may carry a name and the office it is at.
  if (displayName !== undefined && (typeof displayName !== 'string' || displayName.trim().length > 120)) {
    throw INVALID_INPUT_ERROR('"displayName" must be a string of at most 120 characters');
  }
  if (locationId !== undefined && (typeof locationId !== 'string' || !isValidUUID(locationId))) {
    throw INVALID_RESOURCE_ID_ERROR('locationId');
  }
  if ((displayName !== undefined || locationId !== undefined) && ownerType !== 'HealthcareService') {
    throw INVALID_INPUT_ERROR('"displayName" and "locationId" apply to a group\'s own schedule only');
  }
  const { secrets, scheduleId, timezone, schedule, scheduleOverrides, closures } =
    validateUpdateScheduleParameters(input);

  if (!schedule) {
    throw MISSING_REQUIRED_PARAMETERS(['schedule']);
  }

  return {
    secrets,
    scheduleId,
    timezone,
    schedule,
    scheduleOverrides,
    closures,
    ownerId,
    ownerType: ownerType as 'Location' | 'HealthcareService',
    displayName: displayName?.trim() || undefined,
    locationId,
  };
};

interface EffectInput {
  schedule: Schedule;
  /** A group's own schedule at an office the group doesn't list yet. */
  addLocationToGroup?: { group: HealthcareService; locationId: string };
}

const complexValidation = async (input: BasicInput, oystehr: Oystehr): Promise<EffectInput> => {
  const { schedule: scheduleInput, closures, active, timezone, scheduleOverrides, ownerId, ownerType } = input;
  const { displayName, locationId } = input;

  const owner: Location | HealthcareService =
    ownerType === 'HealthcareService'
      ? await oystehr.fhir.get<HealthcareService>({ resourceType: 'HealthcareService', id: ownerId })
      : await oystehr.fhir.get<Location>({ resourceType: 'Location', id: ownerId });

  if (!owner) {
    throw FHIR_RESOURCE_NOT_FOUND(ownerType);
  }
  let addLocationToGroup: EffectInput['addLocationToGroup'];
  if (locationId && owner.resourceType === 'HealthcareService') {
    const location = await oystehr.fhir.get<Location>({ resourceType: 'Location', id: locationId });
    if (!location) {
      throw FHIR_RESOURCE_NOT_FOUND('Location');
    }
    if (!(owner.location ?? []).some((l) => l.reference === `Location/${locationId}`)) {
      addLocationToGroup = { group: owner, locationId };
    }
  }

  const scheduleExtension: ScheduleExtension = {
    schedule: scheduleInput,
    closures: closures ?? [],
    scheduleOverrides: scheduleOverrides ?? {},
  };
  const extension: Extension[] = [];
  // console.log('scheduleExtension', JSON.stringify(scheduleExtension, null, 2));
  const scheduleJson = JSON.stringify(scheduleExtension);
  extension.push({
    url: SCHEDULE_EXTENSION_URL,
    valueString: scheduleJson,
  });
  if (timezone) {
    extension.push({
      url: TIMEZONE_EXTENSION_URL,
      valueString: timezone,
    });
  }
  if (displayName) {
    extension.push({ url: SCHEDULE_DISPLAY_NAME_EXTENSION_URL, valueString: displayName });
  }
  if (locationId) {
    // A group can have a schedule at each of its offices; this one is at the office picked for it.
    extension.push({
      url: SCHEDULE_AT_LOCATION_EXTENSION_URL,
      valueReference: { reference: `Location/${locationId}` },
    });
  }
  const schedule: Schedule = {
    resourceType: 'Schedule',
    active: active ?? true,
    extension,
    actor: [
      {
        reference: `${ownerType}/${ownerId}`,
      },
    ],
  };

  console.log('schedule to write:', JSON.stringify(schedule, null, 2));
  return {
    schedule,
    addLocationToGroup,
  };
};
