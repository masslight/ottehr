import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import {
  ActivityDefinition,
  Condition,
  Encounter,
  FhirResource,
  List,
  Medication,
  MedicationAdministration,
  MedicationRequest,
  Patient,
  Procedure,
  ServiceRequest,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import {
  chartDataTagSystem,
  GLOBAL_TEMPLATE_IN_PERSON_CODE_SYSTEM,
  GLOBAL_TEMPLATE_META_TAG_CODE_SYSTEM,
} from 'utils/lib/fhir/constants';
import {
  makeOptimisticLockIfMatchHeader,
  resourceHasTagSystem,
  transactionWasSuccessful,
  withVersionConflictRetries,
} from 'utils/lib/fhir/helpers';
import { isInHouseMedicationOrder } from 'utils/lib/fhir/medication-administration';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { isExternalLabServiceRequest, isPSCOrder } from 'utils/lib/helpers/labs/helpers';
import { CODE_SYSTEM_ICD_10 } from 'utils/lib/helpers/rcm/constants';
import { examConfig } from 'utils/lib/ottehr-config/examination';
import { getSecret, SecretsKeys } from 'utils/lib/secrets';
import {
  INTERACTIONS_UNAVAILABLE,
  MEDICATION_ADMINISTRATION_IN_PERSON_RESOURCE_SYSTEM,
} from 'utils/lib/types/api/medication-administration.constants';
import { AdminCreateTemplateInput, AdminCreateTemplateOutput } from 'utils/lib/types/data/admin-template.types';
import { TemplateWarning } from 'utils/lib/types/data/apply-template.types';
import {
  IN_HOUSE_TEST_CODE_SYSTEM,
  REPEAT_TEST_ORDER_DETAIL_TAG_CONFIG,
} from 'utils/lib/types/data/in-house/in-house.constants';
import {
  OYSTEHR_LAB_GUID_SYSTEM,
  OYSTEHR_LAB_OI_CODE_SYSTEM,
  PSC_HOLD_CONFIG,
} from 'utils/lib/types/data/labs/labs.constants';
import { APIErrorCode } from 'utils/lib/types/errors';
import { v4 as uuidV4 } from 'uuid';
import { z } from 'zod';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { isDmeBillingProcedure } from '../../shared/dme';
import { createClinicalOystehrClient } from '../../shared/helpers';
import { topLevelCatch } from '../../shared/lambda';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { validateWithSchema } from '../../shared/validation';
import { fetchEncounterDmeBillingProcedureIds } from '../dme/shared/order-helpers';
import { labOrderCommunicationType } from '../lab/external/get-lab-orders/helpers';
import { AD_CANONICAL_URL_BASE } from '../lab/shared/in-house-labs';
import {
  findHolderList,
  getTemplateEncounterBundle,
  hasTemplateRelevantTag,
  isDiagnosisCondition,
  isInHouseLabRepeatTestCptCode,
  isPatientEducationCommunication,
  TemplateEncounterResource,
} from '../shared/template-helpers';

export const AdminCreateTemplateSchema = z.object({
  encounterId: z.string().uuid(),
  templateName: z.string().trim().min(1),
});

// Local const so that DEPRECATED system doesn't get imported from utils
const ICD_10_CODE_SYSTEM = 'http://hl7.org/fhir/sid/icd-10';

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let m2mToken: string;

export const index = wrapHandler(
  'admin-create-template',
  async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
    try {
      const validatedInput = validateWithSchema(AdminCreateTemplateSchema, input);

      const { secrets } = validatedInput;
      m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
      const oystehr = createClinicalOystehrClient(m2mToken, secrets);

      const result = await performEffect(validatedInput, oystehr);

      return {
        statusCode: 200,
        body: JSON.stringify(result),
      };
    } catch (error: unknown) {
      const ENVIRONMENT = getSecret(SecretsKeys.ENVIRONMENT, input.secrets);
      return topLevelCatch('admin-create-template', error, ENVIRONMENT);
    }
  }
);

// Throws a 400 (APIErrorCode.ALREADY_EXISTS) when a global template already uses this name.
//
// The FHIR `title` string search is case-insensitive and matches from the start of the string, so it
// can over-match (e.g. "Asthma" would match a search for "Asth"); we re-check the exact title in
// code, trimmed and case-insensitively, so "ASTHMA" and "asthma " count as the same name. Results
// are scoped to real global templates via the holder-list reverse chain (`_has:List:item:_tag`), the
// same relationship apply-template keys on, rather than any List that happens to share the title.
export const assertTemplateNameAvailable = async (oystehr: Oystehr, templateName: string): Promise<void> => {
  const candidates = (
    await oystehr.fhir.search<List>({
      resourceType: 'List',
      params: [
        { name: 'title', value: templateName },
        { name: '_has:List:item:_tag', value: `${GLOBAL_TEMPLATE_META_TAG_CODE_SYSTEM}|` },
      ],
    })
  ).unbundle();

  const normalizedName = templateName.trim().toLowerCase();
  const nameIsTaken = candidates.some((list) => (list.title ?? '').trim().toLowerCase() === normalizedName);

  if (nameIsTaken) {
    throw {
      code: APIErrorCode.ALREADY_EXISTS,
      message: `A template named "${templateName}" already exists. Choose a different name, or update the existing template.`,
    };
  }
};

