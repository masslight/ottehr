import referenceTargets from './fhir-reference-targets.json';

/**
 * What each reference search parameter may point at in FHIR R4B, keyed by `Source:search-param`; `'*'` is any
 * resource type. Generated from the specification's search-parameters.json. An `_include` names a reference, not
 * the type behind it, so this is where the analyzer reads what the include can bring back.
 */
export const REFERENCE_TARGETS = referenceTargets.targets as Record<string, string[] | '*'>;

/**
 * What an `_include` brings back in an Ottehr project, where that is narrower than what FHIR allows (an
 * Appointment's `actor` may be a Device in FHIR, never in Ottehr), keyed by `Source:search-param`. An entry here is
 * used in place of the specification's.
 *
 * It is also the only place to bound a reference that FHIR lets point at anything (`Task:based-on`): the analyzer
 * reports an `_include` on one as unresolved until it is listed here.
 *
 * `_revinclude` needs no entry: `Task:based-on` names the type it returns.
 */
export const INCLUDE_TARGETS: Record<string, string[]> = {
  'Appointment:actor': ['Patient', 'Location', 'Practitioner', 'HealthcareService'],
  'Appointment:location': ['Location'],
  'Appointment:patient': ['Patient'],
  'Communication:sender': ['RelatedPerson'],
  'DeviceRequest:requester': ['Practitioner'],
  'HealthcareService:location': ['Location'],
  'MedicationAdministration:performer': ['Practitioner'],
  'MedicationAdministration:subject': ['Patient'],
  'Observation:performer': ['Practitioner'],
  'PractitionerRole:practitioner': ['Practitioner'],
  'ServiceRequest:instantiates-canonical': ['ActivityDefinition'],
  'ServiceRequest:requester': ['Practitioner'],
};
