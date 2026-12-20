import Oystehr, { BatchInput, BatchInputPostRequest, BatchInputRequest } from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { APIGatewayProxyResult } from 'aws-lambda';
import {
  Account,
  Appointment,
  AppointmentParticipant,
  Bundle,
  Condition,
  Encounter,
  Extension,
  HealthcareService,
  List,
  Patient,
  Questionnaire,
  QuestionnaireResponse,
  QuestionnaireResponseItem,
  Reference,
  Resource,
  Slot,
  Task,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import { uuid } from 'short-uuid';
import {
  ACCIDENT_TYPE_SYSTEM,
  CURRENT_EXAM_MIGRATION_VERSION,
  EXAM_MIGRATION_VERSION_URL,
  FHIR_APPOINTMENT_READY_FOR_PREPROCESSING_TAG,
  FHIR_EXTENSION,
  INTAKE_PAPERWORK_QR_TAG,
  PRIVATE_EXTENSION_BASE_URL,
  SERVICE_CATEGORY_SYSTEM,
} from 'utils/lib/fhir/constants';
import { buildFollowupEncounterType } from 'utils/lib/fhir/encounter';
import { getGroupAssignmentMode } from 'utils/lib/fhir/healthcareService';
import { getCoding, getTaskResource } from 'utils/lib/fhir/helpers';
import { OTTEHR_MODULE } from 'utils/lib/fhir/moduleIdentification';
import { getFullestAvailableName } from 'utils/lib/fhir/patient';
import { getCanonicalQuestionnaire } from 'utils/lib/fhir/questionnaires';
import { resolveEffectiveQuestionnaire } from 'utils/lib/fhir/questionnaires';
import { formatPhoneNumber, formatPhoneNumberDisplay } from 'utils/lib/helpers/helpers';
import { makePrepopulatedItemsForPatient } from 'utils/lib/helpers/paperwork/prePopulation';
import { Secrets } from 'utils/lib/secrets';
import { FhirAppointmentStatus, FhirEncounterStatus } from 'utils/lib/types/api/appointment.types';
import {
  CreateAppointmentResponse,
  FollowUpOptions,
} from 'utils/lib/types/api/prebook-create-appointment/prebook-create-appointment.types';
import { ScheduleOwnerFhirResource } from 'utils/lib/types/api/schedules';
import { User } from 'utils/lib/types/api/user.types';
import { CanonicalUrl, CREATED_BY_SYSTEM, ServiceMode, TaskIndicator } from 'utils/lib/types/common';
import { E2E_TEST_RESOURCE_PROCESS_ID_SYSTEM, RETURNING_PATIENT_META_TAG } from 'utils/lib/types/constants';
import { PatientInfo, VisitType } from 'utils/lib/types/data/telemed/appointments/create-appointment.types';
import { FHIR_RESOURCE_VALIDATION_ERROR } from 'utils/lib/types/errors';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { getAppointmentDurationFromSlot, getSlotBookedViaGroupId } from 'utils/lib/utils/scheduleUtils';
import { isValidUUID } from 'utils/lib/validation/helper';
import {
  generatePatientRelatedRequests,
  linkNewPatientToAccountHolder,
  makePatientBillingAccountRequest,
} from '../../../shared/appointment/helpers';
import { SKIP_APPOINTMENT_PREPROCESSING_ENV } from '../../../shared/appointment/preprocessing';
import { getCaller, isTestUser, M2MCaller } from '../../../shared/auth';
import { fhirValidationErrorToApiError } from '../../../shared/errors';
import { getAuth0Token } from '../../../shared/getAuth0Token';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { truncateForLog } from '../../../shared/logging';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import { AuditableZambdaEndpoints, createAuditEvent } from '../../../shared/userAuditLog';
import { getEncounterClass, getRelatedResources, getTelemedRequiredAppointmentEncounterExtensions } from '../helpers';
import {
  createAppointmentComplexValidation,
  ResolvedAttendingPractitioner,
  ResolvedBookingLocation,
  validateCreateAppointmentParams,
} from './validateRequestParameters';

interface CreateAppointmentInput {
  slot: Slot;
  scheduleOwner: ScheduleOwnerFhirResource;
  serviceMode: ServiceMode;
  patient: PatientInfo;
  user: User | undefined;
  m2m: M2MCaller | undefined;
  questionnaireCanonical: CanonicalUrl;
  secrets: Secrets | null;
  visitType: VisitType;
  language?: string;
  locationState?: string;
  appointmentMetadata?: Appointment['meta'];
  followUpOptions?: FollowUpOptions;
  /** Resolved Location for this booking (direct or via group member / role). */
  bookingLocation?: ResolvedBookingLocation;
  /** Resolved attending Practitioner (populated for PractitionerRole bookings). */
  attendingPractitioner?: ResolvedAttendingPractitioner;
}

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let oystehrToken: string;

const rethrowFhirRejection = (error: unknown): never => {
  const apiError = fhirValidationErrorToApiError(error);
  if (!apiError) throw error;
  console.error(apiError.message);
  // An APIError is silent in topLevelCatch, but a resource we built that FHIR refuses is still our bug.
  captureException(error, { tags: { zambda: 'create-appointment' }, extra: { details: apiError.message } });
  throw FHIR_RESOURCE_VALIDATION_ERROR('The appointment could not be created with the information provided');
};

export const index = wrapHandler('create-appointment', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  console.group('validateRequestParameters');
  // Step 1: Validate input
  console.log('getting user');

  const token = input.headers.Authorization.replace('Bearer ', '');

  const { user, m2m } = await getCaller(token, input.secrets);
  const validatedParameters = validateCreateAppointmentParams(input, { user, m2m });
  const { secrets, language } = validatedParameters;

  console.groupEnd();

  if (!oystehrToken) {
    console.log('getting token');
    oystehrToken = await getAuth0Token(input.secrets);
  } else {
    console.log('already have token');
  }
  const oystehr = createClinicalOystehrClient(oystehrToken, input.secrets);

  console.time('performing-complex-validation');

  const effectInput = await createAppointmentComplexValidation(validatedParameters, oystehr);
  const {
    slot,
    scheduleOwner,
    serviceMode,
    patient,
    questionnaireCanonical,
    visitType,
    appointmentMetadata: maybeMetadata,
    followUpOptions,
    bookingLocation,
    attendingPractitioner,
  } = effectInput;

  console.timeEnd('performing-complex-validation');

  let appointmentMetadata = injectMetadataIfNeeded(maybeMetadata);

  if (patient.patientBeenSeenBefore) {
    if (!appointmentMetadata) {
      appointmentMetadata = {
        tag: [RETURNING_PATIENT_META_TAG()],
      };
    } else if (!appointmentMetadata.tag) {
      appointmentMetadata.tag = [RETURNING_PATIENT_META_TAG()];
    } else {
      appointmentMetadata.tag.push(RETURNING_PATIENT_META_TAG());
    }
  }

  console.log('creating appointment with metadata: ', JSON.stringify(appointmentMetadata));

  const data_appointment = await createAppointment(
    {
      slot,
      scheduleOwner,
      patient,
      serviceMode,
      user,
      m2m,
      language,
      secrets,
      visitType,
      questionnaireCanonical,
      appointmentMetadata,
      followUpOptions,
      bookingLocation,
      attendingPractitioner,
    },
    oystehr
  );

  console.log('appointment created');

  const { message, appointmentId, fhirPatientId, questionnaireResponseId, encounterId, resources, relatedPersonId } =
    data_appointment;

  // Booking already committed; swallow audit failures so they don't surface as a 5xx
  try {
    await createAuditEvent(
      AuditableZambdaEndpoints.appointmentCreate,
      oystehr,
      input,
      fhirPatientId,
      validatedParameters.secrets
    );
  } catch (auditError) {
    console.error(
      'Failed to write appointment-create audit event (booking already committed):',
      JSON.stringify(auditError, null, 2)
    );
    captureException(auditError, {
      tags: { zambda: 'create-appointment', stage: 'post-commit-audit' },
      extra: { appointmentId, fhirPatientId },
    });
  }

  const response: CreateAppointmentResponse = {
    message,
    appointmentId,
    fhirPatientId,
    questionnaireResponseId,
    encounterId,
    resources,
    relatedPersonId,
  };

  console.log(`fhirAppointment = ${truncateForLog(response)}`, visitType);

  return {
    statusCode: 200,
    body: JSON.stringify(response),
  };
});

