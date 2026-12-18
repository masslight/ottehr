import Oystehr from '@oystehr/sdk';
import { Immunization, Reference } from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { sanitizeStringForFhirCode } from 'utils/lib/fhir/helpers';
import {
  IMMUNIZATION_DATE_UNKNOWN,
  IMMUNIZATION_ENTERING_PROVIDER_CODE,
  IMMUNIZATION_EXTERNAL_SOURCES,
  IMMUNIZATION_INFORMATION_SOURCE_SYSTEM,
  IMMUNIZATION_ORIGIN_SYSTEM,
  IMMUNIZATION_SOURCE_UNSPECIFIED,
  immunizationPerformer,
  immunizationToRecord,
  isExternalImmunization,
} from 'utils/lib/fhir/immunization';
import { CVX_CODE_SYSTEM_URL, MVX_CODE_SYSTEM_URL } from 'utils/lib/types/api/medication-administration.constants';
import { RoleType } from 'utils/lib/types/api/user.types';
import { ExternalImmunizationDetails, GetPatientImmunizationsResponse } from 'utils/lib/types/data/immunization/types';
import {
  APIError,
  APIErrorCode,
  FHIR_RESOURCE_NOT_FOUND,
  INVALID_INPUT_ERROR,
  MISSING_REQUIRED_PARAMETERS,
} from 'utils/lib/types/errors';
import { callerHasRole } from '../../shared/auth';
import { ZambdaInput } from '../../shared/types/common';

/** Every active staff role: immunization records are read and written by clinical and front-desk staff alike. */
export const IMMUNIZATION_STAFF_ROLES = [
  RoleType.Administrator,
  RoleType.Manager,
  RoleType.Clinician,
  RoleType.Provider,
  RoleType.Staff,
  RoleType.CustomerSupport,
];

export async function assertImmunizationStaff(input: ZambdaInput, action: string): Promise<void> {
  if (!(await callerHasRole(input.headers?.Authorization, input.secrets, IMMUNIZATION_STAFF_ROLES))) {
    const error: APIError = { code: APIErrorCode.NOT_AUTHORIZED, message: `You are not permitted to ${action}.` };
    throw error;
  }
}

// FHIR id: letters, digits, '-' and '.', 1–64 characters; the only client input the record queries are built from
export const FHIR_ID = /^[A-Za-z0-9\-.]{1,64}$/;
const MAX_TEXT_LENGTH = 500;

export function validateFhirId(value: unknown, field: string): string {
  if (value === undefined || value === null || value === '') throw MISSING_REQUIRED_PARAMETERS([field]);
  if (typeof value !== 'string' || !FHIR_ID.test(value)) throw INVALID_INPUT_ERROR(`${field} is not a valid id`);
  return value;
}

function optionalText(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw INVALID_INPUT_ERROR(`${field} must be text`);
  const trimmed = value.trim();
  if (trimmed.length > MAX_TEXT_LENGTH)
    throw INVALID_INPUT_ERROR(`${field} is longer than ${MAX_TEXT_LENGTH} characters`);
  return trimmed || undefined;
}

function optionalCode(value: unknown, field: string): string | undefined {
  const text = optionalText(value, field);
  return text ? sanitizeStringForFhirCode(text) || undefined : undefined;
}

/** The external line's values, checked: the vaccine named, the date (when given) a real past date, the source known. */
export function validateExternalImmunizationDetails(body: any): ExternalImmunizationDetails {
  const name = optionalText(body?.vaccine?.name, 'vaccine.name');
  if (!name) throw MISSING_REQUIRED_PARAMETERS(['vaccine.name']);
  const id = body?.vaccine?.id ? validateFhirId(body.vaccine.id, 'vaccine.id') : undefined;
  const dateGiven = optionalText(body?.dateGiven, 'dateGiven');
  if (dateGiven) {
    const date = DateTime.fromISO(dateGiven);
    if (!date.isValid || date.year < 1900 || !/^\d{4}-\d{2}-\d{2}$/.test(dateGiven)) {
      throw INVALID_INPUT_ERROR(`Invalid date given, "${dateGiven}" is not a valid date`);
    }
    if (date.startOf('day') > DateTime.now().startOf('day')) {
      throw INVALID_INPUT_ERROR('The date given cannot be in the future');
    }
  }
  const source = optionalText(body?.source, 'source');
  if (source && !IMMUNIZATION_EXTERNAL_SOURCES.some((option) => option.value === source)) {
    throw INVALID_INPUT_ERROR(`Unknown source "${source}"`);
  }
  return {
    vaccine: { ...(id && { id }), name },
    cvx: optionalCode(body?.cvx, 'cvx'),
    dateGiven,
    place: optionalText(body?.place, 'place'),
    source: source as ExternalImmunizationDetails['source'],
    lot: optionalText(body?.lot, 'lot'),
    manufacturer: optionalText(body?.manufacturer, 'manufacturer'),
    mvx: optionalCode(body?.mvx, 'mvx'),
  };
}

