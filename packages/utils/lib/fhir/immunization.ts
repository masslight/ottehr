import { Immunization, Reference } from 'fhir/r4b';
import { CVX_CODE_SYSTEM_URL, MVX_CODE_SYSTEM_URL } from '../types/api/medication-administration.constants';
import {
  ImmunizationActor,
  ImmunizationExternalSource,
  PatientImmunizationRecord,
} from '../types/data/immunization/types';
import { getCoding } from './helpers';
import { getIdFromReference } from './reference';
import { ottehrIdentifierSystem } from './systemUrls';

/**
 * The FHIR Immunization record of a dose. The order/MAR workflow keeps its MedicationAdministration; a dose given here
 * ALSO gets an Immunization (FHIR R4: "SHOULD also create and expose an equivalent Immunization instance"), linked to
 * the administration by this identifier. An external dose and a per-vaccine mark are Immunizations only. The forecast
 * engine, Flowsheets, the shot record and the registry read Immunization only.
 */
export const IMMUNIZATION_ADMINISTRATION_IDENTIFIER_SYSTEM = ottehrIdentifierSystem(
  'immunization-medication-administration'
);

/** Immunization.performer.function: HL7 v2 table 0443 (the FHIR immunization-function value set draws on it). */
export const IMMUNIZATION_PERFORMER_FUNCTION_SYSTEM = 'http://terminology.hl7.org/CodeSystem/v2-0443';
export const IMMUNIZATION_ADMINISTERING_PROVIDER_CODE = 'AP';
export const IMMUNIZATION_ORDERING_PROVIDER_CODE = 'OP';
/** Who recorded a mark; v2-0443 "Entering Provider". */
export const IMMUNIZATION_ENTERING_PROVIDER_CODE = 'EP';

/** CDC NIP001 "Immunization Information Source" (codes 00–08, PHIN VADS value set 2.16.840.1.114222.4.11.7450):
 * what registries take in RXA-9 for historical doses. */
export const IMMUNIZATION_INFORMATION_SOURCE_SYSTEM = 'urn:oid:2.16.840.1.114222.4.5.293';
/** The OID first written by mistake (it is CDC's PHC code system); doses saved with it still read. */
const LEGACY_IMMUNIZATION_INFORMATION_SOURCE_SYSTEM = 'urn:oid:2.16.840.1.114222.4.5.274';

const informationSourceCode = (immunization: Immunization): string | undefined =>
  getCoding(immunization.reportOrigin, IMMUNIZATION_INFORMATION_SOURCE_SYSTEM)?.code ??
  getCoding(immunization.reportOrigin, LEGACY_IMMUNIZATION_INFORMATION_SOURCE_SYSTEM)?.code;

/** HL7 Immunization Origin: FHIR's own, coarser list for reportOrigin, written next to the NIP001 code. */
export const IMMUNIZATION_ORIGIN_SYSTEM = 'http://terminology.hl7.org/CodeSystem/immunization-origin';

export interface ImmunizationSourceOption {
  value: ImmunizationExternalSource;
  /** The NIP001 code and its display. */
  code: string;
  display: string;
  /** How the source blank reads it, suiting children and adults alike. */
  label: string;
  /** The HL7 Immunization Origin code, where one matches. */
  origin?: { code: string; display: string };
}

export const IMMUNIZATION_EXTERNAL_SOURCES: readonly ImmunizationSourceOption[] = [
  {
    value: 'written-record',
    code: '03',
    display: "Historical information - from parent's written record",
    label: 'a written record',
    origin: { code: 'record', display: 'Written Record' },
  },
  {
    value: 'other-provider',
    code: '02',
    display: 'Historical information - from other provider',
    label: "another provider's records",
    origin: { code: 'provider', display: 'Other Provider' },
  },
  {
    value: 'recall',
    code: '04',
    display: "Historical information - from parent's recall",
    label: "the patient's or family's recall",
    origin: { code: 'recall', display: 'Parent/Guardian/Patient Recall' },
  },
  {
    value: 'other-registry',
    code: '05',
    display: 'Historical information - from other registry',
    label: 'another registry',
    origin: { code: 'jurisdiction', display: 'Jurisdictional IIS' },
  },
  {
    value: 'school-record',
    code: '07',
    display: 'Historical information - from school record',
    label: 'a school record',
    origin: { code: 'school', display: 'School Record' },
  },
  {
    value: 'birth-certificate',
    code: '06',
    display: 'Historical information - from birth certificate',
    label: 'a birth certificate',
    origin: { code: 'record', display: 'Written Record' },
  },
  {
    value: 'public-agency',
    code: '08',
    display: 'Historical information - from public agency',
    label: 'a public agency',
  },
];