export async function createAppointment(
  input: CreateAppointmentInput,
  oystehr: Oystehr
): Promise<CreateAppointmentResponse> {
  const {
    slot,
    scheduleOwner,
    patient,
    user,
    m2m,
    secrets,
    visitType,
    serviceMode,
    questionnaireCanonical: questionnaireUrl,
    appointmentMetadata,
    bookingLocation,
    attendingPractitioner,
  } = input;

  console.log('getting questionnaire ID to create blank questionnaire response');

  const [patientRelatedRequestsResult, currentQuestionnaireResult] = await Promise.allSettled([
    generatePatientRelatedRequests(user, patient, oystehr),
    // If the resolved questionnaire is a paperwork flow, assemble its constituent forms into a concrete
    // item[] so pre-fill runs against the flattened pages; a non-flow questionnaire is returned as-is.
    getCanonicalQuestionnaire(questionnaireUrl, oystehr).then((canonicalQuestionnaire) =>
      resolveEffectiveQuestionnaire(canonicalQuestionnaire, oystehr)
    ),
  ]);
  const { verifiedPhoneNumber, listRequests, createPatientRequest, updatePatientRequest, isEHRUser, maybeFhirPatient } =
    settledValueOrThrow(patientRelatedRequestsResult);

  let startTime: string | null; // iso string in UTC

  if (visitType === VisitType.WalkIn) {
    startTime = DateTime.now().setZone('UTC').toISO();
  } else {
    if (slot?.start) {
      startTime = DateTime.fromISO(slot.start).setZone('UTC').toISO();
    } else {
      throw new Error('Slot start time is required for pre-book appointments');
    }
  }

  if (!startTime) {
    throw new Error('startTime must be set by this point');
  }

  const endTime = DateTime.fromISO(startTime)
    .plus({ minutes: getAppointmentDurationFromSlot(slot) })
    .setZone('UTC')
    .toISO();

  if (!endTime) {
    throw new Error('endTime could not be calculated');
  }

  const formattedUserNumber = formatPhoneNumberDisplay(user?.name?.replace('+1', ''));

  const createdBy = m2m
    ? `M2M Client ${m2m.id}`
    : isEHRUser
    ? `Staff ${user?.email}`
    : `${visitType === VisitType.WalkIn ? 'QR - ' : ''}Patient${formattedUserNumber ? ` ${formattedUserNumber}` : ''}`;

  const currentQuestionnaire = settledValueOrThrow(currentQuestionnaireResult);
  let verifiedFormattedPhoneNumber = verifiedPhoneNumber;

  if (!patient.id && !verifiedPhoneNumber) {
    console.log('Getting verifiedPhoneNumber for new patient', patient.phoneNumber);
    if (m2m || isEHRUser) {
      if (!patient.phoneNumber) {
        throw new Error('No phone number found for patient');
      }
      verifiedFormattedPhoneNumber = formatPhoneNumber(patient.phoneNumber);
    } else {
      // User is patient and auth0 already appends a +1 to the phone number
      verifiedFormattedPhoneNumber = user?.name ? formatPhoneNumber(user.name) : undefined;
    }
  }

  console.time('performing Transactional Fhir Requests for new appointment');

  const {
    appointment,
    patient: fhirPatient,
    questionnaireResponseId,
    encounter,
    questionnaire,
  } = await performTransactionalFhirRequests({
    patient: maybeFhirPatient,
    reasonForVisit: patient?.reasonForVisit || '',
    startTime,
    endTime,
    serviceMode,
    scheduleOwner,
    bookingLocation,
    attendingPractitioner,
    visitType,
    secrets,
    verifiedPhoneNumber: verifiedFormattedPhoneNumber,
    contactInfo: {
      phone: verifiedFormattedPhoneNumber ?? 'not provided',
      email: patient.noEmail ? '' : patient.email ?? '',
      noEmail: patient.noEmail ?? false,
    },
    questionnaire: currentQuestionnaire,
    oystehr: oystehr,
    updatePatientRequest,
    createPatientRequest,
    performPreProcessing:
      process.env[SKIP_APPOINTMENT_PREPROCESSING_ENV] !== 'true' &&
      (Boolean(m2m) || (Boolean(user) && !isTestUser(user!))),
    listRequests,
    newPatientDob: (createPatientRequest?.resource as Patient | undefined)?.birthDate,
    createdBy,
    createdByCode: !m2m && isEHRUser ? user?.id : undefined,
    slot,
    appointmentMetadata,
    followUpOptions: input.followUpOptions,
  });

  let relatedPersonId = '';

  // Three cases:
  // New user, new patient, create a conversation and add the participants including M2M Device and RelatedPerson
  // Returning user, new patient, get the user's conversation and add the participant RelatedPerson
  // Returning user, returning patient, get the user's conversation
  let patientToReturn: Patient = fhirPatient;

  if (!patient.id && fhirPatient.id) {
    console.log('New patient');
    if (!verifiedFormattedPhoneNumber) {
      throw new Error('No phone number found for patient 2');
    }
    // If it is a new patient, create a RelatedPerson resource for the Patient
    // and create a Person resource if there is not one for the account
    // todo: this needs to happen via a transactional with the other must-happen-for-this-request-to-succeed items
    const {
      relatedPerson,
      person,
      patient: patientWithFriendlyId,
    } = await linkNewPatientToAccountHolder(oystehr, fhirPatient.id, verifiedFormattedPhoneNumber);

    relatedPersonId = relatedPerson?.id || '';

    if (!person.id) {
      throw new Error('Person resource does not have an ID');
    }

    if (patientWithFriendlyId) {
      patientToReturn = patientWithFriendlyId;
    }
  }

  if (appointment.id === undefined) {
    throw new Error('Appointment resource does not have an ID');
  }

  if (fhirPatient.id === undefined) {
    throw new Error('Patient resource does not have an ID');
  }

  if (encounter.id === undefined) {
    throw new Error('Encounter resource does not have an ID');
  }

  console.log('success, here is the id: ', appointment.id);

  return {
    message: 'Successfully created an appointment and encounter',
    appointmentId: appointment.id,
    fhirPatientId: fhirPatient.id,
    questionnaireResponseId: questionnaireResponseId,
    encounterId: encounter.id,
    relatedPersonId: relatedPersonId,
    resources: {
      appointment,
      encounter,
      questionnaire,
      patient: patientToReturn,
    },
  };
}

