import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import {
  Appointment,
  Encounter,
  FhirResource,
  Location,
  Patient,
  Practitioner,
  QuestionnaireResponse,
  Schedule,
  Slot,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getRelatedPersonsForPatient } from 'utils/lib/auth/user-auth.helper';
import { getAddressStringForScheduleResource } from 'utils/lib/fhir/helpers';
import { getPatientContactEmail } from 'utils/lib/fhir/patient';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { isNonPaperworkQuestionnaireResponse } from 'utils/lib/helpers/paperwork/paperwork';
import { InPersonReminderTemplateData } from 'utils/lib/ottehr-config/sendgrid';
import { getSecret, SecretsKeys } from 'utils/lib/secrets';
import { getTimezone } from 'utils/lib/utils/scheduleUtils';
import { DATETIME_FULL_NO_YEAR } from 'utils/lib/validation/constants';
import { getNameForOwner } from '../../ehr/schedules/shared';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import {
  getEmailClient,
  isUndeliverableSmsRecipientError,
  makeAddressUrl,
  makeCancelVisitUrl,
  makeModifyVisitUrl,
  makePaperworkUrl,
  sendSmsToRelatedPersons,
} from '../../shared/communication';
import { sendErrors } from '../../shared/errors';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { reportMissingUserRelatedPerson } from '../../shared/invariants';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';

let oystehrToken: string;