const performEffect = async (
  validatedInput: AdminCreateTemplateInput & Pick<ZambdaInput, 'secrets'>,
  oystehr: Oystehr
): Promise<AdminCreateTemplateOutput> => {
  const { encounterId, templateName } = validatedInput;
  const warnings: TemplateWarning[] = [];

  // Reject up front if a template with this name already exists. Template titles aren't unique at
  // the FHIR level, so without this two templates can be saved under the same name — which then
  // breaks apply-template, whose lookup is by title (HOST-1262). Failing fast here also avoids doing
  // the expensive encounter-bundle work for a create that can't succeed.
  await assertTemplateNameAvailable(oystehr, templateName);

  // Fetch encounter with all related clinical resources
  const [initialEncounterBundle, dmeBillingProcedureIds] = await Promise.all([
    getTemplateEncounterBundle(oystehr, encounterId),
    fetchEncounterDmeBillingProcedureIds(encounterId, oystehr),
  ]);
  let encounterBundle = initialEncounterBundle;

  if (!encounterBundle.length) {
    throw new Error('No entries found in encounter bundle, cannot make a template');
  }

  const oldEncounter = encounterBundle.find((resource) => resource.resourceType === 'Encounter') as Encounter;
  if (!oldEncounter) {
    throw new Error('Unexpectedly found no Encounter when preparing template');
  }

  const inHouseMedicationOrderReferences = new Set(
    encounterBundle
      .filter(
        (resource): resource is MedicationAdministration =>
          resource.resourceType === 'MedicationAdministration' && isInHouseMedicationOrder(resource)
      )
      .map((ma) => `MedicationAdministration/${ma.id}`)
  );

  // Determine code system and version based on exam type
  const codeSystem = GLOBAL_TEMPLATE_IN_PERSON_CODE_SYSTEM;
  const examVersion = examConfig.default.version;
  const displayName = 'Global Template';

  // Build List Resource with contained resources
  const listToCreate: List = {
    resourceType: 'List',
    code: {
      coding: [
        {
          system: codeSystem,
          code: 'default',
          version: examVersion,
          display: displayName,
        },
      ],
    },
    // Note: individual template Lists do NOT get the GLOBAL_TEMPLATE_META_TAG_CODE_SYSTEM tag.
    // That tag is only on the "holder list" that references all templates.
    // Templates are discovered by being referenced in the holder list's entries, which are fetched via _id search.
    status: 'current',
    mode: 'working',
    title: templateName,
    entry: [],
    contained: [],
  };

  // Create stub patient
  const stubPatient: Patient = {
    resourceType: 'Patient',
    id: uuidV4(),
    name: [
      {
        family: 'stub',
        given: ['placeholder'],
      },
    ],
  };
  listToCreate.contained!.push(stubPatient);
  listToCreate.entry!.push({
    item: {
      reference: `#${stubPatient.id}`,
    },
  });

  const oldIdToNewIdMap = new Map<string, string>();

  // Deduplicate resources: sort by lastUpdated, keep most recent for resources with same meta tags (except Conditions)
  encounterBundle.sort((a, b) => {
    if (!a || !b) return 0;
    if (!a.meta?.lastUpdated || !b.meta?.lastUpdated) return 0;
    return a.meta.lastUpdated > b.meta.lastUpdated ? -1 : 1;
  });

  encounterBundle = deduplicateTemplateResourcesByMetaTag(encounterBundle);

  // Capture in-house lab orders on the encounter BEFORE the TEMPLATE_TAG_SYSTEMS
  // filter runs. In-house lab ServiceRequests aren't marked with any chart-data
  // meta tag; they're identified by their code system, so the tag-based filter
  // below strips them out. We keep a reference here so we can still convert them
  // into template plans further down.
  const inHouseLabOrders = encounterBundle.filter((resource): resource is ServiceRequest =>
    isValidInHouseLabServiceRequest(resource)
  );

  // Capture in-office procedure ServiceRequests for the same reason as in-house
  // labs: chart-data procedures are identified by their 'procedure' meta tag
  // rather than by being included in TEMPLATE_TAG_SYSTEMS below, so the tag
  // filter would otherwise drop them. delete-chart-data marks procedures as
  // status='entered-in-error' (the chart UI hides them by status); the inclusion
  // list below keeps those out so a saved template doesn't carry forward a
  // procedure the provider had already deleted.
  const procedureOrders = encounterBundle.filter((resource): resource is ServiceRequest =>
    isValidProcedureServiceRequest(resource)
  );

  // Capture external lab orders the same way. Their clinical info note lives
  // on a Communication that references the order SR via basedOn (it carries no
  // chart-data tag and no encounter reference), so it has to be collected
  // before the tag filter strips those resources out.
  const externalLabOrders = encounterBundle.filter((resource): resource is ServiceRequest =>
    isValidExternalLabServiceRequestForTemplate(resource)
  );

  const clinicalInfoNoteBySrId = new Map<string, string>();
  for (const resource of encounterBundle) {
    if (resource.resourceType !== 'Communication') continue;
    if (labOrderCommunicationType(resource) !== 'clinical-info-note') continue;
    const text = resource.payload?.[0]?.contentString;
    if (!text) continue;
    for (const basedOn of resource.basedOn ?? []) {
      const srId = getIdFromReference(basedOn.reference, 'ServiceRequest');
      if (srId) clinicalInfoNoteBySrId.set(srId, text);
    }
  }

  // Capture in-house medication administrations before the tag filter runs.
  // MAs carry no chart-data meta tag; they're identified by their own tag
  // system, which the filter below doesn't include in its allow-list.
  const medicationAdministrations = encounterBundle.filter((resource): resource is MedicationAdministration =>
    isValidMedicationAdministrationForTemplate(resource)
  );
  const medicationRequestByIdMap = new Map<string, MedicationRequest>(
    encounterBundle
      .filter((res): res is MedicationRequest => res.resourceType === 'MedicationRequest')
      .map((mr) => [mr.id!, mr])
  );

  // Filter to only resources relevant to template sections
  const diagnosesRefFromEncounterSet = new Set(
    oldEncounter.diagnosis?.map((dx) => dx.condition.reference).filter((elm) => elm !== undefined) ?? []
  );
  console.log(
    `these are the diagnoses from encounter set in create, Encounter/${oldEncounter.id}`,
    JSON.stringify([...diagnosesRefFromEncounterSet])
  );

  // Keep only the Encounter and resources tagged as template content. See TEMPLATE_TAG_SYSTEMS for the allow-list.
  // this will not include In House Lab ServiceRequests
  encounterBundle = filterEntriesToTemplateContent(encounterBundle, diagnosesRefFromEncounterSet);

  console.log('Count of resources after filtering to template-relevant:', encounterBundle.length);

  for (const resource of encounterBundle) {
    // Skip the Encounter — we create a stub encounter separately
    if (resource.resourceType === 'Encounter') continue;
    // we won't grab any cpt codes that were added to the assessment because of an administered in house med
    if (isInHouseMedicationCptLine(resource, inHouseMedicationOrderReferences)) continue;
    // DME billing lines belong to that patient's order, which a template must not reference
    if (isDmeBillingCptLine(resource, dmeBillingProcedureIds)) continue;

    const anonymizedResource: any = { ...resource };
    delete anonymizedResource.meta?.versionId;
    delete anonymizedResource.meta?.lastUpdated;
    delete anonymizedResource.encounter;
    // we filter out any cpt code partOf that references a MedicationAdministration. We don't want these referencing real MAs,
    // and we don't want to point at the contained MA because it is too error prone at apply time if the med fails interaction checks.
    // The MA also contains all the info it needs to properly associate to a cpt code at med administer time.
    if (
      anonymizedResource.resourceType === 'Procedure' &&
      resourceHasTagSystem(anonymizedResource as FhirResource, chartDataTagSystem('cpt-code')) &&
      !!anonymizedResource.partOf
    ) {
      const proc = anonymizedResource as Procedure;
      anonymizedResource.partOf = proc.partOf!.filter(
        (part) => !part.reference?.startsWith('MedicationAdministration/')
      );
    }

    // The stub patient makes the resources that require a subject valid
    anonymizedResource.subject = {
      reference: `#${stubPatient.id}`,
    };

    const newId = uuidV4();
    oldIdToNewIdMap.set(resource.id!, newId);
    anonymizedResource.id = newId;

    listToCreate.contained!.push(anonymizedResource);
    listToCreate.entry!.push({
      item: {
        reference: `#${anonymizedResource.id}`,
      },
    });
  }

  // Materialize each captured in-house lab order as a "plan" ServiceRequest on
  // the template. We don't store the live SR/Task/Procedure/Provenance bundle
  // (that's tightly coupled to the in-house lab feature's current
  // implementation and would rot if it changes); the plan carries just enough
  // information that apply-template can re-run the live create-order flow.
  for (const order of inHouseLabOrders) {
    const planId = uuidV4();
    const plan: ServiceRequest = {
      resourceType: 'ServiceRequest',
      id: planId,
      status: 'active',
      intent: 'plan',
      subject: { reference: `#${stubPatient.id}` },
      // Strip the |version suffix when saving the plan so a global template
      // floats forward to the current ActivityDefinition as new versions are
      // published. apply-template and admin-get-template-detail look up the
      // AD by url (ignoring any version segment) and pick the latest version
      // Note: we fully expect instantiatesCanonical to be defined here
      ...(order.instantiatesCanonical
        ? { instantiatesCanonical: order.instantiatesCanonical.map((ref) => ref.split('|')[0]) }
        : {}),
      ...(order.reasonCode ? { reasonCode: order.reasonCode } : {}), // grabs the Dx coding (not Condition) associated with the test. The Condition is already applied to the Encounter
      ...(order.note ? { note: order.note } : {}),
      meta: {
        tag: [
          {
            system: chartDataTagSystem('in-house-lab-template-plan'),
            code: 'in-house-lab-template-plan',
          },
        ],
      },
    };
    listToCreate.contained!.push(plan);
    listToCreate.entry!.push({
      item: { reference: `#${planId}` },
    });
  }

  // Materialize each captured external lab order as a "plan" ServiceRequest on
  // the template. Like in-house labs, we don't snapshot the live order graph;
  // the plan stores the lab + test combo (lab GUID + name, orderable item
  // code), the Dx reason codes, the clinical info note, and the PSC and stat flags. At
  // apply time the test is re-resolved against the lab's current compendium,
  // the ordering office is derived from the encounter the template is applied
  // to, and the payment method defaults from that visit's payment details -
  // both are visit-specific, so neither is stored on the template.
  const externalLabPlanTag = chartDataTagSystem('external-lab-template-plan');
  for (const order of externalLabOrders) {
    const labPerformer = order.performer?.find((p) => p.identifier?.system === OYSTEHR_LAB_GUID_SYSTEM);
    const itemCoding = order.code?.coding?.find((c) => c.system === OYSTEHR_LAB_OI_CODE_SYSTEM);
    if (!labPerformer?.identifier?.value || !itemCoding?.code) {
      console.warn(
        `Skipping external lab order ServiceRequest/${order.id} when saving template - missing lab guid or item code`
      );
      continue;
    }
    // The lab name disambiguates generic (static-compendium) labs, which all
    // share a single lab GUID; the create flow stamps it on the order's
    // contained ActivityDefinition as publisher.
    const containedAd = order.contained?.find((r): r is ActivityDefinition => r.resourceType === 'ActivityDefinition');
    const labName = containedAd?.publisher ?? labPerformer.display;
    const clinicalInfoNote = order.id ? clinicalInfoNoteBySrId.get(order.id) : undefined;

    const planId = uuidV4();
    const plan: ServiceRequest = {
      resourceType: 'ServiceRequest',
      id: planId,
      status: 'active',
      intent: 'plan',
      subject: { reference: `#${stubPatient.id}` },
      code: {
        coding: [{ system: OYSTEHR_LAB_OI_CODE_SYSTEM, code: itemCoding.code, display: itemCoding.display }],
        text: itemCoding.display ?? order.code?.text,
      },
      performer: [
        {
          identifier: { system: OYSTEHR_LAB_GUID_SYSTEM, value: labPerformer.identifier.value },
          ...(labName ? { display: labName } : {}),
        },
      ],
      ...(order.reasonCode ? { reasonCode: order.reasonCode } : {}),
      ...(clinicalInfoNote ? { note: [{ text: clinicalInfoNote }] } : {}),
      ...(order.priority === 'stat' ? { priority: 'stat' as const } : {}),
      ...(isPSCOrder(order)
        ? {
            orderDetail: [
              {
                coding: [
                  { system: PSC_HOLD_CONFIG.system, code: PSC_HOLD_CONFIG.code, display: PSC_HOLD_CONFIG.display },
                ],
                text: PSC_HOLD_CONFIG.display,
              },
            ],
          }
        : {}),
      meta: {
        tag: [
          {
            system: externalLabPlanTag,
            code: 'external-lab-template-plan',
          },
        ],
      },
    };
    listToCreate.contained!.push(plan);
    listToCreate.entry!.push({
      item: { reference: `#${planId}` },
    });
  }

  // Materialize each captured in-office procedure as a "plan" ServiceRequest on
  // the template.
  // Diagnosis (reasonReference) and CPT (supportingInfo) cross-refs are remapped
  // through the oldIdToNewIdMap so the plan points at the template's contained
  // Conditions / CPT Procedures (which were captured above by the diagnoses
  // and CPT-code sections). At apply time, those refs get rewritten again to
  // the new live resources within a single FHIR transaction.
  const procedurePlanMetaTag = chartDataTagSystem('procedure-template-plan');
  for (const order of procedureOrders) {
    const planId = uuidV4();
    const remapReference = (ref: { reference?: string } | undefined): { reference: string } | null => {
      if (!ref?.reference) return null;
      const [resourceType, oldId] = ref.reference.split('/');
      if (!oldId) return null;
      const newId = oldIdToNewIdMap.get(oldId);
      if (!newId) return null; // referenced resource isn't in the template (filtered out earlier)
      return { reference: `${resourceType}/${newId}` };
    };
    const remappedReasonReferences = (order.reasonReference ?? [])
      .map(remapReference)
      .filter((r): r is { reference: string } => r !== null);
    const remappedSupportingInfo = (order.supportingInfo ?? [])
      .map(remapReference)
      .filter((r): r is { reference: string } => r !== null);

    const plan: ServiceRequest = {
      resourceType: 'ServiceRequest',
      id: planId,
      status: 'active',
      intent: 'plan',
      subject: { reference: `#${stubPatient.id}` },
      ...(order.category ? { category: order.category } : {}),
      ...(order.performerType ? { performerType: order.performerType } : {}),
      ...(order.bodySite ? { bodySite: order.bodySite } : {}),
      ...(order.extension && order.extension.length > 0 ? { extension: order.extension } : {}),
      ...(remappedReasonReferences.length > 0 ? { reasonReference: remappedReasonReferences } : {}),
      ...(remappedSupportingInfo.length > 0 ? { supportingInfo: remappedSupportingInfo } : {}),
      meta: {
        tag: [
          {
            system: procedurePlanMetaTag,
            code: 'procedure-template-plan',
          },
        ],
      },
    };
    listToCreate.contained!.push(plan);
    listToCreate.entry!.push({
      item: { reference: `#${planId}` },
    });
  }

  // Build a map of Condition id → Condition (diagnosis conditions only) so we
  // can resolve a medication's reasonReference to ICD-10 codings when
  // materializing medication plans below.
  const diagnosisConditionById = new Map<string, Condition>();
  for (const resource of encounterBundle) {
    if (isDiagnosisCondition(resource) && resource.id) {
      diagnosisConditionById.set(resource.id, resource as Condition);
    }
  }

  // Materialize each captured in-house medication administration as a
  // MedicationAdministration on the template. We store only the ordering inputs
  // (drug identity as contained Medication, dosage, CPT codes, reason notes,
  // and ICD-10 diagnoses lifted from the Condition references) — patient-specific
  // fields (performer, effectiveDateTime, reasonReference, request) are stripped.
  // At apply time, apply-template re-runs the medication create flow using the
  // plan data, binding the fresh patient and encounter.
  // Note: we effectively skip all medications if any medication has detected interactions
  const { templateResources, medAdminIdMap, medicationInteractionDetected } = collectMedicationsForTemplate({
    medicationAdministrations,
    medicationRequestByIdMap,
    diagnosisConditionById,
    stubPatientId: stubPatient.id!,
  });

  if (!medicationInteractionDetected) {
    console.log('No medication interaction detected, adding medications to template');
    for (const [oldId, newId] of medAdminIdMap) {
      oldIdToNewIdMap.set(oldId, newId);
    }
    for (const res of templateResources) {
      if (res.resourceType === 'MedicationAdministration') {
        listToCreate.entry!.push({
          item: { reference: `#${res.id}` },
        });
      }
      listToCreate.contained!.push(res);
    }
  } else {
    console.warn('Medication interactions detected, no medications added to template');
    warnings.push({
      section: 'inHouseMedications',
      message: 'Medication interactions detected, no medications added to template',
    });
  }

  // Create stub encounter with ICD-10 diagnosis references mapped to new IDs
  const stubEncounter: Encounter = {
    resourceType: 'Encounter',
    id: uuidV4(),
    status: 'unknown',
    class: {
      system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode',
      code: 'AMB',
      display: 'Ambulatory',
    },
    diagnosis: oldEncounter.diagnosis
      ?.map((diagnosis) => {
        if (!diagnosis.condition?.reference) {
          throw new Error('Unexpectedly found no condition reference in diagnosis');
        }
        const mappedId = oldIdToNewIdMap.get(diagnosis.condition.reference.split('/')[1]);
        if (!mappedId) {
          console.warn('Could not map diagnosis condition reference, skipping:', diagnosis.condition.reference);
          return null;
        }
        return {
          ...diagnosis,
          condition: { reference: `Condition/${mappedId}` },
        };
      })
      .filter((d): d is NonNullable<typeof d> => d !== null),
  };
  listToCreate.contained!.push(stubEncounter);
  listToCreate.entry!.push({
    item: {
      reference: `#${stubEncounter.id}`,
    },
  });

  // Add the new template to the global templates holder list so it's discoverable and create the template itself. No orphaned templates
  console.log('Creating template with', listToCreate.contained!.length, 'contained resources');
  const listToCreateFullUrl = `urn:uuid:${uuidV4()}`;

  let holderId: string | undefined;

  const createdList = await withVersionConflictRetries(
    async () => {
      const holderList = holderId
        ? await oystehr.fhir.get<List>({ resourceType: 'List', id: holderId })
        : await findHolderList(oystehr);
      if (!holderList?.id) throw new Error('No global templates holder list found — cannot link template');
      holderId = holderList.id;

      const transactionResponse = await oystehr.fhir.transaction<List>({
        requests: [
          {
            method: 'POST',
            url: '/List',
            resource: listToCreate,
            fullUrl: listToCreateFullUrl,
          },
          {
            method: 'PATCH',
            url: `List/${holderList.id}`,
            operations: [
              {
                op: 'add',
                path: holderList.entry ? '/entry/-' : '/entry',
                value: { item: { reference: listToCreateFullUrl } },
              },
            ],
            ifMatch: makeOptimisticLockIfMatchHeader(holderList),
          },
        ],
      });

      if (!transactionWasSuccessful(transactionResponse)) {
        // Some failure surfaces put the per-entry status in the bundle instead of throwing;
        // classify an embedded 412 as a retryable conflict like a thrown one.
        if (transactionResponse.entry?.some((entry) => entry.response?.status?.startsWith('412'))) {
          throw new Error('Holder list version conflict (412) while linking template');
        }
        console.error(`This was failed transactionResponse: `, JSON.stringify(transactionResponse));
        throw new Error('Unable to create template or add it to template holder');
      }

      return transactionResponse.unbundle().find((list) => list.id !== holderList.id);
    },
    {
      onConflict: (attempt) =>
        console.log(
          `Holder list version conflict while linking template (attempt ${attempt}), re-reading and retrying`
        ),
    }
  );

  if (!createdList) {
    throw new Error('Unable to create template or add it to template holder');
  }

  console.log('Created template:', createdList.id, createdList.title);
  console.log('Added template to holder list');

  return {
    templateName: createdList.title ?? templateName,
    templateId: createdList.id!,
    warnings,
  };
};

