import { BatchInputDeleteRequest, BatchInputGetRequest, BatchInputPutRequest, BatchInputRequest } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Operation } from 'fast-json-patch';
import {
  AllergyIntolerance,
  Appointment,
  Bundle,
  ClinicalImpression,
  Communication,
  Condition,
  DocumentReference,
  Encounter,
  FhirResource,
  MedicationStatement,
  Observation,
  Patient,
  Procedure,
  ServiceRequest,
  Task,
} from 'fhir/r4b';
import { getPatchBinary } from 'utils/lib/fhir/resourcePatch';
import { createCancellationTagOperations } from 'utils/lib/helpers/cancellation-meta.helper';
import {
  AllergyDTO,
  CommunicationDTO,
  CPTCodeDTO,
  ExamObservationDTO,
  MedicalConditionDTO,
  MedicationDTO,
  ProcedureDTO,
} from 'utils/lib/types/api/chart-data/chart-data.types';
import { ObservationDTO } from 'utils/lib/types/data/screening-questions/types';
import { FHIR_RESOURCE_IS_GONE } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import {
  chartDataResourceHasMetaTagByCode,
  deleteEncounterAddendumNote,
  deleteEncounterDiagnoses,
  findAccidentConditions,
  updateEncounterDischargeDisposition,
} from '../../shared/chart-data';
import { getEncounterAndRelatedResources } from '../../shared/chart-data/encounter-resources';
import { runChartDataPostChangeTasks } from '../../shared/chart-data/post-change-tasks';
import { orphanedProcedureDiagnoses } from '../../shared/chart-data/procedure-diagnoses';
import { createFindResourceRequestByPatientField } from '../../shared/chart-data/search-requests';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { parseCreatedResourcesBundle } from '../../shared/resources.helpers';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { deleteZ3Object } from '../../shared/z3Utils';
import { assertVisitAllowsOrders } from '../easy-chart-shared/visit-lock';
import { deleteResourceRequest } from './helpers';
import { validateRequestParameters } from './validateRequestParameters';

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let m2mToken: string;

type ChartData =
  | AllergyIntolerance
  | ClinicalImpression
  | Communication
  | Condition
  | DocumentReference
  | MedicationStatement
  | Observation
  | Procedure
  | ServiceRequest
  | Task;