interface TransactionInput {
  reasonForVisit: string;
  startTime: string;
  endTime: string;
  visitType: VisitType;
  scheduleOwner: ScheduleOwnerFhirResource;
  bookingLocation?: ResolvedBookingLocation;
  attendingPractitioner?: ResolvedAttendingPractitioner;
  serviceMode: ServiceMode;
  questionnaire: Questionnaire;
  oystehr: Oystehr;
  secrets: Secrets | null;
  createdBy: string;
  /** Stable user id of the staff creator (EHR users only); lets the activity log show their current name. */
  createdByCode?: string;
  verifiedPhoneNumber: string | undefined;
  contactInfo: { phone: string; email: string; noEmail?: boolean };
  additionalInfo?: string;
  patient?: Patient;
  newPatientDob?: string;
  createPatientRequest?: BatchInputPostRequest<Patient>;
  listRequests: BatchInputRequest<List>[];
  performPreProcessing: boolean;
  updatePatientRequest?: BatchInputRequest<Patient>;
  formUser?: string;
  slot?: Slot;
  appointmentMetadata?: Appointment['meta'];
  followUpOptions?: FollowUpOptions;
}

interface TransactionOutput {
  appointment: Appointment;
  encounter: Encounter;
  patient: Patient;
  questionnaire: QuestionnaireResponse;
  questionnaireResponseId: string;
  account?: Account;
}