// Drops chart-data resources that duplicate a previously-seen meta tag
// (system|code pair). Used at the top of template creation to coalesce
// stale or re-saved chart entries down to the most recent one.
//
// Some chart-data sections legitimately have multiple resources sharing the
// same meta tag - they're list-shaped, with each new entry adding to the
// collection rather than replacing the previous one. Those are exempted:
//
//   - Diagnoses (identified by the 'diagnosis' meta tag, NOT by ICD-10 code:
//     Medical Conditions also carry ICD-10 codes but are patient-specific
//     history, not template content).
//   - CPT codes.
//   - Patient instructions.
//   - In-office procedures (each procedure ServiceRequest carries the same
//     'procedure' meta tag, so without this exemption a chart with N
//     procedures would get coalesced down to one).
//
// Caller is responsible for any other sorting / shaping of the resource list.
export const deduplicateTemplateResourcesByMetaTag = (
  resources: TemplateEncounterResource[]
): TemplateEncounterResource[] => {
  const seenTags = new Set<string>();
  return resources.filter((resource) => {
    if (isDiagnosisCondition(resource)) return true;
    const tags = resource?.meta?.tag?.map((tag) => `${tag.system}|${tag.code}`);
    if (!tags) return true;
    if (
      tags.some(
        (tag) =>
          tag?.includes(chartDataTagSystem('cpt-code')) ||
          tag?.includes(chartDataTagSystem('patient-instruction')) ||
          tag?.includes(chartDataTagSystem('procedure')) ||
          tag?.includes(MEDICATION_ADMINISTRATION_IN_PERSON_RESOURCE_SYSTEM)
      )
    )
      return true;
    const isDuplicate = tags.some((tag) => seenTags.has(tag!));
    if (!isDuplicate) tags.forEach((tag) => seenTags.add(tag!));
    return !isDuplicate;
  });
};