/**
 * An external dose: an Immunization only (primarySource false, the source coded from CDC NIP001 and, where one matches, HL7 Immunization Origin), straight into the
 * history. No order, no stock, no billing. Without a date given, occurrenceString says the date is unknown.
 */
export function buildExternalImmunization(
  details: ExternalImmunizationDetails,
  patient: Reference,
  encounter: Reference,
  recorder: Reference,
  now: DateTime = DateTime.now()
): Immunization {
  const source = IMMUNIZATION_EXTERNAL_SOURCES.find((option) => option.value === details.source);
  const origin = source ?? IMMUNIZATION_SOURCE_UNSPECIFIED;
  return {
    resourceType: 'Immunization',
    status: 'completed',
    primarySource: false,
    reportOrigin: {
      coding: [
        { system: IMMUNIZATION_INFORMATION_SOURCE_SYSTEM, code: origin.code, display: origin.display },
        ...(source?.origin ? [{ system: IMMUNIZATION_ORIGIN_SYSTEM, ...source.origin }] : []),
      ],
      text: origin.label,
    },
    vaccineCode: {
      ...(details.cvx && { coding: [{ system: CVX_CODE_SYSTEM_URL, code: details.cvx }] }),
      text: details.vaccine.name,
    },
    patient,
    encounter,
    ...(details.dateGiven
      ? { occurrenceDateTime: details.dateGiven }
      : { occurrenceString: IMMUNIZATION_DATE_UNKNOWN }),
    recorded: now.toISO()!,
    ...(details.place && { location: { display: details.place } }),
    ...(details.lot && { lotNumber: details.lot }),
    ...((details.manufacturer || details.mvx) && {
      manufacturer: {
        ...(details.manufacturer && { display: details.manufacturer }),
        ...(details.mvx && { identifier: { system: MVX_CODE_SYSTEM_URL, value: details.mvx } }),
      },
    }),
    performer: [immunizationPerformer(recorder, IMMUNIZATION_ENTERING_PROVIDER_CODE)],
  };
}

/** What a removed external dose's note says; who removed it and when are the note's author and time. */
export const EXTERNAL_IMMUNIZATION_REMOVED_NOTE = 'Removed from the immunization history';

/**
 * Removing an external dose keeps the record, entered in error, with who removed it and when, so it leaves the
 * history without being lost. Only a dose administered externally that is still in this patient's history can be
 * removed: a dose given here follows its order, and another patient's record reads as not found.
 */
export function removeExternalImmunization(
  immunization: Immunization,
  patientId: string,
  removedBy: Reference,
  now: DateTime = DateTime.now()
): Immunization {
  if (immunization.patient?.reference !== `Patient/${patientId}`) throw FHIR_RESOURCE_NOT_FOUND('Immunization');
  if (!isExternalImmunization(immunization)) {
    throw INVALID_INPUT_ERROR('The record is not an externally administered immunization in the history');
  }
  return {
    ...immunization,
    status: 'entered-in-error',
    note: [
      ...(immunization.note ?? []),
      { text: EXTERNAL_IMMUNIZATION_REMOVED_NOTE, authorReference: removedBy, time: now.toISO()! },
    ],
  };
}

/** The patient's Immunization records; the query is fixed here, the patient id its only input. */
export const searchPatientImmunizations = (oystehr: Oystehr, patientId: string): Promise<Immunization[]> =>
  getAllFhirSearchPages<Immunization>(
    { resourceType: 'Immunization', params: [{ name: 'patient', value: `Patient/${patientId}` }] },
    oystehr
  );

const dateKey = (value: string | undefined): string => value ?? '';

/** Doses (given here and externally, newest first, undated last). */
export function buildPatientImmunizationsResponse(immunizations: Immunization[]): GetPatientImmunizationsResponse {
  const doses = immunizations.filter((immunization) => immunization.status === 'completed');
  return {
    immunizations: doses
      .map(immunizationToRecord)
      .sort(
        (a, b) =>
          dateKey(b.dateGiven).localeCompare(dateKey(a.dateGiven)) ||
          dateKey(b.recorded).localeCompare(dateKey(a.recorded))
      ),
  };
}
