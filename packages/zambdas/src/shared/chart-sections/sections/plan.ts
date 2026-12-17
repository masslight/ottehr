import { FhirResource, MedicationRequest, Patient, Practitioner, QuestionnaireResponse } from 'fhir/r4b';
import { ERX_MEDICATION_META_TAG_CODE, PRESCRIPTION_ERX_PHARMACY_URL } from 'utils/lib/fhir/constants';
import { SCHOOL_WORK_NOTE } from 'utils/lib/types/data/paperwork/paperwork.constants';
import { makePreferredPharmacies } from '../../chart-data/preferred-pharmacies';
import {
  encounterScopedSearch,
  encounterSubjectScopedSearchUrl,
  patientScopedSearch,
} from '../../chart-data/search-requests';
import { mapChartResources } from '../map';
import { ChartSectionDefinition } from '../types';

/** Disposition, patient instructions, school/work excuses and prescriptions of this visit. */
export const planSection: ChartSectionDefinition<'plan'> = {
  section: 'plan',
  requests: (encounterId) => [
    encounterScopedSearch('ServiceRequest', encounterId, { _tag: 'disposition-follow-up,sub-follow-up' }),
    encounterScopedSearch('Communication', encounterId, { _tag: 'patient-instruction', _sort: '-sent' }),
    encounterScopedSearch('DocumentReference', encounterId, { _tag: SCHOOL_WORK_NOTE }),
    // The intake paperwork names the preferred pharmacy; the Patient contains the pharmacy Organizations.
    encounterScopedSearch('QuestionnaireResponse', encounterId),
    { method: 'GET', url: encounterSubjectScopedSearchUrl('Patient', null, encounterId) },
    // All of the patient's prescriptions: this visit's are listed, and every one's pharmacy is sent to before.
    patientScopedSearch('MedicationRequest', encounterId, {
      _tag: ERX_MEDICATION_META_TAG_CODE,
      _include: 'MedicationRequest:requester',
    }),
  ],
  build: async ({ encounter, encounterId }, resources) => {
    // The patient's prescriptions, from every visit.
    const prescriptions = resources.filter((r): r is MedicationRequest => r.resourceType === 'MedicationRequest');
    // The pharmacies any of them went to, newest first, once each.
    const pharmaciesSentTo = [
      ...new Set(
        [...prescriptions]
          .sort((a, b) => (b.authoredOn ?? '').localeCompare(a.authoredOn ?? ''))
          .flatMap(
            (prescription) =>
              prescription.extension
                ?.find((extension) => extension.url === PRESCRIPTION_ERX_PHARMACY_URL)
                ?.extension?.find((extension) => extension.url === 'id')?.valueString ?? []
          )
      ),
    ];
    // Leave out prescriptions from the patient's other visits, so only this visit's are listed.
    const isOtherVisitPrescription = (r: FhirResource): boolean =>
      r.resourceType === 'MedicationRequest' && r.encounter?.reference !== `Encounter/${encounterId}`;
    const mapped = mapChartResources(
      encounter,
      resources.filter((r) => !isOtherVisitPrescription(r)),
      encounterId,
      {
        instructions: [],
        schoolWorkNotes: [],
        prescribedMedications: [],
      }
    );
    const patient = resources.find((r): r is Patient => r.resourceType === 'Patient');
    const questionnaireResponse = resources.find(
      (r): r is QuestionnaireResponse => r.resourceType === 'QuestionnaireResponse'
    );
    return {
      disposition: mapped.disposition,
      instructions: mapped.instructions ?? [],
      schoolWorkNotes: mapped.schoolWorkNotes ?? [],
      prescribedMedications: mapped.prescribedMedications ?? [],
      preferredPharmacies: makePreferredPharmacies(patient, questionnaireResponse),
      pharmaciesSentTo,
      prescribedMedicationsRequesterPractitioners: resources.filter(
        (r): r is Practitioner => r.resourceType === 'Practitioner'
      ),
    };
  },
};