export const filterEntriesToTemplateContent = (
  resources: TemplateEncounterResource[],
  diagnosesRefFromEncounterSet: Set<string>
): TemplateEncounterResource[] => {
  return resources.filter((resource) => {
    if (!resource || resource.resourceType === 'Encounter') return true;

    // Diagnosis Conditions are only included if they are still referenced on Encounter.diagnosis.
    // The _revinclude:iterate search returns ALL Conditions ever linked to the encounter, including
    // ones that were previously removed from Encounter.diagnosis, so we must check the active set.
    if (isDiagnosisCondition(resource)) {
      return diagnosesRefFromEncounterSet.has(`Condition/${resource.id}`);
    }

    // we don't write the repeat tests themselves to the templates, so don't take their cpt codes either
    if (isInHouseLabRepeatTestCptCode(resource)) return false;

    // filter out pdf patient education here -- captured as a communication resource
    // with the patient-instruction tag
    // template todo: this will change when we decide to include patient education in templates
    if (isPatientEducationCommunication(resource)) return false;

    return hasTemplateRelevantTag(resource);
  });
};

// Orders the provider canceled or marked as a mistake live on as
// status='revoked' / 'entered-in-error' ServiceRequests on the encounter even
// though they're hidden from the chart UI. Both lab and procedure capture
// predicates apply this allow-list so a saved template doesn't accidentally
// carry deleted entries forward.
const TEMPLATE_INCLUDABLE_SR_STATUSES = new Set<ServiceRequest['status']>(['draft', 'active', 'on-hold', 'completed']);