export const index = wrapHandler('send-message-cron', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const { secrets } = input;
  oystehrToken = await checkOrCreateM2MClientToken(oystehrToken, secrets);
  const oystehr = createClinicalOystehrClient(oystehrToken, secrets);
  const emailClient = getEmailClient(secrets, oystehr);
  const nowUTC = DateTime.now().toUTC();
  const startTime = roundToNearestQuarterHour(nowUTC.plus({ hour: 1 })); // round times to an even quarter minute
  console.log(
    `Getting booked appointments between ${startTime.toISO()} and ${startTime
      .plus({ minute: 45 })
      .toISO()} and the related patients and location resources`
  );
  const allResources = (
    await oystehr.fhir.search<Appointment | Encounter | Location | Patient | QuestionnaireResponse | Slot | Schedule>({
      resourceType: 'Appointment',
      params: [
        { name: 'status', value: 'booked' },
        { name: 'date', value: `ge${startTime.toISO()}` },
        { name: 'date', value: `lt${startTime.plus({ minute: 45 }).toISO()}` },
        { name: '_sort', value: 'date' },
        {
          name: '_include',
          value: 'Appointment:location',
        },
        {
          name: '_include',
          value: 'Appointment:patient',
        },
        {
          name: '_include',
          value: 'Appointment:slot',
        },
        {
          name: '_revinclude',
          value: 'Encounter:appointment',
        },
        {
          name: '_revinclude:iterate',
          value: 'QuestionnaireResponse:encounter',
        },
        {
          name: '_include:iterate',
          value: 'Slot:schedule',
        },
      ],
    })
  )
    .unbundle()
    .filter((resource) => isNonPaperworkQuestionnaireResponse(resource) === false);
  console.log('successfully retrieved resources');

  const appointments = allResources.filter(
    (resourceTemp) => resourceTemp.resourceType === 'Appointment'
  ) as Appointment[];

  const next90MinuteAppointments = appointments.filter((appointment) => {
    return (
      appointment.start &&
      appointment.start >= (startTime.plus({ minute: 30 }).toISO() || '') &&
      appointment.start < (startTime.plus({ minute: 45 }).toISO() || '')
    );
  });
  if (next90MinuteAppointments.length === 0) console.log('no appointments to remind in the next 90 minutes');

  const nextHourAppointments = appointments.filter((appointment) => {
    return appointment.start && appointment.start < (startTime.plus({ minute: 15 }).toISO() || '');
  });
  if (nextHourAppointments.length === 0) console.log('no appointments to remind in the next hour');

  const nextHourAppointmentPromises = nextHourAppointments.map(async (appointment) => {
    const fhirAppointment = appointment as Appointment;
    const created = DateTime.fromISO(fhirAppointment.created || '');

    const { schedule, scheduleOwner } = getScheduleForAppointment(fhirAppointment, allResources);
    const startTimeFormatted = getPrettyStartTime(fhirAppointment, schedule);
    const locationName = scheduleOwner ? getNameForOwner(scheduleOwner) : '';
    // only send reminders for appointments created more than 2 hours before start time
    if (startTime.diff(created, 'minutes').minutes > 120 && locationName && startTimeFormatted) {
      const message = `Your check-in time at ${locationName} is ${startTimeFormatted}. See you soon!`;
      /*`${i18n.t('textComms.checkIn1')} ${fhirLocation.name} ${i18n.t(
        'textComms.checkIn2'
      )} ${startTimeFormatted}${i18n.t('textComms.checkIn3')}`;*/
      const ENVIRONMENT = getSecret(SecretsKeys.ENVIRONMENT, secrets);
      await sendAutomatedText(fhirAppointment, oystehr, ENVIRONMENT, message);
    }
  });

  const encounterResources = allResources.filter(
    (resourceTemp) => resourceTemp.resourceType === 'Encounter'
  ) as Encounter[];
  const questionnaireResponseResources = allResources.filter(
    (resourceTemp) => resourceTemp.resourceType === 'QuestionnaireResponse'
  ) as QuestionnaireResponse[];

  const next90MinuteAppointmentPromises = next90MinuteAppointments.map(async (appointment) => {
    const fhirAppointment = appointment as Appointment;
    const { schedule, scheduleOwner } = getScheduleForAppointment(fhirAppointment, allResources);

    const created = DateTime.fromISO(fhirAppointment.created || '');
    const encounter = encounterResources.find(
      (resource) => (resource as Encounter).appointment?.[0].reference === `Appointment/${fhirAppointment?.id}`
    ) as Encounter;
    const questionnaireResponse = questionnaireResponseResources.find(
      (resource) => (resource as QuestionnaireResponse).encounter?.reference === `Encounter/${encounter?.id}`
    ) as QuestionnaireResponse;

    console.log('paperwork status: ', questionnaireResponse.status);
    const isPaperworkComplete =
      questionnaireResponse.status == 'completed' || questionnaireResponse.status == 'amended';
    // only send reminders for appointments scheduled within the next 90 minutes whose paperwork is incomplete and for appointments created more than 2 hours before visit time
    // startTime is initialized to 1 hour from now, and adding 30 minutes approximately equals the visit time for appointments created 90 minutes from now
    if (startTime.plus({ minutes: 30 }).diff(created, 'minutes').minutes > 120 && !isPaperworkComplete) {
      console.log(
        'send reminder for appointment with incomplete paperwork scheduled within the next 90 minutes and created 2 hours before visit time'
      );
      const patientID = getIdFromReference(
        fhirAppointment.participant.find((participantTemp) => participantTemp.actor?.reference?.startsWith('Patient/'))
          ?.actor?.reference,
        'Patient'
      );
      const fhirPatient = allResources.find((resourceTemp) => resourceTemp.id === patientID) as Patient;
      const patientEmail = getPatientContactEmail(fhirPatient);

      const WEBSITE_URL = getSecret(SecretsKeys.WEBSITE_URL, secrets);
      const message = `To prevent delays, please complete your paperwork prior to arrival. For ${fhirPatient.name?.[0].given?.[0]}, click here: ${WEBSITE_URL}/paperwork/${fhirAppointment?.id}`;
      const ENVIRONMENT = getSecret(SecretsKeys.ENVIRONMENT, secrets);
      await sendAutomatedText(fhirAppointment, oystehr, ENVIRONMENT, message);

      const prettyStartTime = getPrettyStartTime(fhirAppointment, schedule);
      const address = getAddressStringForScheduleResource(scheduleOwner) || '';
      const locationName = scheduleOwner ? getNameForOwner(scheduleOwner) : '';
      const missingData: string[] = [];
      if (!patientEmail) missingData.push('patient email');
      if (!schedule) missingData.push('schedule');
      if (!scheduleOwner) missingData.push('schedule owner');
      if (!fhirAppointment.id) missingData.push('appointment ID');
      if (!locationName) missingData.push('location name');
      if (!address) missingData.push('address');
      if (!prettyStartTime) missingData.push('appointment time');
      if (missingData.length === 0 && patientEmail && fhirAppointment.id && prettyStartTime) {
        const templateData: InPersonReminderTemplateData = {
          location: locationName,
          time: prettyStartTime,
          'address-url': makeAddressUrl(address),
          'modify-visit-url': makeModifyVisitUrl(fhirAppointment.id, secrets),
          'cancel-visit-url': makeCancelVisitUrl(fhirAppointment.id, secrets),
          'paperwork-url': makePaperworkUrl(fhirAppointment.id, secrets),
          address,
        };
        try {
          await emailClient.sendInPersonReminderEmail(patientEmail, templateData);
        } catch (e) {
          console.error(`Failed to send reminder email for appointment ${fhirAppointment.id}:`, e);
        }
      } else {
        console.log(`not sending email, missing data: ${missingData.join(', ')}`);
      }
    }
  });

  const appointmentPromises = [...nextHourAppointmentPromises, ...next90MinuteAppointmentPromises];

  await Promise.all(appointmentPromises);

  return {
    statusCode: 200,
    body: JSON.stringify({ status: 'hola' }),
  };
});