export const performTransactionalFhirRequests = async (input: TransactionInput): Promise<TransactionOutput> => {
  const {
    oystehr,
    patient,
    scheduleOwner,
    bookingLocation,
    attendingPractitioner,
    questionnaire,
    reasonForVisit,
    startTime,
    endTime,
    visitType,
    verifiedPhoneNumber,
    contactInfo,
    additionalInfo,
    createPatientRequest,
    performPreProcessing,
    listRequests,
    updatePatientRequest,
    newPatientDob,
    createdBy,
    createdByCode,
    serviceMode,
    slot,
    appointmentMetadata,
    followUpOptions,
  } = input;

  const parentEncounterId = followUpOptions?.parentEncounterId;
  const bookedViaGroupId = slot ? getSlotBookedViaGroupId(slot) : undefined;

  const [carriedOverDiagnosesResult, bookedViaGroupResult, relatedResourcesResult] = await Promise.allSettled([
    (async (): Promise<{ condition: Condition; rank?: number }[]> => {
      if (!parentEncounterId) return [];
      // Validation (not part of copy flow): parent must exist and not itself be a follow-up.
      const parentEncounter = await oystehr.fhir.get<Encounter>({
        resourceType: 'Encounter',
        id: parentEncounterId,
      });

      if (parentEncounter.partOf) {
        throw new Error('Cannot create a follow-up of a follow-up. Please select a top-level encounter as the parent.');
      }

      // Best-effort diagnosis carry-over: isolated so a failure here does not roll back the visit.
      if (followUpOptions?.skipPatientDiagnosis) return [];
      try {
        const parentDiagnosisEntries = (parentEncounter.diagnosis ?? []).filter((entry) => {
          const ref = entry.condition?.reference;
          return typeof ref === 'string' && ref.startsWith('Condition/');
        });
        if (parentDiagnosisEntries.length === 0) return [];
        const fetchedConditions = await Promise.all(
          parentDiagnosisEntries.map((entry) =>
            oystehr.fhir.get<Condition>({
              resourceType: 'Condition',
              id: entry.condition!.reference!.split('/')[1],
            })
          )
        );
        return parentDiagnosisEntries.map((entry, idx) => ({
          condition: fetchedConditions[idx],
          rank: entry.rank,
        }));
      } catch (e) {
        console.error(`Failed to carry over diagnoses from parent encounter ${parentEncounterId}:`, e);
        captureException(e);
        return [];
      }
    })(),
    bookedViaGroupId
      ? oystehr.fhir
          .get<HealthcareService>({
            resourceType: 'HealthcareService',
            id: bookedViaGroupId,
          })
          .then((group): HealthcareService | undefined => group)
          // Group resource missing — treat as "unknown group, don't pre-stamp"
          // (conservative; mirrors anonymous-mode behavior).
          .catch(() => undefined)
      : Promise.resolve(undefined),
    getRelatedResources(oystehr, patient?.id),
  ]);
  const carriedOverDiagnoses = settledValueOrThrow(carriedOverDiagnosesResult);

  if (!patient && !createPatientRequest?.fullUrl) {
    throw new Error('Unexpectedly have no patient and no request to make one');
  }

  const patientRef = patient ? `Patient/${patient.id}` : createPatientRequest?.fullUrl || '';

  const now = DateTime.now().setZone('UTC');
  const nowIso = now.toISO() ?? '';

  const startsAsBooked =
    visitType === VisitType.PreBook ||
    visitType === VisitType.PostTelemed ||
    (visitType === VisitType.WalkIn && serviceMode === ServiceMode.virtual);

  const initialAppointmentStatus: FhirAppointmentStatus = startsAsBooked ? 'booked' : 'arrived';
  const initialEncounterStatus: FhirEncounterStatus = startsAsBooked ? 'planned' : 'arrived';

  const apptExtensions: Extension[] = [];
  const encExtensions: Extension[] = [
    {
      valueInteger: CURRENT_EXAM_MIGRATION_VERSION,
      url: EXAM_MIGRATION_VERSION_URL,
    },
  ];

  if (serviceMode === ServiceMode.virtual) {
    const { encExtensions: telemedEncExtensions, apptExtensions: telemedApptExtensions } =
      getTelemedRequiredAppointmentEncounterExtensions(patientRef, nowIso);

    apptExtensions.push(...telemedApptExtensions);
    encExtensions.push(...telemedEncExtensions);
  }

  if (additionalInfo) {
    apptExtensions.push({
      url: FHIR_EXTENSION.Appointment.additionalInfo.url,
      valueString: additionalInfo,
    });
  }

  const apptUrl = `urn:uuid:${uuid()}`;
  const participants: AppointmentParticipant[] = [];

  participants.push({
    actor: {
      reference: patientRef,
    },
    status: 'accepted',
  });

  participants.push({
    actor: {
      reference: `${scheduleOwner.resourceType}/${scheduleOwner.id}`,
    },
    status: 'accepted',
  });

  // When the booking is scoped to a Location (either directly or via a group
  // member), add it as a participant so consumers that filter by Location
  // (tracking board, reports) see the booking. Skip if the scheduleOwner
  // already IS the location — we would just be duplicating the same reference.
  if (bookingLocation && scheduleOwner.resourceType !== 'Location') {
    participants.push({
      actor: {
        reference: `Location/${bookingLocation.id}`,
      },
      status: 'accepted',
    });
  }

  // When the scheduleOwner is a PractitionerRole, add the underlying
  // Practitioner as a participant too. This keeps Appointment.participant-based
  // provider readers consistent with direct-Practitioner bookings.
  if (attendingPractitioner && scheduleOwner.resourceType !== 'Practitioner') {
    participants.push({
      actor: {
        reference: `Practitioner/${attendingPractitioner.id}`,
      },
      status: 'accepted',
    });
  }

  // When the booking came through a group HS (stamped on the Slot via the
  // slot-booked-via-group extension at vending time), add the HS to
  // participants. Skip if scheduleOwner already IS the HS — that would just
  // duplicate the same reference. Makes "appointments booked via group X"
  // queryable directly from Appointment.participant rather than requiring
  // a slot-extension walk for every consumer.
  if (bookedViaGroupId && scheduleOwner.resourceType !== 'HealthcareService') {
    participants.push({
      actor: {
        reference: `HealthcareService/${bookedViaGroupId}`,
      },
      status: 'accepted',
    });
  }

  let slotReference: Reference | undefined;
  const postSlotRequests: BatchInputPostRequest<Slot>[] = [];
  const patchSlotRequests: BatchInputRequest<Slot>[] = [];

  if (isValidUUID(slot?.id ?? '') && slot?.meta !== undefined) {
    // assume slot already persisted
    slotReference = {
      reference: `Slot/${slot.id}`,
    };
    patchSlotRequests.push({
      method: 'PATCH',
      url: `/Slot/${slot.id}`,
      operations: [
        {
          op: 'replace',
          path: '/status',
          value: 'busy',
        },
      ],
    });
  } else if (slot) {
    postSlotRequests.push({
      method: 'POST',
      url: '/Slot',
      resource: {
        ...slot,
        resourceType: 'Slot',
        id: undefined,
        status: 'busy',
      },
      fullUrl: `urn:uuid:${uuid()}`,
    });
    slotReference = {
      reference: postSlotRequests[0].fullUrl,
    };
  }

  const otherMetaTags = performPreProcessing ? [FHIR_APPOINTMENT_READY_FOR_PREPROCESSING_TAG] : [];

  const apptResource: Appointment = {
    resourceType: 'Appointment',
    meta: {
      ...(appointmentMetadata ?? {}),
      tag: [
        { code: serviceMode === ServiceMode.virtual ? OTTEHR_MODULE.TM : OTTEHR_MODULE.IP },
        {
          system: CREATED_BY_SYSTEM,
          ...(createdByCode ? { code: createdByCode } : {}),
          display: createdBy,
        },
        ...otherMetaTags,
        ...(appointmentMetadata?.tag ?? []),
      ],
    },
    participant: participants,
    start: startTime,
    end: endTime,
    slot: slotReference ? [slotReference] : undefined,
    appointmentType: {
      text: visitType,
    },
    serviceCategory: slot?.serviceCategory,
    // FHIR rejects an empty string for Appointment.description (e.g. EHR "Add
    // Visit", which has no reason-for-visit field), so omit it when blank.
    description: reasonForVisit?.trim() || undefined,
    status: initialAppointmentStatus,
    created: now.toISO() ?? '',
    extension: apptExtensions,
  };

  const encUrl = `urn:uuid:${uuid()}`;

  // Determine whether to pre-stamp the attending Practitioner on
  // Encounter.participant[ATND] (CodeSystem v3-ParticipationType / ATND).
  //
  // Rule:
  //   - Direct PR booking (no originating group): stamp. The patient
  //     explicitly picked this Practitioner; their attendance is committed
  //     at book time.
  //   - Group booking with the group in provider-mode: stamp. Group policy
  //     is "commit the chosen member at book time."
  //   - Group booking with the group in anonymous-mode (or no resolvable
  //     mode): don't stamp. Encounter remains unassigned until front desk
  //     runs assign-practitioner.
  //
  // The originating group, when present, is read off the Slot's
  // slot-booked-via-group extension (stamped at slot-vending time by
  // get-schedule when scheduleType === 'group'). For pools-providers
  // groups, the Slot's Schedule.actor is the member PR itself, so
  // scheduleOwner alone can't distinguish "direct PR" from "group via
  // pools-providers" — the extension is the disambiguator.
  const bookedViaGroup = settledValueOrThrow(bookedViaGroupResult);

  let encounterParticipants: Encounter['participant'] | undefined;

  if (attendingPractitioner) {
    const isGroupBooking = bookedViaGroupId !== undefined;
    const groupAllowsStamping = bookedViaGroup ? getGroupAssignmentMode(bookedViaGroup) === 'provider' : false;
    const shouldStampAttending = !isGroupBooking || groupAllowsStamping;
    if (shouldStampAttending) {
      encounterParticipants = [
        {
          type: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ParticipationType', code: 'ATND' }] }],
          individual: { reference: `Practitioner/${attendingPractitioner.id}` },
          period: { start: nowIso },
        },
      ];
    }
  }

  // Carry over diagnoses from the parent encounter to the follow-up by cloning each Dx Condition
  // and attaching it to the new encounter's diagnosis array (preserving rank/primary).
  const followUpDiagnosisRequests: BatchInputPostRequest<Condition>[] = [];
  const followUpDiagnosisEntries: NonNullable<Encounter['diagnosis']> = [];

  for (const { condition: parentCondition, rank } of carriedOverDiagnoses) {
    const newConditionUrl = `urn:uuid:${uuid()}`;
    const newCondition: Condition = {
      resourceType: 'Condition',
      subject: { reference: patientRef },
      encounter: { reference: encUrl },
      code: parentCondition.code,
      clinicalStatus: parentCondition.clinicalStatus,
      verificationStatus: parentCondition.verificationStatus,
      meta: {
        tag: [
          {
            code: 'diagnosis',
            system: `${PRIVATE_EXTENSION_BASE_URL}/diagnosis`,
          },
        ],
      },
    };
    followUpDiagnosisRequests.push({
      method: 'POST',
      url: '/Condition',
      resource: newCondition,
      fullUrl: newConditionUrl,
    });
    followUpDiagnosisEntries.push({
      condition: { reference: newConditionUrl },
      ...(rank !== undefined && { rank }),
    });
  }

  const encResource: Encounter = {
    resourceType: 'Encounter',
    status: initialEncounterStatus,
    statusHistory: [
      {
        status: initialEncounterStatus,
        period: {
          start: nowIso,
        },
      },
    ],
    // todo double check this is the correct classification
    class: getEncounterClass(serviceMode),
    subject: { reference: patientRef },
    appointment: [
      {
        reference: apptUrl,
      },
    ],
    location: bookingLocation
      ? [
          {
            location: {
              reference: `Location/${bookingLocation.id}`,
            },
          },
        ]
      : [],
    ...(encounterParticipants && { participant: encounterParticipants }),
    extension: encExtensions,
    ...(followUpDiagnosisEntries.length > 0 && { diagnosis: followUpDiagnosisEntries }),
    ...(parentEncounterId && {
      partOf: { reference: `Encounter/${parentEncounterId}` },
      type: buildFollowupEncounterType('scheduled'),
    }),
  };

  const { documents, accountInfo } = settledValueOrThrow(relatedResourcesResult);

  const patientToUse = patient ?? (createPatientRequest?.resource as Patient);

  let currentPatientAccount: Account | undefined;
  if (patient !== undefined) {
    currentPatientAccount = accountInfo?.account;
  }

  const item: QuestionnaireResponseItem[] = makePrepopulatedItemsForPatient({
    patient: patientToUse,
    isNewQrsPatient: createPatientRequest?.resource !== undefined,
    verifiedPhoneNumber,
    contactInfo,
    newPatientDob,
    appointmentStartTime: startTime,
    appointmentServiceCategory: getCoding(slot?.serviceCategory, SERVICE_CATEGORY_SYSTEM)?.code ?? '',
    reasonForVisit,
    questionnaire,
    documents,
    accountInfo,
  });

  console.log(
    'prepopulated items for patient questionnaire response before adding previous response',
    JSON.stringify(item)
  );

  const questionnaireResponseResource: QuestionnaireResponse = {
    resourceType: 'QuestionnaireResponse',
    questionnaire: `${questionnaire.url}|${questionnaire.version}`,
    status: 'in-progress',
    // Marks this as the intake paperwork QR so readers recognize it even when it points at a
    // paperwork flow (whose canonical is the flow url, not an intake-paperwork url).
    meta: { tag: [INTAKE_PAPERWORK_QR_TAG] },
    subject: { reference: patientRef },
    encounter: { reference: encUrl },
    item, // contains the pre-populated answers for the Patient
  };

  const postQuestionnaireResponseRequest: BatchInputPostRequest<QuestionnaireResponse> = {
    method: 'POST',
    url: '/QuestionnaireResponse',
    resource: questionnaireResponseResource,
  };

  const postApptReq: BatchInputRequest<Appointment> = {
    method: 'POST',
    url: '/Appointment',
    resource: apptResource,
    fullUrl: apptUrl,
  };

  const postEncRequest: BatchInputRequest<Encounter> = {
    method: 'POST',
    url: '/Encounter',
    resource: encResource,
    fullUrl: encUrl,
  };

  const patientRequests: BatchInputRequest<Patient>[] = [];
  if (updatePatientRequest) {
    patientRequests.push(updatePatientRequest);
  }
  if (createPatientRequest) {
    patientRequests.push(createPatientRequest);
  }

  const confirmationTextTask = getTaskResource(
    TaskIndicator.confirmationMessages,
    `Send confirmation text to ${getFullestAvailableName(patientToUse)}`,
    apptUrl
  );

  const taskRequest: BatchInputPostRequest<Task> = {
    method: 'POST',
    url: '/Task',
    resource: confirmationTextTask,
  };

  const postAccountRequests: BatchInputPostRequest<Account>[] = [];
  if (createPatientRequest?.fullUrl) {
    postAccountRequests.push(makePatientBillingAccountRequest(createPatientRequest.fullUrl));
  } else if (patient && currentPatientAccount === undefined) {
    postAccountRequests.push(makePatientBillingAccountRequest(`Patient/${patient.id}`));
  }

  const postAccidentConditionRequests: BatchInputPostRequest<Condition>[] = [];
  const serviceCategoryCode = getCoding(slot?.serviceCategory, SERVICE_CATEGORY_SYSTEM)?.code;

  if (serviceCategoryCode === 'workers-comp') {
    postAccidentConditionRequests.push({
      method: 'POST',
      url: '/Condition',
      resource: {
        resourceType: 'Condition',
        subject: { reference: patientRef },
        encounter: { reference: encUrl },
        code: {
          coding: [
            {
              system: ACCIDENT_TYPE_SYSTEM,
              code: 'EM',
            },
          ],
        },
        meta: {
          tag: [
            {
              code: 'accident',
              system: `${PRIVATE_EXTENSION_BASE_URL}/accident`,
            },
          ],
        },
      },
    });
  }

  const transactionInput: BatchInput<
    Appointment | Encounter | Patient | List | QuestionnaireResponse | Account | Task | Slot | Condition
  > = {
    requests: [
      ...patientRequests,
      ...listRequests,
      ...postAccountRequests,
      ...postSlotRequests,
      ...patchSlotRequests,
      postApptReq,
      postEncRequest,
      postQuestionnaireResponseRequest,
      taskRequest,
      ...postAccidentConditionRequests,
      ...followUpDiagnosisRequests,
    ],
  };
  console.log('making transaction request');
  const bundle = await oystehr.fhir.transaction(transactionInput).catch(rethrowFhirRejection);
  return extractResourcesFromBundle(bundle);
};