export const isValidInHouseLabServiceRequest = (resource: TemplateEncounterResource): boolean => {
  if (resource.resourceType !== 'ServiceRequest') return false;
  return (
    !!resource.code?.coding?.some((c) => c.system === IN_HOUSE_TEST_CODE_SYSTEM) &&
    !resourceHasTagSystem(resource, REPEAT_TEST_ORDER_DETAIL_TAG_CONFIG.system) && // we don't want repeat tests included
    !resource.basedOn?.some((basedOn) => basedOn.reference?.startsWith('ServiceRequest/')) && // we don't want reflex tests included either
    resource.instantiatesCanonical?.some((canonical) => canonical.startsWith(AD_CANONICAL_URL_BASE)) === true &&
    TEMPLATE_INCLUDABLE_SR_STATUSES.has((resource as ServiceRequest).status)
  );
};

// External lab order SRs are identified by their orderable-item code system.
// Reflex/repeat tests created downstream reference their parent order via
// basedOn and are excluded - templates only capture orders a provider placed.
// The includable-status set keeps cancelled (revoked / entered-in-error)
// orders out of saved templates, mirroring the in-house lab capture.
export const isValidExternalLabServiceRequestForTemplate = (resource: TemplateEncounterResource): boolean => {
  if (resource.resourceType !== 'ServiceRequest') return false;
  const sr = resource as ServiceRequest;
  return (
    sr.intent === 'order' &&
    isExternalLabServiceRequest(sr) &&
    !sr.basedOn?.some((basedOn) => basedOn.reference?.startsWith('ServiceRequest/')) &&
    TEMPLATE_INCLUDABLE_SR_STATUSES.has(sr.status)
  );
};

