import { BatchInputGetRequest } from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Operation } from 'fast-json-patch';
import { Appointment, Coding, Encounter, Location } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getRelatedPersonsForPatient } from 'utils/lib/auth/user-auth.helper';
import { cancelAppointmentResource, getAppointmentResourceById } from 'utils/lib/fhir/appointments';
import { FHIR_ZAPEHR_URL } from 'utils/lib/fhir/constants';
import { getLocationIdFromAppointment } from 'utils/lib/fhir/helpers';
import { getLocationResource } from 'utils/lib/fhir/location';
import { getPatientContactEmail } from 'utils/lib/fhir/patient';
import { getPatchBinary } from 'utils/lib/fhir/resourcePatch';
import { createOystehrClient } from 'utils/lib/helpers/helpers';
import { TelemedCancelationTemplateData } from 'utils/lib/ottehr-config/sendgrid';
import { getSecret, Secrets, SecretsKeys } from 'utils/lib/secrets';
import {
  CancelTelemedAppointmentZambdaInput,
  CancelTelemedAppointmentZambdaOutput,
} from 'utils/lib/types/api/cancel-telemed-appointment.types';
import { APPOINTMENT_NOT_FOUND_ERROR } from 'utils/lib/types/errors';
import { LOCATION_SUPPORT_PHONE_EXTENSION_URL } from 'utils/lib/utils/support-dialog';
import { checkOrCreateM2MClientToken } from '../../../shared/auth';
import { getEmailClient, sendSmsToRelatedPersons } from '../../../shared/communication';
import { getVideoEncounterForAppointment } from '../../../shared/encounters';
import { reportMissingUserRelatedPerson } from '../../../shared/invariants';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { AuditableZambdaEndpoints, createAuditEvent } from '../../../shared/userAuditLog';
import { validateBundleAndExtractAppointment } from '../../../shared/validateBundleAndExtractAppointment';
import { validateRequestParameters } from './validateRequestParameters';

const ZAMBDA_NAME = 'telemed-cancel-appointment';
export interface CancelTelemedAppointmentInputValidated extends CancelTelemedAppointmentZambdaInput {
  secrets: Secrets | null;
}

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let oystehrToken: string;

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const validatedParameters = validateRequestParameters(input);

  oystehrToken = await checkOrCreateM2MClientToken(oystehrToken, validatedParameters.secrets);

  const response = await performEffect({ input, params: validatedParameters });

  return response;
});

interface PerformEffectInput {
  input: ZambdaInput;
  params: CancelTelemedAppointmentInputValidated;
}

