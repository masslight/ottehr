/**
 * What each `_include` a zambda asks for can bring back in an Ottehr project, keyed by `Source:search-param`.
 *
 * An `_include` names a reference, not the type behind it, and nothing in the code says which types that reference
 * points at, so the analyzer reads them from here. An include that is not listed is reported as unresolved: add it
 * with the resource types the reference holds in practice, which is often fewer than FHIR allows (an Appointment's
 * `actor` may be a Device in FHIR, never in Ottehr).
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