// Chart-data procedures are stored as ServiceRequest with the 'procedure' meta
// tag (createProcedureServiceRequest in shared/chart-data uses
// fillMeta('procedure', 'procedure')). delete-chart-data patches status to
// 'entered-in-error', and the chart UI hides revoked/entered-in-error
// procedures - we mirror that filtering here so deleted procedures don't leak
// into templates.
export const isValidProcedureServiceRequest = (resource: TemplateEncounterResource): boolean => {
  if (resource.resourceType !== 'ServiceRequest') return false;
  return (
    resourceHasTagSystem(resource, chartDataTagSystem('procedure')) &&
    TEMPLATE_INCLUDABLE_SR_STATUSES.has((resource as ServiceRequest).status)
  );
};

// In-house medication administrations are identified by their own tag system.
// Cancelled ('stopped') and erroneous ('entered-in-error') orders are excluded
// so a saved template doesn't carry forward orders the provider voided.
const TEMPLATE_INCLUDABLE_MA_STATUSES = new Set<MedicationAdministration['status']>([
  'in-progress',
  'on-hold',
  'completed',
  'not-done',
]);

export const isInHouseMedicationCptLine = (
  resource: TemplateEncounterResource,
  inHouseMedicationOrderReferences: ReadonlySet<string>
): boolean =>
  resource.resourceType === 'Procedure' &&
  resourceHasTagSystem(resource, chartDataTagSystem('cpt-code')) &&
  (resource.partOf?.some((part) => (part.reference ? inHouseMedicationOrderReferences.has(part.reference) : false)) ??
    false);

