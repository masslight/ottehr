import { BatchInputDeleteRequest, BatchInputGetRequest } from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Operation } from 'fast-json-patch';
import { Appointment, Coding, Encounter, HealthcareService, Location, Patient, Practitioner, Schedule } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getRelatedPersonsForPatient } from 'utils/lib/auth/user-auth.helper';
import { getAppointmentResourceById } from 'utils/lib/fhir/appointments';
import { FHIR_ZAPEHR_URL } from 'utils/lib/fhir/constants';
import {
  CriticalUpdateBy,
  getAddressStringForScheduleResource,
  getAppointmentMetaTagOpForStatusUpdate,
  getStaffCriticalUpdateBy,
  isPostTelemedAppointment,
} from 'utils/lib/fhir/helpers';
import { isTelemedAppointment } from 'utils/lib/fhir/moduleIdentification';
import { getPatientContactEmail, getPatientFirstName } from 'utils/lib/fhir/patient';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { getPatchBinary } from 'utils/lib/fhir/resourcePatch';
import { formatPhoneNumberDisplay, getNameFromScheduleResource } from 'utils/lib/helpers/helpers';
import { getSecret, Secrets, SecretsKeys } from 'utils/lib/secrets';
import {
  CancelAppointmentZambdaInput,
  CancelAppointmentZambdaOutput,
} from 'utils/lib/types/api/cancel-appointment.types';
import { ScheduleOwnerFhirResource } from 'utils/lib/types/api/schedules';
import { ServiceMode } from 'utils/lib/types/common';
import {
  APPOINTMENT_NOT_FOUND_ERROR,
  CANT_CANCEL_CHECKED_IN_APT_ERROR,
  NOT_AUTHORIZED,
  POST_TELEMED_APPOINTMENT_CANT_BE_CANCELED_ERROR,
} from 'utils/lib/types/errors';
import { DATETIME_FULL_NO_YEAR } from 'utils/lib/validation/constants';
import { checkIsEHRUser, getCaller } from '../../../shared/auth';
import { sendSmsToRelatedPersons } from '../../../shared/communication';
import { getEmailClient } from '../../../shared/communication';
import { getMainEncounterDetails } from '../../../shared/encounters';
import { getAuth0Token } from '../../../shared/getAuth0Token';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { reportMissingUserRelatedPerson } from '../../../shared/invariants';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { AuditableZambdaEndpoints, createAuditEvent } from '../../../shared/userAuditLog';
import { validateBundleAndExtractAppointment } from '../../../shared/validateBundleAndExtractAppointment';
import {
  validateCancellationReasonForAppointmentContext,
  validateRequestParameters,
} from './validateRequestParameters';

export interface CancelAppointmentZambdaInputValidated extends CancelAppointmentZambdaInput {
  secrets: Secrets | null;
}
interface CancellationDetails {
  startTime: DateTime;
  email: string | undefined;
  patient: Patient;
  visitType: string;
}

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let oystehrToken: string;