export const index = wrapHandler('delete-chart-data', async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  try {
    console.log('Validating input');
    const {
      encounterId,
      chiefComplaint,
      historyOfPresentIllness,
      mechanismOfInjury,
      ros,
      conditions,
      medications,
      allergies,
      surgicalHistoryNote,
      surgicalHistory,
      observations,
      episodeOfCare,
      secrets,
      examObservations,
      rosObservations,
      medicalDecision,
      cptCodes,
      emCode,
      instructions,
      disposition,
      diagnosis,
      schoolWorkNotes,
      addendumNote,
      notes,
      vitalsObservations,
      procedures,
      cleanupProcedureDiagnoses,
      accident,
    } = validateRequestParameters(input);

    m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);

    const oystehr = createClinicalOystehrClient(m2mToken, secrets);

    await assertVisitAllowsOrders(oystehr, encounterId, 'delete-chart-data');

    // 0. get encounter
    console.log(`Getting encounter ${encounterId}`);
    const allResources = await getEncounterAndRelatedResources(oystehr, encounterId, {
      includeProcedureDependencies: cleanupProcedureDiagnoses && Boolean(procedures?.length),
    });
    const encounter = allResources.filter((resource) => resource.resourceType === 'Encounter')[0] as Encounter;
    if (encounter === undefined) throw new Error(`Encounter with ID ${encounterId} must exist... `);
    console.log(`Got encounter with id ${encounter.id}`);

    // 1. get patient from encounter
    const patient = allResources.filter((resource) => resource.resourceType === 'Patient')[0] as Patient;
    if (patient === undefined) throw new Error(`Encounter  ${encounter.id} must be associated with a patient... `);
    console.log(`Got patient with id ${patient.id}`);

    const deleteOrUpdateRequests: (
      | BatchInputDeleteRequest
      | BatchInputPutRequest<ChartData>
      | BatchInputRequest<ChartData>
    )[] = [];
    const updateEncounterOperations: Operation[] = [];
    const patientEducationDocumentReferenceIdsToDelete = new Set<string>();

    // 2. delete  Medical Condition associated with chief complaint
    if (chiefComplaint) {
      deleteOrUpdateRequests.push(deleteResourceRequest('Condition', chiefComplaint.resourceId!));
    }
    if (historyOfPresentIllness) {
      deleteOrUpdateRequests.push(deleteResourceRequest('Condition', historyOfPresentIllness.resourceId!));
    }
    if (mechanismOfInjury) {
      deleteOrUpdateRequests.push(deleteResourceRequest('Condition', mechanismOfInjury.resourceId!));
    }
    if (ros) {
      deleteOrUpdateRequests.push(deleteResourceRequest('Condition', ros.resourceId!));
    }

    // 3. delete Medical Conditions
    conditions?.forEach((element: MedicalConditionDTO) => {
      deleteOrUpdateRequests.push(deleteResourceRequest('Condition', element.resourceId!));
    });

    // 5. delete Allergies
    allergies?.forEach((element: AllergyDTO) => {
      deleteOrUpdateRequests.push(deleteResourceRequest('AllergyIntolerance', element.resourceId!));
    });

    if (surgicalHistoryNote) {
      deleteOrUpdateRequests.push(deleteResourceRequest('Procedure', surgicalHistoryNote.resourceId!));
    }

    // 6. delete Procedures
    surgicalHistory?.forEach((element: CPTCodeDTO) => {
      deleteOrUpdateRequests.push(deleteResourceRequest('Procedure', element.resourceId!));
    });

    // 7. delete Observations
    observations?.forEach((element: ObservationDTO) => {
      deleteOrUpdateRequests.push(deleteResourceRequest('Observation', element.resourceId!));
    });

    // 8. delete ExamObservations
    examObservations?.forEach((element: ExamObservationDTO) => {
      deleteOrUpdateRequests.push(deleteResourceRequest('Observation', element.resourceId!));
    });

    // 8b. delete ROS Observations
    rosObservations?.forEach((element: ExamObservationDTO) => {
      deleteOrUpdateRequests.push(deleteResourceRequest('Observation', element.resourceId!));
    });

    // 9. delete ClinicalImpression
    if (medicalDecision) {
      deleteOrUpdateRequests.push(deleteResourceRequest('ClinicalImpression', medicalDecision.resourceId!));
    }

    // 10. delete cpt-codes Procedures
    cptCodes?.forEach((cptCode: CPTCodeDTO) => {
      deleteOrUpdateRequests.push(deleteResourceRequest('Procedure', cptCode.resourceId!));
    });

    if (emCode) {
      deleteOrUpdateRequests.push(deleteResourceRequest('Procedure', emCode.resourceId!));
    }

    // 11. delete Communications
    instructions?.forEach((element: CommunicationDTO) => {
      deleteOrUpdateRequests.push(deleteResourceRequest('Communication', element.resourceId!));
      if (element.educationDocRefId) {
        patientEducationDocumentReferenceIdsToDelete.add(element.educationDocRefId);
        deleteOrUpdateRequests.push(deleteResourceRequest('DocumentReference', element.educationDocRefId));
      }
    });

    // 12. delete disposition ServiceRequests and encounter properties
    if (disposition) {
      updateEncounterOperations.push(updateEncounterDischargeDisposition(encounter, undefined));
      // deletes all ServiceRequest attached to encounter
      allResources.forEach((resource) => {
        if (
          resource.resourceType === 'ServiceRequest' &&
          (chartDataResourceHasMetaTagByCode(resource, 'disposition-follow-up') ||
            chartDataResourceHasMetaTagByCode(resource, 'sub-follow-up'))
        ) {
          deleteOrUpdateRequests.push(deleteResourceRequest('ServiceRequest', resource.id!));
        }
      });
    }

    // 13. delete diagnosis Conditions and Encounter properties
    const orphanedDiagnoses = cleanupProcedureDiagnoses
      ? orphanedProcedureDiagnoses(
          encounter,
          allResources,
          (procedures ?? []).map((procedure) => ({ ...procedure, diagnoses: [] }))
        )
      : [];
    const deletedDiagnosisIds = [
      ...new Set([
        ...(diagnosis ?? []).flatMap((element) => (element.resourceId ? [element.resourceId] : [])),
        ...orphanedDiagnoses.map((condition) => condition.id!),
      ]),
    ];
    updateEncounterOperations.push(...deleteEncounterDiagnoses(encounter, deletedDiagnosisIds));
    deletedDiagnosisIds.forEach((id) => deleteOrUpdateRequests.push(deleteResourceRequest('Condition', id)));

    if (addendumNote) {
      updateEncounterOperations.push(...deleteEncounterAddendumNote(encounter));
    }

    // 14. delete school-work excuse note DocumentReference resource
    schoolWorkNotes?.forEach((element) => {
      const documentReference = allResources.find((resource) => resource.id === element.id);
      if (documentReference) {
        deleteOrUpdateRequests.push(deleteResourceRequest('DocumentReference', documentReference.id!));
      }
    });

    // 15. delete notes
    notes?.forEach((element) => {
      deleteOrUpdateRequests.push(deleteResourceRequest('Communication', element.resourceId!));
    });

    // 16. delete vitalsObservations
    vitalsObservations?.forEach((element) => {
      deleteOrUpdateRequests.push(deleteResourceRequest('Observation', element.resourceId!));
    });

    // 18. mark procedures as entered-in-error (cancel)
    procedures?.forEach((procedure: ProcedureDTO) => {
      // Find the ServiceRequest for this procedure
      const procedureServiceRequest = allResources.find(
        (resource) => resource.resourceType === 'ServiceRequest' && resource.id === procedure.resourceId
      ) as ServiceRequest | undefined;

      if (procedureServiceRequest) {
        const currentStatus = procedureServiceRequest.status;
        console.log(`Cancelling procedure ${procedure.resourceId}, saving previous status '${currentStatus}'`);

        // Use helper to create cancellation tag operations and status update
        const patchOperations = [
          ...createCancellationTagOperations(currentStatus, procedureServiceRequest.meta),
          { op: 'replace' as const, path: '/status', value: 'entered-in-error' },
        ];

        // Mark as entered-in-error instead of deleting
        deleteOrUpdateRequests.push(
          getPatchBinary({
            resourceId: procedure.resourceId!,
            resourceType: 'ServiceRequest',
            patchOperations,
          })
        );
      }
    });

    episodeOfCare?.forEach((element) => {
      deleteOrUpdateRequests.push(deleteResourceRequest('EpisodeOfCare', element.resourceId!));
    });

    if (accident) {
      const accidentIds = new Set(
        [...findAccidentConditions(allResources).map((condition) => condition.id), accident.resourceId].filter(
          (id): id is string => id != null
        )
      );
      accidentIds.forEach((id) => deleteOrUpdateRequests.push(deleteResourceRequest('Condition', id)));
    }

    if (updateEncounterOperations.length > 0) {
      deleteOrUpdateRequests.push(
        getPatchBinary({
          resourceId: encounterId,
          resourceType: 'Encounter',
          patchOperations: updateEncounterOperations,
        })
      );
    }

    const specialRulesDeletions = new Promise((resolve, reject) => {
      // if no resources for special deletion rules were provided - resolve immediately
      if (!medications?.length) {
        resolve(true);
        return;
      }

      const getRequests: BatchInputGetRequest[] = [];
      const specialDeleteOrUpdateRequests: BatchInputRequest<FhirResource>[] = [];
      const request = createFindResourceRequestByPatientField(patient.id, 'MedicationStatement', 'subject');
      request.url += '&_id=';

      // 4. delete Current Medications
      medications?.forEach((element: MedicationDTO, i) => {
        request.url += `${element.resourceId}${i === medications.length - 1 ? '' : ','}`;
      });
      getRequests.push(request);
      oystehr.fhir
        .transaction({
          requests: getRequests,
        })
        .then((results) => {
          const resources = parseCreatedResourcesBundle(parseCreatedResourcesBundle(results as Bundle)[0] as Bundle);
          resources.forEach((res) => {
            if (res.resourceType === 'MedicationStatement') {
              // for medications from current encounter - remove entirely
              if ((<MedicationStatement>res).context?.reference === `Encounter/${encounter.id}`) {
                specialDeleteOrUpdateRequests.push(deleteResourceRequest('MedicationStatement', res.id!));
              } else {
                // otherwise only remove from current medications - mark as not active
                specialDeleteOrUpdateRequests.push(
                  getPatchBinary({
                    resourceId: res.id!,
                    resourceType: 'MedicationStatement',
                    patchOperations: [{ op: 'replace', path: '/status', value: 'completed' }],
                  })
                );
              }
            }
          });

          oystehr.fhir.transaction({ requests: specialDeleteOrUpdateRequests }).then(resolve).catch(reject);
        })
        .catch(reject);
    });

    console.log('Starting a transaction update of chart data...');
    await Promise.all([
      oystehr.fhir.transaction({
        requests: deleteOrUpdateRequests.filter((request) => !request.url.endsWith('undefined')),
      }),
      specialRulesDeletions,
    ]);
    console.log('Updated chart data as a transaction');

    const appointment = allResources.find((res): res is Appointment => res.resourceType === 'Appointment');
    await runChartDataPostChangeTasks(oystehr, addendumNote, notes, encounter, appointment);

    // perform deleting z3 pdf objects after deleting all fhir resources
    if (schoolWorkNotes) {
      for (const schoolWorkNote of schoolWorkNotes) {
        const documentReference = allResources.find((resource) => resource.id === schoolWorkNote.id) as
          | DocumentReference
          | undefined;
        const fileUrl = documentReference?.content?.[0]?.attachment.url;
        if (fileUrl) await deleteZ3Object(fileUrl, m2mToken);
      }
    }

    for (const documentReferenceId of patientEducationDocumentReferenceIdsToDelete) {
      const documentReference = allResources.find((resource) => resource.id === documentReferenceId) as
        | DocumentReference
        | undefined;
      const fileUrl = documentReference?.content?.[0]?.attachment.url;
      if (fileUrl) await deleteZ3Object(fileUrl, m2mToken);
    }

    return {
      body: JSON.stringify({
        patientId: patient.id,
      }),
      statusCode: 200,
    };
  } catch (error: any) {
    console.log(error);
    let errorToUse = error;
    if (error.name === 'OystehrFHIRError' && error.code === 410) {
      errorToUse = FHIR_RESOURCE_IS_GONE();
    }
    throw errorToUse;
  }
});