export const isDmeBillingCptLine = (
  resource: TemplateEncounterResource,
  dmeBillingProcedureIds: ReadonlySet<string>
): boolean =>
  resource.resourceType === 'Procedure' &&
  (isDmeBillingProcedure(resource) || (!!resource.id && dmeBillingProcedureIds.has(resource.id)));

export const isValidMedicationAdministrationForTemplate = (resource: TemplateEncounterResource): boolean => {
  if (resource.resourceType !== 'MedicationAdministration') return false;
  const ma = resource as MedicationAdministration;
  return (
    resourceHasTagSystem(ma, MEDICATION_ADMINISTRATION_IN_PERSON_RESOURCE_SYSTEM) &&
    TEMPLATE_INCLUDABLE_MA_STATUSES.has(ma.status)
  );
};

export const medicationRequestHasInteraction = (mr: MedicationRequest): boolean => {
  if (!mr.detectedIssue?.length) return false;
  return mr.detectedIssue.length > 1 || !mr.detectedIssue[0].reference?.includes(INTERACTIONS_UNAVAILABLE);
};

export type CollectMedicationsResult = {
  templateResources: (Medication | MedicationAdministration)[];
  medAdminIdMap: Map<string, string>;
  medicationInteractionDetected: boolean;
};

// Loops over chart MedicationAdministrations and builds the resources that
// get flushed into the template List. Resources array is empty if any
// MedicationRequest carries a real drug interaction — this is intentional: if
// any medication in the set has an interaction we omit all of them so the
// template never captures a partially-safe set.
export const collectMedicationsForTemplate = (params: {
  medicationAdministrations: MedicationAdministration[];
  medicationRequestByIdMap: Map<string, MedicationRequest>;
  diagnosisConditionById: Map<string, Condition>;
  stubPatientId: string;
}): CollectMedicationsResult => {
  const medicationPlanSystemKey = 'in-house-medication-administration-template';
  const medicationPlanTagSystem = chartDataTagSystem(medicationPlanSystemKey);
  let medicationInteractionDetected = false;
  const templateResources: (Medication | MedicationAdministration)[] = [];
  const medAdminIdMap = new Map<string, string>();

  for (const medAdmin of params.medicationAdministrations) {
    const mrForMedAdmin = params.medicationRequestByIdMap.get(
      medAdmin.request?.reference?.replace('MedicationRequest/', '') ?? ''
    );
    if (!mrForMedAdmin) {
      console.warn(
        `Skipping MedicationAdministration/${medAdmin.id} when saving template — no MedicationRequest found`
      );
      continue;
    }

    medicationInteractionDetected = medicationRequestHasInteraction(mrForMedAdmin);
    if (medicationInteractionDetected) break;

    const originalMedication = medAdmin.contained?.find((r) => r.resourceType === 'Medication');
    if (!originalMedication) {
      console.warn(
        `Skipping MedicationAdministration/${medAdmin.id} when saving template — no contained Medication found`
      );
      continue;
    }

    // Lift ICD-10 codings from reasonReference Conditions into reasonCode so
    // the plan can carry Dx without referencing patient-specific Conditions.
    const reasonCode = (medAdmin.reasonReference ?? []).flatMap((ref) => {
      const condId = ref.reference?.replace('Condition/', '');
      if (!condId) return [];
      const cond = params.diagnosisConditionById.get(condId);
      if (!cond) return [];
      const icdCoding = cond.code?.coding?.find(
        (c) =>
          c.system === CODE_SYSTEM_ICD_10 ||
          // legacy system
          c.system === ICD_10_CODE_SYSTEM
      );
      if (!icdCoding) return [];
      return [{ coding: [icdCoding], text: icdCoding.display }];
    });

    // FHIR doesn't allow multiple nested contained resources so we need to store
    // Medication not in MA.contained but in List.contained instead. Both are
    // buffered together so a later interaction check discards both atomically.
    const medicationId = uuidV4();
    const templateMedication: Medication = {
      ...originalMedication,
      id: medicationId,
    };

    const newMedAdminId = uuidV4();
    medAdminIdMap.set(medAdmin.id!, newMedAdminId);
    const templateMedAdministration: MedicationAdministration = {
      resourceType: 'MedicationAdministration',
      id: newMedAdminId,
      status: 'in-progress',
      subject: { reference: `#${params.stubPatientId}` },
      // this is a required field but we will overwrite it when the template is actually applied
      effectiveDateTime: DateTime.now().toISO(),
      // NO context (encounter ref) — patient-specific
      // NO performer — patient-specific
      // NO reasonReference — Condition IDs are patient-specific; Dx lifted to reasonCode above
      // NO request — MR is patient-specific (carries interaction data for that patient)
      // No notes - only used to capture reasons the med was not administered
      ...(medAdmin.dosage ? { dosage: medAdmin.dosage } : {}),
      ...(medAdmin.extension && medAdmin.extension.length > 0 ? { extension: medAdmin.extension } : {}),
      ...(reasonCode.length > 0 ? { reasonCode } : {}),
      // details of the medication itself are contained on the medicationAdministration
      medicationReference: { reference: `#${medicationId}` },
      meta: {
        tag: [{ system: medicationPlanTagSystem, code: medicationPlanSystemKey }],
      },
    };

    templateResources.push(...[templateMedAdministration, templateMedication]);
  }

  if (medicationInteractionDetected) {
    return {
      medicationInteractionDetected: true,
      templateResources: [],
      medAdminIdMap: new Map(),
    };
  }
  return { templateResources, medAdminIdMap, medicationInteractionDetected: false };
};
