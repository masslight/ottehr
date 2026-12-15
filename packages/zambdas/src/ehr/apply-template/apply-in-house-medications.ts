import Oystehr, { BatchInputPostRequest } from '@oystehr/sdk';
import {
  Condition,
  Encounter,
  FhirResource,
  List,
  Medication,
  MedicationAdministration,
  MedicationRequest,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import { chartDataTagSystem } from 'utils/lib/fhir/constants';
import { resourceHasTagSystem } from 'utils/lib/fhir/helpers';
import {
  getCptCodesFromMA,
  getDosageUnitsAndRouteOfMedication,
  getMedicationName,
  getMediSpanIdForInteraction,
  searchRouteByCode,
} from 'utils/lib/fhir/medication-administration';
import {
  getMedicationInventoryConfig,
  getOrderCatalogMedicationId,
  getOrderInventoryLotId,
} from 'utils/lib/fhir/medication-inventory';
import { CODE_SYSTEM_ICD_10 } from 'utils/lib/helpers/rcm/constants';
import { Secrets } from 'utils/lib/secrets';
import {
  MEDICATION_ADMINISTRATION_OTHER_REASON_CODE,
  MEDICATION_ADMINISTRATION_REASON_CODE,
  MEDICATION_ORDER_INVENTORY_LOT_IDENTIFIER_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import {
  inHouseMedicationsMedicationApplianceRoutes,
  MedicationApplianceLocation,
  MedicationData,
} from 'utils/lib/types/api/medication-administration.types';
import {
  ResolvedSectionActions,
  TemplateSectionAction,
  TemplateWarning,
} from 'utils/lib/types/data/apply-template.types';
import { mapWithConcurrency } from 'utils/lib/utils/concurrency';
import { makeDiagnosisDTO } from '../../shared/chart-data';
import { findOrderCatalogMedication } from '../../shared/medication-inventory';
import { getMyPractitionerId } from '../../shared/practitioners';
import {
  createMedicationAdministrationResource,
  createMedicationRequest,
  MedicationAdministrationData,
} from '../create-update-medication-order/fhir-resources-creation';
import { isDiagnosisCondition, TemplateEncounterResource } from '../shared/template-helpers';
import { diagnosesFromReasonCode } from './helpers';

// Local const so that DEPRECATED system doesn't get imported from utils
const ICD_10_CODE_SYSTEM = 'http://hl7.org/fhir/sid/icd-10';
const IN_HOUSE_MEDICATION_PLAN_TAG_SYSTEM = chartDataTagSystem('in-house-medication-administration-template');

const MEDICATION_LOOKUP_CONCURRENCY = 5;

export const isInHouseMedicationTemplatePlan = (resource: FhirResource): resource is MedicationAdministration => {
  if (resource.resourceType !== 'MedicationAdministration') return false;
  return resourceHasTagSystem(resource, IN_HOUSE_MEDICATION_PLAN_TAG_SYSTEM);
};

interface ApplyInHouseMedicationPlansInput {
  templateList: List;
  encounter: Encounter;
  oystehr: Oystehr;
  userToken: string;
  secrets: Secrets | null;
  actions: ResolvedSectionActions;
  conditionRequests: BatchInputPostRequest<Condition>[];
  encounterResources: TemplateEncounterResource[];
}

interface ApplyInHouseMedicationPlansResult {
  warnings: TemplateWarning[];
  requests: BatchInputPostRequest<MedicationAdministration | MedicationRequest>[];
}

export async function applyInHouseMedicationPlans(
  input: ApplyInHouseMedicationPlansInput
): Promise<ApplyInHouseMedicationPlansResult> {
  const warnings: TemplateWarning[] = [];
  const sectionName = 'inHouseMedications' as const;
  const requests: BatchInputPostRequest<MedicationAdministration | MedicationRequest>[] = [];

  try {
    const { templateList, encounter, oystehr, secrets, userToken, actions, conditionRequests, encounterResources } =
      input;

    if (actions.inHouseMedications === 'skip') return { warnings: [], requests: [] };

    const templateContained = templateList.contained ?? [];

    const templateMedAdministrations = templateContained.filter((r): r is MedicationAdministration =>
      isInHouseMedicationTemplatePlan(r)
    );
    if (templateMedAdministrations.length === 0) return { warnings: [], requests: [] };

    const patientId = encounter.subject?.reference?.replace('Patient/', '');
    if (!patientId) {
      warnings.push({
        section: sectionName,
        message: 'Skipped in-house medication orders — encounter has no patient linked.',
      });
      return { warnings, requests: [] };
    }

    const encounterId = encounter.id;
    if (!encounterId) {
      warnings.push({
        section: sectionName,
        message: 'Skipped in-house medication orders — encounter has no ID.',
      });
      return { warnings, requests: [] };
    }

    const medicationsByIdMap = makeMedicationsByIdMap(templateContained);
    const dxUrlByCodeMap = makeDxConditionFullUrlByCodeMap(conditionRequests);
    type erxInteractionPromiseResponse = { interactionDetectedOrFailed: boolean; warnings: TemplateWarning[] };
    const requestsAndErxPromise: {
      liveMA: MedicationAdministration;
      liveMR: MedicationRequest;
      erxInteractionPromise: () => Promise<erxInteractionPromiseResponse>;
    }[] = [];

    // product said to use the person applying the template for the ordering provider
    const [currentUserProviderId, medicationResources] = await Promise.all([
      getMyPractitionerId(userToken, secrets),
      mapWithConcurrency(templateMedAdministrations, MEDICATION_LOOKUP_CONCURRENCY, async (templateMA) => {
        const medicationForMa = medicationsByIdMap.get(
          templateMA.medicationReference?.reference?.replace('#', '') ?? ''
        );
        const { route, dose } = getDosageUnitsAndRouteOfMedication(templateMA);
        const routeAppliance = searchRouteByCode(route, inHouseMedicationsMedicationApplianceRoutes);
        if (!medicationForMa || dose === undefined || !routeAppliance?.display) return undefined;
        return withoutSourceVisitLot(oystehr, medicationForMa);
      }),
    ]);

    for (const [templateMaIndex, templateMA] of templateMedAdministrations.entries()) {
      const containedMedId = templateMA.medicationReference?.reference?.replace('#', '');
      const medicationForMa = medicationsByIdMap.get(containedMedId ?? '');
      const medName = deriveMedicationName(containedMedId, medicationsByIdMap);

      if (!medicationForMa) {
        warnings.push({
          section: sectionName,
          message: `Skipped "${medName}" — medication information not found in template.`,
        });
        continue;
      }

      const { route, dose, units } = getDosageUnitsAndRouteOfMedication(templateMA);
      const routeAppliance = searchRouteByCode(route, inHouseMedicationsMedicationApplianceRoutes);

      if (dose === undefined) {
        warnings.push({
          section: sectionName,
          message: `Skipped "${medName}" — dose not found in template.`,
        });
        continue;
      }

      if (!routeAppliance || !routeAppliance.display) {
        warnings.push({
          section: sectionName,
          message: `Skipped "${medName}" — route of administration not found in template.`,
        });
        continue;
      }

      // MAs that were administered at template creation time will have this info but others will not. that's ok
      const siteCoding = templateMA.dosage?.site?.coding?.[0];
      const location: MedicationApplianceLocation | undefined = siteCoding?.code
        ? { code: siteCoding.code, display: siteCoding.display ?? '', system: siteCoding.system ?? '' }
        : undefined;

      const reasonNote = templateMA.note?.find((n) => n.authorString === MEDICATION_ADMINISTRATION_REASON_CODE)?.text;
      const otherReasonNote = templateMA.note?.find(
        (n) => n.authorString === MEDICATION_ADMINISTRATION_OTHER_REASON_CODE
      )?.text;

      const cptCodes = getCptCodesFromMA(templateMA);
      const associatedDx = getAssociatedDxFromMaAndRequests(
        templateMA,
        dxUrlByCodeMap,
        actions.diagnoses,
        encounterResources
      );

      const orderData: MedicationData = {
        patient: patientId,
        encounterId,
        route: routeAppliance.display,
        dose: dose,
        units,
        instructions: templateMA.dosage?.text,
        reason: reasonNote,
        otherReason: otherReasonNote,
        ...(cptCodes && cptCodes.length > 0 ? { cptCodes } : {}),
        ...(associatedDx ? { associatedDx } : {}),
      };

      const medicationResource = medicationResources[templateMaIndex]!;

      const medicationAdministrationData: MedicationAdministrationData = {
        orderData,
        status: 'in-progress',
        route: routeAppliance,
        location,
        medicationResource,
        createdProviderId: currentUserProviderId,
        orderedByProviderId: currentUserProviderId,
        dateTimeCreated: DateTime.now().toISO(), // the dateTimeCreated on the templateMA is not valid and needs to be replaced
      };

      const liveMA = createMedicationAdministrationResource(medicationAdministrationData);
      // interactions are passed as empty -- we disallow creation of templates with meds that have interactions, and the
      // erxInteractionPromise will be checked for every med on the template. If the promise does not detect interactions,
      // then the live MR is added to the request and can be added interaction free
      const liveMR = createMedicationRequest(
        orderData,
        { allergyInteractions: [], drugInteractions: [] },
        medicationResource
      );

      const erxInteractionPromise = async (): Promise<erxInteractionPromiseResponse> => {
        let interactionDetectedOrFailed = false;

        const drugId = getMediSpanIdForInteraction(medicationForMa);
        if (!drugId) {
          return {
            interactionDetectedOrFailed: true,
            warnings: [
              {
                section: sectionName,
                message: `Medication interaction could not be computed due to missing drug id. All medications will be skipped. Please add medications manually`,
              },
            ],
          };
        }

        // need to wrap this in a try catch cause the oystehr call could fail
        try {
          const erxInteractionsResponse = await oystehr.erx.checkPrecheckInteractions({
            patientId,
            drugId,
          });

          console.log(`this is erxInteractionResponse`, JSON.stringify(erxInteractionsResponse));
          interactionDetectedOrFailed =
            !!erxInteractionsResponse.allergies.length || !!erxInteractionsResponse.medications.length;
          return {
            interactionDetectedOrFailed,
            warnings: interactionDetectedOrFailed
              ? [
                  {
                    section: sectionName,
                    message: `Interaction detected. All medications will be skipped. Please add medications manually.`,
                  },
                ]
              : [],
          };
        } catch (e) {
          console.error('Something went wrong checking erx interactions for MedicationAdministration', e, {
            templateMaId: templateMA.id,
            medicationId: medicationForMa.id,
          });
          return {
            interactionDetectedOrFailed: true,
            warnings: [
              {
                section: sectionName,
                message: `Unable to determine medication interaction. All medications will be skipped. Please add medications manually.`,
              },
            ],
          };
        }
      };

      requestsAndErxPromise.push({ liveMA, liveMR, erxInteractionPromise });
    }

    // We will only apply templates for which there are no med interactions between the med on the template and the patient
    // if there is even a single interaction detected, then the meds section should effectively be skipped.
    const erxResponses = await Promise.all(requestsAndErxPromise.map((elm) => elm.erxInteractionPromise()));
    const failedErxResponse = erxResponses.find((resp) => resp.interactionDetectedOrFailed);
    if (failedErxResponse) {
      console.warn('Found a failed erx response');
      return { warnings: failedErxResponse.warnings, requests: [] };
    }

    requestsAndErxPromise.forEach((resp) => {
      const { liveMA, liveMR } = resp;
      requests.push({ method: 'POST', url: '/MedicationAdministration', resource: liveMA });
      requests.push({ method: 'POST', url: '/MedicationRequest', resource: liveMR });
    });
  } catch (err) {
    console.error('Encountered error in applyInHouseMedicationPlans', err);
    warnings.push({
      section: sectionName,
      message: 'Something went wrong applying in-house medication orders. Skipped.',
    });
    requests.length = 0;
  }

  return { warnings, requests };
}

const isInventoryTracked = async (oystehr: Oystehr, medication: Medication): Promise<boolean> => {
  const name = getMedicationName(medication);
  if (!getOrderCatalogMedicationId(medication) && !name) return false;
  try {
    const catalog = await findOrderCatalogMedication(oystehr, medication, name ?? '');
    return Boolean(catalog?.id && getMedicationInventoryConfig(catalog));
  } catch (error) {
    console.error('Could not read the catalog drug of a template medication; keeping its copied lot', error, {
      medicationId: medication.id,
    });
    return false;
  }
};

const withoutSourceVisitLot = async (oystehr: Oystehr, medication: Medication): Promise<Medication> => {
  const copy: Medication = { ...medication };
  if (getOrderInventoryLotId(copy)) {
    const remaining = copy.identifier?.filter(
      (identifier) => identifier.system !== MEDICATION_ORDER_INVENTORY_LOT_IDENTIFIER_SYSTEM
    );
    if (remaining?.length) copy.identifier = remaining;
    else delete copy.identifier;
  }
  if ((copy.batch || copy.manufacturer) && (await isInventoryTracked(oystehr, copy))) {
    delete copy.batch;
    delete copy.manufacturer;
  }
  return copy;
};

export const makeMedicationsByIdMap = (resources: FhirResource[]): Map<string, Medication> => {
  return new Map<string, Medication>(
    resources.filter((r): r is Medication => r.resourceType === 'Medication').map((med) => [med.id!, med])
  );
};

export const deriveMedicationName = (medicationId: string | undefined, medByIdMap: Map<string, Medication>): string => {
  const unknownMedicationName = 'Unknown medication';
  if (!medicationId || !medByIdMap.has(medicationId)) return unknownMedicationName;
  return getMedicationName(medByIdMap.get(medicationId)) ?? unknownMedicationName;
};

const makeDxConditionFullUrlByCodeMap = (requests: BatchInputPostRequest<Condition>[]): Map<string, string> => {
  const dxConditionRequests = requests.filter((r) => isDiagnosisCondition(r.resource));
  const dxConditionFullUrlByCodeMap = new Map<string, string>();
  for (const request of dxConditionRequests) {
    const resource = request.resource;
    const code = resource.code?.coding?.find(
      (coding) =>
        coding.system === CODE_SYSTEM_ICD_10 ||
        // legacy system
        coding.system === ICD_10_CODE_SYSTEM
    )?.code;
    if (!code) continue;
    if (!request.fullUrl) {
      console.warn(`Found a condition request with no fullUrl. Unexpected. Cannot associate Dx with code ${code}`);
      continue;
    }
    dxConditionFullUrlByCodeMap.set(code, request.fullUrl);
  }
  return dxConditionFullUrlByCodeMap;
};

export const getAssociatedDxFromMaAndRequests = (
  templateMa: MedicationAdministration,
  dxFullUrlByCodeMap: Map<string, string>,
  diagnosisSectionAction: TemplateSectionAction,
  encounterResources: TemplateEncounterResource[]
): string | undefined => {
  const dxDto = diagnosesFromReasonCode(templateMa)[0];
  if (!dxDto) return undefined;

  // if the dxDto is already on the encounter, and the Dx section action is anything other than overwrite,
  // we should try to match the Dx to the existing encounter Condition
  if (diagnosisSectionAction !== 'overwrite') {
    const encounterConditionsByCode = new Map<string, Condition>();
    encounterResources.forEach((res) => {
      const isDxConditionTypeCheck = (resource: TemplateEncounterResource): resource is Condition =>
        isDiagnosisCondition(resource);
      if (!isDxConditionTypeCheck(res)) return;

      // we don't actually care about isPrimary for this function call
      const encounterDxDto = makeDiagnosisDTO(res, false);
      encounterConditionsByCode.set(encounterDxDto.code, res);
    });

    if (encounterConditionsByCode.has(dxDto.code)) {
      const encounterCondition = encounterConditionsByCode.get(dxDto.code)!;
      return `Condition/${encounterCondition.id}`;
    }
  }

  // if the Dx section action were 'overwrite', we'd capture any newly made Conditions in the map here.
  // and this is also the fallback if the IHM's Condition is not currently on the Encounter.
  // we already expect that if no Condition is being created, and no Condition exists on the Encounter,
  // the created IHM will have no associated Dx.
  return dxFullUrlByCodeMap.get(dxDto.code);
};