const extractResourcesFromBundle = (bundle: Bundle<Resource>): TransactionOutput => {
  console.log('getting resources from bundle');
  const entry = bundle.entry ?? [];

  const appointment: Appointment = entry.find((appt) => {
    return appt.resource && appt.resource.resourceType === 'Appointment';
  })?.resource as Appointment;

  const encounter: Encounter = entry.find((enc) => {
    return enc.resource && enc.resource.resourceType === 'Encounter';
  })?.resource as Encounter;

  const patient: Patient = entry.find((enc) => {
    return enc.resource && enc.resource.resourceType === 'Patient';
  })?.resource as Patient;

  const questionnaireResponse: QuestionnaireResponse = entry.find((entry) => {
    return entry.resource && entry.resource.resourceType === 'QuestionnaireResponse';
  })?.resource as QuestionnaireResponse;

  if (appointment === undefined) {
    throw new Error('Appointment could not be created');
  }
  if (encounter === undefined) {
    throw new Error('Encounter could not be created');
  }
  if (patient === undefined) {
    throw new Error('Patient could not be found');
  }
  if (questionnaireResponse === undefined) {
    throw new Error('QuestionnaireResponse could not be created');
  }

  if (questionnaireResponse.id === undefined) {
    throw new Error('QuestionnaireResponse does not have an ID');
  }

  console.log('successfully obtained resources from bundle');
  return {
    appointment,
    encounter,
    patient,
    questionnaire: questionnaireResponse,
    questionnaireResponseId: questionnaireResponse.id,
  };
};

const injectMetadataIfNeeded = (maybeMetadata: Appointment['meta']): Appointment['meta'] => {
  let appointmentMetadata: Appointment['meta'] = maybeMetadata;

  console.log('PLAYWRIGHT_SUITE_ID: ', process.env.PLAYWRIGHT_SUITE_ID);

  let shouldInjectTestMetadata = process.env.PLAYWRIGHT_SUITE_ID ?? false;

  if (maybeMetadata && shouldInjectTestMetadata) {
    const hasTestTagAlready =
      maybeMetadata.tag?.some((coding) => {
        return coding.system === E2E_TEST_RESOURCE_PROCESS_ID_SYSTEM;
      }) ?? false;
    shouldInjectTestMetadata = !hasTestTagAlready;
  }
  if (shouldInjectTestMetadata) {
    appointmentMetadata = {
      tag: [
        {
          system: E2E_TEST_RESOURCE_PROCESS_ID_SYSTEM,
          code: process.env.PLAYWRIGHT_SUITE_ID,
        },
      ],
    };
    console.log('using test metadata: ', JSON.stringify(appointmentMetadata, null, 2));
  }

  return appointmentMetadata;
};