/** The source sent when the line's source blank is empty. */
export const IMMUNIZATION_SOURCE_UNSPECIFIED = {
  code: '01',
  display: 'Historical information - source unspecified',
  label: 'source unspecified',
} as const;

/** Written when the date an external dose was given is not known: Immunization.occurrence[x] is required. */
export const IMMUNIZATION_DATE_UNKNOWN = 'unknown';

export const getImmunizationAdministrationId = (immunization: Immunization): string | undefined =>
  immunization.identifier?.find((identifier) => identifier.system === IMMUNIZATION_ADMINISTRATION_IDENTIFIER_SYSTEM)
    ?.value;

/** A dose administered externally that is in the history: reported to us, not given here, and not removed. */
export const isExternalImmunization = (immunization: Immunization): boolean =>
  immunization.status === 'completed' &&
  immunization.primarySource === false &&
  getImmunizationAdministrationId(immunization) === undefined;

const actorFromReference = (reference: Reference | undefined): ImmunizationActor | undefined =>
  reference ? { id: getIdFromReference(reference.reference), name: reference.display ?? '' } : undefined;

const performerActor = (immunization: Immunization, functionCode: string): ImmunizationActor | undefined =>
  actorFromReference(
    immunization.performer?.find(
      (performer) => getCoding(performer.function, IMMUNIZATION_PERFORMER_FUNCTION_SYSTEM)?.code === functionCode
    )?.actor
  );

export const immunizationPerformer = (
  actor: Reference,
  functionCode: string
): NonNullable<Immunization['performer']>[number] => ({
  function: { coding: [{ system: IMMUNIZATION_PERFORMER_FUNCTION_SYSTEM, code: functionCode }] },
  actor,
});

const sourceFromReportOrigin = (immunization: Immunization): PatientImmunizationRecord['source'] | undefined => {
  const code = informationSourceCode(immunization);
  if (!code) return undefined;
  return IMMUNIZATION_EXTERNAL_SOURCES.find((source) => source.code === code)?.value ?? 'unspecified';
};

/** A dose record for the history, the engine and the shot record; undated external doses say so. */
export function immunizationToRecord(immunization: Immunization): PatientImmunizationRecord {
  const external = immunization.primarySource === false;
  const dateGiven = immunization.occurrenceDateTime;
  return {
    id: immunization.id!,
    vaccineName:
      immunization.vaccineCode.text ?? getCoding(immunization.vaccineCode, CVX_CODE_SYSTEM_URL)?.display ?? '',
    cvx: getCoding(immunization.vaccineCode, CVX_CODE_SYSTEM_URL)?.code,
    external,
    dateGiven,
    dateUnknown: !dateGiven,
    administeredBy: performerActor(immunization, IMMUNIZATION_ADMINISTERING_PROVIDER_CODE),
    place: immunization.location?.display,
    source: external ? sourceFromReportOrigin(immunization) ?? 'unspecified' : undefined,
    sourceCode: external ? informationSourceCode(immunization) ?? IMMUNIZATION_SOURCE_UNSPECIFIED.code : undefined,
    lot: immunization.lotNumber,
    expirationDate: immunization.expirationDate,
    manufacturer: immunization.manufacturer?.display,
    mvx:
      immunization.manufacturer?.identifier?.system === MVX_CODE_SYSTEM_URL
        ? immunization.manufacturer.identifier.value
        : undefined,
    medicationAdministrationId: getImmunizationAdministrationId(immunization),
    encounterId: getIdFromReference(immunization.encounter?.reference, 'Encounter'),
    recorded: immunization.recorded,
  };
}
