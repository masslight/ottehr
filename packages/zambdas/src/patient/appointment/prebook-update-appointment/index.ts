import { captureException } from '@sentry/node-core/light';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Appointment, HealthcareService, Location, Patient, Practitioner, Schedule, Slot } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { BookableScheduleData } from 'utils/lib/fhir/constants';
import { getTaskResource, isPostTelemedAppointment } from 'utils/lib/fhir/helpers';
import { isTelemedAppointment } from 'utils/lib/fhir/moduleIdentification';
import { getFullestAvailableName } from 'utils/lib/fhir/patient';
import { checkValidBookingTime } from 'utils/lib/helpers/helpers';
import { Secrets } from 'utils/lib/secrets';
import { UpdateAppointmentParameters } from 'utils/lib/types/api/appointment.types';
import { ScheduleType, TaskIndicator } from 'utils/lib/types/common';
import {
  APPOINTMENT_CANT_BE_IN_PAST_ERROR,
  CANT_UPDATE_CANCELED_APT_ERROR,
  CANT_UPDATE_CHECKED_IN_APT_ERROR,
  PAST_APPOINTMENT_CANT_BE_MODIFIED_ERROR,
  POST_TELEMED_APPOINTMENT_CANT_BE_MODIFIED_ERROR,
  SCHEDULE_NOT_FOUND_ERROR,
} from 'utils/lib/types/errors';
import { settledValueOrThrow, throwIfAnyRejected } from 'utils/lib/utils/concurrency';
import { getAvailableSlotsForSchedules, normalizeSlotToUTC } from 'utils/lib/utils/scheduleUtils';
import { updateAppointmentTime } from '../../../shared/fhir';
import { getAuth0Token } from '../../../shared/getAuth0Token';
import { createClinicalOystehrClient, getParticipantFromAppointment } from '../../../shared/helpers';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { AuditableZambdaEndpoints, createAuditEvent } from '../../../shared/userAuditLog';
import { rescheduleSlotOptions } from '../helpers';
import { validateRequestParameters } from './validateRequestParameters';