export const index = wrapHandler('cancel-appointment', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  console.group('validateRequestParameters');
  console.log('getting user');

  const token = input.headers.Authorization?.replace('Bearer ', '');
  const { user, m2m } = await getCaller(token, input.secrets);

  if (m2m && !(await m2m.isValid())) {
    throw NOT_AUTHORIZED;
  }

  const isEHRUser = user && checkIsEHRUser(user);
  const validatedParameters = validateRequestParameters(input);
  const {
    appointmentID,
    language: languageInput,
    cancellationReason,
    cancellationReasonAdditional,
    silent,
    secrets,
  } = validatedParameters;
  const language = languageInput || 'en';
  console.groupEnd();
  console.debug('validateRequestParameters success');

  // Get email props
  console.group('gettingEmailProps');

  if (!oystehrToken) {
    console.log('getting token');
    oystehrToken = await getAuth0Token(secrets);
  } else {
    console.log('already have token');
  }

  const oystehr = createClinicalOystehrClient(oystehrToken, secrets);

  const appointment: Appointment | undefined = await getAppointmentResourceById(appointmentID, oystehr);
  if (!appointment) {
    throw APPOINTMENT_NOT_FOUND_ERROR;
  }

  if ((user && !isEHRUser) || !user) {
    if (isPostTelemedAppointment(appointment)) {
      throw POST_TELEMED_APPOINTMENT_CANT_BE_CANCELED_ERROR;
    }

    console.log(`checking appointment with id ${appointmentID} is not checked in`);
    if (appointment.status !== 'booked') {
      if (isTelemedAppointment(appointment)) {
        // https://github.com/masslight/ottehr/issues/2431
        // todo: remove this once prebooked virtual appointments begin in 'booked' status
        console.log(`appointment is virtual, allowing cancellation`);
      } else {
        throw CANT_CANCEL_CHECKED_IN_APT_ERROR;
      }
    }
  } else if (user && isEHRUser) {
    console.log('cancelled by EHR user');
  }

  // make sure cancellation reason is valid for appointment context
  const serviceMode = isTelemedAppointment(appointment) ? ServiceMode.virtual : ServiceMode['in-person'];
  const requesterType = isEHRUser ? 'provider' : 'patient';
  validateCancellationReasonForAppointmentContext({
    cancellationReason,
    requesterType,
    serviceMode,
  });

  // stamp critical update tag so this event can be surfaced in activity logs
  const formattedUserNumber = formatPhoneNumberDisplay(user?.name?.replace('+1', ''));
  const cancelledBy: string | CriticalUpdateBy = m2m
    ? `M2M Client ${m2m.id}`
    : user && isEHRUser
    ? getStaffCriticalUpdateBy(user)
    : `Patient${formattedUserNumber ? ` ${formattedUserNumber}` : ''}`;

  const fhirCancellationReason: Coding = {
    // todo reassess codes and reasons, just using custom codes atm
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
  const appointmentPatchOperations: Operation[] = [
    ...getAppointmentMetaTagOpForStatusUpdate(appointment, 'cancelled', { updatedByOverride: cancelledBy }),
    {
      op: 'replace',
      path: '/status',
      value: 'cancelled',
    },
    {
      op: 'add',
      path: '/cancelationReason',
      value: {
        coding: [fhirCancellationReason],
      },
    },
  ];

  console.log(`getting encounter details for appointment with id ${appointmentID}`);

  // Use the main visit encounter (follow-up encounters have no statusHistory) to cancel the visit and close its status history.
  const { encounter, curStatusHistoryIdx, canceledHistoryIdx } = await getMainEncounterDetails(appointmentID, oystehr);

  console.log(`successfully retrieved encounter details for id ${encounter.id}`);

  const now = DateTime.now().setZone('UTC').toISO() || '';

  const encounterPatchOperations: Operation[] = [
    {
      op: 'replace',
      path: '/status',
      value: 'cancelled',
    },
  ];

  if (curStatusHistoryIdx >= 0) {
    encounterPatchOperations.push({
      op: 'add',
      path: `/statusHistory/${curStatusHistoryIdx}/period/end`,
      value: now,
    });
  }

  if (canceledHistoryIdx === -1) {
    encounterPatchOperations.push({
      op: 'add',
      path: `/statusHistory/-`,
      value: {
        status: 'cancelled',
        period: {
          start: now,
        },
      },
    });
  }

  const appointmentPatchRequest = getPatchBinary({
    resourceType: 'Appointment',
    resourceId: appointmentID,
    patchOperations: appointmentPatchOperations,
  });

  const encounterPatchRequest = getPatchBinary({
    resourceType: 'Encounter',
    resourceId: encounter.id || 'Unknown',
    patchOperations: encounterPatchOperations,
  });

  const slotId = getIdFromReference(appointment.slot?.[0]?.reference);
  const deleteSlotRequests: BatchInputDeleteRequest[] = [];

  if (slotId) {
    deleteSlotRequests.push({
      url: `/Slot/${slotId}`,
      method: 'DELETE',
    });
  }

  const getAppointmentRequest: BatchInputGetRequest = {
    url: `/Appointment?_id=${appointmentID}&_include=Appointment:patient&_include=Appointment:actor`,
    method: 'GET',
  };

  console.log('making transaction request for getAppointmentRequest, appointmentPatchRequest, encounterPatchRequest');

  const transactionBundle = await oystehr.fhir.transaction<
    Appointment | Encounter | Schedule | ScheduleOwnerFhirResource
  >({
    requests: [getAppointmentRequest, appointmentPatchRequest, encounterPatchRequest, ...deleteSlotRequests],
  });

  console.log('getting appointment from transaction bundle');

  const {
    appointment: appointmentUpdated,
    scheduleResource,
    patient,
  } = validateBundleAndExtractAppointment(transactionBundle);

  const { startTime, email } = await getCancellationDetails(appointmentUpdated, patient, scheduleResource);

  console.groupEnd();
  console.debug('gettingEmailProps success');
  console.log('building location information');
  //const locationInformation: AvailableLocationInformation = getLocationInformation(oystehr, scheduleResource);

  const sendCancellationEmail = async (): Promise<void> => {
    if (email) {
      console.group('sendCancellationEmail');
      try {
        const emailClient = getEmailClient(secrets, oystehr);
        const WEBSITE_URL = getSecret(SecretsKeys.WEBSITE_URL, secrets);
        const readableTime = startTime.toFormat(DATETIME_FULL_NO_YEAR);

        const address = getAddressStringForScheduleResource(scheduleResource);
        if (!address) {
          throw new Error('Address is required to send reminder email');
        }
        const location = getNameFromScheduleResource(scheduleResource);
        if (!location) {
          throw new Error('Location is required to send reminder email');
        }

        const templateData = {
          time: readableTime,
          location,
          address,
          'address-url': `https://www.google.com/maps/search/?api=1&query=${encodeURI(address || '')}`,
          'book-again-url': `${WEBSITE_URL}/home`,
        };
        await emailClient.sendInPersonCancelationEmail(email, templateData);
      } catch (error: any) {
        captureException(error);
        console.error('error sending cancellation email', error);
      }
      console.groupEnd();
    } else {
      console.log('No email found. Skipping sending email.');
    }
  };

  const sendCancellationText = async (): Promise<void> => {
    console.group('Send cancel message request');
    const WEBSITE_URL = getSecret(SecretsKeys.WEBSITE_URL, secrets);

    // todo should this url be formatted according the type of appointment being cancelled?
    const url = `${WEBSITE_URL}/home`;

    const message = `Your visit for ${getPatientFirstName(patient)} has been canceled. Tap ${url} to book a new visit.`;
    // cSpell:disable-next Spanish
    const messageSpanish = `Su consulta para ${getPatientFirstName(
      patient
      // cSpell:disable-next Spanish
    )} ha sido cancelada. Toque ${url} para reservar una nueva consulta.`;

    let selectedMessage;
    switch (language.split('-')[0]) {
      case 'es':
        selectedMessage = messageSpanish;
        break;
      case 'en':
      default:
        selectedMessage = message;
        break;
    }

    const relatedPersons = await getRelatedPersonsForPatient(patient.id || '', oystehr);
    if (!relatedPersons.length) {
      console.log(`No user-relatedperson found for patient ${patient.id}; not sending cancellation text`);
      reportMissingUserRelatedPerson('prebook-cancel-appointment', patient.id);
    } else {
      console.log(`sending text message to ${relatedPersons.length} recipient(s)`);
      await sendSmsToRelatedPersons({
        relatedPersons,
        message: selectedMessage,
        oystehr,
        env: getSecret(SecretsKeys.ENVIRONMENT, secrets),
        failStrategy: 'never-throw',
      });
    }
    console.groupEnd();
  };

  if (silent) {
    console.log('Cancelling silently. Skipping email and text.');
  }

  const notifications: Promise<void>[] = silent ? [] : [sendCancellationEmail(), sendCancellationText()];
  const notificationResults = await Promise.allSettled(notifications);
  const notificationFailure = notificationResults.find(
    (result): result is PromiseRejectedResult => result.status === 'rejected'
  );
  if (notificationFailure) throw notificationFailure.reason;

  await createAuditEvent(AuditableZambdaEndpoints.appointmentCancel, oystehr, input, patient.id || '', secrets);

  const response: CancelAppointmentZambdaOutput = {};

  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

const getCancellationDetails = async (
  appointment: Appointment,
  patient: Patient,
  scheduleResource: Location | HealthcareService | Practitioner
): Promise<CancellationDetails> => {
  try {
    if (!appointment.start) {
      throw new Error(`These fields are required for the cancelation email: appointment.start`);
    }
    const email = getPatientContactEmail(patient);
    const timezone = scheduleResource.extension?.find(
      (extensionTemp) => extensionTemp.url === 'http://hl7.org/fhir/StructureDefinition/timezone'
    )?.valueString;
    const visitType = appointment.appointmentType?.text ?? 'Unknown';

    return {
      startTime: DateTime.fromISO(appointment.start).setZone(timezone),
      email,
      patient,
      visitType,
    };
  } catch (error: any) {
    throw new Error(`error getting cancellation email details: ${error}, ${JSON.stringify(error)}`);
  }
};