async function performEffect(props: PerformEffectInput): Promise<APIGatewayProxyResult> {
  const { input } = props;
  const { secrets, appointmentID, cancellationReason, cancellationReasonAdditional } = props.params;

  const fhirAPI = getSecret(SecretsKeys.FHIR_API, secrets);
  const projectAPI = getSecret(SecretsKeys.PROJECT_API, secrets);
  const oystehr = createOystehrClient(oystehrToken, fhirAPI, projectAPI);

  console.group('gettingEmailProps');

  const appointmentPatchOperations: Operation[] = [
    {
      op: 'replace',
      path: '/status',
      value: 'cancelled',
    },
  ];

  console.log(`getting encounter details for appointment with id ${appointmentID}`);
  const [encounter, existedAppointment] = await Promise.all([
    getVideoEncounterForAppointment(appointmentID, oystehr),
    getAppointmentResourceById(appointmentID, oystehr),
  ]);
  if (!existedAppointment) {
    throw APPOINTMENT_NOT_FOUND_ERROR;
  }
  console.log(`successfully retrieved encounter details for id ${encounter?.id}`);
  const now = DateTime.now().setZone('UTC').toISO() || '';
  const encounterPatchOperations: Operation[] = [];
  if (encounter && encounter.status !== 'cancelled') {
    encounterPatchOperations.push(
      {
        op: 'replace',
        path: '/status',
        value: 'cancelled',
      },
      {
        op: 'add',
        path: `/statusHistory/-`,
        value: {
          status: 'cancelled',
          period: {
            start: now,
          },
        },
      }
    );

    if (encounter.statusHistory && encounter.statusHistory.length > 0) {
      const previousStatusHistoryRecordIndex = encounter.statusHistory.findIndex(
        (historyRecord) => historyRecord.status === encounter.status
      );

      if (
        previousStatusHistoryRecordIndex !== -1 &&
        !encounter.statusHistory[previousStatusHistoryRecordIndex].period.end
      ) {
        encounterPatchOperations.push({
          op: 'add',
          path: `/statusHistory/${previousStatusHistoryRecordIndex}/period/end`,
          value: now,
        });
      }
    }
  }

  const appointmentPatchRequest = getPatchBinary({
    resourceType: 'Appointment',
    resourceId: appointmentID,
    patchOperations: appointmentPatchOperations,
  });
  const encounterPatchRequest = getPatchBinary({
    resourceType: 'Encounter',
    resourceId: encounter?.id || 'Unknown',
    patchOperations: encounterPatchOperations,
  });
  const getAppointmentRequest: BatchInputGetRequest = {
    url: `/Appointment?_id=${appointmentID}&_include=Appointment:patient&_include=Appointment:location`,
    method: 'GET',
  };
  console.log('making transaction request for getAppointmentRequest, appointmentPatchRequest, encounterPatchRequest');
  const requests = [getAppointmentRequest, appointmentPatchRequest];
  if (encounterPatchOperations.length > 0) {
    requests.push(encounterPatchRequest);
  }
  const transactionBundle = await oystehr.fhir.transaction<Appointment | Encounter>({ requests: requests });
  console.log('getting appointment from transaction bundle');
  const { appointment, patient } = validateBundleAndExtractAppointment(transactionBundle);

  console.groupEnd();
  console.debug('gettingEmailProps success');

  console.log(`canceling appointment with id ${appointmentID}`);

  // todo reassess codes and reasons, just using custom codes atm
  const fhirCancellationReason: Coding = {
    system: `${FHIR_ZAPEHR_URL}/CodeSystem/appointment-cancellation-reason`,
    code: cancellationReason,
    display: cancellationReason,
  };

  if (cancellationReasonAdditional) {
    fhirCancellationReason.extension = [
      {
        url: `${FHIR_ZAPEHR_URL}/StructureDefinition/cancellation-reason-additional-info`,
        valueString: cancellationReasonAdditional,
      },
    ];
  }

  const locationId = getLocationIdFromAppointment(appointment);
  const [cancelResult, locationResult, relatedPersonsResult] = await Promise.allSettled([
    cancelAppointmentResource(appointment, [fhirCancellationReason], oystehr),
    locationId ? getLocationResource(locationId, oystehr) : Promise.resolve(undefined),
    getRelatedPersonsForPatient(patient.id || '', oystehr),
  ]);
  if (cancelResult.status === 'rejected') throw cancelResult.reason;

  const response: CancelTelemedAppointmentZambdaOutput = {};

  if (locationResult.status === 'rejected') throw locationResult.reason;
  const location: Location | undefined = locationResult.value;
  const locationName = location?.name;

  const notificationResults = await Promise.allSettled([
    (async () => {
      console.group('sendCancellationEmail');
      try {
        const email = getPatientContactEmail(patient);
        if (email) {
          const emailClient = getEmailClient(secrets, oystehr);
          const WEBSITE_URL = getSecret(SecretsKeys.WEBSITE_URL, secrets);

          const templateData: TelemedCancelationTemplateData = {
            'book-again-url': `${WEBSITE_URL}/welcome`,
            location: locationName!,
          };
          await emailClient.sendVirtualCancelationEmail(email, templateData);
        } else {
          throw Error('no email found');
        }
      } catch (error: any) {
        console.error('error sending cancellation email', error);
        captureException(error);
      }
      console.groupEnd();
    })(),
    (async () => {
      console.log('Send cancel message request');

      if (relatedPersonsResult.status === 'rejected') throw relatedPersonsResult.reason;
      const relatedPersons = relatedPersonsResult.value;
      if (!relatedPersons.length) {
        console.log(`No user-relatedperson found for patient ${patient.id}; not sending cancellation text`);
        reportMissingUserRelatedPerson('telemed-cancel-appointment', patient.id);
      } else {
        const supportPhone = location?.extension?.find((e) => e.url === LOCATION_SUPPORT_PHONE_EXTENSION_URL)
          ?.valueString;
        if (!supportPhone) {
          console.warn(
            `No support phone number configured for location "${locationName}" — omitting from cancellation SMS`
          );
        }
        const message = supportPhone ? `Sorry to see you go. Questions? Call ${supportPhone}` : 'Sorry to see you go.';
        await sendSmsToRelatedPersons({
          relatedPersons,
          message,
          oystehr,
          env: getSecret(SecretsKeys.ENVIRONMENT, secrets),
          failStrategy: 'never-throw',
        });
      }
    })(),
  ]);
  const notificationFailure = notificationResults.find(
    (result): result is PromiseRejectedResult => result.status === 'rejected'
  );
  if (notificationFailure) throw notificationFailure.reason;

  await createAuditEvent(AuditableZambdaEndpoints.appointmentCancel, oystehr, input, patient.id || '', secrets);

  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
}
