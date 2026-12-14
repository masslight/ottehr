import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Operation } from 'fast-json-patch';
import { Appointment, Coding, Encounter } from 'fhir/r4b';
import { userMe } from 'utils/lib/auth/user-me.helper';
import { isFollowupEncounter } from 'utils/lib/fhir/encounter';
import {
  createCriticalUpdateTag,
  CriticalUpdateBy,
  getAppointmentLockMetaTagOperations,
  getEncounterLockMetaTagOperations,
  getStaffCriticalUpdateBy,
} from 'utils/lib/fhir/helpers';
import { getPatchBinary } from 'utils/lib/fhir/resourcePatch';
import {
  UnlockAppointmentZambdaInputValidated,
  UnlockAppointmentZambdaOutput,
} from 'utils/lib/types/api/unlock-appointment/unlock-appointment.types';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { getSignatureProvenanceDeleteRequests } from '../../shared/deleteSignatureProvenances';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { validateRequestParameters } from './validateRequestParameters';

const ZAMBDA_NAME = 'unlock-appointment';

let m2mToken: string;

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const validatedParameters = validateRequestParameters(input);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, validatedParameters.secrets);

  const oystehr = createClinicalOystehrClient(m2mToken, validatedParameters.secrets);
  console.log('Created Oystehr client');

  const response = await performEffect(oystehr, validatedParameters);
  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

export const performEffect = async (
  oystehr: Oystehr,
  params: UnlockAppointmentZambdaInputValidated
): Promise<UnlockAppointmentZambdaOutput> => {
  const { appointmentId, encounterId, userToken, secrets } = params;

  // Annotation follow-ups have no own Appointment, so their lock lives on the Encounter.
  if (encounterId) {
    const [userResult, encounterResult, provenanceDeleteRequestsResult] = await Promise.allSettled([
      userMe(userToken, secrets),
      oystehr.fhir.get<Encounter>({
        resourceType: 'Encounter',
        id: encounterId,
      }),
      // Unlocking voids the recorded signature, so drop its Provenances; a re-sign then records a
      // fresh signing time instead of surfacing the stale one on the regenerated visit note.
      getSignatureProvenanceDeleteRequests(oystehr, [encounterId]),
    ]);
    const unlockedByText = getStaffCriticalUpdateBy(settledValueOrThrow(userResult));
    const encounter = settledValueOrThrow(encounterResult);

    if (!encounter) {
      throw new Error(`Encounter with ID ${encounterId} not found`);
    }

    // Generate unlock operation (removes ENCOUNTER_LOCKED tag and replaces /meta/tag array)
    const [unlockOp] = getEncounterLockMetaTagOperations(encounter, false);
    applyCriticalUpdateTag(unlockOp, unlockedByText);

    const patchRequest = getPatchBinary({
      resourceType: 'Encounter',
      resourceId: encounterId,
      patchOperations: [unlockOp],
    });

    await oystehr.fhir.batch({
      requests: [patchRequest, ...settledValueOrThrow(provenanceDeleteRequestsResult)],
    });

    return {
      message: 'Follow-up unlocked successfully.',
    };
  }

  if (!appointmentId) {
    throw new Error('Either appointmentId or encounterId is required');
  }

  const [userResult, appointmentResult, provenanceDeleteRequestsResult] = await Promise.allSettled([
    userMe(userToken, secrets),
    oystehr.fhir.get<Appointment>({
      resourceType: 'Appointment',
      id: appointmentId,
    }),
    // Unlocking voids the recorded signature, so drop its Provenances (on the visit encounter, not any
    // follow-up encounters); a re-sign then records a fresh signing time instead of surfacing the stale
    // one on the regenerated visit note.
    oystehr.fhir
      .search<Encounter>({
        resourceType: 'Encounter',
        params: [{ name: 'appointment', value: `Appointment/${appointmentId}` }],
      })
      .then((bundle) => {
        const visitEncounterIds = bundle
          .unbundle()
          .filter((enc) => enc.id && !isFollowupEncounter(enc))
          .map((enc) => enc.id!);
        return getSignatureProvenanceDeleteRequests(oystehr, visitEncounterIds);
      }),
  ]);
  const unlockedByText = getStaffCriticalUpdateBy(settledValueOrThrow(userResult));
  const appointment = settledValueOrThrow(appointmentResult);

  if (!appointment) {
    throw new Error(`Appointment with ID ${appointmentId} not found`);
  }

  // Generate unlock operation (removes APPOINTMENT_LOCKED tag and replaces /meta/tag array)
  const [unlockOp] = getAppointmentLockMetaTagOperations(appointment, false);
  applyCriticalUpdateTag(unlockOp, unlockedByText);

  // Execute patch with single operation that unlocks and updates critical tag
  const patchRequest = getPatchBinary({
    resourceType: 'Appointment',
    resourceId: appointmentId,
    patchOperations: [unlockOp],
  });

  // Execute the patch
  await oystehr.fhir.batch({
    requests: [patchRequest, ...settledValueOrThrow(provenanceDeleteRequestsResult)],
  });

  return {
    message: 'Appointment unlocked successfully.',
  };
};

// Mutates the unlock operation in place to add/update a critical-update tag recording who unlocked the chart.
// Depending on the resource's existing shape, the unlock op may replace /meta/tag, add /meta/tag, or add /meta.
const applyCriticalUpdateTag = (unlockOp: Operation, updatedByText: CriticalUpdateBy): void => {
  if (!('value' in unlockOp)) {
    throw new Error('Unexpected unlock operation structure');
  }

  const value: any = unlockOp.value;
  let tagsAfterUnlock: Coding[] | undefined;

  if (Array.isArray(value)) {
    tagsAfterUnlock = value as Coding[];
  } else if (value && typeof value === 'object' && Array.isArray(value.tag)) {
    tagsAfterUnlock = value.tag as Coding[];
  } else {
    throw new Error('Unexpected unlock operation structure');
  }

  const criticalUpdateTag = createCriticalUpdateTag(updatedByText);
  const criticalTagIndex = tagsAfterUnlock.findIndex((tag) => tag.system === criticalUpdateTag.system);

  if (criticalTagIndex >= 0) {
    tagsAfterUnlock[criticalTagIndex] = criticalUpdateTag;
  } else {
    tagsAfterUnlock.push(criticalUpdateTag);
  }
};