function roundToNearestQuarterHour(date: DateTime): DateTime {
  const roundedDateTime = date.startOf('hour').plus({
    minutes: Math.round(date.minute / 15) * 15,
  });
  return roundedDateTime;
}

async function sendAutomatedText(
  fhirAppointment: Appointment,
  oystehr: Oystehr,
  ENVIRONMENT: string,
  message: string
): Promise<void> {
  try {
    console.log('getting sms recipients for appointment', fhirAppointment.id);
    const patientId = fhirAppointment.participant
      .find((p) => p.actor?.reference?.startsWith('Patient/'))
      ?.actor?.reference?.replace('Patient/', '');
    if (!patientId) {
      console.log('no patient on appointment:', fhirAppointment.id);
      void sendErrors('no patient on appointment when sending automated text', ENVIRONMENT);
      return;
    }
    const relatedPersons = await getRelatedPersonsForPatient(patientId, oystehr);
    if (!relatedPersons.length) {
      console.log('no user-relatedperson for patient:', patientId);
      reportMissingUserRelatedPerson('send-message-cron', patientId);
      return;
    }
    await sendSmsToRelatedPersons({ relatedPersons, message, oystehr, env: ENVIRONMENT });
  } catch (error) {
    console.log('error trying to send message: ', error, JSON.stringify(error));
    // sendSmsToRelatedPersons already reported an undeliverable recipient number as a warning; don't also
    // escalate it as an error here.
    if (!isUndeliverableSmsRecipientError(error)) {
      await sendErrors(error, ENVIRONMENT);
    }
  }
}

const getScheduleForAppointment = (
  appointment: Appointment,
  resourceBundle: FhirResource[]
): { schedule?: Schedule; scheduleOwner?: Location | Practitioner } => {
  const appointmentSlotId = getIdFromReference(appointment.slot?.[0].reference);
  if (appointmentSlotId) {
    const slot = resourceBundle.find((res) => res.resourceType === 'Slot' && res.id === appointmentSlotId) as
      | Slot
      | undefined;
    if (slot) {
      const scheduleId = getIdFromReference(slot.schedule?.reference);
      const schedule = resourceBundle.find((res) => res.resourceType === 'Schedule' && res.id === scheduleId) as
        | Schedule
        | undefined;
      const scheduleOwnerRef = schedule?.actor?.[0]?.reference;
      let scheduleOwner: Location | Practitioner | undefined;
      if (scheduleOwnerRef) {
        const scheduleOwnerType = scheduleOwnerRef.split('/')[0];
        const scheduleOwnerId = getIdFromReference(scheduleOwnerRef);
        scheduleOwner = resourceBundle.find(
          (res) =>
            res.resourceType === scheduleOwnerType &&
            res.id === scheduleOwnerId &&
            (res.resourceType === 'Practitioner' || res.resourceType === 'Location')
        ) as Location | Practitioner | undefined;
      }
      return { schedule, scheduleOwner };
    }
  }
  return {};
};

const getPrettyStartTime = (fhirAppointment: Appointment, schedule: Schedule | undefined): string | undefined => {
  if (schedule && fhirAppointment.start) {
    const tz = getTimezone(schedule);
    return DateTime.fromISO(fhirAppointment.start).setZone(tz).toFormat(DATETIME_FULL_NO_YEAR);
  }
  return undefined;
};
