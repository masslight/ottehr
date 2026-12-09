import Oystehr, { BatchInputPostRequest, BatchInputPutRequest } from '@oystehr/sdk';
import { captureException } from '@sentry/node-core/light';
import { randomUUID } from 'crypto';
import { Operation } from 'fast-json-patch';
import {
  AllergyIntolerance,
  Annotation,
  ClinicalImpression,
  CodeableConcept,
  Coding,
  Communication,
  Condition,
  DiagnosticReport,
  DocumentReference,
  DomainResource,
  Encounter,
  EpisodeOfCare,
  Extension,
  FhirResource,
  List,
  Medication,
  MedicationRequest,
  MedicationStatement,
  Meta,
  Observation,
  Procedure,
  Provenance,
  Reference,
  Resource,
  ServiceRequest,
  Task,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import { getCptBillableUnitsFromCoding } from 'utils/lib/fhir/billing';
import {
  ACCIDENT_STATE_EXTENSION,
  ACCIDENT_TYPE_SYSTEM,
  AMBIENT_SCRIBE_RECORDING_PENDING_CODING,
  BODY_SITE_SYSTEM,
  CPT_BILLABLE_UNITS_EXTENSION_URL,
  CPT_CODE_SYSTEM,
  ERX_CANCEL_RESPONSE_EXTENSION_URL,
  ERX_EVENT_CODE_SYSTEM,
  ERX_MEDICATION_META_TAG_CODE,
  FHIR_EXTENSION,
  MEDICATION_STATEMENT_STATUS_PROVENANCE_CODING,
  PERFORMER_TYPE_SYSTEM,
  PRESCRIPTION_ERX_METADATA_URL,
  PRESCRIPTION_ERX_PHARMACY_ID_URL,
  PRESCRIPTION_ERX_PHARMACY_NAME_URL,
  PRESCRIPTION_ERX_PHARMACY_URL,
  PRIVATE_EXTENSION_BASE_URL,
  PROCEDURE_TYPE_SYSTEM,
} from 'utils/lib/fhir/constants';
import { OTHER_SPECIALTY_TRANSFER_OPTION } from 'utils/lib/fhir/disposition';
import {
  createFilesDocumentReferences,
  getBooleanExtensionValue,
  sanitizeStringForFhirCode,
} from 'utils/lib/fhir/helpers';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { fillVitalObservationAttributes, isVitalObservation, makeVitalsObservationDTO } from 'utils/lib/fhir/vitals';
import {
  addEmptyArrOperation,
  addOperation,
  addOrReplaceOperation,
  removeOperation,
} from 'utils/lib/helpers/operations';
import { CODE_SYSTEM_ICD_10, CODE_SYSTEM_NDC } from 'utils/lib/helpers/rcm/constants';
import { isNoteEdited } from 'utils/lib/helpers/visit-note/note-edit-detection.helper';
import { VitalsSchema } from 'utils/lib/helpers/vitals/config-schema';
import { getVitalObservationFhirInterpretations } from 'utils/lib/helpers/vitals/utils';
import { patientScreeningQuestionsConfig } from 'utils/lib/ottehr-config/screening-questions';
import { parseStructuredFacts } from 'utils/lib/procedure-coding/structured-fields';
import { VISIT_CONSULT_NOTE_DOC_REF_CODING_CODE } from 'utils/lib/types/api/appointment.types';
import {
  DispositionMetaFieldsNames,
  ProviderChartDataFieldsNames,
  SCHOOL_WORK_NOTE_TYPE_META_SYSTEM,
} from 'utils/lib/types/api/chart-data/chart-data.constants';
import {
  AccidentDTO,
  ADDITIONAL_QUESTIONS_META_SYSTEM,
  AI_OBSERVATION_META_SYSTEM,
  AllChartValues,
  AllergyDTO,
  BirthHistoryDTO,
  BooleanValueDTO,
  ClinicalImpressionDTO,
  CommunicationDTO,
  CPTCodeDTO,
  DiagnosisDTO,
  DispositionDTO,
  DispositionFollowUpType,
  DispositionType,
  ErxCancelResponseDTO,
  ErxEventDTO,
  EXAM_OBSERVATION_META_SYSTEM,
  ExamObservationDTO,
  FreeTextNoteDTO,
  HospitalizationDTO,
  IN_PERSON_NOTE_ID,
  MedicalConditionDTO,
  MedicationDTO,
  NOTE_TYPE,
  NoteDTO,
  NOTHING_TO_EAT_OR_DRINK_FIELD,
  NOTHING_TO_EAT_OR_DRINK_ID,
  ObservationBooleanFieldDTO,
  PATIENT_VITALS_META_SYSTEM,
  PrescribedMedicationDTO,
  PrescribedMedicationOrderDTO,
  PrescriptionStatementDTO,
  PrescriptionStatusChangeDTO,
  ProcedureDTO,
  REFUSAL_OF_EMS_TRANSPORT_FIELD,
  REFUSAL_OF_EMS_TRANSPORT_ID,
  ROS_OBSERVATION_META_SYSTEM,
  SchoolWorkNoteExcuseDocFileDTO,
  SchoolWorkNoteType,
} from 'utils/lib/types/api/chart-data/chart-data.types';
import { createCodeableConcept } from 'utils/lib/types/api/chart-data/exam-fields-map';
import { GetChartDataResponse } from 'utils/lib/types/api/chart-data/get-chart-data.types';
import { SNOMEDCodeConceptInterface } from 'utils/lib/types/api/chart-data/save-chart-data.types';
import { PrescriptionOrderMetadata, PrescriptionOrderMetadataSchema } from 'utils/lib/types/api/erx.types';
import { MEDICATION_DISPENSABLE_DRUG_ID } from 'utils/lib/types/api/medication-administration.constants';
import { CompoundIngredientInput, QUANTITY_UNITS } from 'utils/lib/types/api/order-prescription.types';
import { ADDED_VIA_PROCEDURE_EXTENSION } from 'utils/lib/types/api/procedures.constants';
import { TaskCoding } from 'utils/lib/types/common';
import { ADDED_VIA_LAB_ORDER_SYSTEM } from 'utils/lib/types/data/labs/labs.constants';
import { SCHOOL_WORK_NOTE, SCHOOL_WORK_NOTE_CODE } from 'utils/lib/types/data/paperwork/paperwork.constants';
import {
  ObservationDateFieldDTO,
  ObservationDateRangeFieldDTO,
  ObservationDTO,
  ObservationTextFieldDTO,
} from 'utils/lib/types/data/screening-questions/types';
import { getCptModifierCodeFromProcedure, makeCptModifierExtension } from '../candid';
import { fillMeta } from '../helpers';
import { isDocumentPublished, PdfDocumentReferencePublishedStatuses, PdfInfo } from '../pdf/pdf-utils';
import {
  isCurrentRadiologyResultDocRef,
  makeRadiologyDTO,
  takeMostRecentPreliminaryReport,
  takeTheBestFinalDiagnosticReport,
} from '../radiology';
import { saveOrUpdateResourceRequest } from '../resources.helpers';

const hasValue = (data: unknown): boolean => {
  if (data == null) return false;

  if (Array.isArray(data)) {
    return data.length > 0;
  }

  if (typeof data === 'object') {
    return Object.keys(data).length > 0;
  }

  return true;
};

const logDuplicationWarning = (data: unknown, message: string): void => {
  if (hasValue(data)) {
    console.log(message);
  }
};

const getMetaWFieldName = (fieldName: ProviderChartDataFieldsNames): Meta => {
  return fillMeta(fieldName, fieldName);
};

export function makeConditionResource(
  encounterId: string,
  patientId: string,
  data: MedicalConditionDTO | FreeTextNoteDTO,
  fieldName: ProviderChartDataFieldsNames
): Condition {
  const dto = data as MedicalConditionDTO;
  return {
    id: data.resourceId,
    resourceType: 'Condition',
    subject: { reference: `Patient/${patientId}` },
    encounter: { reference: `Encounter/${encounterId}` },
    code: dto.code
      ? {
          coding: [
            {
              system: CODE_SYSTEM_ICD_10,
              version: '2019',
              code: dto.code,
              display: dto.display,
            },
          ],
        }
      : fieldName === 'medical-condition'
      ? {
          coding: [
            {
              display: dto.display,
            },
          ],
        }
      : undefined,
    note: (data as FreeTextNoteDTO).text
      ? [{ text: (data as FreeTextNoteDTO).text || '' }]
      : (data as MedicalConditionDTO).note
      ? [{ text: (data as MedicalConditionDTO).note || '' }]
      : [],
    clinicalStatus:
      typeof (data as MedicalConditionDTO).current === 'boolean'
        ? {
            coding: [
              {
                code: (data as MedicalConditionDTO).current ? 'active' : 'inactive',
                system: FHIR_EXTENSION.Condition.conditionClinical.url,
              },
            ],
          }
        : undefined,
    meta: getMetaWFieldName(fieldName),
  };
}

export function makeConditionDTO(condition: Condition): MedicalConditionDTO {
  return {
    resourceId: condition.id,
    code: condition.code?.coding?.[0]?.code,
    display: condition.code?.coding?.[0]?.display,
    note: condition.note?.[0]?.text,
    current: condition.clinicalStatus?.coding?.[0]?.code === 'active',
    lastUpdated: condition.meta?.lastUpdated || undefined,
  };
}

export function makeAllergyResource(
  encounterId: string,
  patientId: string,
  data: AllergyDTO,
  fieldName: ProviderChartDataFieldsNames
): AllergyIntolerance {
  // commenting type for now since zap and erx doesn't support it yet
  // const allergyType = data.type !== 'food' && data.type !== 'medication' ? undefined : data.type;
  return {
    id: data.resourceId,
    resourceType: 'AllergyIntolerance',
    patient: { reference: `Patient/${patientId}` },
    encounter: { reference: `Encounter/${encounterId}` },
    type: 'allergy',
    // category: allergyType ? [allergyType] : undefined,
    meta: getMetaWFieldName(fieldName),
    note: data.note ? [{ text: data.note }] : undefined,
    clinicalStatus:
      typeof data.current === 'boolean'
        ? {
            coding: [
              {
                code: data.current ? 'active' : 'inactive',
                system: FHIR_EXTENSION.AllergyIntolerance.allergyIntoleranceClinical.url,
              },
            ],
          }
        : undefined,
    code: data.id
      ? {
          coding: [
            {
              system: 'https://terminology.fhir.oystehr.com/CodeSystem/medispan-allergen-id',
              code: data.id,
              display: data.name,
            },
          ],
        }
      : {
          coding: [
            {
              system: 'https://terminology.fhir.oystehr.com/CodeSystem/other-allergy',
              display: data.name,
            },
          ],
        },
  };
}

export function makeAllergyDTO(allergy: AllergyIntolerance): AllergyDTO {
  // const allergyDTOType =
  //   (allergy.category?.[0] &&
  //     (allergy.category[0] !== 'food' && allergy.category[0] !== 'medication' ? 'other' : allergy.category[0])) ??
  //   'other';
  return {
    resourceId: allergy.id,
    // type: allergyDTOType,
    name: allergy.code?.coding?.[0].display,
    id: allergy.code?.coding?.[0].code,
    note: allergy.note?.[0]?.text,
    current: allergy.clinicalStatus?.coding?.[0]?.code === 'active',
    lastUpdated: allergy.meta?.lastUpdated || undefined,
  };
}

const PATIENT_COULD_NOT_CONFIRM_DOSAGE_NOTE = 'Patient could not confirm dosage';

export function makeMedicationResource(
  encounterId: string,
  patientId: string,
  practitionerId: string,
  data: MedicationDTO,
  fieldName: ProviderChartDataFieldsNames
): MedicationStatement {
  const dose = data.intakeInfo.dose?.trim();
  const { lastFilledDate, refills } = data.intakeInfo;
  const extension: Extension[] = [
    ...(data.isRenewal !== undefined
      ? [{ url: FHIR_EXTENSION.MedicationRequest.isRenewal.url, valueBoolean: data.isRenewal }]
      : []),
    ...(lastFilledDate
      ? [{ url: FHIR_EXTENSION.MedicationStatement.lastFilledDate.url, valueDateTime: lastFilledDate }]
      : []),
    ...(refills !== undefined ? [{ url: FHIR_EXTENSION.MedicationStatement.refills.url, valueInteger: refills }] : []),
  ];
  return {
    id: data.resourceId,
    identifier: [{ value: data.id }],
    resourceType: 'MedicationStatement',
    subject: { reference: `Patient/${patientId}` },
    context: { reference: `Encounter/${encounterId}` },
    status: data.status,
    // FHIR rejects empty strings for Dosage.text, so only set it when a dose was actually provided
    dosage: [{ ...(dose ? { text: dose } : {}), asNeededBoolean: data.type === 'as-needed' }],
    effectiveDateTime: data.intakeInfo.date,
    informationSource: { reference: `Practitioner/${practitionerId}` },
    meta: getMetaWFieldName(fieldName),
    ...(data.intakeInfo.patientCouldNotConfirmDosage && {
      note: [{ text: PATIENT_COULD_NOT_CONFIRM_DOSAGE_NOTE }],
    }),
    medicationCodeableConcept: {
      coding: [
        {
          system: MEDICATION_DISPENSABLE_DRUG_ID,
          code: data.id,
          display: data.name,
        },
      ],
    },
    ...(extension.length > 0 && { extension }),
  };
}

export function makeMedicationDTO(medication: MedicationStatement): MedicationDTO {
  return {
    resourceId: medication.id,
    id: medication.medicationCodeableConcept?.coding?.[0].code || '',
    name: medication.medicationCodeableConcept?.coding?.[0].display || '',
    type:
      medication.meta?.tag?.[0].code === 'prescribed-medication'
        ? 'prescribed-medication'
        : medication.dosage?.[0].asNeededBoolean
        ? 'as-needed'
        : 'scheduled',
    intakeInfo: {
      dose: getMedicationDosage(medication, medication.meta?.tag?.[0].code || ''),
      date: medication.effectiveDateTime,
      // The marker is its own note; a staff note is never read as it, whatever it says.
      patientCouldNotConfirmDosage:
        medication.note?.find((note) => !isPrescriptionStaffNote(note))?.text ===
          PATIENT_COULD_NOT_CONFIRM_DOSAGE_NOTE || undefined,
      lastFilledDate: medication.extension?.find(
        (ext) => ext.url === FHIR_EXTENSION.MedicationStatement.lastFilledDate.url
      )?.valueDateTime,
      refills: medication.extension?.find((ext) => ext.url === FHIR_EXTENSION.MedicationStatement.refills.url)
        ?.valueInteger,
    },
    status: ['active', 'completed'].includes(medication.status)
      ? (medication.status as 'active' | 'completed')
      : 'completed',
    practitioner: medication.informationSource,
    isRenewal: getBooleanExtensionValue(medication, FHIR_EXTENSION.MedicationRequest.isRenewal.url),
  };
}

// eRx v4 writes the pharmacy as one nested extension; the older flat id (a string, or an integer) and name
// extensions are still read as a fallback.
const getPharmacy = (medRequest: MedicationRequest): { id?: string; name?: string } => {
  const nested = medRequest.extension?.find((e) => e.url === PRESCRIPTION_ERX_PHARMACY_URL)?.extension;
  const part = (url: string): string | undefined => nested?.find((e) => e.url === url)?.valueString;
  const flatId = medRequest.extension?.find((e) => e.url === PRESCRIPTION_ERX_PHARMACY_ID_URL);
  return {
    id: part('id') ?? flatId?.valueString ?? flatId?.valueInteger?.toString(),
    name: part('name') ?? medRequest.extension?.find((e) => e.url === PRESCRIPTION_ERX_PHARMACY_NAME_URL)?.valueString,
  };
};

/** The MedicationRequest id a reference points at, relative ("MedicationRequest/<id>") or absolute, and with or
 * without a version ("…/_history/<n>"); as `patientIdFromReference` reads a Patient's. */
const medicationRequestIdFromReference = (reference: string | undefined): string | undefined =>
  reference?.match(/(?:^|\/)MedicationRequest\/([^/]+)(?:\/_history\/[^/]+)?$/)?.[1];

const medicationStatementIdFromReference = (reference: string | undefined): string | undefined =>
  reference?.match(/(?:^|\/)MedicationStatement\/([^/]+)(?:\/_history\/[^/]+)?$/)?.[1];

/** The staff note on a prescribed medication's statement, by its marker extension. */
export const isPrescriptionStaffNote = (note: Annotation): boolean =>
  !!note.extension?.some((extension) => extension.url === FHIR_EXTENSION.MedicationStatement.staffNote.url);

const isStatementStatusProvenance = (provenance: Provenance, statementId: string): boolean =>
  !!provenance.activity?.coding?.some(
    (coding) =>
      coding.system === MEDICATION_STATEMENT_STATUS_PROVENANCE_CODING.system &&
      coding.code === MEDICATION_STATEMENT_STATUS_PROVENANCE_CODING.code
  ) && provenance.target.some((target) => medicationStatementIdFromReference(target.reference) === statementId);

/** The statement's status, each time staff changed it (its status Provenances, oldest first) and the staff note. A
 * status Provenance is written only with a change between active and stopped, in the same transaction, so the newest
 * set the current status and each earlier one the other. */
export const makePrescriptionStatementDTO = (
  statement: MedicationStatement,
  provenances: Provenance[] = []
): PrescriptionStatementDTO => {
  const status = statement.status === 'active' ? 'active' : 'stopped';
  const changes = provenances
    .filter((provenance) => isStatementStatusProvenance(provenance, statement.id!))
    .sort((a, b) => (a.recorded ?? '').localeCompare(b.recorded ?? ''));
  const statusChanges = changes.map(
    (provenance, index): PrescriptionStatusChangeDTO => ({
      status: (changes.length - 1 - index) % 2 === 0 ? status : status === 'active' ? 'stopped' : 'active',
      by: provenance.agent?.[0]?.who?.display,
      at: provenance.recorded,
    })
  );
  return {
    id: statement.id!,
    status,
    ...(statusChanges.length ? { statusChanges } : {}),
    note: statement.note?.find(isPrescriptionStaffNote)?.text,
  };
};

/** A cancel reply event's details, from its Provenance extension. */
const makeCancelResponse = (provenance: Provenance): ErxCancelResponseDTO | undefined => {
  const parts = provenance.extension?.find((e) => e.url === ERX_CANCEL_RESPONSE_EXTENSION_URL)?.extension;
  if (!parts) return undefined;
  const part = (url: string): Extension | undefined => parts.find((e) => e.url === url);
  const coding = part('denialReasonCode')?.valueCoding;
  return {
    note: part('note')?.valueString,
    denialReasonCode: coding?.code ? { code: coding.code, display: coding.display } : undefined,
    denialReason: part('denialReason')?.valueString,
    priorDispensing: part('priorDispensing')?.valueBoolean,
  };
};

// The eRx service records each event of a prescription as a Provenance targeting it.
const makeErxEvents = (medRequest: MedicationRequest, provenances: Provenance[]): ErxEventDTO[] =>
  provenances
    .filter((provenance) =>
      provenance.target.some((target) => medicationRequestIdFromReference(target.reference) === medRequest.id)
    )
    .flatMap((provenance) => {
      const code = provenance.activity?.coding?.find((coding) => coding.system === ERX_EVENT_CODE_SYSTEM)?.code;
      if (!code) return [];
      return [
        {
          code,
          text: provenance.activity?.text,
          recorded: provenance.recorded,
          agent: provenance.agent?.[0]?.who?.display,
          agentPractitionerId: provenance.agent?.[0]?.who?.reference?.startsWith('Practitioner/')
            ? provenance.agent[0].who.reference.split('/')[1]
            : undefined,
          cancelResponse: makeCancelResponse(provenance),
        },
      ];
    })
    .sort((a, b) => (a.recorded ?? '').localeCompare(b.recorded ?? ''));

/** One ingredient of a contained compound Medication: the amount that went in is its strength's numerator, left
 * out when its unit isn't an order quantity unit. */
const makeCompoundIngredient = (ingredient: NonNullable<Medication['ingredient']>[number]): CompoundIngredientInput => {
  const concept = ingredient.itemCodeableConcept;
  const ndc = concept?.coding?.find((coding) => coding.system === CODE_SYSTEM_NDC);
  const numerator = ingredient.strength?.numerator;
  const unit = QUANTITY_UNITS.find((quantityUnit) => quantityUnit === numerator?.unit);
  return {
    description: concept?.text ?? ndc?.display ?? '',
    ...(ndc?.code ? { ndc: ndc.code } : {}),
    ...(numerator?.value !== undefined && unit ? { amount: { value: numerator.value, unit } } : {}),
  };
};

/**
 * A compound prescription, as the eRx service stores it: the MedicationRequest refers to a contained Medication
 * named by its code's text, with its dosage form and one ingredient per compound ingredient.
 *
 *   "contained": [{
 *     "resourceType": "Medication", "id": "compound",
 *     "code": { "text": "Ketoprofen 10% cream" },
 *     "form": { "coding": [{ "system": "http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl", "code": "C28944",
 *       "display": "Cream" }], "text": "Cream" },
 *     "ingredient": [
 *       { "itemCodeableConcept": { "text": "Ketoprofen Powder", "coding": [
 *           { "system": "http://hl7.org/fhir/sid/ndc", "code": "<11-digit NDC>", "display": "Ketoprofen Powder" } ] },
 *         "strength": {
 *           "numerator": { "value": 3, "unit": "Gram", "system": "<NCI Thesaurus>", "code": "C48155" },
 *           "denominator": { "value": 30, "unit": "Gram", "system": "<NCI Thesaurus>", "code": "C48155" } } },
 *       { "itemCodeableConcept": { "text": "Cream base" },
 *         "strength": { "numerator": { "value": 27, "unit": "Gram", ... }, "denominator": { "value": 30, ... } } }
 *     ]
 *   }],
 *   "medicationReference": { "reference": "#compound", "display": "Ketoprofen 10% cream" }
 *
 * Each ingredient's strength is the amount that went in (numerator) over the finished compound's quantity
 * (denominator); a strength the provider entered isn't stored. A typed-in ingredient has text and no NDC coding.
 */
const makePrescribedCompound = (medRequest: MedicationRequest): PrescribedMedicationOrderDTO['compound'] => {
  const reference = medRequest.medicationReference?.reference;
  const medication = reference?.startsWith('#')
    ? medRequest.contained?.find(
        (resource): resource is Medication =>
          resource.resourceType === 'Medication' && resource.id === reference.slice(1)
      )
    : undefined;
  if (!medication) return undefined;
  return {
    description: medication.code?.text ?? medRequest.medicationReference?.display,
    ...(medication.form?.text ? { dosageForm: medication.form.text } : {}),
    ingredients: (medication.ingredient ?? []).map(makeCompoundIngredient),
  };
};

/** The order form's blanks the prescription was sent with, from the eRx service's metadata extension. None when it was
 * sent without them, or what is stored isn't this version's shape (treated as nothing stored, never as an error). */
export const readPrescriptionMetadata = (
  medicationRequest: MedicationRequest
): PrescriptionOrderMetadata | undefined => {
  const json = medicationRequest.extension?.find((extension) => extension.url === PRESCRIPTION_ERX_METADATA_URL)
    ?.valueString;
  if (!json) return undefined;
  try {
    const parsed = PrescriptionOrderMetadataSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : undefined;
  } catch {
    // Not JSON: the same as none stored.
    return undefined;
  }
};

// The order fields the eRx service stores on a prescription, as it was sent.
const makePrescribedMedicationOrder = (medRequest: MedicationRequest): PrescribedMedicationOrderDTO => {
  const ndc = medRequest.medicationCodeableConcept?.coding?.find((coding) => coding.system === CODE_SYSTEM_NDC);
  const diagnosis = medRequest.reasonCode
    ?.flatMap((reason) => reason.coding ?? [])
    .find((coding) => coding.system === CODE_SYSTEM_ICD_10);
  const dispense = medRequest.dispenseRequest;
  const subject = medRequest.subject?.reference;
  const compound = makePrescribedCompound(medRequest);
  return {
    patientId: subject?.startsWith('Patient/') ? subject.split('/')[1] : undefined,
    ndc: ndc?.code,
    medicationDescription: ndc?.display,
    quantityValue: dispense?.quantity?.value,
    quantityUnit: dispense?.quantity?.unit,
    daysSupply: dispense?.expectedSupplyDuration?.value,
    numberOfRefills: dispense?.numberOfRepeatsAllowed,
    substitutionAllowed: medRequest.substitution?.allowedBoolean,
    noteToPharmacy: medRequest.note?.[0]?.text,
    diagnosisCode: diagnosis?.code,
    diagnosisDescription: diagnosis?.display,
    ...(compound ? { compound } : {}),
    metadata: readPrescriptionMetadata(medRequest),
  };
};

export function makePrescribedMedicationDTO(
  medRequest: MedicationRequest,
  provenances: Provenance[] = [],
  statements: MedicationStatement[] = []
): PrescribedMedicationDTO {
  const events = makeErxEvents(medRequest, provenances);
  const order = makePrescribedMedicationOrder(medRequest);
  const pharmacy = getPharmacy(medRequest);
  // The eRx service makes the statement once Surescripts accepts the prescription, based on its MedicationRequest.
  const statement = statements.find(
    (candidate) =>
      candidate.basedOn?.some((basedOn) => medicationRequestIdFromReference(basedOn.reference) === medRequest.id)
  );
  return {
    resourceId: medRequest.id,
    // A compound goes by its name, or the medication's text where the service stores no contained Medication.
    name:
      (
        medRequest.medicationCodeableConcept?.coding?.find(
          (coding) => coding.system === MEDICATION_DISPENSABLE_DRUG_ID
        ) ?? medRequest.medicationCodeableConcept?.coding?.find((coding) => coding.system === CODE_SYSTEM_NDC)
      )?.display ??
      order.compound?.description ??
      medRequest.medicationCodeableConcept?.text,
    instructions: medRequest.dosageInstruction?.[0]?.patientInstruction,
    added: medRequest.meta?.lastUpdated,
    provider: medRequest.requester?.reference?.split('/')?.[1],
    status: medRequest.status,
    prescriptionId: medRequest.identifier?.find(
      (identifier) => identifier.system === 'https://identifiers.fhir.oystehr.com/erx-prescription-id'
    )?.value,
    encounterId: medRequest.encounter?.reference?.split('/')?.[1],
    isRenewal: getBooleanExtensionValue(medRequest, FHIR_EXTENSION.MedicationRequest.isRenewal.url),
    pharmacyId: pharmacy.id,
    pharmacyName: pharmacy.name,
    // An approved refill or change request has no ordered event; its authoredOn is the UTC date only, a day late for
    // an evening approval.
    sent:
      events.find((event) => event.code === 'ordered')?.recorded ??
      events.find((event) => event.code === 'accepted')?.recorded ??
      medRequest.authoredOn ??
      medRequest.meta?.lastUpdated,
    events,
    order,
    ...(statement ? { statement: makePrescriptionStatementDTO(statement, provenances) } : {}),
  };
}

export function makeProcedureResource(
  encounterId: string,
  patientId: string,
  data: FreeTextNoteDTO | CPTCodeDTO,
  fieldName: ProviderChartDataFieldsNames,
  partOf?: string
): Procedure {
  const nameOrText = (data as CPTCodeDTO).display || (data as FreeTextNoteDTO).text || '';
  const result: Procedure = {
    id: data.resourceId,
    resourceType: 'Procedure',
    subject: { reference: `Patient/${patientId}` },
    encounter: { reference: `Encounter/${encounterId}` },
    status: 'completed',
    note: nameOrText ? [{ text: nameOrText }] : undefined,
    meta: getMetaWFieldName(fieldName),
  };
  const text = (data as FreeTextNoteDTO).text;
  if (text !== undefined) {
    result.note = [{ text: text }];
  } else if ('code' in data && 'display' in data) {
    const coding: Coding = { system: CPT_CODE_SYSTEM, code: data.code, display: data.display };
    const extensions: Extension[] = [];

    if (data.modifier?.length) {
      extensions.push(makeCptModifierExtension(data.modifier));
    }

    if (data.billableUnits != null && Number.isFinite(data.billableUnits) && data.billableUnits > 0) {
      extensions.push({ url: CPT_BILLABLE_UNITS_EXTENSION_URL, valueDecimal: data.billableUnits });
    }

    if (extensions.length > 0) {
      coding.extension = extensions;
    }

    result.code = {
      coding: [coding],
    };
  }
  if (partOf) {
    result.partOf = [{ reference: partOf }];
  }
  return result;
}

// todo: make this input a single interface type
export function makeObservationResource(
  encounterId: string,
  patientId: string,
  practitionerId: string,
  documentReferenceCreateUrl: string | undefined,
  data: ObservationDTO,
  metaSystem: string,
  patientDOB: string | undefined,
  patientSex: string | undefined,
  vitalsAlertConfig: VitalsSchema | undefined
): Observation {
  const base: Observation = {
    id: data.resourceId,
    resourceType: 'Observation',
    subject: { reference: `Patient/${patientId}` },
    performer:
      practitionerId && practitionerId.length > 0 ? [{ reference: `Practitioner/${practitionerId}` }] : undefined,
    encounter: { reference: `Encounter/${encounterId}` },
    effectiveDateTime: DateTime.utc().toISO()!,
    status: 'final',
    code: { text: data.field || 'unknown' },
    ...(documentReferenceCreateUrl
      ? {
          derivedFrom: [
            {
              reference: documentReferenceCreateUrl,
            },
          ],
        }
      : {}),
    meta: fillMeta(data.field, metaSystem),
  };

  const fieldName = data.field;
  console.log(`makeObservationResource() fieldName=[${fieldName}] data=[${JSON.stringify(data)}]`);

  if (isVitalObservation(data)) {
    let interpretation: Observation['interpretation'];
    if (patientDOB && vitalsAlertConfig) {
      interpretation = getVitalObservationFhirInterpretations({
        patientDOB,
        vitalsObservation: data,
        patientSex,
        config: vitalsAlertConfig,
      });
    }
    return fillVitalObservationAttributes({ ...base, interpretation }, data, patientDOB, vitalsAlertConfig);
  }

  if (isObservationBooleanFieldDTO(data)) {
    return {
      ...base,
      valueBoolean: data.value,
    };
  }

  if (isObservationDateFieldDTO(data)) {
    return {
      ...base,
      valueDateTime: data.value,
    };
  }

  if (isObservationDateRangeFieldDTO(data)) {
    delete base.effectiveDateTime;
    const [start, end] = data.value;
    return {
      ...base,
      effectivePeriod: {
        start,
        end,
      },
    };
  }

  // isObservationTextFieldDTO must be last since it only checks for string value
  // and date fields also have string values.
  const textData = data as ObservationTextFieldDTO;
  if (isObservationTextFieldDTO(data)) {
    const component =
      'items' in textData && Array.isArray(textData.items) && textData.items.length > 0
        ? textData.items.map((item) => ({
            code: { text: textData.field },
            valueString: JSON.stringify(item),
          }))
        : undefined;
    if ('note' in textData && textData.note?.trim()) {
      return {
        ...base,
        valueString: textData.value,
        note: [{ text: textData.note }],
        ...(component ? { component } : {}),
      };
    } else {
      return {
        ...base,
        valueString: textData.value,
        ...(component ? { component } : {}),
      };
    }
  }

  throw new Error('Invalid ObservationDTO type');
}

function isObservationBooleanFieldDTO(data: ObservationDTO): data is ObservationBooleanFieldDTO {
  return typeof (data as ObservationBooleanFieldDTO).value === 'boolean';
}

function isObservationDateFieldDTO(data: ObservationDTO): data is ObservationDateFieldDTO {
  if (typeof (data as ObservationDateFieldDTO).value !== 'string') return false;
  const field = patientScreeningQuestionsConfig.fields.find((f) => f.fhirField === data.field);
  return field?.type === 'date';
}

function isObservationTextFieldDTO(data: ObservationDTO): data is ObservationTextFieldDTO {
  return typeof (data as ObservationTextFieldDTO).value === 'string';
}

function isObservationDateRangeFieldDTO(data: ObservationDTO): data is ObservationDateRangeFieldDTO {
  if (!Array.isArray(data.value) || data.value.length !== 2) {
    return false;
  }

  if (typeof data.value[0] !== 'string' || typeof data.value[1] !== 'string') {
    return false;
  }

  const startDate = DateTime.fromISO(data.value[0]);
  const endDate = DateTime.fromISO(data.value[1]);

  if (!startDate.isValid || !endDate.isValid) {
    return false;
  }

  if (startDate > endDate) {
    console.log('startDate should be less than endDate');
    return false;
  }

  return true;
}

export function makeFreeTextNoteDTO(resource: Procedure | Observation | Condition): FreeTextNoteDTO {
  return {
    resourceId: resource.id,
    text: resource.note?.[0]?.text || '',
  };
}

export function makeCPTCodeDTO(resource: Procedure): CPTCodeDTO | undefined {
  const coding = resource.code?.coding?.[0];
  if (coding?.code && coding?.display) {
    return {
      resourceId: resource.id,
      code: coding?.code,
      display: coding?.display,
      modifier: getCptModifierCodeFromProcedure(resource),
      billableUnits: getCptBillableUnitsFromCoding(coding),
    };
  }
  return undefined;
}

export function makeHospitalizationResource(
  patientId: string,
  data: HospitalizationDTO,
  fieldName: ProviderChartDataFieldsNames
): EpisodeOfCare {
  const result: EpisodeOfCare = {
    id: data.resourceId,
    resourceType: 'EpisodeOfCare',
    status: 'finished',
    patient: { reference: `Patient/${patientId}` },
    type: [createCodeableConcept(undefined, data.display)],
    meta: getMetaWFieldName(fieldName),
  };
  return result;
}

export function makeHospitalizationDTO(resource: EpisodeOfCare): HospitalizationDTO | undefined {
  const code = resource.meta?.tag?.[0]?.code;
  const display = resource.type?.[0]?.text;
  const resourceId = resource.id;

  if (resourceId && code && display) {
    return { resourceId, code, display };
  }

  return undefined;
}

export function makeExamObservationResource(
  encounterId: string,
  patientId: string,
  data: ExamObservationDTO,
  snomedCodes?: SNOMEDCodeConceptInterface,
  label?: string
): Observation {
  const observation: Observation = {
    resourceType: 'Observation',
    id: data.resourceId,
    subject: { reference: `Patient/${patientId}` },
    encounter: { reference: `Encounter/${encounterId}` },
    status: 'final',
    valueBoolean: typeof data.value === 'boolean' ? Boolean(data.value) : undefined,
    note: data.note ? [{ text: data.note }] : undefined,
    bodySite: snomedCodes?.bodySite,
    code: snomedCodes?.code || { text: label || 'unknown' },
    meta: fillMeta(data.field, EXAM_OBSERVATION_META_SYSTEM),
  };

  if (data.components && data.components.length > 0) {
    observation.component = data.components
      .filter((c) => c.value)
      .map((c) => ({
        code: { text: c.code },
        valueBoolean: c.value,
        extension: [
          { url: FHIR_EXTENSION.Observation.examComponentLabel.url, valueString: c.label },
          { url: FHIR_EXTENSION.Observation.examComponentGroupLabel.url, valueString: c.groupLabel },
          ...(c.columnLabel
            ? [{ url: FHIR_EXTENSION.Observation.examComponentColumnLabel.url, valueString: c.columnLabel }]
            : []),
          ...(c.abnormal !== undefined
            ? [{ url: FHIR_EXTENSION.Observation.examComponentAbnormal.url, valueBoolean: c.abnormal }]
            : []),
        ],
      }));
  }

  return observation;
}

export function makeRosObservationResource(
  encounterId: string,
  patientId: string,
  data: ExamObservationDTO
): Observation {
  return {
    resourceType: 'Observation',
    id: data.resourceId,
    subject: { reference: `Patient/${patientId}` },
    encounter: { reference: `Encounter/${encounterId}` },
    status: 'final',
    valueBoolean: typeof data.value === 'boolean' ? Boolean(data.value) : undefined,
    note: data.note ? [{ text: data.note }] : undefined,
    code: { text: data.label || data.field },
    meta: fillMeta(data.field, ROS_OBSERVATION_META_SYSTEM),
  };
}

export function makeExamObservationDTO(observation: Observation): ExamObservationDTO {
  const dto: ExamObservationDTO = {
    resourceId: observation.id,
    field: observation.meta?.tag?.[0]?.code || 'unknown',
    label: observation.code?.text,
    note: observation.note?.[0]?.text,
    value: observation.valueBoolean,
  };

  if (observation.component && observation.component.length > 0) {
    dto.components = observation.component.map((c) => {
      const abnormalExt = c.extension?.find((e) => e.url === FHIR_EXTENSION.Observation.examComponentAbnormal.url);
      return {
        code: c.code?.text || 'unknown',
        label:
          c.extension?.find((e) => e.url === FHIR_EXTENSION.Observation.examComponentLabel.url)?.valueString ||
          c.code?.text ||
          'unknown',
        groupLabel:
          c.extension?.find((e) => e.url === FHIR_EXTENSION.Observation.examComponentGroupLabel.url)?.valueString ||
          'unknown',
        columnLabel: c.extension?.find((e) => e.url === FHIR_EXTENSION.Observation.examComponentColumnLabel.url)
          ?.valueString,
        value: c.valueBoolean ?? false,
        abnormal: abnormalExt?.valueBoolean,
      };
    });
  }

  return dto;
}

export function makeClinicalImpressionResource(
  encounterId: string,
  patientId: string,
  data: ClinicalImpressionDTO,
  fieldName: ProviderChartDataFieldsNames
): ClinicalImpression {
  return {
    resourceType: 'ClinicalImpression',
    id: data.resourceId,
    status: 'completed',
    subject: { reference: `Patient/${patientId}` },
    encounter: { reference: `Encounter/${encounterId}` },
    summary: data.text,
    meta: getMetaWFieldName(fieldName),
  };
}

export function makeClinicalImpressionDTO(resource: ClinicalImpression): ClinicalImpressionDTO {
  return {
    resourceId: resource.id,
    text: resource.summary,
  };
}

export function makeCommunicationResource(
  encounterId: string,
  patientId: string,
  data: CommunicationDTO,
  fieldName: ProviderChartDataFieldsNames
): Communication {
  const { resourceId, text, title, educationDocRefId } = data;
  return {
    resourceType: 'Communication',
    id: resourceId,
    status: 'completed',
    subject: { reference: `Patient/${patientId}` },
    encounter: { reference: `Encounter/${encounterId}` },
    ...(title?.trim() && {
      topic: {
        text: title,
      },
    }),

    ...(text?.trim() && {
      payload: [
        {
          contentString: text,
        },
      ],
    }),
    ...(educationDocRefId && {
      about: [{ reference: `DocumentReference/${educationDocRefId}` }],
    }),
    meta: getMetaWFieldName(fieldName),
  };
}

export function makeCommunicationDTO(resource: Communication): CommunicationDTO {
  const educationDocRef = resource.about?.find((ref) => ref.reference?.startsWith('DocumentReference/'));
  return {
    resourceId: resource.id,
    text: resource.payload?.[0]?.contentString,
    title: resource.topic?.text,
    educationDocRefId: educationDocRef?.reference?.replace('DocumentReference/', ''),
  };
}

export function makeNoteResource(
  encounterId: string,
  patientId: string | undefined,
  data: NoteDTO,
  existing?: Communication
): Communication {
  // Reuse the prior `sent` on edit so the server's `isNoteEdited(sent, lastUpdated)` check
  // sees drift and flags the note as edited on subsequent reads.
  const sent = existing?.sent ?? new Date().toISOString();
  const resource: Communication = {
    id: data.resourceId,
    resourceType: 'Communication',
    encounter: { reference: `Encounter/${encounterId}` },
    status: data.deleted ? 'entered-in-error' : 'completed',
    meta: fillMeta(IN_PERSON_NOTE_ID, data.type),
    subject: { reference: `Patient/${patientId}` },
    sender: {
      reference: `Practitioner/${data.authorId}`,
      display: data.authorName,
    },
    sent,
    payload: [
      {
        contentString: data.text,
      },
    ],
  };

  return resource;
}

async function fetchCommunicationsByIds(oystehr: Oystehr, ids: string[]): Promise<Map<string, Communication>> {
  if (ids.length === 0) return new Map();
  const existing = (
    await oystehr.fhir.search<Communication>({
      resourceType: 'Communication',
      params: [{ name: '_id', value: ids.join(',') }],
    })
  ).unbundle();
  const byId = new Map<string, Communication>();
  existing.forEach((c) => {
    if (c.id) byId.set(c.id, c);
  });
  return byId;
}

export async function prepareAddendumNotes(
  oystehr: Oystehr,
  notes: NoteDTO[],
  callerPractitionerId: string,
  callerPractitionerName: string
): Promise<Map<string, Communication>> {
  const addendumNotes = notes.filter((n) => n.type === NOTE_TYPE.ADDENDUM);
  if (addendumNotes.length === 0) return new Map();

  const editIds = addendumNotes.map((n) => n.resourceId).filter((id): id is string => !!id);
  const existingById = await fetchCommunicationsByIds(oystehr, editIds);

  for (const note of addendumNotes) {
    if (note.resourceId) {
      const existing = existingById.get(note.resourceId);
      if (!existing) {
        throw new Error(`Addendum ${note.resourceId} not found`);
      }
      const existingDto = makeNoteDTO(existing);
      if (note.deleted) {
        // Tombstone shows the deleter; keep the original text as the audit record.
        note.text = existingDto.text;
        note.authorId = callerPractitionerId;
        note.authorName = callerPractitionerName;
      } else {
        // Edits keep the original author.
        note.authorId = existingDto.authorId;
        note.authorName = existingDto.authorName;
      }
    } else {
      if (note.deleted) {
        throw new Error('Cannot create an addendum in deleted state');
      }
      note.authorId = callerPractitionerId;
      note.authorName = callerPractitionerName;
    }
  }

  return existingById;
}

export function makeNoteDTO(resource: Communication): NoteDTO {
  const noteType = (resource.meta?.tag
    ?.find((tag) => tag.code)
    ?.system?.split('/')
    ?.at(-1) || 'unknown') as NoteDTO['type'];

  return {
    type: noteType || 'unknown',
    resourceId: resource.id,
    text: resource.payload?.[0]?.contentString ?? '',
    lastUpdated: resource.meta?.lastUpdated ?? '',
    edited: isNoteEdited(resource.sent, resource.meta?.lastUpdated),
    authorId: resource.sender?.reference?.split('/')[1] ?? '',
    authorName: resource.sender?.display ?? '',
    patientId: resource.subject?.reference?.split('/')[1] ?? '',
    encounterId: resource.encounter?.reference?.split('/')[1] ?? '',
    deleted: resource.status === 'entered-in-error',
  };
}

export function updateEncounterDischargeDisposition(encounter: Encounter, data: DispositionDTO | undefined): Operation {
  if (!data) return removeOperation('/hospitalization');

  return addOrReplaceOperation(encounter.hospitalization, '/hospitalization', {
    dischargeDisposition: {
      coding: [
        {
          code: data.type,
          system: `${PRIVATE_EXTENSION_BASE_URL}/discharge-disposition`,
        },
      ],
      text: data.note,
    },
  });
}

export function makeServiceRequestResource({
  resourceId,
  encounterId,
  patientId,
  metaName,
  code,
  followUpIn,
  orderDetail,
  performerType,
  note,
  nothingToEatOrDrink,
  refusalOfEmsTransport,
}: {
  resourceId: string | undefined;
  encounterId: string;
  patientId: string;
  metaName: DispositionMetaFieldsNames;
  code: CodeableConcept;
  followUpIn?: number;
  orderDetail?: CodeableConcept[];
  performerType?: CodeableConcept;
  note?: string;
  [NOTHING_TO_EAT_OR_DRINK_FIELD]?: boolean;
  [REFUSAL_OF_EMS_TRANSPORT_FIELD]?: boolean;
}): ServiceRequest {
  const extensions = [];

  if (nothingToEatOrDrink === true) {
    extensions.push({
      url: NOTHING_TO_EAT_OR_DRINK_ID,
      valueBoolean: true,
    });
  }

  if (refusalOfEmsTransport === true) {
    extensions.push({
      url: REFUSAL_OF_EMS_TRANSPORT_ID,
      valueBoolean: true,
    });
  }
  return {
    id: resourceId,
    resourceType: 'ServiceRequest',
    subject: { reference: `Patient/${patientId}` },
    encounter: { reference: `Encounter/${encounterId}` },
    intent: 'plan',
    status: 'active',
    orderDetail: orderDetail ?? undefined,
    performerType: performerType ?? undefined,
    occurrenceTiming:
      typeof followUpIn === 'number'
        ? {
            repeat: {
              offset: followUpIn,
            },
          }
        : undefined,
    note: note
      ? [
          {
            text: note,
          },
        ]
      : undefined,
    code,
    meta: fillMeta(metaName, metaName),
    extension: extensions.length > 0 ? extensions : undefined,
  };
}

const filterCodeableConcepts = <T extends string>(details: CodeableConcept[] | undefined, system: T): string[] => {
  const isValidDetail = (
    detail: CodeableConcept
  ): detail is CodeableConcept & { coding: [{ system: T; code: string }] } =>
    detail.coding?.[0]?.system === system && typeof detail.coding[0]?.code === 'string';

  return details?.filter(isValidDetail).map((detail) => detail.coding[0].code) ?? [];
};

export function makeDispositionDTO(
  dispositionCode: string,
  dispositionText: string,
  followUp: ServiceRequest,
  subFollowUp?: ServiceRequest[]
): DispositionDTO {
  const labServices = filterCodeableConcepts(followUp.orderDetail, 'lab-service');
  const virusTests = filterCodeableConcepts(followUp.orderDetail, 'virus-test');
  const reasonForTransfer = filterCodeableConcepts(followUp.orderDetail, 'reason-for-transfer')[0];
  const specialtyTransfer = filterCodeableConcepts(followUp.orderDetail, 'specialty-transfer')[0];
  const specialtyTransferOther =
    specialtyTransfer === OTHER_SPECIALTY_TRANSFER_OPTION
      ? followUp.orderDetail?.find((detail) => detail.coding?.[0]?.system === 'specialty-transfer')?.text || undefined
      : undefined;

  // Resolve each sub-follow-up's type via the shared reverse lookup (coding code OR text,
  // so the coding-less 'other'/'lurie-ct' performer types disambiguate correctly), and skip
  // entries whose type can't be resolved rather than emitting a bogus type that downstream
  // consumers (visit-note PDF, review tab) can't render.
  const followUpArr = subFollowUp?.flatMap((element) => {
    const followUpType = followUpTypeFromPerformerType(element.performerType);
    if (!followUpType) return [];
    return [
      {
        type: followUpType as DispositionFollowUpType,
        note: element.note?.[0].text,
      },
    ];
  });

  const followUpTime = followUp.occurrenceTiming?.repeat?.offset;
  console.log('followUp', JSON.stringify(followUp));
  console.log('followUpTime', followUpTime);

  return {
    type: dispositionCode as DispositionType,
    note: dispositionText,
    labService: labServices,
    virusTest: virusTests,
    reason: reasonForTransfer,
    specialty: specialtyTransfer,
    specialtyOther: specialtyTransferOther,
    followUp: followUpArr ?? undefined,
    followUpIn: typeof followUpTime === 'number' ? Math.floor(followUpTime / 1440) : undefined,
    [NOTHING_TO_EAT_OR_DRINK_FIELD]: followUp.extension?.some(
      (ext) => ext.url === NOTHING_TO_EAT_OR_DRINK_ID && ext.valueBoolean === true
    ),
    [REFUSAL_OF_EMS_TRANSPORT_FIELD]: followUp.extension?.some(
      (ext) => ext.url === REFUSAL_OF_EMS_TRANSPORT_ID && ext.valueBoolean === true
    ),
  };
}

export function makeDispositionDTOFromFhirResources(
  encounter?: Encounter,
  serviceRequests?: ServiceRequest[]
): DispositionDTO | undefined {
  if (encounter) {
    const dischargeDisposition = encounter.hospitalization?.dischargeDisposition;
    const dispositionCode = dischargeDisposition?.coding?.find(
      (coding) => coding.system === `${PRIVATE_EXTENSION_BASE_URL}/discharge-disposition`
    )?.code;
    const dispositionText = dischargeDisposition?.text;

    if (dispositionCode && dispositionText !== undefined) {
      const dispositionFollowUp = serviceRequests?.find((serviceRequest) =>
        chartDataResourceHasMetaTagByCode(serviceRequest, 'disposition-follow-up')
      );

      const subFollowUps = serviceRequests?.filter((serviceRequest) =>
        chartDataResourceHasMetaTagByCode(serviceRequest, 'sub-follow-up')
      );

      if (dispositionFollowUp) {
        return makeDispositionDTO(dispositionCode, dispositionText, dispositionFollowUp, subFollowUps);
      }
    }
  }
  return undefined;
}

export function updateEncounterDiagnosis(encounter: Encounter, conditionId: string, data: DiagnosisDTO): Operation[] {
  const conditionReference = `Condition/${conditionId}`;
  let foundDiagnosis = false;
  const resultOperations: Operation[] = [];

  encounter.diagnosis?.forEach((element, index) => {
    if (element.condition.reference === conditionReference) {
      if (data.isPrimary) resultOperations.push(addOperation(`/diagnosis/${index}/rank`, 1));
      else if (!data.isPrimary && element.rank !== undefined)
        resultOperations.push(removeOperation(`/diagnosis/${index}/rank`));
      foundDiagnosis = true;
    }
  });
  if (!foundDiagnosis) {
    resultOperations.push(
      addOperation('/diagnosis/-', {
        condition: { reference: conditionReference },
        rank: data.isPrimary ? 1 : undefined,
      })
    );
  }
  return resultOperations;
}

export function updateEncounterPatientInfoConfirmed(encounter: Encounter, data: BooleanValueDTO): Operation[] {
  const resultOperations: Operation[] = [];
  const patientInfoConfirmed = encounter.extension?.find((extension) => extension.url === 'patient-info-confirmed');

  if (patientInfoConfirmed) {
    encounter.extension?.forEach((ext, index) => {
      if (ext.url === 'patient-info-confirmed') {
        resultOperations.push(addOrReplaceOperation(ext.valueBoolean, `/extension/${index}/valueBoolean`, data.value));
      }
    });
  } else {
    if (!encounter.extension) resultOperations.push(addEmptyArrOperation('/extension'));
    resultOperations.push(addOperation('/extension/-', { url: 'patient-info-confirmed', valueBoolean: data.value }));
  }

  return resultOperations;
}

export function updateEncounterAddToVisitNote(encounter: Encounter, data: BooleanValueDTO): Operation[] {
  const resultOperations: Operation[] = [];
  const addToVisitNote = encounter.extension?.find((extension) => extension.url === 'add-to-visit-note');

  if (addToVisitNote) {
    encounter.extension?.forEach((ext, index) => {
      if (ext.url === 'add-to-visit-note') {
        resultOperations.push(addOrReplaceOperation(ext.valueBoolean, `/extension/${index}/valueBoolean`, data.value));
      }
    });
  } else {
    if (!encounter.extension) resultOperations.push(addEmptyArrOperation('/extension'));
    resultOperations.push(addOperation('/extension/-', { url: 'add-to-visit-note', valueBoolean: data.value }));
  }

  return resultOperations;
}

export function updateEncounterAddendumNote(encounter: Encounter, data: FreeTextNoteDTO): Operation[] {
  const addendumNote = encounter.extension?.find((extension) => extension.url === 'addendum-note');
  const resultOperations: Operation[] = [];

  if (addendumNote) {
    encounter.extension?.forEach((ext, index) => {
      if (ext.url === 'addendum-note') {
        resultOperations.push(addOrReplaceOperation(ext.valueString, `/extension/${index}/valueString`, data.text));
      }
    });
  } else {
    if (!encounter.extension) resultOperations.push(addEmptyArrOperation('/extension'));
    resultOperations.push(addOperation('/extension/-', { url: 'addendum-note', valueString: data.text }));
  }

  return resultOperations;
}

export function updateEncounterReasonForVisit(encounter: Encounter, data: FreeTextNoteDTO): Operation[] {
  const reasonForVisit = encounter.extension?.find((extension) => extension.url === 'reason-for-visit');
  const resultOperations: Operation[] = [];

  if (reasonForVisit) {
    encounter.extension?.forEach((ext, index) => {
      if (ext.url === 'reason-for-visit') {
        resultOperations.push(addOrReplaceOperation(ext.valueString, `/extension/${index}/valueString`, data.text));
      }
    });
  } else {
    if (!encounter.extension) resultOperations.push(addEmptyArrOperation('/extension'));
    resultOperations.push(addOperation('/extension/-', { url: 'reason-for-visit', valueString: data.text }));
  }

  return resultOperations;
}

export function deleteEncounterDiagnoses(encounter: Encounter, conditionIds: readonly string[]): Operation[] {
  const references = new Set(conditionIds.map((id) => `Condition/${id}`));
  return (encounter.diagnosis ?? [])
    .flatMap((diagnosis, index) =>
      diagnosis.condition.reference && references.has(diagnosis.condition.reference)
        ? [removeOperation(`/diagnosis/${index}`)]
        : []
    )
    .reverse();
}

export function deleteEncounterAddendumNote(encounter: Encounter): Operation[] {
  const resultOperations: Operation[] = [];
  encounter.extension?.find((ext, index) => {
    if (ext.url === 'addendum-note') resultOperations.push(removeOperation(`/extension/${index}`));
  });
  return resultOperations;
}

export function makeDiagnosisConditionResource(
  encounterId: string,
  patientId: string,
  data: DiagnosisDTO,
  fieldName: ProviderChartDataFieldsNames
): Condition {
  const meta = getMetaWFieldName(fieldName);
  const conditionConfig: Condition = {
    id: data.resourceId,
    resourceType: 'Condition',
    subject: { reference: `Patient/${patientId}` },
    encounter: { reference: `Encounter/${encounterId}` },
    code: {
      coding: [
        {
          system: CODE_SYSTEM_ICD_10,
          code: data.code,
          display: data.display,
        },
      ],
    },
    meta,
  };
  if (data.addedViaLabOrder) {
    conditionConfig.extension = [
      {
        url: ADDED_VIA_LAB_ORDER_SYSTEM,
        valueBoolean: true,
      },
    ];
  }
  if (data.addedViaProcedure === true) {
    conditionConfig.extension = [
      ...(conditionConfig.extension ?? []),
      {
        url: ADDED_VIA_PROCEDURE_EXTENSION,
        valueBoolean: true,
      },
    ];
  }
  return conditionConfig;
}

export function makeDiagnosisDTO(resource: Condition, isPrimary: boolean): DiagnosisDTO {
  const addedViaLabOrder = !!resource.extension?.find((ext) => ext.url === ADDED_VIA_LAB_ORDER_SYSTEM)?.valueBoolean;

  return {
    resourceId: resource.id,
    code: resource.code?.coding?.[0].code || '',
    display: resource.code?.coding?.[0].display || '',
    isPrimary: isPrimary,
    addedViaLabOrder,
    ...(resource.extension?.some(
      (extension) => extension.url === ADDED_VIA_PROCEDURE_EXTENSION && extension.valueBoolean === true
    )
      ? { addedViaProcedure: true }
      : {}),
  };
}

const mapBirthHistoryFieldToCoding: {
  [field in BirthHistoryDTO['field']]: { system: string; code: string; display: string };
} = {
  age: {
    system: 'http://loinc.org',
    code: '76516-4',
    display: 'Gestational age--at birth',
  },
  weight: {
    system: 'http://loinc.org',
    code: '8339-4',
    display: 'Birth weight Measured',
  },
  length: {
    system: 'http://loinc.org',
    code: '89269-5',
    display: 'Body height Measured --at birth',
  },
  'preg-compl': {
    system: 'http://loinc.org',
    code: '65869-0',
    display: 'Pregnancy complication',
  },
  'del-compl': {
    system: 'http://loinc.org',
    code: '73781-7',
    display: 'Maternal morbidity',
  },
};

const mapBirthHistoryFieldToValueQuantity: {
  [field in BirthHistoryDTO['field']]: ((value: number) => { value: number; system: string; code: string }) | undefined;
} = {
  age: (value) => ({
    value,
    system: 'http://unitsofmeasure.org',
    code: 'wk',
  }),
  weight: (value) => ({
    value,
    system: 'http://unitsofmeasure.org',
    code: 'kg',
  }),
  length: (value) => ({
    value,
    system: 'http://unitsofmeasure.org',
    code: 'cm',
  }),
  'preg-compl': undefined,
  'del-compl': undefined,
};

export function makeBirthHistoryObservationResource(
  encounterId: string,
  patientId: string,
  data: BirthHistoryDTO,
  fieldName: ProviderChartDataFieldsNames
): Observation {
  const coding = mapBirthHistoryFieldToCoding[data.field];
  const valueQuantity = mapBirthHistoryFieldToValueQuantity[data.field]?.(data.value!);

  return {
    id: data.resourceId,
    resourceType: 'Observation',
    subject: { reference: `Patient/${patientId}` },
    encounter: { reference: `Encounter/${encounterId}` },
    status: 'final',
    code: {
      coding: [coding],
    },
    note: data.note ? [{ text: data.note }] : undefined,
    valueBoolean: data.flag,
    valueQuantity,
    meta: getMetaWFieldName(fieldName),
  };
}

export function makeBirthHistoryDTO(resource: Observation): BirthHistoryDTO {
  return {
    resourceId: resource.id,
    field: Object.keys(mapBirthHistoryFieldToCoding).find(
      (field) =>
        resource.code.coding?.[0]?.code === mapBirthHistoryFieldToCoding[field as BirthHistoryDTO['field']].code
    ) as BirthHistoryDTO['field'],
    note: resource.note?.[0]?.text,
    flag: resource.valueBoolean,
    value: resource.valueQuantity?.value,
  };
}

export async function makeSchoolWorkDR(
  oystehr: Oystehr,
  pdfInfo: PdfInfo,
  patientId: string,
  appointmentId: string,
  encounterId: string,
  type: SchoolWorkNoteType,
  fieldName: ProviderChartDataFieldsNames,
  listResources: List[]
): Promise<DocumentReference> {
  const { docRefs } = await createFilesDocumentReferences({
    files: [
      {
        url: pdfInfo.uploadURL,
        title: pdfInfo.title,
      },
    ],
    docStatus: PdfDocumentReferencePublishedStatuses.unpublished,
    type: {
      coding: [
        {
          system: 'http://loinc.org',
          code: SCHOOL_WORK_NOTE_CODE,
          display: 'School/Work note',
        },
      ],
      text: 'School/Work note',
    },
    references: {
      subject: {
        reference: `Patient/${patientId}`,
      },
      context: {
        related: [
          {
            reference: `Appointment/${appointmentId}`,
          },
        ],
        encounter: [{ reference: `Encounter/${encounterId}` }],
      },
    },
    dateCreated: DateTime.now().setZone('UTC').toISO() ?? '',
    oystehr,
    generateUUID: randomUUID,
    meta: {
      tag: [{ code: type, system: SCHOOL_WORK_NOTE_TYPE_META_SYSTEM }, ...(getMetaWFieldName(fieldName).tag || [])],
    },
    searchParams: [
      { name: 'encounter', value: `Encounter/${encounterId}` },
      { name: 'subject', value: `Patient/${patientId}` },
    ],
    listResources,
  });
  return docRefs[0];
}

export function makeSchoolWorkNoteDTO(resource: DocumentReference): SchoolWorkNoteExcuseDocFileDTO {
  const documentBaseUrl = resource.content?.[0].attachment.url;
  if (!documentBaseUrl) throw new Error("Attached DocumentReference don't have attached base file URL");
  const type = resource.meta?.tag?.find((tag) => tag.system === SCHOOL_WORK_NOTE_TYPE_META_SYSTEM)
    ?.code as SchoolWorkNoteType;
  return {
    id: resource.id!,
    name: documentBaseUrl.split('/').reverse()[0],
    url: documentBaseUrl,
    published: isDocumentPublished(resource),
    date: resource.date!,
    type: type ?? 'work',
  };
}

export function makeObservationDTO(observation: Observation): null | ObservationDTO {
  const field = observation.meta?.tag?.[0].code || '';

  if (typeof observation.valueBoolean === 'boolean') {
    return {
      resourceId: observation.id,
      field,
      value: observation.valueBoolean,
    } as ObservationBooleanFieldDTO;
  } else if (typeof observation.valueDateTime === 'string') {
    return {
      resourceId: observation.id,
      field,
      value: observation.valueDateTime,
    } as ObservationDateFieldDTO;
  } else if (observation.effectivePeriod?.start && observation.effectivePeriod?.end) {
    return {
      resourceId: observation.id,
      field,
      value: [observation.effectivePeriod.start, observation.effectivePeriod.end],
    } as ObservationDateRangeFieldDTO;
  } else if (typeof observation.valueString === 'string') {
    const items = observation.component
      ?.map((c) => {
        if (typeof c.valueString !== 'string') return undefined;
        try {
          const parsed = JSON.parse(c.valueString);
          if (parsed && typeof parsed === 'object' && typeof parsed.display === 'string') {
            const searchTerms =
              Array.isArray(parsed.searchTerms) && parsed.searchTerms.every((t: unknown) => typeof t === 'string')
                ? parsed.searchTerms
                : [];
            return { display: parsed.display, searchTerms };
          }
        } catch {
          // Legacy plain-string component — use as display, leave searchTerms empty
          // (do not echo the display/prose into searchTerms).
        }
        return { display: c.valueString, searchTerms: [] };
      })
      .filter((v): v is { display: string; searchTerms: string[] } => v != null);
    return {
      resourceId: observation.id,
      field,
      value: observation.valueString,
      note: observation.note?.[0]?.text,
      derivedFrom: observation.derivedFrom?.[0].reference,
      ...(items && items.length > 0 ? { items } : {}),
    } as ObservationTextFieldDTO;
  }

  console.error(`Invalid Observation field type: "${field}" ${JSON.stringify(observation)}`);
  return null;
}

export async function saveOrUpdateResource<Savable extends FhirResource>(
  resource: Savable,
  oystehr: Oystehr
): Promise<Omit<Savable, 'id'> & { id: string }> {
  if (resource.id === undefined) {
    return oystehr.fhir.create<Savable>(resource) as Promise<Omit<Savable, 'id'> & { id: string }>;
  }
  return oystehr.fhir.update<Savable>(resource) as Promise<Omit<Savable, 'id'> & { id: string }>;
}

export const chartDataResourceHasMetaTagByCode = (
  resource: Resource,
  metaTagCode?: ProviderChartDataFieldsNames | DispositionMetaFieldsNames
): boolean => (metaTagCode ? Boolean(resource?.meta?.tag?.find((tag) => tag.code === metaTagCode)) : true);

interface EncounterLinked extends Resource {
  encounter?: Reference | undefined;
}

const resourceReferencesEncounter = (resource: EncounterLinked, encounterId: string): boolean => {
  const encounterRef = resource.encounter?.reference?.replace('Encounter/', '');
  return encounterRef === encounterId;
};

export const chartDataResourceHasMetaTagBySystem = (resource: Resource, metaTagSystem?: string): boolean =>
  metaTagSystem ? Boolean(resource?.meta?.tag?.find((tag) => tag.system === metaTagSystem)) : true;

const mapResourceToChartDataFields = (
  data: AllChartValues,
  resource: FhirResource,
  encounterId: string
): { chartDataFields: AllChartValues; resourceMapped: boolean } => {
  let resourceMapped = false;
  if (resource?.resourceType === 'Condition' && chartDataResourceHasMetaTagByCode(resource, 'medical-condition')) {
    data.conditions?.push(makeConditionDTO(resource));
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'Condition' &&
    chartDataResourceHasMetaTagByCode(resource, 'chief-complaint') &&
    resourceReferencesEncounter(resource, encounterId)
  ) {
    logDuplicationWarning(data.chiefComplaint, 'chart-data duplication warning: "chiefComplaint" already exists');
    data.chiefComplaint = makeFreeTextNoteDTO(resource);
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'Condition' &&
    chartDataResourceHasMetaTagByCode(resource, 'history-of-present-illness') &&
    resourceReferencesEncounter(resource, encounterId)
  ) {
    logDuplicationWarning(
      data.historyOfPresentIllness,
      'chart-data duplication warning: "historyOfPresentIllness" already exists'
    );
    data.historyOfPresentIllness = makeFreeTextNoteDTO(resource);
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'Condition' &&
    chartDataResourceHasMetaTagByCode(resource, 'mechanism-of-injury') &&
    resourceReferencesEncounter(resource, encounterId)
  ) {
    logDuplicationWarning(data.mechanismOfInjury, 'chart-data duplication warning: "mechanismOfInjury" already exists');
    data.mechanismOfInjury = makeFreeTextNoteDTO(resource);
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'Condition' &&
    chartDataResourceHasMetaTagByCode(resource, 'ros') &&
    resourceReferencesEncounter(resource, encounterId)
  ) {
    logDuplicationWarning(data.ros, 'chart-data duplication warning: "ros" already exists');
    data.ros = makeFreeTextNoteDTO(resource);
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'AllergyIntolerance' &&
    chartDataResourceHasMetaTagByCode(resource, 'known-allergy')
  ) {
    data.allergies?.push(makeAllergyDTO(resource));
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'MedicationStatement' &&
    (chartDataResourceHasMetaTagByCode(resource, 'current-medication') ||
      chartDataResourceHasMetaTagByCode(resource, 'prescribed-medication'))
  ) {
    data.medications?.push(makeMedicationDTO(resource));
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'MedicationStatement' &&
    chartDataResourceHasMetaTagByCode(resource, 'in-house-medication') &&
    // Chart data doesn't return cancelled orders. There is a separate endpoint that returns them (get-medication-orders)
    resource.status !== 'entered-in-error'
  ) {
    data.inhouseMedications?.push(makeMedicationDTO(resource));
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'MedicationRequest' &&
    chartDataResourceHasMetaTagByCode(resource, ERX_MEDICATION_META_TAG_CODE)
  ) {
    data.prescribedMedications?.push(makePrescribedMedicationDTO(resource));
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'Procedure' &&
    chartDataResourceHasMetaTagByCode(resource, 'surgical-history')
  ) {
    const cptDto = makeCPTCodeDTO(resource);
    if (cptDto) data.surgicalHistory?.push(cptDto);
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'Procedure' &&
    chartDataResourceHasMetaTagByCode(resource, 'surgical-history-note')
  ) {
    logDuplicationWarning(
      data.surgicalHistoryNote,
      'chart-data duplication warning: "surgicalHistoryNote" already exists'
    );
    data.surgicalHistoryNote = makeFreeTextNoteDTO(resource);
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'Observation' &&
    chartDataResourceHasMetaTagBySystem(resource, `${PRIVATE_EXTENSION_BASE_URL}/${ADDITIONAL_QUESTIONS_META_SYSTEM}`)
  ) {
    const resourceDto = makeObservationDTO(resource);
    // TODO check edge cases if resource is null
    if (resourceDto) data.observations?.push(resourceDto);
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'Observation' &&
    chartDataResourceHasMetaTagBySystem(resource, `${PRIVATE_EXTENSION_BASE_URL}/${EXAM_OBSERVATION_META_SYSTEM}`)
  ) {
    data.examObservations?.push(makeExamObservationDTO(resource));
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'Observation' &&
    chartDataResourceHasMetaTagBySystem(resource, `${PRIVATE_EXTENSION_BASE_URL}/${ROS_OBSERVATION_META_SYSTEM}`)
  ) {
    data.rosObservations?.push(makeExamObservationDTO(resource));
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'Observation' &&
    chartDataResourceHasMetaTagBySystem(resource, `${PRIVATE_EXTENSION_BASE_URL}/${PATIENT_VITALS_META_SYSTEM}`)
  ) {
    const dto = makeVitalsObservationDTO(resource);
    if (dto) data.vitalsObservations?.push(dto);
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'Observation' &&
    chartDataResourceHasMetaTagBySystem(resource, `${PRIVATE_EXTENSION_BASE_URL}/birth-history`)
  ) {
    data.birthHistory?.push(makeBirthHistoryDTO(resource));
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'Procedure' &&
    chartDataResourceHasMetaTagByCode(resource, 'cpt-code') &&
    resourceReferencesEncounter(resource, encounterId)
  ) {
    const cptDto = makeCPTCodeDTO(resource);
    if (cptDto) data.cptCodes?.push(cptDto);
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'Procedure' &&
    chartDataResourceHasMetaTagByCode(resource, 'em-code') &&
    resourceReferencesEncounter(resource, encounterId)
  ) {
    const cptDto = makeCPTCodeDTO(resource);
    if (cptDto) {
      logDuplicationWarning(data.emCode, 'chart-data duplication warning: "emCode" already exists');
      data.emCode = cptDto;
    }
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'ClinicalImpression' &&
    chartDataResourceHasMetaTagByCode(resource, 'medical-decision')
  ) {
    logDuplicationWarning(data.medicalDecision, 'chart-data duplication warning: "medicalDecision" already exists');
    data.medicalDecision = makeClinicalImpressionDTO(resource);
    resourceMapped = true;
  } else if (
    resource.resourceType === 'Communication' &&
    chartDataResourceHasMetaTagByCode(resource, 'patient-instruction')
  ) {
    data.instructions?.push(makeCommunicationDTO(resource));
    resourceMapped = true;
  } else if (
    resource.resourceType === 'Communication' &&
    chartDataResourceHasMetaTagByCode(resource, IN_PERSON_NOTE_ID)
  ) {
    data.notes?.push(makeNoteDTO(resource));
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'EpisodeOfCare' &&
    chartDataResourceHasMetaTagByCode(resource, 'hospitalization')
  ) {
    const hospitalizationDTO = makeHospitalizationDTO(resource);
    if (hospitalizationDTO) data.episodeOfCare?.push(hospitalizationDTO);
    resourceMapped = true;
  } else if (
    resource?.resourceType === 'Observation' &&
    chartDataResourceHasMetaTagBySystem(resource, `${PRIVATE_EXTENSION_BASE_URL}/${AI_OBSERVATION_META_SYSTEM}`)
  ) {
    const resourceDto = makeObservationDTO(resource);
    if (resourceDto) data.observations?.push(resourceDto);
    resourceMapped = true;
  } else if (
    resource.resourceType === 'DocumentReference' &&
    resource.type?.coding?.[0].code === VISIT_CONSULT_NOTE_DOC_REF_CODING_CODE.code
  ) {
    data.aiChat?.documents.push(resource);
    resourceMapped = true;
  } else if (
    resource.resourceType === 'DocumentReference' &&
    resource.type?.coding?.[0].code === AMBIENT_SCRIBE_RECORDING_PENDING_CODING.code
  ) {
    if (data.aiChat) data.aiChat.hasPendingRecording = true;
    resourceMapped = true;
  }
  return {
    chartDataFields: data,
    resourceMapped: resourceMapped,
  };
};

export function mapResourceToChartDataResponse(
  chartDataResponse: GetChartDataResponse,
  resource: FhirResource,
  encounterId: string
): { chartDataResponse: GetChartDataResponse; resourceMapped: boolean } {
  let resourceMapped = false;
  const updatedResponseData = mapResourceToChartDataFields(chartDataResponse, resource, encounterId);
  chartDataResponse = updatedResponseData.chartDataFields as GetChartDataResponse;
  resourceMapped = updatedResponseData.resourceMapped;

  if (resource.resourceType === 'DocumentReference' && chartDataResourceHasMetaTagByCode(resource, SCHOOL_WORK_NOTE)) {
    const dto = makeSchoolWorkNoteDTO(resource);
    const alreadyExists = chartDataResponse.schoolWorkNotes?.some((note) => note.id === dto.id);

    if (!alreadyExists) {
      chartDataResponse.schoolWorkNotes?.push(dto);
    }
    resourceMapped = true;
  }
  return {
    chartDataResponse,
    resourceMapped,
  };
}

export function handleCustomDTOExtractions(data: AllChartValues, resources: FhirResource[]): AllChartValues {
  const encounterResource = resources.find((res) => res.resourceType === 'Encounter') as Encounter;
  if (!encounterResource) return data;

  // 1. Getting DispositionDTO
  const serviceRequests: ServiceRequest[] = resources.filter(
    (res) => res.resourceType === 'ServiceRequest'
  ) as ServiceRequest[];
  data.disposition = makeDispositionDTOFromFhirResources(encounterResource, serviceRequests);

  // 2. Getting DiagnosisDTO
  encounterResource.diagnosis?.forEach((encounterDiagnosis) => {
    const conditionId = getIdFromReference(encounterDiagnosis.condition.reference, 'Condition');
    const isPrimary = (encounterDiagnosis.rank ?? 0) === 1;
    if (conditionId) {
      const conditionResource = resources.find((element) => element.id === conditionId) as Condition;
      if (conditionResource) data.diagnosis?.push(makeDiagnosisDTO(conditionResource, isPrimary));
    }
  });

  // 3. Getting PatientInfoConfirmed
  const patientInfoConfirmed = encounterResource.extension?.find(
    (extension) => extension.url === 'patient-info-confirmed'
  );
  if (patientInfoConfirmed) {
    data.patientInfoConfirmed = { value: patientInfoConfirmed.valueBoolean };
  } else {
    data.patientInfoConfirmed = { value: false };
  }

  // 4. Getting AddToVisitNote
  const addToVisitNote = encounterResource.extension?.find((extension) => extension.url === 'add-to-visit-note');
  if (addToVisitNote) {
    data.addToVisitNote = { value: addToVisitNote.valueBoolean };
  }

  // 5. Getting AddendumNote
  const addendumNote = encounterResource.extension?.find((extension) => extension.url === 'addendum-note');
  if (addendumNote) {
    data.addendumNote = { text: addendumNote.valueString };
  }

  // 6. Procedures
  data.procedures = makeProceduresDTOFromFhirResources(encounterResource, resources);

  // 7. Accident
  data.accident = makeAccidentDTOFromFhirResources(resources);

  // 8. Radiology orders
  if (data.radiologyOrders) {
    const diagnosticReportBySrId = resources.reduce((acc: Record<string, DiagnosticReport[]>, r) => {
      if (r.resourceType === 'DiagnosticReport') {
        const srId = r.basedOn
          ?.find((basedOn) => basedOn.reference?.startsWith('ServiceRequest/'))
          ?.reference?.replace('ServiceRequest/', '');
        if (!srId) return acc;

        if (acc[srId]) {
          acc[srId].push(r);
        } else {
          acc[srId] = [r];
        }
      }
      return acc;
    }, {});

    serviceRequests.forEach((sr) => {
      if (!chartDataResourceHasMetaTagByCode(sr, 'radiology')) return;
      if (sr.status === 'revoked') return; // don't pull in soft deletes

      const { id } = sr;
      if (!id) return;

      const relatedDiagnosticReports = diagnosticReportBySrId[id] ?? [];
      const preliminaryDiagnosticReport = takeMostRecentPreliminaryReport(relatedDiagnosticReports);
      const bestFinalReport = takeTheBestFinalDiagnosticReport(relatedDiagnosticReports);
      const radiologyDTO = makeRadiologyDTO(sr, preliminaryDiagnosticReport, bestFinalReport);
      // External orders have no DiagnosticReports; an uploaded result DocumentReference marks them reviewed.
      if (radiologyDTO.external) {
        radiologyDTO.externalResultReviewed =
          resources.some((r) => r.resourceType === 'DocumentReference' && isCurrentRadiologyResultDocRef(r, id)) ||
          undefined;
      }
      data.radiologyOrders?.push(radiologyDTO);
    });
  }

  return data;
}

export const createDispositionServiceRequest = ({
  disposition,
  encounterId,
  followUpId,
  patientId,
}: {
  disposition: DispositionDTO;
  encounterId: string;
  followUpId?: string;
  patientId: string;
}): BatchInputPutRequest<ServiceRequest> | BatchInputPostRequest<ServiceRequest> => {
  let orderDetail: CodeableConcept[] | undefined = undefined;
  let dispositionFollowUpCode: CodeableConcept = createCodeableConcept(
    [
      {
        system: 'http://snomed.info/sct',
        code: '185389009',
        display: 'Follow-up visit (procedure)',
      },
    ],
    'Follow-up visit (procedure)'
  );

  if (disposition.type === 'ip-lab') {
    dispositionFollowUpCode = createCodeableConcept(
      [
        {
          system: 'http://snomed.info/sct',
          code: '15220000',
          display: 'Laboratory test (procedure)',
        },
      ],
      'Laboratory test (procedure)'
    );
    orderDetail = [];
    disposition?.labService?.forEach?.((service) => {
      orderDetail?.push?.(
        createCodeableConcept([
          {
            code: service,
            system: 'lab-service', // TODO phony Coding system
          },
        ])
      );
    });
    disposition?.virusTest?.forEach?.((test) => {
      orderDetail?.push?.(
        createCodeableConcept([
          {
            code: test,
            system: 'virus-test', // TODO phony Coding system
          },
        ])
      );
    });
  }

  if (disposition.type === 'another' && disposition.reason) {
    orderDetail = [];
    orderDetail?.push?.(
      createCodeableConcept([
        {
          code: disposition.reason,
          system: 'reason-for-transfer', // TODO phony Coding system
        },
      ])
    );
  }

  if (disposition.type === 'specialty' && disposition.specialty) {
    if (!orderDetail) orderDetail = [];
    orderDetail.push(
      createCodeableConcept(
        [
          {
            code: disposition.specialty,
            system: 'specialty-transfer', // TODO phony Coding system
          },
        ],
        // persist the free-text "Other" specialty in the CodeableConcept text
        disposition.specialty === OTHER_SPECIALTY_TRANSFER_OPTION ? disposition.specialtyOther : undefined
      )
    );
  }

  const followUpDaysInMinutes = typeof disposition.followUpIn === 'number' ? disposition.followUpIn * 1440 : undefined;

  return saveOrUpdateResourceRequest(
    makeServiceRequestResource({
      resourceId: followUpId,
      encounterId,
      patientId,
      metaName: 'disposition-follow-up',
      code: dispositionFollowUpCode,
      followUpIn: followUpDaysInMinutes,
      orderDetail,
      [NOTHING_TO_EAT_OR_DRINK_FIELD]: disposition[NOTHING_TO_EAT_OR_DRINK_FIELD],
      [REFUSAL_OF_EMS_TRANSPORT_FIELD]: disposition[REFUSAL_OF_EMS_TRANSPORT_FIELD],
    })
  );
};

export const followUpToPerformerMap: { [field in DispositionFollowUpType]: CodeableConcept | undefined } = {
  dentistry: createCodeableConcept([
    {
      code: '106289002',
      display: 'Dentist',
      system: 'http://snomed.info/sct',
    },
  ]),
  ent: createCodeableConcept([
    {
      code: '309372007',
      display: 'Ear, nose and throat surgeon',
      system: 'http://snomed.info/sct',
    },
  ]),
  ophthalmology: createCodeableConcept([
    {
      code: '422234006',
      display: 'Ophthalmologist (occupation)',
      system: 'http://snomed.info/sct',
    },
  ]),
  orthopedics: createCodeableConcept([
    {
      code: '59169001',
      display: 'Orthopedic technician',
      system: 'http://snomed.info/sct',
    },
  ]),
  'lurie-ct': createCodeableConcept(undefined, 'lurie-ct'),
  other: createCodeableConcept(undefined, 'other'),
};

/**
 * Reverse of followUpToPerformerMap: maps a sub-follow-up ServiceRequest.performerType back to its
 * DispositionFollowUpType key. Coded types carry a SNOMED coding; 'other'/'lurie-ct' are text-only,
 * so match on coding[0].code OR text — guarded so undefined never matches undefined.
 */
export const followUpTypeFromPerformerType = (
  performerType: CodeableConcept | undefined
): DispositionFollowUpType | undefined => {
  const performerKey = performerType?.coding?.[0]?.code ?? performerType?.text;
  if (!performerKey) return undefined;
  return (Object.keys(followUpToPerformerMap) as DispositionFollowUpType[]).find((key) => {
    const performer = followUpToPerformerMap[key];
    return performer?.coding?.[0]?.code === performerKey || performer?.text === performerKey;
  });
};

export function makeProceduresDTOFromFhirResources(
  encounter: Encounter,
  resources: FhirResource[]
): ProcedureDTO[] | undefined {
  const proceduresServiceRequests: ServiceRequest[] = resources.filter(
    (res) =>
      res.resourceType === 'ServiceRequest' &&
      chartDataResourceHasMetaTagByCode(res, 'procedure') &&
      // Filter out deleted procedures for backward compatibility
      res.status !== 'entered-in-error' &&
      res.status !== 'revoked'
  ) as ServiceRequest[];

  if (proceduresServiceRequests.length === 0) {
    return undefined;
  }

  const cptCodeProcedures: Procedure[] = resources.filter(
    (resource) => resource.resourceType === 'Procedure' && chartDataResourceHasMetaTagByCode(resource, 'cpt-code')
  ) as Procedure[];

  const diagnosisConditions = (encounter.diagnosis ?? []).flatMap((encounterDiagnosis) => {
    const conditionId = getIdFromReference(encounterDiagnosis.condition.reference, 'Condition');
    const condition = resources.find((resource) => resource.id === conditionId) as Condition | undefined;
    if (condition) {
      return [condition];
    }
    return [];
  });

  return proceduresServiceRequests.map<ProcedureDTO>((serviceRequests) => {
    return {
      resourceId: serviceRequests.id,
      encounterId: getIdFromReference(serviceRequests.encounter?.reference),
      cptCodes: cptCodeProcedures
        .filter(
          (procedure) => serviceRequests.supportingInfo?.find((ref) => ref.reference === `Procedure/${procedure.id}`)
        )
        .flatMap((procedure) => {
          const cptDto = makeCPTCodeDTO(procedure);
          if (cptDto != null) {
            return [cptDto];
          }
          return [];
        }),
      diagnoses: diagnosisConditions
        .filter(
          (condition) => serviceRequests.reasonReference?.find((ref) => ref.reference === `Condition/${condition.id}`)
        )
        .map((condition) => {
          return makeDiagnosisDTO(condition, false);
        }),
      ...readProcedureFormFieldsFromServiceRequest(serviceRequests),
    };
  });
}

/**
 * The subset of ProcedureDTO that's encoded directly on a procedure
 * ServiceRequest (its category/performerType/bodySite/extensions), as opposed
 * to the cross-resource fields (diagnoses, cptCodes) which require traversing
 * other resources to resolve. Pulled out so the read path can be shared
 * between the live-chart reader (`makeProceduresDTOFromFhirResources`) and
 * apply-template's procedure plan flow.
 */
export type ProcedureFormFields = Pick<
  ProcedureDTO,
  | 'procedureType'
  | 'procedureDateTime'
  | 'documentedDateTime'
  | 'performerType'
  | 'medicationUsed'
  | 'bodySite'
  | 'bodySide'
  | 'technique'
  | 'suppliesUsed'
  | 'procedureDetails'
  | 'structuredFacts'
  | 'lengthCm'
  | 'repairDepth'
  | 'infusionStartTime'
  | 'infusionStopTime'
  | 'specimenSent'
  | 'complications'
  | 'patientResponse'
  | 'postInstructions'
  | 'timeSpent'
  | 'documentedBy'
  | 'consentObtained'
>;

/**
 * Read the procedure-form payload off a procedure ServiceRequest into the DTO
 * shape. The chart-data reader (above) and apply-template's procedure-plan
 * apply flow both use this so changes to which fields a procedure carries land
 * in one place.
 */
export const readProcedureFormFieldsFromServiceRequest = (sr: ServiceRequest): ProcedureFormFields => ({
  procedureType: getCode(sr.category, PROCEDURE_TYPE_SYSTEM),
  procedureDateTime: sr.occurrenceDateTime,
  documentedDateTime: sr.authoredOn,
  performerType: getCode(sr.performerType, PERFORMER_TYPE_SYSTEM),
  medicationUsed: getExtension(sr, FHIR_EXTENSION.ServiceRequest.medicationUsed.url)?.valueString,
  bodySite: getCode(sr.bodySite, BODY_SITE_SYSTEM),
  bodySide: getExtension(sr, FHIR_EXTENSION.ServiceRequest.bodySide.url)?.valueString,
  technique: getExtensions(sr, FHIR_EXTENSION.ServiceRequest.technique.url)
    .map((extension) => extension.valueString)
    .filter((value): value is string => value != null),
  suppliesUsed: getExtension(sr, FHIR_EXTENSION.ServiceRequest.suppliesUsed.url)?.valueString,
  procedureDetails: getExtension(sr, FHIR_EXTENSION.ServiceRequest.procedureDetails.url)?.valueString,
  structuredFacts: parseStructuredFacts(
    getExtension(sr, FHIR_EXTENSION.ServiceRequest.structuredFacts.url)?.valueString,
    (error) => captureException(error, { extra: { serviceRequestId: sr.id } })
  ),
  lengthCm: getExtension(sr, FHIR_EXTENSION.ServiceRequest.lengthCm.url)?.valueDecimal,
  repairDepth: getExtension(sr, FHIR_EXTENSION.ServiceRequest.repairDepth.url)?.valueString,
  infusionStartTime: getExtension(sr, FHIR_EXTENSION.ServiceRequest.infusionStartTime.url)?.valueString,
  infusionStopTime: getExtension(sr, FHIR_EXTENSION.ServiceRequest.infusionStopTime.url)?.valueString,
  specimenSent: getExtension(sr, FHIR_EXTENSION.ServiceRequest.specimenSent.url)?.valueBoolean,
  complications: getExtension(sr, FHIR_EXTENSION.ServiceRequest.complications.url)?.valueString,
  patientResponse: getExtension(sr, FHIR_EXTENSION.ServiceRequest.patientResponse.url)?.valueString,
  postInstructions: getExtension(sr, FHIR_EXTENSION.ServiceRequest.postInstructions.url)?.valueString,
  timeSpent: getExtension(sr, FHIR_EXTENSION.ServiceRequest.timeSpent.url)?.valueString,
  documentedBy: getExtension(sr, FHIR_EXTENSION.ServiceRequest.documentedBy.url)?.valueString,
  consentObtained: getExtension(sr, FHIR_EXTENSION.ServiceRequest.consentObtained.url)?.valueBoolean,
});

/** An extension that states its content as a value[x], with no nested extensions. */
type ValueOnlyExtension = Extension & { extension?: never };

/**
 * FHIR invariant ext-1: an extension carries either a value or nested extensions. Our array is flat
 * today, so only the value half is checked here. The parameter type is what keeps that safe: adding
 * a nested extension to the array fails to compile, and this function can be updated to handle it.
 */
const extensionCarriesValue = (extension: ValueOnlyExtension): boolean =>
  Object.entries(extension).some(([key, value]) => {
    if (!key.startsWith('value')) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    if (typeof value === 'number') return Number.isFinite(value);
    return value != null;
  });

const toFhirCode = (value: string | undefined): string | undefined => {
  if (value == null) {
    return undefined;
  }
  return sanitizeStringForFhirCode(value) || undefined;
};

export const createProcedureServiceRequest = (
  procedure: ProcedureDTO,
  encounterId: string,
  patientId: string
): BatchInputPutRequest<ServiceRequest> | BatchInputPostRequest<ServiceRequest> => {
  const procedureTypeCode = toFhirCode(procedure.procedureType);
  const performerTypeCode = toFhirCode(procedure.performerType);
  const bodySiteCode = toFhirCode(procedure.bodySite);
  const extensions: ValueOnlyExtension[] = [
    {
      url: FHIR_EXTENSION.ServiceRequest.medicationUsed.url,
      valueString: procedure.medicationUsed,
    },
    {
      url: FHIR_EXTENSION.ServiceRequest.bodySide.url,
      valueString: procedure.bodySide,
    },
    ...(procedure.technique?.map((technique) => {
      return {
        url: FHIR_EXTENSION.ServiceRequest.technique.url,
        valueString: technique,
      };
    }) ?? []),
    {
      url: FHIR_EXTENSION.ServiceRequest.suppliesUsed.url,
      valueString: procedure.suppliesUsed,
    },
    {
      url: FHIR_EXTENSION.ServiceRequest.procedureDetails.url,
      valueString: procedure.procedureDetails,
    },
    {
      url: FHIR_EXTENSION.ServiceRequest.structuredFacts.url,
      valueString: procedure.structuredFacts === undefined ? undefined : JSON.stringify(procedure.structuredFacts),
    },
    {
      url: FHIR_EXTENSION.ServiceRequest.lengthCm.url,
      valueDecimal: procedure.lengthCm,
    },
    {
      url: FHIR_EXTENSION.ServiceRequest.repairDepth.url,
      valueString: procedure.repairDepth,
    },
    {
      url: FHIR_EXTENSION.ServiceRequest.infusionStartTime.url,
      valueString: procedure.infusionStartTime,
    },
    {
      url: FHIR_EXTENSION.ServiceRequest.infusionStopTime.url,
      valueString: procedure.infusionStopTime,
    },
    {
      url: FHIR_EXTENSION.ServiceRequest.specimenSent.url,
      valueBoolean: procedure.specimenSent,
    },
    {
      url: FHIR_EXTENSION.ServiceRequest.complications.url,
      valueString: procedure.complications,
    },
    {
      url: FHIR_EXTENSION.ServiceRequest.patientResponse.url,
      valueString: procedure.patientResponse,
    },
    {
      url: FHIR_EXTENSION.ServiceRequest.postInstructions.url,
      valueString: procedure.postInstructions,
    },
    {
      url: FHIR_EXTENSION.ServiceRequest.timeSpent.url,
      valueString: procedure.timeSpent,
    },
    {
      url: FHIR_EXTENSION.ServiceRequest.documentedBy.url,
      valueString: procedure.documentedBy,
    },
    {
      url: FHIR_EXTENSION.ServiceRequest.consentObtained.url,
      valueBoolean: procedure.consentObtained,
    },
  ].filter(extensionCarriesValue);
  // Linked Condition/Procedure references are usually plain ids that get the
  // FHIR resource-type prefix. Callers building requests for a FHIR transaction
  // can also pass a urn:uuid pre-formatted reference (e.g. the apply-template
  // procedure-plan flow, which links the new procedure to other resources being
  // created in the same transaction); those pass through verbatim.
  const formatLinkedRef = (resourceId: string | undefined, resourceType: 'Condition' | 'Procedure'): string =>
    resourceId?.startsWith('urn:uuid:') ? resourceId : `${resourceType}/${resourceId}`;
  const diagnosesReferences = procedure.diagnoses?.map((diagnosis) => ({
    reference: formatLinkedRef(diagnosis.resourceId, 'Condition'),
  }));
  const cptCodesReferences = procedure.cptCodes?.map((cptCode) => ({
    reference: formatLinkedRef(cptCode.resourceId, 'Procedure'),
  }));

  return saveOrUpdateResourceRequest<ServiceRequest>({
    resourceType: 'ServiceRequest',
    id: procedure.resourceId,
    subject: { reference: `Patient/${patientId}` },
    encounter: { reference: `Encounter/${encounterId}` },
    status: 'completed',
    intent: 'original-order',
    category:
      procedureTypeCode != null
        ? [
            {
              coding: [
                {
                  system: PROCEDURE_TYPE_SYSTEM,
                  code: procedureTypeCode,
                },
              ],
            },
          ]
        : undefined,
    occurrenceDateTime: procedure.procedureDateTime,
    authoredOn: procedure.documentedDateTime,
    performerType:
      performerTypeCode != null
        ? {
            coding: [
              {
                system: PERFORMER_TYPE_SYSTEM,
                code: performerTypeCode,
              },
            ],
          }
        : undefined,
    bodySite:
      bodySiteCode != null
        ? [
            {
              coding: [
                {
                  system: BODY_SITE_SYSTEM,
                  code: bodySiteCode,
                },
              ],
            },
          ]
        : undefined,
    meta: fillMeta('procedure', 'procedure'),
    reasonReference: (diagnosesReferences?.length ?? 0) > 0 ? diagnosesReferences : undefined,
    supportingInfo: (cptCodesReferences?.length ?? 0) > 0 ? cptCodesReferences : undefined,
    extension: extensions.length > 0 ? extensions : undefined,
  });
};

function getCode(codeableConcept: CodeableConcept | CodeableConcept[] | undefined, system: string): string | undefined {
  const array = Array.isArray(codeableConcept) ? codeableConcept : [codeableConcept];
  for (const codeableConcept of array) {
    const code = codeableConcept?.coding?.find((coding) => coding.system === system)?.code;
    if (code != null) {
      return code;
    }
  }
  return undefined;
}

function getExtension(resource: DomainResource, url: string): Extension | undefined {
  return resource.extension?.find((extension) => extension.url === url);
}

function getExtensions(resource: DomainResource, url: string): Extension[] {
  return resource.extension?.filter((extension) => extension.url === url) ?? [];
}

function getMedicationDosage(medication: MedicationStatement, medicationType: string): string | undefined {
  if (medicationType === 'in-house-medication') {
    const doseQuantity = medication.dosage?.[0].doseAndRate?.[0].doseQuantity;
    if (!doseQuantity?.value || !doseQuantity?.unit) {
      return undefined;
    }
    return `${doseQuantity.value} ${doseQuantity.unit}`;
  }
  return medication.dosage?.[0].text;
}

export function makeEncounterTaskResource(encounterId: string, coding: TaskCoding): Task {
  return {
    resourceType: 'Task',
    status: 'requested',
    intent: 'order',
    description: `Update chart data with recommended diagnosis code ${coding.code}`,
    focus: { reference: `Encounter/${encounterId}` },
    encounter: { reference: `Encounter/${encounterId}` },
    code: {
      coding: [coding],
    },
  };
}

export function findAccidentConditions(resources: Resource[]): Condition[] {
  return (
    resources.filter(
      (resource) => resource?.resourceType === 'Condition' && chartDataResourceHasMetaTagByCode(resource, 'accident')
    ) as Condition[]
  ).sort((a, b) => (b.meta?.lastUpdated ?? '').localeCompare(a.meta?.lastUpdated ?? ''));
}

export function makeAccidentDTOFromFhirResources(resources: FhirResource[]): AccidentDTO | undefined {
  const accidentCondition = findAccidentConditions(resources)[0];
  if (accidentCondition == null) {
    return undefined;
  }
  return {
    resourceId: accidentCondition.id,
    type:
      accidentCondition.code?.coding
        ?.filter((coding) => coding.system === ACCIDENT_TYPE_SYSTEM && coding.code != null)
        ?.map((coding) => coding.code as any) ?? [],
    date: accidentCondition.onsetDateTime,
    state: accidentCondition.extension?.find((extension) => extension.url === ACCIDENT_STATE_EXTENSION)?.valueString,
  };
}

export const createAccidentCondition = (
  accident: AccidentDTO,
  encounterId: string,
  patientId: string
): BatchInputPutRequest<Condition> | BatchInputPostRequest<Condition> => {
  return saveOrUpdateResourceRequest<Condition>({
    resourceType: 'Condition',
    id: accident.resourceId,
    subject: { reference: `Patient/${patientId}` },
    encounter: { reference: `Encounter/${encounterId}` },
    onsetDateTime: accident.date,
    code: {
      coding: accident.type.map((type) => {
        return {
          system: ACCIDENT_TYPE_SYSTEM,
          code: type,
        };
      }),
    },
    extension: accident.state
      ? [
          {
            url: ACCIDENT_STATE_EXTENSION,
            valueString: accident.state,
          },
        ]
      : undefined,
    meta: getMetaWFieldName('accident'),
  });
};