export interface UpdateAppointmentInput extends UpdateAppointmentParameters {
  secrets: Secrets | null;
}

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let oystehrToken: string;
export const index = wrapHandler('update-appointment', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  console.group('validateRequestParameters');
  // Step 1: Validate input
  const validatedParameters = validateRequestParameters(input);
  const { appointmentID, slot: inputSlot, secrets } = validatedParameters;
  console.groupEnd();
  console.debug('validateRequestParameters success');

  if (!oystehrToken) {
    console.log('getting token');
    oystehrToken = await getAuth0Token(secrets);
  } else {
    console.log('already have token');
  }

  const oystehr = createClinicalOystehrClient(oystehrToken, secrets);

  const requestedSlot = normalizeSlotToUTC(inputSlot);

  const startTime = requestedSlot.start;
  if (!checkValidBookingTime(startTime)) {
    throw APPOINTMENT_CANT_BE_IN_PAST_ERROR;
  }
  console.log('getting appointment and related schedule resource');

  const allResources = (
    await oystehr.fhir.search<Appointment | Location | HealthcareService | Practitioner | Slot | Schedule>({
      resourceType: 'Appointment',
      params: [
        {
          name: '_id',
          value: appointmentID,
        },
        {
          name: '_include',
          value: 'Appointment:actor',
        },
        {
          name: '_include',
          value: 'Appointment:slot',
        },
        {
          name: '_include:iterate',
          value: 'Slot:schedule',
        },
      ],
    })
  ).unbundle();
  console.log(`successfully retrieved ${allResources.length} appointment resources`);

  const fhirAppointment = allResources.find((resource) => resource.resourceType === 'Appointment') as Appointment;

  if (isPostTelemedAppointment(fhirAppointment)) {
    throw POST_TELEMED_APPOINTMENT_CANT_BE_MODIFIED_ERROR;
  }

  console.log(`checking appointment with id ${appointmentID} is not checked in`);
  // https://github.com/masslight/ottehr/issues/2431
  // todo: remove the second condition once virtual prebook appointments begin in 'booked' status
  if (fhirAppointment.status === 'arrived' && !isTelemedAppointment(fhirAppointment)) {
    throw CANT_UPDATE_CHECKED_IN_APT_ERROR;
  } else if (fhirAppointment.status === 'cancelled') {
    throw CANT_UPDATE_CANCELED_APT_ERROR;
  }
  console.log(`checking appointment with id ${appointmentID} is not in the past`);
  const appointmentDateTime = DateTime.fromISO(fhirAppointment?.start ?? '');
  const formattedDate = appointmentDateTime.toISO();
  if (!checkValidBookingTime(formattedDate ?? '')) {
    throw PAST_APPOINTMENT_CANT_BE_MODIFIED_ERROR;
  }

  const fhirLocation = allResources.find((resource) => resource.resourceType === 'Location');
  const fhirHS = allResources.find((resource) => resource.resourceType === 'HealthcareService');
  const fhirPractitioner = allResources.find((resource) => resource.resourceType === 'Practitioner');
  const fhirSchedule = allResources.find((resource) => resource.resourceType === 'Schedule') as Schedule | undefined;

  let scheduleOwner: Location | HealthcareService | Practitioner | undefined;
  if (fhirLocation) {
    scheduleOwner = fhirLocation as Location;
  } else if (fhirHS) {
    scheduleOwner = fhirHS as HealthcareService;
  } else if (fhirPractitioner) {
    scheduleOwner = fhirPractitioner as Practitioner;
  }

  if (!scheduleOwner || !fhirSchedule) {
    console.log('scheduleResource is missing');
    throw SCHEDULE_NOT_FOUND_ERROR;
  }
  let scheduleType: ScheduleType;
  if (scheduleOwner.resourceType === 'Location') {
    scheduleType = ScheduleType.location;
  } else if (scheduleOwner.resourceType === 'Practitioner') {
    scheduleType = ScheduleType.provider;
  } else {
    scheduleType = ScheduleType.group;
  }

  const scheduleData: BookableScheduleData = {
    scheduleList: [
      {
        schedule: fhirSchedule,
        owner: scheduleOwner,
      },
    ],
    metadata: {
      type: scheduleType,
    },
  };

  const ownSlot = allResources.find(
    (r): r is Slot => r.resourceType === 'Slot' && `Slot/${r.id}` === fhirAppointment.slot?.[0]?.reference
  );
  if (!ownSlot) {
    throw SCHEDULE_NOT_FOUND_ERROR;
  }

  // The new Slot comes from the visit's own Slot; only the start comes from the client.
  // The moved visit keeps its own length, whatever end the client sent.
  const slotOptions = await rescheduleSlotOptions(fhirAppointment, oystehr);
  const slot: Slot = {
    resourceType: 'Slot',
    status: 'busy',
    schedule: ownSlot.schedule,
    serviceCategory: ownSlot.serviceCategory,
    extension: ownSlot.extension,
    start: startTime,
    end: slotOptions.slotLengthMinutes
      ? DateTime.fromISO(startTime).plus({ minutes: slotOptions.slotLengthMinutes }).setZone('UTC').toISO()!
      : requestedSlot.end,
  };
  const endTime = slot.end;

  const { availableSlots } = await getAvailableSlotsForSchedules(
    {
      now: DateTime.now(),
      scheduleList: scheduleData.scheduleList,
      ...slotOptions,
    },
    oystehr
  );

  // todo: make reschedule behave more like create appointment in terms of available slots
  // Only the visit's own Slot at its own time skips the check (the reschedule list re-adds it).
  const keepsOwnSlot =
    requestedSlot.id === ownSlot.id &&
    !!ownSlot.start &&
    +DateTime.fromISO(ownSlot.start) === +DateTime.fromISO(startTime);
  if (keepsOwnSlot || availableSlots.map((si) => normalizeSlotToUTC(si.slot).start).includes(slot.start)) {
    console.log('slot is available');
  } else {
    console.log('slot start', slot.start, availableSlots[0].slot.start);
    console.log('slot is unavailable', slot);
    const response = {
      message: 'Slot unavailable',
      appointmentID: undefined,
      availableSlots,
    };
    return {
      statusCode: 200,
      body: JSON.stringify(response),
    };
  }

  console.log(`updating appointment with id ${appointmentID}`);
  console.log('getting patient');
  const [updatedAppointmentResult, fhirPatientResult] = await Promise.allSettled([
    updateAppointmentTime(fhirAppointment, startTime, endTime, oystehr, keepsOwnSlot ? ownSlot : slot),
    (async () =>
      oystehr.fhir.get<Patient>({
        resourceType: 'Patient',
        id: getParticipantFromAppointment(fhirAppointment, 'Patient'),
      }))(),
  ]);
  const updatedAppointment: Appointment = settledValueOrThrow(updatedAppointmentResult);
  const fhirPatient: Patient = settledValueOrThrow(fhirPatientResult);

  const postUpdateResults = await Promise.allSettled([
    (async () => {
      if (fhirAppointment.id) {
        const confirmationTextTask = getTaskResource(
          TaskIndicator.confirmationMessages,
          `Send confirmation text for appointment ${getFullestAvailableName(fhirPatient)}`,
          fhirAppointment.id!
        );
        try {
          await oystehr.fhir.create(confirmationTextTask);
        } catch (error) {
          console.error('Error creating confirmation text task:', error);
          captureException(error);
        }
      }
    })(),
    createAuditEvent(AuditableZambdaEndpoints.appointmentUpdate, oystehr, input, fhirPatient.id || '', secrets),
  ]);
  throwIfAnyRejected(postUpdateResults);

  const response = {
    message: 'Successfully updated an appointment',
    appointmentID: updatedAppointment.id,
  };

  // todo 1.10: define an output type for this, as it's actually a very tricky type that is differently shaped
  // depending on whether the slot was unavailable or not
  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});
