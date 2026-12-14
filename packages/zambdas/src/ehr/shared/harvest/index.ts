import Oystehr, {
  BatchInputDeleteRequest,
  BatchInputPatchRequest,
  BatchInputPostRequest,
  BatchInputPutRequest,
  BatchInputRequest,
} from '@oystehr/sdk';
import { NetworkType } from 'candidhealth/api/resources/preEncounter/resources/coverages/resources/v1';
import { randomUUID } from 'crypto';
import { Operation, RemoveOperation } from 'fast-json-patch';
import {
  Account,
  AccountGuarantor,
  Address,
  Appointment,
  Attachment,
  Bundle,
  CodeableConcept,
  Consent,
  ContactPoint,
  Coverage,
  DocumentReference,
  Encounter,
  Extension,
  FhirResource,
  Flag,
  Identifier,
  List,
  Location,
  Organization,
  Patient,
  Practitioner,
  Questionnaire,
  QuestionnaireResponse,
  QuestionnaireResponseItem,
  QuestionnaireResponseItemAnswer,
  Reference,
  RelatedPerson,
} from 'fhir/r4b';
import _ from 'lodash';
import { DateTime } from 'luxon';
import Stripe from 'stripe';
import { getConsentAndRelatedDocRefsForAppointment } from 'utils/lib/fhir/appointments';
import {
  ATTORNEY_FIRM_EXTENSION_URL,
  EMPLOYER_ORG_IDENTIFIER_SYSTEM,
  FHIR_BASE_URL,
  FHIR_EXTENSION,
  OCCUPATIONAL_MEDICINE_ACCOUNT_TYPE,
  PATIENT_BILLING_ACCOUNT_TYPE,
  PREFERRED_PHARMACY_ERX_ID_FOR_SYNC_URL,
  PREFERRED_PHARMACY_EXTENSION_URL,
  PREFERRED_PHARMACY_MANUAL_ENTRY_URL,
  PREFERRED_PHARMACY_PLACES_ID_URL,
  PRIVATE_EXTENSION_BASE_URL,
  SUBSCRIBER_RELATIONSHIP_CODE_MAP,
  SubscriberRelationship,
  WORKERS_COMP_ACCOUNT_TYPE,
} from 'utils/lib/fhir/constants';
import { deduplicateUnbundledResources } from 'utils/lib/fhir/deduplicateUnbundledResources';
import { isEmergencyContactRelatedPerson } from 'utils/lib/fhir/emergency-contact';
import {
  buildCoverageSubscriberRelatedPerson,
  codeableConcept,
  createConsentResource,
  createCoverageMemberIdentifier,
  createFhirHumanName,
  createFilesDocumentReferences,
  deduplicateContactPoints,
  deduplicateIdentifiers,
  deduplicateObjectsByStrictKeyValEquality,
  extractResourceTypeAndPath,
  FileDocDataForDocReference,
  getAllStripeCustomerAccountPairs,
  getArrayInfo,
  getMemberIdFromCoverage,
  getSubscriberRelationshipCodeableConcept,
  getTaxID,
  makeOptimisticLockIfMatchHeader,
  mapBirthSexToGender,
  takeContainedOrFind,
} from 'utils/lib/fhir/helpers';
import { CANDID_PLAN_TYPE_SYSTEM, INSURANCE_CANDID_PLAN_TYPE_CODES } from 'utils/lib/fhir/insurance';
import { isTelemedAppointment, OTTEHR_MODULE } from 'utils/lib/fhir/moduleIdentification';
import {
  getEmailForIndividual,
  getFullName,
  getPhoneNumberForIndividual,
  makeSSNIdentifier,
} from 'utils/lib/fhir/patient';
import {
  buildExtensionObject,
  coverageFieldPaths,
  getCurrentValue,
  getPatchOperationToAddOrUpdatePreferredLanguage,
  getPatchOperationToAddOrUpdatePreferredName,
  getPatchOperationToRemovePreferredLanguage,
  patientFieldPaths,
  PatientMasterRecordResource,
  relatedPersonFieldPaths,
  RELATIONSHIP_OPTIONS,
} from 'utils/lib/fhir/patientMasterRecord';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import {
  consolidateOperations,
  ContactTelecomConfig,
  createPatchOperationForTelecom,
  normalizePhoneNumber,
} from 'utils/lib/fhir/resourcePatch';
import {
  findOrgMatchingReference,
  formatPhoneNumber,
  getCustomInsuranceOrgBusinessId,
  getCustomInsuranceOrgReferenceUrl,
  getPayerId,
  getPayerUrl,
  isCustomInsuranceOrgReferenceUrl,
  isNioReferenceUrl,
  isPayerUrl,
} from 'utils/lib/helpers/helpers';
import { filterHiddenRemovableFields, isFieldExplicitlyCleared } from 'utils/lib/helpers/paperwork/paperwork';
import { flattenItems } from 'utils/lib/helpers/paperwork/validation';
import { getConsentFormsForLocation } from 'utils/lib/ottehr-config/consent-forms';
import { VALUE_SETS } from 'utils/lib/ottehr-config/value-sets';
import { getSecret, Secrets, SecretsKeys } from 'utils/lib/secrets';
import { ConsentSigner, DateComponents } from 'utils/lib/types/common';
import { COVERAGE_ADDITIONAL_INFORMATION_URL, RESPONSIBLE_PARTY_NO_EMAIL_URL } from 'utils/lib/types/constants';
import {
  OrderedCoverages,
  OrderedCoveragesWithSubscribers,
  PatientAccountAndCoverageResources,
} from 'utils/lib/types/data/account';
import {
  INSURANCE_CARD_BACK_2_ID,
  INSURANCE_CARD_BACK_ID,
  INSURANCE_CARD_CODE,
  INSURANCE_CARD_FRONT_2_ID,
  INSURANCE_CARD_FRONT_ID,
  PAPERWORK_CONSENT_CODE_UNIQUE,
  PATIENT_PHOTO_CODE,
  PATIENT_PHOTO_ID_PREFIX,
  PHOTO_ID_BACK_ID,
  PHOTO_ID_CARD_CODE,
  PHOTO_ID_FRONT_ID,
  SCHOOL_WORK_NOTE_SCHOOL_ID,
  SCHOOL_WORK_NOTE_TEMPLATE_CODE,
  SCHOOL_WORK_NOTE_WORK_ID,
} from 'utils/lib/types/data/paperwork/paperwork.constants';
import {
  flattenIntakeQuestionnaireItems,
  IntakeQuestionnaireItem,
} from 'utils/lib/types/data/paperwork/paperwork.types';
import {
  prepareQuestionnaireResponseForHarvest,
  QuestionnaireResponseHarvestInput,
} from 'utils/lib/types/data/paperwork/prepareQuestionnaireItemsForHarvest';
import { PHARMACY_COLLECTION_LINK_IDS } from 'utils/lib/types/data/search-places';
import { PATIENT_NOT_FOUND_ERROR } from 'utils/lib/types/errors';
import { isoStringFromDateComponents } from 'utils/lib/utils/date';
import { uploadPDF } from 'utils/lib/utils/pdf';
import { isValidUUID } from 'utils/lib/validation/helper';
import { createOrUpdateFlags } from '../../../patient/paperwork/sharedHelpers';
import { getInsuranceOverrideList, ListName } from '../../../rcm/get-insurance-override-list/handler';
import { resolveCustomInsuranceOrgReference } from '../../../shared/custom-insurance-org-directory';
import { createPdfBytes } from '../../../shared/pdf';

export const PATIENT_CONTAINED_PHARMACY_ID = 'pharmacy';

export const accountMatchesType = (account: Account, type?: Account['type']): boolean => {
  if (!account?.type?.coding || !type?.coding) {
    return false;
  }
  for (const targetCoding of type.coding) {
    const matches = account.type.coding.some(
      (accountCoding) => accountCoding.code === targetCoding.code && accountCoding.system === targetCoding.system
    );
    if (matches) {
      return true;
    }
  }

  return false;
};

const organizationMatchesType = (organization: Organization, type?: CodeableConcept): boolean => {
  if (!organization?.type?.length || !type?.coding) {
    return false;
  }
  for (const targetCoding of type.coding) {
    const matches = organization.type.some((organizationType) => {
      return organizationType.coding?.some(
        (organizationCoding) =>
          organizationCoding.code === targetCoding.code && organizationCoding.system === targetCoding.system
      );
    });
    if (matches) {
      return true;
    }
  }
  return false;
};

interface ResponsiblePartyContact {
  birthSex: 'Male' | 'Female' | 'Intersex';
  dob: string;
  firstName: string;
  lastName: string;
  relationship: 'Self' | 'Spouse' | 'Parent' | 'Legal Guardian' | 'Other';
  otherRelationship?: string;
  address: Address;
  email: string;
  number?: string;
  noEmail?: boolean;
}

interface EmergencyContact {
  firstName: string;
  middleName?: string;
  lastName: string;
  relationship: 'Spouse' | 'Parent' | 'Legal Guardian' | 'Other';
  number: string;
  addressLine?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  zip?: string;
  addressSameAsPatient?: boolean;
}

interface PolicyHolder {
  address: Address;
  birthSex: 'Male' | 'Female' | 'Intersex';
  dob: string;
  firstName: string;
  middleName: string;
  lastName: string;
  memberId: string;
  relationship: SubscriberRelationship;
  otherRelationship?: string;

  number?: string;
  email?: string;
}

interface DocToSaveData {
  code: string;
  display: string;
  text: string;
  files: FileDocDataForDocReference[];
  dateCreated: string;
  references: { context?: DocumentReference['context']; subject?: DocumentReference['subject'] };
}

interface CreateConsentResourcesInput {
  questionnaireResponse: QuestionnaireResponse;
  patientResource: Patient;
  locationResource?: Location;
  appointment: Appointment;
  oystehrAccessToken: string;
  oystehr: Oystehr;
  secrets: Secrets | null;
  listResources?: List[];
}

export async function createConsentResources(input: CreateConsentResourcesInput): Promise<void> {
  const {
    questionnaireResponse,
    patientResource,
    locationResource,
    appointment,
    oystehrAccessToken,
    oystehr,
    secrets,
    listResources,
  } = input;
  const appointmentId = appointment.id!;
  console.log('Checking DocumentReferences for consent forms');
  const paperwork = questionnaireResponse.item ?? [];

  const flattenedPaperwork = flattenIntakeQuestionnaireItems(
    paperwork as IntakeQuestionnaireItem[]
  ) as QuestionnaireResponseItem[];
  const consentSigner: ConsentSigner = {
    signature: flattenedPaperwork.find((item) => item.linkId === 'signature')?.answer?.[0]?.valueString,
    fullName: flattenedPaperwork.find((question) => question.linkId === 'full-name')?.answer?.[0]?.valueString,
    relationship: flattenedPaperwork.find((question) => question.linkId === 'consent-form-signer-relationship')
      ?.answer?.[0]?.valueString,
  } as ConsentSigner;
  console.log('consentSigner', consentSigner);
  if (consentSigner.signature === undefined) {
    throw new Error('Consent signature missing from QuestionnaireResponse');
  }
  if (consentSigner.fullName === undefined) {
    throw new Error('Consent signer full name missing from QuestionnaireResponse');
  }
  if (consentSigner.relationship === undefined) {
    throw new Error('Consent signer relationship missing from QuestionnaireResponse');
  }

  // Search for existing consent DocumentReferences for the appointment
  let oldConsentDocRefs: DocumentReference[] | undefined = undefined;
  let oldConsentResources: Consent[] | undefined = undefined;
  if (questionnaireResponse && patientResource.id) {
    const { consents, docRefs } = await getConsentAndRelatedDocRefsForAppointment(
      {
        appointmentId,
        patientId: patientResource.id,
      },
      oystehr
    );
    oldConsentResources = consents;
    oldConsentDocRefs = docRefs;
  }

  // Create consent PDF, DocumentReference, and Consent resource if there are none or signer information changes
  // Update prior consent DocumentReferences statuses to superseded
  if (oldConsentDocRefs?.length) {
    for (const oldDocRef of oldConsentDocRefs) {
      await oystehr.fhir
        .patch({
          resourceType: 'DocumentReference',
          id: oldDocRef.id || '',
          operations: [{ op: 'replace', path: '/status', value: 'superseded' }],
        })
        .catch((error) => {
          throw new Error(`Failed to update DocumentReference ${oldDocRef.id} status: ${JSON.stringify(error)}`);
        });
      console.log(`DocumentReference ${oldDocRef.id} status changed to superseded`);
    }
  }

  // Update prior Consent resource statuses to inactive
  if (oldConsentResources?.length) {
    for (const oldConsentResource of oldConsentResources || []) {
      await oystehr.fhir
        .patch({
          resourceType: 'Consent',
          id: oldConsentResource.id || '',
          operations: [
            {
              op: 'replace',
              path: '/status',
              value: 'inactive',
            },
          ],
        })
        .catch((error) => {
          throw new Error(`Failed to update Consent ${oldConsentResource.id} status: ${JSON.stringify(error)}`);
        });
      console.log(`Consent ${oldConsentResource.id} status changed to inactive`);
    }
  }

  const projectId = getSecret(SecretsKeys.PROJECT_ID, secrets);
  const bucket = `${projectId}-consent-forms`;
  // any non-IL val should do the trick here
  const locationState = locationResource?.address?.state ?? 'NY';
  const baseUploadURL = `${getSecret(SecretsKeys.PROJECT_API, secrets)}/z3/${bucket}/${
    patientResource.id
  }/${Date.now()}`;

  const consentForms = getConsentFormsForLocation(locationState);

  const pdfsToCreate = consentForms.map((form) => ({
    formId: form.id,
    uploadURL: `${baseUploadURL}-${form.id}.pdf`,
    copyFromPath: form.assetPath,
    formTitle: form.formTitle,
    resourceTitle: form.resourceTitle,
    type: form.type,
    createsConsentResource: form.createsConsentResource,
  }));

  const pdfGroups: Record<string, typeof pdfsToCreate> = {};
  for (const pdfInfo of pdfsToCreate) {
    let typeCode = pdfInfo.type.coding[0].code;
    if (pdfInfo.type.coding.length > 1) {
      // Case of consent form with multiple type codings
      typeCode = pdfInfo.type.coding.find(
        (coding) =>
          coding.system === PAPERWORK_CONSENT_CODE_UNIQUE.system && coding.code === PAPERWORK_CONSENT_CODE_UNIQUE.code
      )?.code;
    }
    if (!typeCode) {
      throw new Error('Unexpectedly could not find type code for PAPERWORK_CONSENT_CODE_UNIQUE');
    }
    if (!pdfGroups[typeCode]) {
      pdfGroups[typeCode] = [];
    }
    pdfGroups[typeCode].push(pdfInfo);
  }

  const allDocRefsByType: Record<string, DocumentReference[]> = {};

  const nowIso = DateTime.now().setZone('UTC').toISO() || '';

  // Key the facility label off the visit's service mode, not the Location's
  // virtual flag: a Location can be both virtual and in-person (dual-mode), so
  // an in-person visit at such a Location must still show its physical facility
  // name rather than "Ottehr Telemedicine".
  const isTelemedVisit = isTelemedAppointment(appointment);

  const facilityName = isTelemedVisit
    ? 'Ottehr Telemedicine'
    : locationResource?.identifier?.find(
        (identifierTemp) => identifierTemp.system === `${FHIR_BASE_URL}/r4/facility-name`
      )?.value;

  const timezone = questionnaireResponse.item?.find((item) => {
    return item.linkId === 'signature-timezone';
  })?.answer?.[0]?.valueString;

  for (const pdfInfo of pdfsToCreate) {
    console.log(`creating ${pdfInfo.formTitle} PDF`, JSON.stringify(pdfInfo));
    const errMessage = (action: string, errorMsg: any): string => {
      return `Failed to ${action} ${pdfInfo.formTitle} PDF. ${errorMsg}`;
    };
    console.log('getting pdf bytes');
    const pdfBytes = await createPdfBytes(
      patientResource,
      consentSigner,
      nowIso.trim(),
      pdfInfo,
      secrets,
      timezone?.trim(),
      facilityName
    ).catch((error: any) => {
      console.log('createPdfBytes error', error);
      throw new Error(errMessage('create', error.message));
    });
    // fs.writeFileSync(`./consent-forms-${patientResource.id}.pdf`, pdfBytes);

    console.log('uploading pdf');
    await uploadPDF(pdfBytes, pdfInfo.uploadURL, oystehrAccessToken, patientResource.id).catch((error) => {
      throw new Error(errMessage('upload', error.message));
    });
  }

  console.log('pdfsToCreate len', pdfsToCreate.length);
  for (const [typeCode, group] of Object.entries(pdfGroups)) {
    const files = group.map((pdf) => ({
      url: pdf.uploadURL,
      title: pdf.formTitle,
    }));

    const { docRefs } = await createFilesDocumentReferences({
      files,
      type: group[0].type,
      dateCreated: nowIso,
      oystehr,
      references: {
        subject: { reference: `Patient/${patientResource.id}` },
        context: { related: [{ reference: `Appointment/${appointmentId}` }] },
      },
      generateUUID: randomUUID,
      listResources,
      searchParams: [
        {
          name: 'subject',
          value: `Patient/${patientResource.id}`,
        },
        {
          name: 'related',
          value: `Appointment/${appointmentId}`,
        },
      ],
      meta: {
        // for backward compatibility. TODO: remove this
        tag: [{ code: OTTEHR_MODULE.IP }, { code: OTTEHR_MODULE.TM }],
      },
    });

    allDocRefsByType[typeCode] = docRefs;
  }

  for (const pdfInfo of pdfsToCreate) {
    if (!pdfInfo.createsConsentResource) {
      continue;
    }

    let typeCode = pdfInfo.type.coding[0].code;
    // only in the case of Consent DRs, we have introduced multiple codings so we can tell different kinds of Consents apart (labs vs paperwork)
    if (pdfInfo.type.coding.length > 1) {
      const maybePaperworkTypeCoding = pdfInfo.type.coding.find(
        (coding) =>
          coding.system === PAPERWORK_CONSENT_CODE_UNIQUE.system && coding.code === PAPERWORK_CONSENT_CODE_UNIQUE.code
      );
      if (maybePaperworkTypeCoding) {
        typeCode = maybePaperworkTypeCoding.code;
      }
    }
    if (!typeCode) {
      throw new Error('Unexpectedly could not find type code for PAPERWORK_CONSENT_CODE_UNIQUE');
    }
    const groupRefs = allDocRefsByType[typeCode] || [];
    const matchingRef = groupRefs.find((dr) => dr.content[0]?.attachment.title === pdfInfo.formTitle);
    if (!matchingRef?.id) {
      throw new Error(`DocumentReference for "${pdfInfo.formTitle}" not found`);
    }

    await createConsentResource(patientResource.id!, matchingRef.id, nowIso, oystehr);
    console.log(`Created Consent resource for ${pdfInfo.formTitle}`);
  }
}

const getAttachment = (flattenedPaperwork: QuestionnaireResponseItem[], linkId: string): Attachment | undefined =>
  flattenedPaperwork.find((item) => item.linkId === linkId)?.answer?.[0]?.valueAttachment;

function isNewAttachment(attachment: Attachment, existing: Set<string>): boolean {
  return !!attachment.url && !existing.has(attachment.url);
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

function filterNewAttachments(attachments: (Attachment | undefined)[], existing: Set<string>): Attachment[] {
  return attachments.filter(isDefined).filter((a) => isNewAttachment(a as Attachment, existing));
}

function buildDocToSave({
  code,
  attachments,
  subject,
  context,
  display,
  text,
}: {
  code: string;
  attachments: Attachment[];
  subject: string;
  context: string;
  display: string;
  text: string;
}): DocToSaveData {
  const sorted = sortAttachmentsByCreationTime(attachments);
  const dateCreated =
    sorted.find((a) => a.creation && DateTime.fromISO(a.creation).isValid)?.creation ?? DateTime.now().toUTC().toISO()!;
  return {
    code,
    files: sorted.map(({ url = '', title = '' }) => ({ url, title })),
    references: {
      subject: { reference: subject },
      context: { related: [{ reference: context }] },
    },
    display,
    text,
    dateCreated,
  };
}

export async function createDocumentResources(
  questionnaireResponse: QuestionnaireResponse,
  patientID: string,
  appointmentID: string,
  oystehr: Oystehr,
  listResources: List[],
  documentReferenceResources: DocumentReference[]
): Promise<void> {
  const existingAttachments = new Set<string>();

  for (const doc of documentReferenceResources) {
    doc.content?.forEach((content) => {
      const url = content.attachment?.url;
      if (url) existingAttachments.add(url);
    });
  }

  console.log('reviewing insurance cards and photo id cards');

  const docsToSave: DocToSaveData[] = [];

  const items = (questionnaireResponse.item as IntakeQuestionnaireItem[]) ?? [];
  const flattenedPaperwork = flattenIntakeQuestionnaireItems(items) as QuestionnaireResponseItem[];

  const photoIdFront = getAttachment(flattenedPaperwork, PHOTO_ID_FRONT_ID);
  const photoIdBack = getAttachment(flattenedPaperwork, PHOTO_ID_BACK_ID);
  const insuranceCardFront = getAttachment(flattenedPaperwork, INSURANCE_CARD_FRONT_ID);
  const insuranceCardBack = getAttachment(flattenedPaperwork, INSURANCE_CARD_BACK_ID);
  const insuranceCardFrontSecondary = getAttachment(flattenedPaperwork, INSURANCE_CARD_FRONT_2_ID);
  const insuranceCardBackSecondary = getAttachment(flattenedPaperwork, INSURANCE_CARD_BACK_2_ID);
  const patientConditionPhoto = getAttachment(flattenedPaperwork, `${PATIENT_PHOTO_ID_PREFIX}s`);
  const schoolNote = getAttachment(flattenedPaperwork, SCHOOL_WORK_NOTE_SCHOOL_ID);
  const workNote = getAttachment(flattenedPaperwork, SCHOOL_WORK_NOTE_WORK_ID);

  const idCards = filterNewAttachments([photoIdFront, photoIdBack], existingAttachments);
  const insuranceCards = filterNewAttachments(
    [insuranceCardFront, insuranceCardBack, insuranceCardFrontSecondary, insuranceCardBackSecondary],
    existingAttachments
  );
  const schoolWorkNotes = filterNewAttachments([schoolNote, workNote], existingAttachments);

  if (idCards.length) {
    docsToSave.push(
      buildDocToSave({
        code: PHOTO_ID_CARD_CODE,
        attachments: idCards,
        subject: `Patient/${patientID}`,
        context: `Patient/${patientID}`,
        display: 'Patient data Document',
        text: 'Photo ID cards',
      })
    );
  }

  if (insuranceCards.length) {
    docsToSave.push(
      buildDocToSave({
        code: INSURANCE_CARD_CODE,
        attachments: insuranceCards,
        subject: `Patient/${patientID}`,
        context: `Patient/${patientID}`,
        display: 'Health insurance card',
        text: 'Insurance cards',
      })
    );
  }

  if (patientConditionPhoto) {
    if (!existingAttachments.has(patientConditionPhoto.url ?? '')) {
      docsToSave.push(
        buildDocToSave({
          code: PATIENT_PHOTO_CODE,
          attachments: [patientConditionPhoto],
          subject: `Patient/${patientID}`,
          context: `Appointment/${appointmentID}`,
          display: 'Patient condition photos',
          text: 'Patient photos',
        })
      );
    }
  }

  if (schoolWorkNotes.length) {
    docsToSave.push(
      buildDocToSave({
        code: SCHOOL_WORK_NOTE_TEMPLATE_CODE,
        attachments: schoolWorkNotes,
        subject: `Patient/${patientID}`,
        context: `Appointment/${appointmentID}`,
        display: 'Patient status assessment note template',
        text: 'Patient status assessment note template',
      })
    );
  }

  if (docsToSave.length === 0) {
    console.log('No new documents to save. Skipping document creation.');
    return;
  }

  console.log('docsToSave len', docsToSave.length);
  let newListResources = listResources;
  for (const d of docsToSave) {
    const result = await createFilesDocumentReferences({
      files: d.files,
      type: {
        coding: [
          {
            system: 'http://loinc.org',
            code: d.code,
            display: d.display,
          },
        ],
        text: d.text,
      },
      dateCreated: d.dateCreated,
      searchParams: [
        {
          name: 'subject',
          value: `Patient/${patientID}`,
        },
        {
          name: 'type',
          value: d.code,
        },
        {
          name: 'related',
          value: `Appointment/${appointmentID}`,
        },
      ],
      references: d.references,
      oystehr,
      generateUUID: randomUUID,
      listResources: newListResources,
      meta: {
        // for backward compatibility. TODO: remove this
        tag: [{ code: OTTEHR_MODULE.IP }, { code: OTTEHR_MODULE.TM }],
      },
    });
    newListResources = result.listResources ?? listResources;
  }
}

export async function flagPaperworkEdit(patientID: string, encounterID: string, oystehr: Oystehr): Promise<void> {
  const now = DateTime.now().toUTC().toISO();

  // get paperwork-edit flag
  const existingFlags = (
    await oystehr.fhir.search<Flag>({
      resourceType: 'Flag',
      params: [
        {
          name: 'encounter',
          value: `Encounter/${encounterID}`,
        },
        {
          name: '_tag',
          value: 'paperwork-edit',
        },
        {
          name: '_sort',
          value: '-date',
        },
      ],
    })
  ).unbundle();

  // filter out inactive statuses because FHIR R4B does not support status search on Flag
  const activeFlags = existingFlags.filter((flag) => flag.status === 'active');

  await createOrUpdateFlags('paperwork-edit', activeFlags, patientID, encounterID, now, oystehr);
}

const sortAttachmentsByCreationTime = (attachments: Attachment[]): Attachment[] => {
  return attachments.sort((a1, a2) => {
    const creation1 = a1.creation;
    const creation2 = a2.creation;

    if (!creation1 && !creation2) {
      return 0;
    } else if (!creation1) {
      return 1;
    } else if (!creation2) {
      return -1;
    }

    const date1 = DateTime.fromISO(creation1);
    const date2 = DateTime.fromISO(creation2);

    if (!date1.isValid && !date2.isValid) {
      return 0;
    } else if (!date1.isValid) {
      return 1;
    } else if (!date2.isValid) {
      return -1;
    }

    if (date1 === date2) {
      return 0;
    }
    return date1 < date2 ? -1 : 1;
  });
};

const paperworkToPatientFieldMap: Record<string, string> = {
  'patient-first-name': patientFieldPaths.firstName,
  'patient-middle-name': patientFieldPaths.middleName,
  'patient-last-name': patientFieldPaths.lastName,
  'patient-birthdate': patientFieldPaths.birthDate,
  'patient-pronouns': patientFieldPaths.preferredPronouns,
  'patient-pronouns-custom': patientFieldPaths.preferredPronounsCustom,
  'patient-name-suffix': patientFieldPaths.suffix,
  'patient-preferred-name': patientFieldPaths.preferredName,
  'patient-birth-sex': patientFieldPaths.gender,
  'patient-number': patientFieldPaths.phone,
  'patient-email': patientFieldPaths.email,
  'preferred-language': patientFieldPaths.preferredLanguage,
  'pcp-first': patientFieldPaths.pcpFirstName,
  'pcp-last': patientFieldPaths.pcpLastName,
  'pcp-number': patientFieldPaths.pcpPhone,
  'pcp-practice': patientFieldPaths.practiceName,
  'pcp-address': patientFieldPaths.pcpStreetAddress,
  'patient-street-address': patientFieldPaths.streetAddress,
  'patient-street-address-2': patientFieldPaths.streetAddressLine2,
  'patient-city': patientFieldPaths.city,
  'patient-state': patientFieldPaths.state,
  'patient-zip': patientFieldPaths.zip,
  'patient-filling-out-as': patientFieldPaths.fillingOutAs,
  'guardian-email': patientFieldPaths.parentGuardianEmail,
  'guardian-number': patientFieldPaths.parentGuardianPhone,
  'patient-ethnicity': patientFieldPaths.ethnicity,
  'patient-race': patientFieldPaths.race,
  'patient-gender-identity': patientFieldPaths.genderIdentity,
  'patient-gender-identity-details': patientFieldPaths.genderIdentityDetails,
  'patient-sexual-orientation': patientFieldPaths.sexualOrientation,
  'patient-point-of-discovery': patientFieldPaths.pointOfDiscovery,
  'mobile-opt-in': patientFieldPaths.sendMarketing,
  'common-well-consent': patientFieldPaths.commonWellConsent,
  'patient-ssn': patientFieldPaths.ssn,
  'patient-preferred-communication-method': patientFieldPaths.preferredCommunicationMethod,
  'patient-no-email': patientFieldPaths.noEmail,
  'patient-has-medicaid': patientFieldPaths.patientHasMedicaid,
  'insurance-carrier': coverageFieldPaths.carrier,
  'insurance-member-id': coverageFieldPaths.memberId,
  'insurance-additional-information': coverageFieldPaths.additionalInformation,
  'policy-holder-first-name': relatedPersonFieldPaths.firstName,
  'policy-holder-middle-name': relatedPersonFieldPaths.middleName,
  'policy-holder-last-name': relatedPersonFieldPaths.lastName,
  'policy-holder-date-of-birth': relatedPersonFieldPaths.birthDate,
  'policy-holder-birth-sex': relatedPersonFieldPaths.gender,
  'policy-holder-address-as-patient': relatedPersonFieldPaths.sameAsPatientAddress,
  'policy-holder-address': relatedPersonFieldPaths.streetAddress,
  'policy-holder-address-additional-line': relatedPersonFieldPaths.addressLine2,
  'policy-holder-city': relatedPersonFieldPaths.city,
  'policy-holder-state': relatedPersonFieldPaths.state,
  'policy-holder-zip': relatedPersonFieldPaths.zip,
  'patient-relationship-to-insured': coverageFieldPaths.relationship,
};

const BIRTH_SEX_MAP: Record<string, string> = {
  Male: 'male',
  Female: 'female',
  Intersex: 'other',
};

interface ResourcePatchOperations {
  patchOpsForDirectUpdate: Operation[];
}

interface MasterRecordPatchOperations {
  patient: ResourcePatchOperations;
  coverage: { [key: string]: ResourcePatchOperations }; // key is Coverage.id
  relatedPerson: { [key: string]: ResourcePatchOperations }; // key is RelatedPerson.id
}

const PCP_FIELDS = ['pcp-first', 'pcp-last', 'pcp-practice', 'pcp-address', 'pcp-number', 'pcp-fax', 'pcp-active'];

export function createMasterRecordPatchOperations(
  questionnaireResponseHarvestInput: QuestionnaireResponseHarvestInput,
  patient: Patient
): MasterRecordPatchOperations {
  const flattenedPaperwork = prepareQuestionnaireResponseForHarvest(questionnaireResponseHarvestInput);

  const result: MasterRecordPatchOperations = {
    patient: { patchOpsForDirectUpdate: [] },
    coverage: {},
    relatedPerson: {},
  };

  const tempOperations: Operation[] = [];

  // Define telecom configurations for fields that go through createPatchOperationForTelecom
  // (PCP and emergency contact — nested paths with no conflicting clear ops).
  const contactTelecomConfigs: Record<string, ContactTelecomConfig> = {
    'pcp-number': { system: 'phone' },
    'emergency-contact-number': { system: 'phone' },
  };

  const pcpItems: QuestionnaireResponseItem[] = [];
  const extensionIntents: Array<{ url: string; action: 'set' | 'remove'; value?: string }> = [];
  // Patient top-level telecom (/telecom) and guardian contact telecom (/contact/0/telecom)
  // are collected as intents and resolved into a single replace/add/remove op each, avoiding
  // sequential-patch conflicts (e.g. remove-array then append-to-array in the same request).
  const patientTelecomIntents: TelecomIntent[] = [];
  const guardianTelecomIntents: TelecomIntent[] = [];
  let isUseMissedInPatientName = false;

  // When the patient ticked "I do not have a PCP", detail fields that survived upstream
  // filtering (e.g. when the questionnaire's filterWhen isn't active) must still be dropped.
  const pcpNoneTrue = flattenedPaperwork.some(
    (item) => item.linkId === 'pcp-none' && item.answer?.[0]?.valueBoolean === true
  );

  flattenedPaperwork.forEach((item) => {
    const value = extractValueFromItem(item);

    const isAnswerEmpty = value === undefined || value === '';

    if (item.linkId === 'pcp-none') {
      if (item.answer?.[0]?.valueBoolean === true) {
        pcpItems.push({ linkId: 'pcp-active', answer: [{ valueBoolean: false }] });
      }
      return;
    }

    if (PCP_FIELDS.includes(item.linkId)) {
      if (!pcpNoneTrue) {
        pcpItems.push(item);
      }
      return;
    }

    // Remove '-2' suffix for secondary fields
    const baseFieldId = item.linkId === 'patient-street-address-2' ? item.linkId : item.linkId.replace(/-2$/, '');

    let fullPath = paperworkToPatientFieldMap[baseFieldId];
    if (!fullPath) return;

    // Change index if path is changeable
    if (['patient-first-name', 'patient-last-name'].includes(baseFieldId)) {
      let nameIndex = patient.name?.findIndex((name) => name.use === 'official');
      isUseMissedInPatientName = nameIndex === -1;

      if (isUseMissedInPatientName) {
        nameIndex = 0;
      }

      fullPath = fullPath.replace(/name\/\d+/, `name/${nameIndex}`);
    }

    const { resourceType, path } = extractResourceTypeAndPath(fullPath);

    if (resourceType !== 'Patient') return;

    // When patient has no email, queue a remove-email intent (handled via patientTelecomIntents
    // below to avoid conflicts with any phone-add in the same patch).
    if (item.linkId === 'patient-no-email' && item.answer?.[0]?.valueBoolean === true) {
      patientTelecomIntents.push({ system: 'email', value: undefined });
    }

    // Patient-level telecom — collected as intents, resolved after the loop into a single op
    if (item.linkId === 'patient-number') {
      patientTelecomIntents.push({ system: 'phone', value: isAnswerEmpty ? undefined : (value as string) });
      return;
    }
    if (item.linkId === 'patient-email') {
      patientTelecomIntents.push({ system: 'email', value: isAnswerEmpty ? undefined : (value as string) });
      return;
    }

    // Guardian contact telecom — same intent approach for /contact/0/telecom
    if (item.linkId === 'guardian-number') {
      guardianTelecomIntents.push({ system: 'phone', value: isAnswerEmpty ? undefined : (value as string) });
      return;
    }
    if (item.linkId === 'guardian-email') {
      guardianTelecomIntents.push({ system: 'email', value: isAnswerEmpty ? undefined : (value as string) });
      return;
    }

    // Handle remaining telecom fields (pcp-number, emergency-contact-number) via patch ops
    const contactTelecomConfig = contactTelecomConfigs[item.linkId];
    if (contactTelecomConfig) {
      const operation = createPatchOperationForTelecom(
        contactTelecomConfig,
        patient,
        path,
        isAnswerEmpty ? undefined : (value as string)
      );
      if (operation) tempOperations.push(operation);
      return;
    }

    // Collect extension intents (resolved into a single operation after the loop)
    if (path.startsWith('/extension/')) {
      const url = path.replace('/extension/', '');
      const currentValue = getCurrentValue(patient, path);
      if (value !== currentValue) {
        if (isAnswerEmpty) {
          if (currentValue !== undefined && currentValue !== null) {
            extensionIntents.push({ url, action: 'remove' });
          }
        } else {
          extensionIntents.push({ url, action: 'set', value: String(value) });
        }
      }
      return;
    }

    // Special handler for preferred-language
    if (item.linkId === 'preferred-language') {
      const currentValue = patient.communication?.find((lang) => lang.preferred)?.language.coding?.[0].display;
      const otherItem = flattenedPaperwork.find((item) => item.linkId === 'other-preferred-language');
      const otherValue = otherItem ? extractValueFromItem(otherItem) : undefined;
      const newValue = value === 'Other' ? otherValue : value;
      if (!newValue || newValue === '') {
        if (currentValue) {
          const operation = getPatchOperationToRemovePreferredLanguage(patient);
          if (operation) tempOperations.push(operation);
        }
        return;
      } else if (newValue !== currentValue) {
        const operation = getPatchOperationToAddOrUpdatePreferredLanguage(
          newValue as string,
          path,
          patient,
          currentValue as string | undefined
        );
        tempOperations.push(operation);
      }
      return;
    }

    if (item.linkId === 'patient-ssn') {
      const currentValue = getTaxID(patient);
      const SSN_SYSTEM = 'http://hl7.org/fhir/sid/us-ssn';

      if (isAnswerEmpty) {
        // SSN field is enabled but empty — remove existing SSN identifier if present
        if (patient.identifier) {
          const ssnIndex = patient.identifier.findIndex((id) => id.system === SSN_SYSTEM);
          if (ssnIndex !== -1) {
            tempOperations.push({
              op: 'remove',
              path: `/identifier/${ssnIndex}`,
            });
          }
        }
        return;
      }

      if (currentValue !== value) {
        const ssnIdentifier = makeSSNIdentifier(value as string);

        if (!patient.identifier) {
          // Scenario 1: No identifier field exists - add new identifier array with SSN
          tempOperations.push({
            op: 'add',
            path: '/identifier',
            value: ssnIdentifier, // normalization logic below will wrap this value in an array
          });
        } else {
          // Find existing SSN identifier index
          const ssnIndex = patient.identifier.findIndex((id) => id.system === ssnIdentifier.system);

          if (ssnIndex === -1) {
            // Scenario 2: Identifier exists but no SSN entry - add SSN to array
            tempOperations.push({
              op: 'add',
              path: `/identifier/-`,
              value: ssnIdentifier,
            });
          } else {
            // Scenario 3: SSN entry exists - replace entire identifier to ensure type field is included
            tempOperations.push({
              op: 'replace',
              path: `/identifier/${ssnIndex}`,
              value: ssnIdentifier,
            });
          }
        }
      }
      return;
    }
    if (item.linkId === 'patient-preferred-name') {
      const preferredNameIndex = patient.name?.findIndex((name) => name.use === 'nickname');
      const currentPath = path.replace(/name\/\d+/, `name/${preferredNameIndex}`);
      const currentValue = getCurrentValue(patient, currentPath);

      if (value !== currentValue) {
        const operation = getPatchOperationToAddOrUpdatePreferredName(
          currentPath,
          currentValue as string,
          value as string
        );

        if (operation) tempOperations.push(operation);
      }
      return;
    }

    // Handle array fields
    const { isArray, parentPath } = getArrayInfo(path);
    if (isArray) {
      const effectiveArrayValue = getEffectiveValue(patient, parentPath, tempOperations) as string[] | undefined;

      if (isAnswerEmpty) {
        if (!effectiveArrayValue) return undefined;
      }

      if (effectiveArrayValue === undefined) {
        const currentParentValue = getCurrentValue(patient, parentPath);
        const operation = createBasicPatchOperation([value as PatchValueBase], parentPath, currentParentValue);
        if (operation) tempOperations.push(operation);
        return;
      }

      const arrayMatch = path.match(/^(.+)\/(\d+)$/);

      if (arrayMatch) {
        const [, arrayPath, indexStr] = arrayMatch;
        const targetIndex = parseInt(indexStr);
        const currentArray = Array.isArray(effectiveArrayValue)
          ? [...effectiveArrayValue]
          : new Array(targetIndex + 1).fill(undefined);

        if (value === '') {
          currentArray[targetIndex] = undefined;
        } else {
          currentArray[targetIndex] = value;
        }

        const cleanArray = currentArray.filter((item, index) => item !== undefined || index < currentArray.length - 1);
        if (effectiveArrayValue === undefined || areArraysDifferent(effectiveArrayValue, cleanArray)) {
          const operation: Operation =
            cleanArray.length > 0
              ? {
                  op: effectiveArrayValue === undefined ? 'add' : 'replace',
                  path: arrayPath,
                  value: cleanArray,
                }
              : {
                  op: 'remove',
                  path: arrayPath,
                };
          tempOperations.push(operation);
        }
      }
      return;
    }

    // Handle regular fields
    const currentValue = getCurrentValue(patient, path);
    if (value !== currentValue) {
      if (isAnswerEmpty) {
        if (currentValue !== undefined && currentValue !== null) {
          const removeOp: RemoveOperation = {
            op: 'remove',
            path,
          };
          tempOperations.push(removeOp);
        }
      } else {
        const operation = createBasicPatchOperation(value, path, currentValue);
        if (operation) tempOperations.push(operation);
      }
    }
  });

  if (isUseMissedInPatientName) {
    tempOperations.push({
      op: 'add',
      path: '/name/0/use',
      value: 'official',
    });
  }

  const hasAddressOp = tempOperations.some((op) => op.path?.startsWith('/address'));
  if (hasAddressOp) {
    const currentCountry = getCurrentValue(patient, '/address/0/country');
    if (!currentCountry) {
      tempOperations.push({
        op: 'add',
        path: '/address/0/country',
        value: 'US',
      });
    }
  }

  result.patient.patchOpsForDirectUpdate = tempOperations.filter((op) => {
    const { path, op: innerOperation } = op;
    return path != undefined && innerOperation != undefined;
  });
  result.patient.patchOpsForDirectUpdate = consolidateOperations(result.patient.patchOpsForDirectUpdate, patient);

  // Extension, telecom, and PCP ops are added after consolidateOperations because they are
  // already fully resolved and would be mangled by the consolidation pipeline's grouping/normalization.
  result.patient.patchOpsForDirectUpdate.push(...resolveExtensionIntents(extensionIntents, patient));
  result.patient.patchOpsForDirectUpdate.push(
    ...resolveTelecomIntents(patientTelecomIntents, patient.telecom, '/telecom')
  );
  result.patient.patchOpsForDirectUpdate.push(
    ...resolveTelecomIntents(guardianTelecomIntents, patient.contact?.[0]?.telecom, '/contact/0/telecom')
  );
  const { sourceQuestionnaire } = questionnaireResponseHarvestInput;
  const formLinkIds =
    sourceQuestionnaire && pcpItems.length > 0
      ? (flattenItems(sourceQuestionnaire.item ?? []) as IntakeQuestionnaireItem[]).map((item) => item.linkId)
      : undefined;
  result.patient.patchOpsForDirectUpdate.push(...getPCPPatchOps(pcpItems, patient, formLinkIds));
  // sanitize the patient patch ops so no SSN is leaked in logs
  const sanitizedPatchOps = result.patient.patchOpsForDirectUpdate.map((op) => {
    if (op.path?.includes('patient-ssn')) {
      return { ...op, value: '***REDACTED***' };
    }
    return op;
  });
  console.log('result.patient.patchOps', JSON.stringify(sanitizedPatchOps, null, 2));
  return result;
}

const resolveExtensionIntents = (
  intents: Array<{ url: string; action: 'set' | 'remove'; value?: string }>,
  patient: Patient
): Operation[] => {
  if (intents.length === 0) return [];

  const targetExtensions: Extension[] = _.cloneDeep(patient.extension ?? []);

  for (const intent of intents) {
    const existingIndex = targetExtensions.findIndex((ext) => ext.url === intent.url);
    if (intent.action === 'remove') {
      if (existingIndex !== -1) {
        targetExtensions.splice(existingIndex, 1);
      }
    } else {
      const extensionObj = buildExtensionObject(intent.url, intent.value!);
      if (extensionObj) {
        if (existingIndex !== -1) {
          targetExtensions[existingIndex] = extensionObj;
        } else {
          targetExtensions.push(extensionObj);
        }
      }
    }
  }

  const sortByUrl = (exts: Extension[]): Extension[] => _.sortBy(exts, 'url');
  const originalSorted = sortByUrl(patient.extension ?? []);
  const targetSorted = sortByUrl(targetExtensions);

  if (_.isEqual(originalSorted, targetSorted)) {
    return [];
  }

  if (!patient.extension || patient.extension.length === 0) {
    return [{ op: 'add', path: '/extension', value: targetExtensions }];
  }

  if (targetExtensions.length === 0) {
    return [{ op: 'remove', path: '/extension' }];
  }

  return [{ op: 'replace', path: '/extension', value: targetExtensions }];
};

interface TelecomIntent {
  system: ContactPoint['system'];
  value?: string; // undefined = remove this system's entry
  use?: ContactPoint['use'];
  rank?: number;
}

const resolveTelecomIntents = (
  intents: TelecomIntent[],
  currentTelecom: ContactPoint[] | undefined,
  telecomPath: string
): Operation[] => {
  if (intents.length === 0) return [];

  const target: ContactPoint[] = _.cloneDeep(currentTelecom ?? []);

  for (const intent of intents) {
    const existingIdx = target.findIndex((t) => t.system === intent.system);
    const normalizedValue = intent.system === 'phone' ? normalizePhoneNumber(intent.value) || undefined : intent.value;

    if (!normalizedValue) {
      if (existingIdx !== -1) target.splice(existingIdx, 1);
    } else if (existingIdx !== -1) {
      target[existingIdx] = {
        ...target[existingIdx],
        value: normalizedValue,
        ...(intent.use !== undefined ? { use: intent.use } : {}),
        ...(intent.rank !== undefined ? { rank: intent.rank } : {}),
      };
    } else {
      target.push({
        system: intent.system,
        value: normalizedValue,
        ...(intent.use !== undefined ? { use: intent.use } : {}),
        ...(intent.rank !== undefined ? { rank: intent.rank } : {}),
      });
    }
  }

  if (_.isEqual(currentTelecom ?? [], target)) return [];

  if (!currentTelecom || currentTelecom.length === 0) {
    if (target.length === 0) return [];
    return [{ op: 'add', path: telecomPath, value: target }];
  }

  if (target.length === 0) return [{ op: 'remove', path: telecomPath }];

  return [{ op: 'replace', path: telecomPath, value: target }];
};

const getStoredPcpFields = (
  pcp: Practitioner | undefined
): Omit<PcpContactDetails, 'active'> & { address?: string } => ({
  firstName: pcp?.name?.[0]?.given?.[0],
  lastName: pcp?.name?.[0]?.family,
  practiceName: pcp?.extension?.find((ext) => ext.url === `${PRIVATE_EXTENSION_BASE_URL}/practice-name`)?.valueString,
  address: pcp?.address?.[0]?.text,
  phone: pcp?.telecom?.find((telecom) => telecom.system === 'phone')?.value,
  fax: pcp?.telecom?.find((telecom) => telecom.system === 'fax')?.value,
});

export const getPCPPatchOps = (
  flattenedItems: QuestionnaireResponseItem[],
  patient: Patient,
  formLinkIds?: string[]
): Operation[] => {
  const isActive = flattenedItems.find((field) => field.linkId === 'pcp-active')?.answer?.[0]?.valueBoolean;
  const firstName = flattenedItems.find((field) => field.linkId === 'pcp-first')?.answer?.[0]?.valueString;
  const lastName = flattenedItems.find((field) => field.linkId === 'pcp-last')?.answer?.[0]?.valueString;
  const practiceName = flattenedItems.find((field) => field.linkId === 'pcp-practice')?.answer?.[0]?.valueString;
  const pcpAddress = flattenedItems.find((field) => field.linkId === 'pcp-address')?.answer?.[0]?.valueString;
  const phone = flattenedItems.find((field) => field.linkId === 'pcp-number')?.answer?.[0]?.valueString;
  const fax = flattenedItems.find((field) => field.linkId === 'pcp-fax')?.answer?.[0]?.valueString;

  console.log('pcp patch inputs', isActive, firstName, lastName, practiceName, pcpAddress, phone, fax);

  const pcpActiveFieldExists = flattenedItems.some((field) => field.linkId === 'pcp-active');
  const shouldDeactivate = isActive === false || (pcpActiveFieldExists && isActive === undefined);

  const hasSomeValue = firstName || lastName || practiceName || pcpAddress || phone || fax;

  const currentPCPRef = patient.generalPractitioner?.[0];
  const currentContainedPCP = currentPCPRef?.reference
    ? patient.contained?.find(
        (resource): resource is Practitioner =>
          `#${resource.id}` === currentPCPRef?.reference && resource.resourceType === 'Practitioner'
      )
    : undefined;

  const isNoPcpConfirmed = currentContainedPCP?.active === false;
  const shouldClearAllData =
    isActive === true && !hasSomeValue && (flattenedItems.some(isFieldExplicitlyCleared) || isNoPcpConfirmed);

  if (!shouldDeactivate && !hasSomeValue && !shouldClearAllData) {
    return [];
  }

  const operations: Operation[] = [];

  if (shouldClearAllData) {
    if (currentPCPRef) {
      operations.push({
        op: 'remove',
        path: '/generalPractitioner',
      });
    }
    if (currentContainedPCP) {
      const contained = (patient.contained ?? []).filter((resource) => resource.id !== currentContainedPCP.id);
      if (contained.length == 0) {
        operations.push({
          op: 'remove',
          path: '/contained',
        });
      } else {
        operations.push({
          op: 'replace',
          path: '/contained',
          value: contained,
        });
      }
    }
  } else {
    let name: Practitioner['name'];
    let telecom: Practitioner['telecom'];
    let address: Practitioner['address'];
    let extension: Practitioner['extension'];

    // A field the form's questionnaire lacks (e.g. intake has no fax) keeps its stored value; any other one left
    // empty is cleared. Response items can't tell these apart: intake drops the fields the patient cleared.
    const isInForm = (linkId: string): boolean => !formLinkIds || formLinkIds.includes(linkId);
    const stored = getStoredPcpFields(currentContainedPCP);

    const pcpFirstName = isInForm('pcp-first') ? firstName : stored.firstName;
    const pcpLastName = isInForm('pcp-last') ? lastName : stored.lastName;
    const pcpPracticeName = isInForm('pcp-practice') ? practiceName : stored.practiceName;
    const pcpStreetAddress = isInForm('pcp-address') ? pcpAddress : stored.address;
    const pcpPhone = isInForm('pcp-number') ? formatPhoneNumber(phone) : stored.phone;
    const pcpFax = isInForm('pcp-fax') ? formatPhoneNumber(fax) : stored.fax;

    if (pcpLastName || pcpFirstName) {
      name = [{}];
      if (pcpLastName) {
        name[0].family = pcpLastName;
      }
      if (pcpFirstName) {
        name[0].given = [pcpFirstName];
      }
    }

    if (pcpPhone || pcpFax) {
      telecom = [];
      if (pcpPhone) telecom.push({ system: 'phone', value: pcpPhone });
      if (pcpFax) telecom.push({ system: 'fax', value: pcpFax });
    }
    if (pcpStreetAddress) {
      address = [{ text: pcpStreetAddress }];
    }

    if (pcpPracticeName) {
      extension = [
        {
          url: `${PRIVATE_EXTENSION_BASE_URL}/practice-name`,
          valueString: pcpPracticeName,
        },
      ];
    }

    const newPCP: Practitioner = hasSomeValue
      ? {
          resourceType: 'Practitioner',
          id: 'primary-care-physician',
          name,
          telecom,
          address,
          extension,
          active: !shouldDeactivate,
        }
      : { resourceType: 'Practitioner', id: 'primary-care-physician', active: false };

    if (_.isEqual(newPCP, currentContainedPCP)) {
      return operations;
    }

    const existingContained = patient.contained ?? [];
    const newContained: Patient['contained'] = currentContainedPCP
      ? existingContained.map((resource) => {
          if (resource.id === currentContainedPCP.id) {
            return newPCP;
          }
          return resource;
        })
      : [...existingContained.filter((resource) => resource.id !== newPCP.id), newPCP];

    operations.push({
      op: patient.contained != undefined ? 'replace' : 'add',
      path: '/contained',
      value: newContained,
    });

    if (currentPCPRef?.reference !== `#${newPCP.id}`) {
      operations.push({
        op: currentPCPRef ? 'replace' : 'add',
        path: '/generalPractitioner',
        value: [{ reference: `#${newPCP.id}`, resourceType: 'Practitioner' }],
      });
    }
  }
  return operations;
};

export interface PcpContactDetails {
  firstName?: string;
  lastName?: string;
  practiceName?: string;
  phone?: string;
  fax?: string;
  active: boolean;
}

export const getPcpPatchOpsFromDetails = (details: PcpContactDetails, patient: Patient): Operation[] => {
  const currentPcpRef = patient.generalPractitioner?.[0]?.reference;

  const existingPcp = currentPcpRef
    ? patient.contained?.find(
        (resource): resource is Practitioner =>
          resource.resourceType === 'Practitioner' && `#${resource.id}` === currentPcpRef
      )
    : undefined;

  const existing = getStoredPcpFields(existingPcp);

  const firstName = details.firstName ?? existing.firstName;
  const lastName = details.lastName ?? existing.lastName;
  const practiceName = details.practiceName ?? existing.practiceName;
  const phone = details.phone ?? existing.phone;
  const fax = details.fax ?? existing.fax;

  const items: QuestionnaireResponseItem[] = [
    { linkId: 'pcp-first', answer: firstName ? [{ valueString: firstName }] : undefined },
    { linkId: 'pcp-last', answer: lastName ? [{ valueString: lastName }] : undefined },
    { linkId: 'pcp-practice', answer: practiceName ? [{ valueString: practiceName }] : undefined },
    { linkId: 'pcp-address', answer: existing.address ? [{ valueString: existing.address }] : undefined },
    { linkId: 'pcp-number', answer: phone ? [{ valueString: phone }] : undefined },
    { linkId: 'pcp-fax', answer: fax ? [{ valueString: fax }] : undefined },
    { linkId: 'pcp-active', answer: [{ valueBoolean: details.active }] },
  ];
  return getPCPPatchOps(items, patient);
};

export const createUpdatePharmacyPatchOps = (
  patient: Patient,
  flattenedItems: QuestionnaireResponseItem[]
): Operation[] => {
  const pharmacyNameAnswer = getAnswer('pharmacy-name', flattenedItems);
  const pharmacyAddressAnswer = getAnswer('pharmacy-address', flattenedItems);
  const pharmacyPhoneAnswer = getAnswer('pharmacy-phone', flattenedItems);

  const pharmacyWasManuallyEntered = getAnswer('pharmacy-page-manual-entry', flattenedItems);
  const placesPharmacyIdAnswer = getAnswer(PHARMACY_COLLECTION_LINK_IDS.placesId, flattenedItems);
  const placesPharmacyNameAnswer = getAnswer(PHARMACY_COLLECTION_LINK_IDS.placesName, flattenedItems);
  const placesPharmacyAddressAnswer = getAnswer(PHARMACY_COLLECTION_LINK_IDS.placesAddress, flattenedItems);
  const placesPharmacyPhoneAnswer = getAnswer(PHARMACY_COLLECTION_LINK_IDS.placesPhone, flattenedItems);
  const exrPharmacyIdAnswer = getAnswer(PHARMACY_COLLECTION_LINK_IDS.erxPharmacyId, flattenedItems);

  // Skip if the pharmacy section wasn't part of this submission, otherwise a
  // section-scoped save of another section (e.g. Responsible Party) would fall
  // through and wipe existing pharmacy data. Presence is by linkId, not value, so
  // an intentional clear (empty answers, items still present) is preserved.
  // Derived from the link-id constant so new pharmacy fields are covered automatically.
  const PHARMACY_LINK_IDS = new Set<string>(Object.values(PHARMACY_COLLECTION_LINK_IDS));
  const pharmacySectionSubmitted = flattenedItems.some((item) => PHARMACY_LINK_IDS.has(item.linkId));

  if (!pharmacySectionSubmitted) {
    return [];
  }

  const inputPharmacyName = pharmacyNameAnswer?.valueString ?? placesPharmacyNameAnswer?.valueString;
  const inputPharmacyAddress = pharmacyAddressAnswer?.valueString ?? placesPharmacyAddressAnswer?.valueString;
  const inputPharmacyPhone = pharmacyPhoneAnswer?.valueString ?? placesPharmacyPhoneAnswer?.valueString;
  const hasPharmacyInput = Boolean(inputPharmacyName || inputPharmacyAddress || inputPharmacyPhone);

  const operations: Operation[] = [];

  const currentContained = patient.contained ?? [];
  const filteredContained = currentContained.filter((resource) => resource.id !== PATIENT_CONTAINED_PHARMACY_ID);

  // Add new pharmacy if provided
  if (hasPharmacyInput) {
    const pharmacyOrg: Organization = {
      resourceType: 'Organization',
      id: PATIENT_CONTAINED_PHARMACY_ID,
      name: inputPharmacyName ?? '-',
      type: [codeableConcept('pharmacy', FHIR_EXTENSION.Organization.organizationType.url)],
      address: inputPharmacyAddress
        ? [
            {
              text: inputPharmacyAddress,
            },
          ]
        : undefined,
      telecom: inputPharmacyPhone
        ? [
            {
              system: 'phone',
              value: inputPharmacyPhone,
            },
          ]
        : undefined,
    };

    if (pharmacyWasManuallyEntered?.valueBoolean) {
      pharmacyOrg.extension = [
        {
          url: PREFERRED_PHARMACY_MANUAL_ENTRY_URL,
          valueBoolean: true,
        },
      ];
    } else if (placesPharmacyIdAnswer?.valueString) {
      pharmacyOrg.extension = [
        {
          url: PREFERRED_PHARMACY_PLACES_ID_URL,
          valueString: placesPharmacyIdAnswer?.valueString,
        },
      ];
    }

    filteredContained.push(pharmacyOrg);
  }

  // Create contained operation
  if (patient.contained || filteredContained.length > 0) {
    if (filteredContained.length === 0) {
      operations.push({
        op: 'remove',
        path: '/contained',
      });
    } else {
      operations.push({
        op: patient.contained ? 'replace' : 'add',
        path: '/contained',
        value: filteredContained,
      });
    }
  }

  // Handle extension
  const currentExtensions = patient.extension ?? [];
  const filteredExtensions = currentExtensions.filter(
    (extension) =>
      extension.url !== PREFERRED_PHARMACY_EXTENSION_URL && extension.url !== PREFERRED_PHARMACY_ERX_ID_FOR_SYNC_URL
  );

  // Add pharmacy reference if we have pharmacy data
  if (hasPharmacyInput) {
    filteredExtensions.push({
      url: PREFERRED_PHARMACY_EXTENSION_URL,
      valueReference: {
        reference: '#' + PATIENT_CONTAINED_PHARMACY_ID,
      },
    });
  }

  if (exrPharmacyIdAnswer?.valueString) {
    filteredExtensions.push({
      url: PREFERRED_PHARMACY_ERX_ID_FOR_SYNC_URL,
      valueString: exrPharmacyIdAnswer?.valueString,
    });
  }

  // Create extension operation
  if (patient.extension || filteredExtensions.length > 0) {
    if (filteredExtensions.length === 0) {
      operations.push({
        op: 'remove',
        path: '/extension',
      });
    } else {
      operations.push({
        op: patient.extension ? 'replace' : 'add',
        path: '/extension',
        value: filteredExtensions,
      });
    }
  }

  return operations;
};

type PatchValueBase = string | number | boolean | Reference;
function createBasicPatchOperation(
  value: PatchValueBase | PatchValueBase[],
  path: string,
  currentValue: string | number | boolean | undefined
): Operation | undefined {
  if (!value || value === '') {
    return currentValue !== undefined ? { op: 'remove', path } : undefined;
  }
  return {
    op: currentValue === undefined ? 'add' : 'replace',
    path,
    value,
  };
}

function extractValueFromItem(item: QuestionnaireResponseItem): string | boolean | Reference | undefined {
  // Handle date components collection
  if (item?.item) {
    const hasDateComponents = item.item.some(
      (i) => i.linkId.includes('-dob-year') || i.linkId.includes('-dob-month') || i.linkId.includes('-dob-day')
    );

    if (hasDateComponents) {
      const dateComponents: DateComponents = {
        year: item.item.find((i) => i.linkId.includes('-dob-year'))?.answer?.[0]?.valueString || '',
        month: item.item.find((i) => i.linkId.includes('-dob-month'))?.answer?.[0]?.valueString || '',
        day: item.item.find((i) => i.linkId.includes('-dob-day'))?.answer?.[0]?.valueString || '',
      };

      return isoStringFromDateComponents(dateComponents);
    }
  }

  const answer = item.answer?.[0];

  // Handle gender answers
  if (item.linkId.includes('-birth-sex') && answer?.valueString) {
    return BIRTH_SEX_MAP[answer.valueString];
  }

  // Handle regular answers
  if (!answer) return undefined;
  if ('valueString' in answer) return answer.valueString?.trim();
  if ('valueBoolean' in answer) return answer.valueBoolean;
  if ('valueDateTime' in answer) return answer.valueDateTime;
  if ('valueReference' in answer) return answer.valueReference;

  return undefined;
}

function getEffectiveValue(
  resource: PatientMasterRecordResource,
  path: string,
  patchOperations: Operation[]
): string | boolean | number | string[] | undefined {
  let effectiveValue = getCurrentValue(resource, path);
  patchOperations.forEach((operation) => {
    if (operation.path === path) {
      switch (operation.op) {
        case 'remove':
          effectiveValue = undefined;
          break;
        case 'replace':
        case 'add':
          effectiveValue = operation.value;
          break;
      }
    }
  });

  return effectiveValue;
}

function areArraysDifferent(source: string[], target: string[]): boolean {
  // Quick length check
  if (source.length !== target.length) {
    return true;
  }

  // Content comparison (order matters)
  for (let i = 0; i < source.length; i++) {
    if (source[i] !== target[i]) {
      return true;
    }
  }

  return false;
}

interface GetCoveragesInput {
  questionnaireResponse: QuestionnaireResponse;
  patient: Patient;
  organizationResources: Organization[];
}

interface GetCoverageResourcesResult {
  orderedCoverages: OrderedCoverages;
  accountCoverage: Account['coverage'];
}

// this function is exported for testing purposes
export const getCoverageResources = (input: GetCoveragesInput): GetCoverageResourcesResult => {
  const newCoverages: OrderedCoverages = {};
  const { questionnaireResponse, organizationResources, patient } = input;
  if (!patient.id) {
    throw new Error('Patient ID is required to create coverage resources');
  }
  const patientId = patient.id;
  const flattenedPaperwork = flattenIntakeQuestionnaireItems(
    questionnaireResponse.item as IntakeQuestionnaireItem[]
  ) as QuestionnaireResponseItem[];
  const isSecondaryOnly = checkIsSecondaryOnly(flattenedPaperwork);
  let firstPolicyHolder: PolicyHolder | undefined;
  let firstInsuranceDetails: InsuranceDetails | undefined;
  let secondPolicyHolder = getSecondaryPolicyHolderFromAnswers(questionnaireResponse.item ?? [], patient);
  let secondInsuranceDetails = getInsuranceDetailsFromAnswers(flattenedPaperwork, organizationResources, '-2');
  if (!isSecondaryOnly) {
    firstPolicyHolder = getPrimaryPolicyHolderFromAnswers(questionnaireResponse.item ?? [], patient);
    firstInsuranceDetails = getInsuranceDetailsFromAnswers(flattenedPaperwork, organizationResources);
  } else if (secondPolicyHolder === undefined || secondInsuranceDetails === undefined) {
    secondPolicyHolder = secondPolicyHolder ?? getPrimaryPolicyHolderFromAnswers(flattenedPaperwork, patient);
    secondInsuranceDetails =
      secondInsuranceDetails ?? getInsuranceDetailsFromAnswers(flattenedPaperwork, organizationResources);
  }

  const firstInsurance =
    firstPolicyHolder && firstInsuranceDetails
      ? { policyHolder: firstPolicyHolder, ...firstInsuranceDetails }
      : undefined;

  const secondInsurance =
    secondPolicyHolder && secondInsuranceDetails
      ? { policyHolder: secondPolicyHolder, ...secondInsuranceDetails }
      : undefined;

  const priority1 = flattenedPaperwork.find((item) => item.linkId === 'insurance-priority')?.answer?.[0].valueString;
  const priority2 = flattenedPaperwork.find((item) => item.linkId === 'insurance-priority-2')?.answer?.[0].valueString;

  const { primaryInsurance, secondaryInsurance } = resolveInsurancePriorities(
    firstInsurance,
    secondInsurance,
    priority1,
    priority2
  );

  if (primaryInsurance) {
    const primaryCoverage = createCoverageResource({
      patientId,
      order: 1,
      insurance: {
        ...primaryInsurance,
      },
    });
    newCoverages.primary = primaryCoverage;
  }

  if (secondaryInsurance) {
    const secondaryCoverage = createCoverageResource({
      patientId,
      order: 2,
      insurance: {
        ...secondaryInsurance,
      },
    });
    newCoverages.secondary = secondaryCoverage;
  }
  let coverage: Account['coverage'] | undefined;
  if (newCoverages.primary || newCoverages.secondary) {
    coverage = [];
    if (newCoverages.primary) {
      coverage.push({
        coverage: { reference: newCoverages.primary.id },
        priority: 1,
      });
    }
    if (newCoverages.secondary) {
      coverage.push({
        coverage: { reference: newCoverages.secondary.id },
        priority: 2,
      });
    }
  }
  return { orderedCoverages: newCoverages, accountCoverage: coverage };
};

function resolveInsurancePriorities(
  firstInsurance?: CreateCoverageResourceInput['insurance'],
  secondInsurance?: CreateCoverageResourceInput['insurance'],
  priority1?: string,
  priority2?: string
): {
  primaryInsurance?: CreateCoverageResourceInput['insurance'];
  secondaryInsurance?: CreateCoverageResourceInput['insurance'];
} {
  const firstIsSecondary = priority1 === 'Secondary';
  const secondIsPrimary = priority2 === 'Primary';

  let primaryInsurance: CreateCoverageResourceInput['insurance'] | undefined;
  let secondaryInsurance: CreateCoverageResourceInput['insurance'] | undefined;

  if (firstInsurance && secondInsurance) {
    if (firstIsSecondary && secondIsPrimary) {
      primaryInsurance = secondInsurance;
      secondaryInsurance = firstInsurance;
    } else {
      primaryInsurance = firstInsurance;
      secondaryInsurance = secondInsurance;
    }
  } else if (firstInsurance) {
    if (firstIsSecondary) {
      secondaryInsurance = firstInsurance;
    } else {
      primaryInsurance = firstInsurance;
    }
  } else if (secondInsurance) {
    if (secondIsPrimary) {
      primaryInsurance = secondInsurance;
    } else {
      secondaryInsurance = secondInsurance;
    }
  }

  return { primaryInsurance, secondaryInsurance };
}

export async function searchInsuranceInformation(
  oystehr: Oystehr,
  insuranceOrgRefs: string[],
  resources?: Organization[]
): Promise<Organization[]> {
  if (insuranceOrgRefs.length === 0) {
    return [];
  }
  return await Promise.all(
    insuranceOrgRefs.map((ref) => {
      if (isPayerUrl(ref)) {
        if (oystehr.rcm.constructPayerUrl({ id: '00000' }) === ref) {
          // We have added a dummy payer option to paperwork, so we need to handle it here
          return {
            resourceType: 'Organization',
            id: '00000',
            name: 'Other',
            identifier: [
              {
                type: {
                  coding: [
                    {
                      system: 'http://terminology.hl7.org/CodeSystem/v2-0203',
                      code: 'PAYERID',
                    },
                  ],
                },
                system: 'https://identifiers.fhir.oystehr.com/rcm-payer-id',
                value: '00000',
              },
            ],
            type: [
              {
                coding: [
                  {
                    system: 'http://terminology.hl7.org/CodeSystem/organization-type',
                    code: 'pay',
                  },
                ],
              },
            ],
          };
        }
        return oystehr.rcm.getPayerByUrl({ url: ref });
      }
      if (isCustomInsuranceOrgReferenceUrl(ref)) {
        return resolveCustomInsuranceOrgReference(oystehr, ref);
      }
      const orgFromFhir = findOrgMatchingReference(ref, resources);
      if (orgFromFhir) {
        return orgFromFhir;
      }
      return oystehr.fhir.get<Organization>({ resourceType: 'Organization', id: ref.split('/')[1] });
    })
  );
}

const getCoverageGroups = (items: QuestionnaireResponseItem[]): QuestionnaireResponseItem[][] => {
  const VARIABLE_PRIORITY_COVERAGE_SECTION_ID = 'insurance-section';
  const groups: QuestionnaireResponseItem[][] = [];

  items.forEach((item) => {
    const linkId = item.linkId;
    if (linkId.startsWith(VARIABLE_PRIORITY_COVERAGE_SECTION_ID) && item.item) {
      groups.push(item.item);
    }
  });
  return groups;
};

interface PrioritizedCoverageGroup {
  priority: 'Primary' | 'Secondary'; // | 'Tertiary' some day
  suffix: string;
  items: QuestionnaireResponseItem[];
}

const tagCoverageGroupWithPriority = (items: QuestionnaireResponseItem[]): PrioritizedCoverageGroup | undefined => {
  const primaryItem = items.find(
    (item) => item.linkId.startsWith('insurance-priority') && item.answer?.[0]?.valueString === 'Primary'
  );
  const secondaryItem = items.find(
    (item) => item.linkId.startsWith('insurance-priority') && item.answer?.[0]?.valueString === 'Secondary'
  );

  const isPrimary = primaryItem !== undefined;
  const isSecondary = secondaryItem !== undefined;

  const primarySuffix = parseInt(primaryItem?.linkId.split('-').pop() ?? '');
  const secondarySuffix = parseInt(secondaryItem?.linkId.split('-').pop() ?? '');

  if (isPrimary) {
    return {
      priority: 'Primary',
      items,
      suffix: Number.isNaN(primarySuffix) ? '' : `-${primarySuffix}`,
    };
  }
  if (isSecondary) {
    return {
      priority: 'Secondary',
      items,
      suffix: Number.isNaN(secondarySuffix) ? '' : `-${secondarySuffix}`,
    };
  }
  return undefined;
};

// the following 3 functions are exported for testing purposes; not expected to be called outside this file but for unit testing
export const getPrimaryPolicyHolderFromAnswers = (
  items: QuestionnaireResponseItem[],
  patient: Patient
): PolicyHolder | undefined => {
  // group the coverage-related items into their respective group(s)
  // if there is some indication in the answers within each group that the group should be treated as primary,
  // use that group here, regardless of the suffix used within that group

  const coverageGroups = getCoverageGroups(items);

  const prioritizedCoverageGroups = coverageGroups
    .map(tagCoverageGroupWithPriority)
    .filter(Boolean) as PrioritizedCoverageGroup[];
  const foundPrimaryGroup = prioritizedCoverageGroups.find((group) => group.priority === 'Primary');

  if (foundPrimaryGroup) {
    return extractPolicyHolder(foundPrimaryGroup.items, patient, foundPrimaryGroup.suffix);
  }

  const flattenedItems = flattenIntakeQuestionnaireItems(items as IntakeQuestionnaireItem[]);
  return extractPolicyHolder(flattenedItems, patient);
};

export const getSecondaryPolicyHolderFromAnswers = (
  items: QuestionnaireResponseItem[],
  patient: Patient
): PolicyHolder | undefined => {
  // group the coverage-related items into their respective group(s)
  // if there is some indication in the answers within each group that the group should be treated as secondary,
  // use that group here, regardless of the suffix used within that group

  const coverageGroups = getCoverageGroups(items);

  const prioritizedCoverageGroups = coverageGroups
    .map(tagCoverageGroupWithPriority)
    .filter(Boolean) as PrioritizedCoverageGroup[];
  const foundSecondaryGroup = prioritizedCoverageGroups.find((group) => group.priority === 'Secondary');
  if (foundSecondaryGroup) {
    return extractPolicyHolder(foundSecondaryGroup.items, patient, foundSecondaryGroup.suffix);
  }
  const flattenedItems = flattenIntakeQuestionnaireItems(items as IntakeQuestionnaireItem[]);
  return extractPolicyHolder(flattenedItems, patient, '-2');
};

// EHR design calls for tertiary insurance to be handled in addition to secondary - will need some changes to support this
const checkIsSecondaryOnly = (items: QuestionnaireResponseItem[]): boolean => {
  const priorities = items.filter(
    (item) => item.linkId === 'insurance-priority' || item.linkId === 'insurance-priority-2'
  );

  if (priorities.length === 0) {
    return false;
  }

  return !priorities.some((item) => item.answer?.[0]?.valueString === 'Primary');
};

// note: this function assumes items have been flattened before being passed in
const extractPolicyHolder = (
  items: QuestionnaireResponseItem[],
  patient: Patient,
  keySuffix?: string
): PolicyHolder | undefined => {
  const findAnswer = (linkId: string): string | undefined =>
    items.find((item) => item.linkId === linkId)?.answer?.[0]?.valueString?.trim();
  const findBooleanAnswer = (linkId: string): boolean | undefined =>
    items.find((item) => item.linkId === linkId)?.answer?.[0]?.valueBoolean;

  const suffix = keySuffix ? `${keySuffix}` : '';
  const relationship = findAnswer(`patient-relationship-to-insured${suffix}`) as SubscriberRelationship;
  const contact: any = {
    birthSex: findAnswer(`policy-holder-birth-sex${suffix}`) as 'Male' | 'Female' | 'Intersex',
    dob: findAnswer(`policy-holder-date-of-birth${suffix}`) ?? '',
    firstName: findAnswer(`policy-holder-first-name${suffix}`) ?? '',
    middleName: findAnswer(`policy-holder-middle-name${suffix}`) ?? '',
    lastName: findAnswer(`policy-holder-last-name${suffix}`) ?? '',
    number: findAnswer(`policy-holder-number${suffix}`),
    email: findAnswer(`policy-holder-email${suffix}`),
    memberId: findAnswer(`insurance-member-id${suffix}`) ?? '',
    relationship,
    otherRelationship:
      relationship === RELATIONSHIP_OPTIONS.Other
        ? findAnswer(`patient-relationship-to-insured-other${suffix}`)
        : undefined,
  };

  const sameAsPatient = findBooleanAnswer(`policy-holder-address-as-patient${suffix}`) === true;
  const patientAddress = patient.address?.[0];
  if (sameAsPatient && patientAddress) {
    contact.address = _.cloneDeep(patientAddress);
  } else {
    const address = {
      line: [
        findAnswer(`policy-holder-address${suffix}`) ?? '',
        findAnswer(`policy-holder-address-additional-line${suffix}`) ?? '',
      ].filter(Boolean),
      city: findAnswer(`policy-holder-city${suffix}`) ?? '',
      state: findAnswer(`policy-holder-state${suffix}`) ?? '',
      postalCode: findAnswer(`policy-holder-zip${suffix}`) ?? '',
    };

    if (address.line.length > 0 || address.city || address.state || address.postalCode) {
      contact.address = address as Address;
    }
  }
  if (
    contact.firstName &&
    contact.lastName &&
    contact.dob &&
    contact.birthSex &&
    contact.relationship &&
    contact.memberId
  ) {
    return contact;
  }
  return undefined;
};

// note: this function assumes items have been flattened before being passed in
// this function is exported for testing purposes; not expected to be called outside this file but for unit testing
export function extractAccountGuarantor(
  items: QuestionnaireResponseItem[],
  patient: Patient
): ResponsiblePartyContact | undefined {
  const findAnswer = (linkId: string): string | undefined =>
    items.find((item) => item.linkId === linkId)?.answer?.[0]?.valueString?.trim();
  const findBooleanAnswer = (linkId: string): boolean | undefined =>
    items.find((item) => item.linkId === linkId)?.answer?.[0]?.valueBoolean;

  const sameAsPatient = findBooleanAnswer('responsible-party-address-as-patient') === true;
  const patientAddress = patient.address?.[0];

  let guarantorAddress: Address;
  if (sameAsPatient && patientAddress) {
    guarantorAddress = _.cloneDeep(patientAddress);
  } else {
    const city = findAnswer('responsible-party-city');
    const addressLine = findAnswer('responsible-party-address');
    const line = addressLine ? [addressLine] : undefined;
    const addressLine2 = findAnswer('responsible-party-address-2');
    if (addressLine2) line?.push(addressLine2);
    const state = findAnswer('responsible-party-state');
    const postalCode = findAnswer('responsible-party-zip');

    guarantorAddress = {
      city,
      line,
      state,
      postalCode,
    };
  }

  const relationship = findAnswer('responsible-party-relationship') as ResponsiblePartyContact['relationship'];
  const contact: ResponsiblePartyContact = {
    birthSex: findAnswer('responsible-party-birth-sex') as 'Male' | 'Female' | 'Intersex',
    dob: findAnswer('responsible-party-date-of-birth') ?? '',
    firstName: findAnswer('responsible-party-first-name') ?? '',
    lastName: findAnswer('responsible-party-last-name') ?? '',
    relationship,
    otherRelationship:
      relationship === RELATIONSHIP_OPTIONS.Other ? findAnswer('responsible-party-relationship-other') : undefined,
    address: guarantorAddress,
    email: findAnswer('responsible-party-email') ?? '',
    number: findAnswer('responsible-party-number'),
    noEmail: findBooleanAnswer('responsible-party-no-email'),
  };

  if (contact.firstName && contact.lastName && contact.dob && contact.birthSex && contact.relationship) {
    return contact;
  }
  return undefined;
}

export function extractEmergencyContact(items: QuestionnaireResponseItem[]): EmergencyContact | undefined {
  const findAnswer = (linkId: string): string | undefined =>
    items.find((item) => item.linkId === linkId)?.answer?.[0]?.valueString?.trim();
  const findBooleanAnswer = (linkId: string): boolean | undefined =>
    items.find((item) => item.linkId === linkId)?.answer?.[0]?.valueBoolean;

  const contact: EmergencyContact = {
    middleName: findAnswer('emergency-contact-middle-name') ?? '',
    firstName: findAnswer('emergency-contact-first-name') ?? '',
    lastName: findAnswer('emergency-contact-last-name') ?? '',
    relationship: findAnswer('emergency-contact-relationship') as 'Spouse' | 'Parent' | 'Legal Guardian' | 'Other',
    number: findAnswer('emergency-contact-number') ?? '',
    addressLine: findAnswer('emergency-contact-address') ?? undefined,
    addressLine2: findAnswer('emergency-contact-address-2') ?? undefined,
    city: findAnswer('emergency-contact-city') ?? undefined,
    state: findAnswer('emergency-contact-state') ?? undefined,
    zip: findAnswer('emergency-contact-zip') ?? undefined,
    addressSameAsPatient: findBooleanAnswer('emergency-contact-address-as-patient'),
  };

  if (contact.firstName && contact.lastName && contact.number && contact.relationship) {
    return contact;
  }
  return undefined;
}

// exported for testing
export const buildEmergencyContactAddress = (contact: EmergencyContact, patient: Patient): Address | undefined => {
  // When "same as patient" is true, resolve the address from the (already-patched) Patient
  // resource so the dependent address tracks the patient's current address — regardless of
  // whether the frontend managed to copy the values into the emergency-contact fields.
  const patientAddress = patient.address?.[0];
  if (contact.addressSameAsPatient && patientAddress) {
    return _.cloneDeep(patientAddress);
  }

  const { addressLine, addressLine2, city, state, zip } = contact;
  const hasAddressData = addressLine || addressLine2 || city || state || zip;
  if (!hasAddressData) {
    return undefined;
  }

  const address: Address = {
    line: [addressLine, addressLine2].filter(Boolean) as string[],
    city,
    state,
    postalCode: zip,
  };
  if (!address.line?.length) {
    delete address.line;
  }
  return address;
};

// note: this function assumes items have been flattened before being passed in
interface InsuranceDetails {
  org: Organization;
  additionalInformation?: string;
  typeCode?: NetworkType;
}
function getInsuranceDetailsFromAnswers(
  answers: QuestionnaireResponseItem[],
  organizations: Organization[],
  keySuffix?: string
): InsuranceDetails | undefined {
  const suffix = keySuffix ? `${keySuffix}` : '';
  const insuranceOrgReference = answers.find((item) => item.linkId === `insurance-carrier${suffix}`)?.answer?.[0]
    ?.valueReference;
  if (!insuranceOrgReference) return undefined;

  const org = findOrgMatchingReference(insuranceOrgReference.reference, organizations);
  if (!org) return undefined;

  const qType = answers.find((item) => item.linkId === `insurance-plan-type${suffix}`)?.answer?.[0]?.valueString;
  let typeCode: NetworkType | undefined = undefined;
  if (qType && INSURANCE_CANDID_PLAN_TYPE_CODES.includes(qType)) {
    typeCode = qType as NetworkType;
  }

  const additionalInformation = answers.find((item) => item.linkId === `insurance-additional-information${suffix}`)
    ?.answer?.[0]?.valueString;

  return { org, additionalInformation, typeCode };
}

interface EmployerInformation {
  workersCompInsurance?: string;
  workersCompMemberId?: string;
  employerName?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  zip?: string;
  contactFirstName?: string;
  contactLastName?: string;
  contactPhone?: string;
  contactEmail?: string;
  contactFax?: string;
  contactTitle?: string;
}

interface AttorneyInformation {
  firm?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  mobile?: string;
  fax?: string;
}

const createTelecom = (system: ContactPoint['system'], value?: string): ContactPoint | undefined => {
  if (!value) {
    return undefined;
  }
  return {
    system,
    value,
  };
};

const safeFormatPhone = (value?: string): string | undefined => {
  if (!value) {
    return undefined;
  }
  try {
    return formatPhoneNumber(value);
  } catch (error) {
    console.warn(`Unable to format employer phone number ${value}`, error);
    return value;
  }
};

const ensurePatientSubject = (subjects: Account['subject'], patientReference: string): Account['subject'] => {
  const normalized = subjects ? [...subjects] : [];
  if (!normalized.some((subject) => subject.reference === patientReference)) {
    normalized.push({ reference: patientReference });
  }
  return normalized;
};

const mergeGuarantors = (guarantors: Account['guarantor'], organizationReference: string): Account['guarantor'] => {
  const filtered = (guarantors ?? []).filter((guarantor) => guarantor.party?.reference !== organizationReference);
  return [
    ...filtered,
    {
      party: {
        reference: organizationReference,
        // An NIO reference token is not a FHIR Organization reference, so it carries no type hint.
        ...(isNioReferenceUrl(organizationReference) ? {} : { type: 'Organization' }),
      },
    },
  ];
};

const buildEmployerOrganization = (details: EmployerInformation, id?: string): Organization => {
  const lines = [details.addressLine1, details.addressLine2].filter(Boolean) as string[];
  const phone = safeFormatPhone(details.contactPhone);
  const fax = safeFormatPhone(details.contactFax);

  const telecom = [
    createTelecom('phone', phone),
    createTelecom('fax', fax),
    createTelecom('email', details.contactEmail),
  ].filter(Boolean) as ContactPoint[];

  const address =
    lines.length || details.city || details.state || details.zip
      ? [
          {
            line: lines.length ? lines : undefined,
            city: details.city || undefined,
            state: details.state || undefined,
            postalCode: details.zip || undefined,
          },
        ]
      : undefined;

  const contactGiven = details.contactFirstName ? [details.contactFirstName] : [];
  const hasContactName = contactGiven.length || details.contactLastName;
  const contactEntry =
    hasContactName || telecom.length || details.contactTitle
      ? [
          {
            name: hasContactName
              ? {
                  given: contactGiven.length ? contactGiven : undefined,
                  family: details.contactLastName || undefined,
                }
              : undefined,
            telecom: telecom.length ? telecom : undefined,
            purpose: details.contactTitle ? { text: details.contactTitle } : undefined,
          },
        ]
      : undefined;

  const employerOrgCode = 'workers-comp-employer';

  // fhir dictates that an Organization SHALL at least have a name or an identifier, and possibly more than one
  // adding this id allows users to enter employee data with out an employee name
  const employerOrgIdentifier: Identifier = { system: EMPLOYER_ORG_IDENTIFIER_SYSTEM, value: employerOrgCode };

  return {
    resourceType: 'Organization',
    id,
    name: details.employerName || undefined,
    address,
    telecom: telecom.length ? telecom : undefined,
    contact: contactEntry,
    identifier: [employerOrgIdentifier],
    type: [
      {
        coding: [
          {
            system: FHIR_EXTENSION.Organization.organizationType.url,
            code: employerOrgCode,
          },
        ],
      },
    ],
  };
};

interface BuildEmployerAccountResourceParams {
  patientId: string;
  existingAccount?: Account;
  organizationReference: string;
  // Persisted on Account.owner so NIO reference tokens render a name without any FHIR read.
  organizationDisplay?: string;
  accountTypeCoding?: CodeableConcept;
  employerInformation?: EmployerInformation;
  coverageReference?: string;
}

export const buildEmployerAccountResource = (params: BuildEmployerAccountResourceParams): Account => {
  const {
    patientId,
    existingAccount,
    organizationReference,
    organizationDisplay,
    accountTypeCoding,
    employerInformation,
    coverageReference,
  } = params;
  const patientReference = `Patient/${patientId}`;
  const baseAccount: Account = existingAccount ? { ...existingAccount } : { resourceType: 'Account', status: 'active' };

  const subject = ensurePatientSubject(baseAccount.subject, patientReference);
  const guarantor = mergeGuarantors(baseAccount.guarantor, organizationReference);

  const organizationIdFromReference = organizationReference.startsWith('Organization/')
    ? getIdFromReference(organizationReference, 'Organization')
    : undefined;

  return {
    ...baseAccount,
    resourceType: 'Account',
    status: 'active',
    type: {
      coding: [...(accountTypeCoding?.coding || [])],
    },
    name: employerInformation?.employerName,
    subject,
    owner: { reference: organizationReference, ...(organizationDisplay ? { display: organizationDisplay } : {}) },
    guarantor,
    contained: organizationIdFromReference
      ? baseAccount.contained?.filter(
          (resource) => !(resource.resourceType === 'Organization' && resource.id === organizationIdFromReference)
        )
      : baseAccount.contained,
    coverage: coverageReference
      ? [
          {
            coverage: { reference: coverageReference },
          },
        ]
      : undefined,
  };
};

const getOccupationalMedicineEmployerInformation = (
  items: QuestionnaireResponseItem[]
): { occupationalMedicineEmployerReference: Reference | null; explicitlyCleared: boolean } | undefined => {
  const item = items.find((item) => item.linkId === 'occupational-medicine-employer');

  // If the field is not in the response at all, return undefined (field not touched)
  if (!item) {
    return undefined;
  }

  // Check if field was explicitly cleared (present with empty answer array)
  const explicitlyCleared = isFieldExplicitlyCleared(item);

  // Get the reference value
  const occupationalMedicineEmployerReference = item.answer?.[0]?.valueReference;

  return {
    occupationalMedicineEmployerReference: occupationalMedicineEmployerReference || null,
    explicitlyCleared,
  };
};

const EMPLOYER_INFORMATION_FIELDS = new Set([
  'workers-comp-insurance-name',
  'workers-comp-insurance-member-id',
  'employer-name',
  'employer-address',
  'employer-address-2',
  'employer-city',
  'employer-state',
  'employer-zip',
  'employer-contact-first-name',
  'employer-contact-last-name',
  'employer-contact-title',
  'employer-contact-email',
  'employer-contact-phone',
  'employer-contact-fax',
]);

const isEmployerInformationExplicitlyCleared = (items: QuestionnaireResponseItem[]): boolean => {
  return items.some((item) => EMPLOYER_INFORMATION_FIELDS.has(item.linkId) && isFieldExplicitlyCleared(item));
};

const getEmployerInformation = (items: QuestionnaireResponseItem[]): EmployerInformation | undefined => {
  const getAnswerString = (linkId: string): string | undefined =>
    items.find((item) => item.linkId === linkId)?.answer?.[0]?.valueString?.trim();

  const workersCompInsurance = items.find((item) => item.linkId === 'workers-comp-insurance-name')?.answer?.[0]
    ?.valueReference?.reference;
  const workersCompMemberId = getAnswerString('workers-comp-insurance-member-id');
  const employerName = getAnswerString('employer-name');
  const addressLine1 = getAnswerString('employer-address');
  const city = getAnswerString('employer-city');
  const state = getAnswerString('employer-state');
  const zip = getAnswerString('employer-zip');
  const contactFirstName = getAnswerString('employer-contact-first-name');
  const contactLastName = getAnswerString('employer-contact-last-name');
  const contactPhone = getAnswerString('employer-contact-phone');

  const hasAnyValue = [
    workersCompInsurance,
    workersCompMemberId,
    employerName,
    addressLine1,
    city,
    state,
    zip,
    contactFirstName,
    contactLastName,
    contactPhone,
    getAnswerString('employer-address-2'),
    getAnswerString('employer-contact-email'),
    getAnswerString('employer-contact-fax'),
    getAnswerString('employer-contact-title'),
  ].some((value) => value && value.length);

  if (!hasAnyValue) {
    return undefined;
  }

  return {
    workersCompInsurance,
    workersCompMemberId,
    employerName,
    addressLine1,
    addressLine2: getAnswerString('employer-address-2'),
    city,
    state,
    zip,
    contactFirstName,
    contactLastName,
    contactPhone,
    contactEmail: getAnswerString('employer-contact-email'),
    contactFax: getAnswerString('employer-contact-fax'),
    contactTitle: getAnswerString('employer-contact-title'),
  };
};

const getAttorneyInformation = (items: QuestionnaireResponseItem[]): AttorneyInformation | undefined => {
  const getAnswerString = (linkId: string): string | undefined =>
    items.find((item) => item.linkId === linkId)?.answer?.[0]?.valueString?.trim();

  const hasAttorney = getAnswerString('attorney-mva-has-attorney');

  if (hasAttorney === 'I do not have an attorney') {
    return undefined;
  }

  const firm = getAnswerString('attorney-mva-firm');
  const firstName = getAnswerString('attorney-mva-first-name');
  const lastName = getAnswerString('attorney-mva-last-name');
  const email = getAnswerString('attorney-mva-email');
  const mobile = getAnswerString('attorney-mva-mobile');
  const fax = getAnswerString('attorney-mva-fax');

  const hasAnyValue = [firm, firstName, lastName, email, mobile, fax].some((value) => value && value.length);

  if (!hasAnyValue) {
    return undefined;
  }

  return {
    firm,
    firstName,
    lastName,
    email,
    mobile,
    fax,
  };
};

const buildAttorneyRelatedPerson = (
  details: AttorneyInformation,
  patientId: string,
  id?: string,
  existingRelatedPerson?: RelatedPerson
): RelatedPerson => {
  const phone = safeFormatPhone(details.mobile);
  const fax = safeFormatPhone(details.fax);

  const telecom = [
    createTelecom('phone', phone),
    createTelecom('fax', fax),
    createTelecom('email', details.email),
  ].filter(Boolean) as ContactPoint[];

  const givenNames = details.firstName ? [details.firstName] : [];
  const familyName = details.lastName;

  const firmExtension = details.firm
    ? {
        url: ATTORNEY_FIRM_EXTENSION_URL,
        valueString: details.firm,
      }
    : undefined;

  // Preserve existing extensions, but update or add the firm extension
  const existingExtensions =
    existingRelatedPerson?.extension?.filter((ext) => ext.url !== ATTORNEY_FIRM_EXTENSION_URL) || [];
  const extensions = firmExtension
    ? [...existingExtensions, firmExtension]
    : existingExtensions.length
    ? existingExtensions
    : undefined;

  return {
    resourceType: 'RelatedPerson',
    id,
    patient: {
      reference: `Patient/${patientId}`,
    },
    name:
      givenNames.length || familyName
        ? [
            {
              given: givenNames.length ? givenNames : undefined,
              family: familyName,
            },
          ]
        : undefined,
    telecom: telecom.length ? telecom : undefined,
    relationship: [
      {
        coding: [
          {
            system: 'http://terminology.hl7.org/CodeSystem/v2-0131',
            code: 'OTHER',
            display: 'MVA Attorney',
          },
        ],
      },
    ],
    extension: extensions,
  };
};

interface CreateCoverageResourceInput {
  patientId: string;
  order: number;
  insurance: {
    org: Organization;
    policyHolder: PolicyHolder;
    additionalInformation?: string;
    typeCode?: NetworkType;
  };
}
const createCoverageResource = (input: CreateCoverageResourceInput): Coverage => {
  const { patientId, insurance } = input;
  const { org, policyHolder, additionalInformation, typeCode } = insurance;
  const memberId = policyHolder.memberId;

  // A custom insurance organization carries no RCM payer identifier; its business id ("OTR-...")
  // takes its place as the coverage class value, matching how billing's own Coverage builder
  // resolves the same organization (see resolvedPayerId in packages/zambdas/src/billing/shared.ts).
  const customOrgBusinessId = getCustomInsuranceOrgBusinessId(org);
  const payerId = getPayerId(org) ?? customOrgBusinessId;
  if (!payerId) {
    throw new Error('payerId unexpectedly missing from insuranceOrg');
  }

  // A custom insurance organization is a billing-app-owned resource: it's referenced by token, never
  // directly, the same way an NIO reference works (see getNioReferenceUrl).
  const payorReference = customOrgBusinessId
    ? getCustomInsuranceOrgReferenceUrl(org.id ?? '')
    : isValidUUID(org.id ?? '')
    ? `Organization/${org.id}`
    : getPayerUrl(payerId);
  // The member id's assigner mirrors the payor: readers (paperwork prefill, the insurance PDF) find the
  // member id by matching the two, and a custom org has no clinical Organization to reference directly.
  const memberIdentifier = createCoverageMemberIdentifier(memberId, org);
  memberIdentifier.assigner = { ...memberIdentifier.assigner, reference: payorReference };

  const policyHolderId = 'coverageSubscriber';
  const relationshipCode = SUBSCRIBER_RELATIONSHIP_CODE_MAP[policyHolder.relationship] || 'other';
  // Shared builder keeps the subscriber RelatedPerson aligned with the billing app; the clinical EHR
  // contains it on the Coverage rather than persisting it standalone.
  const containedPolicyHolder = buildCoverageSubscriberRelatedPerson(
    patientId,
    { ...policyHolder, address: policyHolder.address },
    policyHolder.relationship
  );
  containedPolicyHolder.id = policyHolderId;

  let contained: Coverage['contained'];
  let subscriberReference = `#${policyHolderId}`;
  if (relationshipCode === 'self') {
    subscriberReference = `Patient/${patientId}`;
  } else {
    contained = [containedPolicyHolder];
  }

  const coverage: Coverage = {
    contained,
    id: `urn:uuid:${randomUUID()}`,
    identifier: [memberIdentifier],
    resourceType: 'Coverage',
    status: 'active',
    subscriber: {
      reference: subscriberReference,
    },
    beneficiary: {
      type: 'Patient',
      reference: `Patient/${patientId}`,
    },
    type: typeCode !== undefined ? { coding: [{ system: CANDID_PLAN_TYPE_SYSTEM, code: typeCode }] } : undefined,
    payor: [{ reference: payorReference }],
    subscriberId: policyHolder.memberId,
    relationship: getSubscriberRelationshipCodeableConcept(policyHolder.relationship, policyHolder.otherRelationship),
    class: [
      {
        type: {
          coding: [
            {
              system: 'http://terminology.hl7.org/CodeSystem/coverage-class',
              code: 'plan',
            },
          ],
        },
        value: payerId,
        name: `${org.name ?? ''}`,
      },
    ],
  };
  const coverageTypeCoding = VALUE_SETS.insuranceTypeOptions.find((planType) => planType.candidCode === typeCode)
    ?.coverageCoding;
  if (coverageTypeCoding) coverage.type?.coding?.push(coverageTypeCoding);

  if (additionalInformation) {
    coverage.extension = [
      {
        url: COVERAGE_ADDITIONAL_INFORMATION_URL,
        valueString: additionalInformation,
      },
    ];
  }

  return coverage;
};

export function createErxContactOperation(
  relatedPerson: RelatedPerson,
  patientResource: Patient
): Operation | undefined {
  const verifiedPhoneNumber = getPhoneNumberForIndividual(relatedPerson);

  if (!verifiedPhoneNumber) {
    console.log('no verified phone number found for eRx contact; skipping eRx contact update');
    return undefined;
  }
  const lastFourDigits = verifiedPhoneNumber.slice(-4);
  console.log(`patient verified phone number ending with ${lastFourDigits}`);

  console.log('reviewing patient erx contact telecom phone number');
  // find existing erx contact info and it's index so that the contact array can be updated
  const erxContactIdx = patientResource?.contact?.findIndex((contact) =>
    Boolean(
      contact.telecom?.find((telecom) =>
        Boolean(telecom?.extension?.find((telExt) => telExt.url === FHIR_EXTENSION.ContactPoint.erxTelecom.url))
      )
    )
  );

  const hasExistingErxContact = erxContactIdx !== undefined && erxContactIdx >= 0;
  let updateErxContact = false;
  const erxContact = hasExistingErxContact ? patientResource?.contact?.[erxContactIdx] : undefined;
  const erxTelecom =
    erxContact &&
    erxContact.telecom?.find((telecom) =>
      Boolean(telecom?.extension?.find((telExt) => telExt.url === FHIR_EXTENSION.ContactPoint.erxTelecom.url))
    );

  if (hasExistingErxContact) {
    if (!(erxTelecom && erxTelecom.system === 'phone' && erxTelecom.value === verifiedPhoneNumber)) {
      updateErxContact = true;
    }
  } else {
    updateErxContact = true;
  }

  if (updateErxContact) {
    const erxContactTelecom: ContactPoint = {
      value: verifiedPhoneNumber,
      system: 'phone',
      extension: [{ url: FHIR_EXTENSION.ContactPoint.erxTelecom.url, valueString: 'erx' }],
    };
    if (hasExistingErxContact) {
      console.log('building patient patch operations: update patient erx contact telecom');
      return {
        op: 'replace',
        path: `/contact/${erxContactIdx}`,
        value: {
          telecom: [erxContactTelecom],
        },
      };
    } else {
      console.log('building patient patch operations: add patient erx contact telecom');
      if (patientResource.contact === undefined) {
        return {
          op: 'add',
          path: `/contact`,
          value: [
            {
              telecom: [erxContactTelecom],
            },
          ],
        };
      } else {
        return {
          op: 'add',
          path: `/contact/-`,
          value: {
            telecom: [erxContactTelecom],
          },
        };
      }
    }
  }

  return undefined;
}

export interface GetAccountOperationsInput {
  patient: Patient;
  questionnaireResponseItem: QuestionnaireResponse['item'];
  organizationResources: Organization[];
  existingCoverages: OrderedCoveragesWithSubscribers;
  existingGuarantorResource?: RelatedPerson | Patient;
  existingAccount?: Account;
  preserveOmittedCoverages?: boolean;
  existingEmergencyContact?: RelatedPerson;
  existingWorkersCompAccount?: Account;
  existingOccupationalMedicineAccount?: Account;
  existingEmployerOrganization?: Organization;
  existingAttorneyRelatedPerson?: RelatedPerson;
}

export interface GetAccountOperationsOutput {
  coveragePosts: BatchInputPostRequest<Coverage>[];
  patch: BatchInputPatchRequest<Coverage | RelatedPerson | Account>[];
  put: BatchInputPutRequest<Account | Coverage | RelatedPerson | Organization>[];
  accountPost?: Account;
  emergencyContactPost?: BatchInputPostRequest<RelatedPerson>;
  employerOrganizationPost?: BatchInputPostRequest<Organization>;
  employerOrganizationPut?: BatchInputPutRequest<Organization>;
  workersCompAccountPost?: Account;
  workersCompAccountPut?: BatchInputPutRequest<Account>;
  occupationalMedicineAccountPost?: Account;
  occupationalMedicineAccountPut?: BatchInputPutRequest<Account>;
  occupationalMedicineAccountDelete?: BatchInputDeleteRequest;
  attorneyRelatedPersonPost?: BatchInputPostRequest<RelatedPerson>;
  attorneyRelatedPersonPut?: BatchInputPutRequest<RelatedPerson>;
}

// this function is exported for testing purposes
export const getAccountOperations = (input: GetAccountOperationsInput): GetAccountOperationsOutput => {
  const {
    patient,
    existingCoverages,
    questionnaireResponseItem,
    existingGuarantorResource,
    organizationResources,
    existingAccount,
    preserveOmittedCoverages,
    existingEmergencyContact,
    existingWorkersCompAccount,
    existingOccupationalMedicineAccount,
    existingEmployerOrganization,
    existingAttorneyRelatedPerson,
  } = input;

  if (!patient.id) {
    throw new Error('Patient resource must have an id');
  }

  const flattenedItems = flattenItems(questionnaireResponseItem ?? []);

  const guarantorData = extractAccountGuarantor(flattenedItems, patient);

  const emergencyContactData = extractEmergencyContact(flattenedItems);
  const emergencyContactAddress =
    emergencyContactData !== undefined ? buildEmergencyContactAddress(emergencyContactData, patient) : undefined;

  const employerInformation = getEmployerInformation(flattenedItems);
  const shouldClearEmployerInformation =
    employerInformation === undefined && isEmployerInformationExplicitlyCleared(flattenedItems);
  const occupationalMedicineEmployerInformation = getOccupationalMedicineEmployerInformation(flattenedItems);
  let occupationalMedicineEmployerReference;
  let shouldClearOccupationalMedicineEmployer = false;
  if (occupationalMedicineEmployerInformation) {
    occupationalMedicineEmployerReference =
      occupationalMedicineEmployerInformation.occupationalMedicineEmployerReference;
    // Use the explicit cleared flag to determine if we should delete
    shouldClearOccupationalMedicineEmployer = occupationalMedicineEmployerInformation.explicitlyCleared;
  }
  const attorneyInformation = getAttorneyInformation(flattenedItems);
  /*console.log(
    'insurance plan resources',
    JSON.stringify(insurancePlanResources, null, 2),
    JSON.stringify(organizationResources, null, 2),
    JSON.stringify(flattenedItems, null, 2)
  );*/

  const { orderedCoverages: questionnaireCoverages } = getCoverageResources({
    questionnaireResponse: {
      item: flattenedItems,
    } as QuestionnaireResponse,
    patient,
    organizationResources,
  });

  console.log('insurance plan ordered coverages', JSON.stringify(questionnaireCoverages, null, 2));

  const patch: BatchInputPatchRequest<Coverage | RelatedPerson | Account>[] = [];
  const coveragePosts: BatchInputPostRequest<Coverage>[] = [];
  const puts: BatchInputPutRequest<Account | Coverage | RelatedPerson>[] = [];
  let accountPost: Account | undefined;
  let emergencyContactPost: BatchInputPostRequest<RelatedPerson> | undefined;
  let employerOrganizationPost: BatchInputPostRequest<Organization> | undefined;
  let employerOrganizationPut: BatchInputPutRequest<Organization> | undefined;
  let workersCompAccountPost: Account | undefined;
  let workersCompAccountPut: BatchInputPutRequest<Account> | undefined;
  let occupationalMedicineAccountPost: Account | undefined;
  let occupationalMedicineAccountPut: BatchInputPutRequest<Account> | undefined;
  let occupationalMedicineAccountDelete: BatchInputDeleteRequest | undefined;
  let attorneyRelatedPersonPost: BatchInputPostRequest<RelatedPerson> | undefined;
  let attorneyRelatedPersonPut: BatchInputPutRequest<RelatedPerson> | undefined;

  console.log(
    'getting account operations for patient, guarantorData, emergencyContactData, coverages, account, employerInformation, occupationalMedicineEmployerInformation',
    JSON.stringify(patient, null, 2),
    JSON.stringify(guarantorData, null, 2),
    JSON.stringify(emergencyContactData, null, 2),
    JSON.stringify(existingCoverages, null, 2),
    JSON.stringify(existingAccount, null, 2),
    JSON.stringify(employerInformation, null, 2),
    JSON.stringify(shouldClearEmployerInformation, null, 2),
    JSON.stringify(occupationalMedicineEmployerInformation, null, 2)
  );

  // note: We're not assuming existing Coverages, if there are any, come from the Account resource; they could be free-floating.
  // If the existingAccount does reference Coverages, those Coverage resources will be fetched up using the references on
  // the existingAccount and passed in here separately via the existingCoverages parameter.

  const { suggestedNewCoverageObject, deactivatedCoverages, coverageUpdates, relatedPersonUpdates } =
    resolveCoverageUpdates({
      patient,
      existingCoverages,
      newCoverages: questionnaireCoverages,
      preserveOmittedCoverages,
    });
  deactivatedCoverages.forEach((cov) => {
    patch.push({
      method: 'PATCH',
      url: `Coverage/${cov.id}`,
      operations: [
        {
          op: 'replace',
          path: '/status',
          value: 'cancelled',
        },
      ],
    });
  });
  Object.entries(coverageUpdates).forEach(([coverageId, operations]) => {
    if (operations.length) {
      patch.push({
        method: 'PATCH',
        url: `Coverage/${coverageId}`,
        operations,
      });
    }
  });
  Object.entries(relatedPersonUpdates).forEach(([relatedPersonId, operations]) => {
    if (operations.length) {
      patch.push({
        method: 'PATCH',
        url: `RelatedPerson/${relatedPersonId}`,
        operations,
      });
    }
  });

  // create Coverage BatchInputPostRequests for either of the Coverages found on Ordered coverage that are also referenced suggestedNewCoverageObject
  // and add them to the coveragePosts array

  Object.entries(questionnaireCoverages).forEach(([_key, coverage]) => {
    if (coverage && suggestedNewCoverageObject?.some((cov) => cov.coverage?.reference === coverage.id)) {
      coveragePosts.push({
        method: 'POST',
        fullUrl: coverage.id,
        url: 'Coverage',
        resource: { ...coverage, id: undefined },
      });
    }
  });

  if (existingAccount === undefined) {
    const { guarantors, contained } = resolveGuarantor({
      patientId: patient.id!,
      guarantorFromQuestionnaire: guarantorData,
    });
    const newAccount = createAccount({
      patientId: patient.id!,
      guarantor: guarantors,
      coverage: suggestedNewCoverageObject,
      contained,
    });
    accountPost = newAccount;
  } else {
    const { guarantors, contained, guarantorPatch } = resolveGuarantor({
      patientId: patient.id!,
      guarantorFromQuestionnaire: guarantorData,
      existingGuarantorResource: existingGuarantorResource ?? patient,
      existingGuarantorReferences: existingAccount.guarantor ?? [],
      existingContained: existingAccount.contained ?? [],
    });
    if (guarantorPatch) {
      patch.push({
        method: 'PATCH',
        url: `RelatedPerson/${guarantorPatch.relatedPersonId}`,
        operations: guarantorPatch.operations,
      });
    }

    const updatedAccount: Account = {
      ...existingAccount,
      guarantor: guarantors,
      contained,
      coverage: suggestedNewCoverageObject,
    };

    puts.push({
      method: 'PUT',
      url: `Account/${existingAccount.id}`,
      resource: updatedAccount,
      // Optimistic lock: this PUT replaces the entire Account (including the
      // coverage array). Harvest may run as several concurrent page-level Tasks,
      // each reading the Account, recomputing coverage from its own (possibly
      // stale) snapshot, and writing the whole resource back. Without a version
      // guard the last writer wins and can clobber Account.coverage to an empty
      // or partial list while another round was mid-flight, which surfaces as a
      // blank insurance carrier on read. The If-Match makes the transaction fail
      // with 412 on a concurrent change so updatePatientAccountFromQuestionnaire
      // can re-read the latest Account and retry against the current coverages.
      ifMatch: makeOptimisticLockIfMatchHeader(existingAccount),
    });
  }

  // Emergency Contact
  if (existingEmergencyContact && emergencyContactData) {
    const emergencyContactResourceToPut: RelatedPerson = {
      ...existingEmergencyContact,
    };
    const givenNames = [emergencyContactData?.firstName];
    if (emergencyContactData?.middleName) {
      givenNames.push(emergencyContactData.middleName);
    }
    emergencyContactResourceToPut.name = [
      {
        given: givenNames,
        family: emergencyContactData?.lastName,
      },
    ];
    emergencyContactResourceToPut.telecom = [
      {
        value: formatPhoneNumber(emergencyContactData?.number),
        system: 'phone',
      },
    ];
    emergencyContactResourceToPut.relationship = [
      {
        coding: [
          {
            system: 'http://terminology.hl7.org/CodeSystem/v2-0131',
            code: 'EP',
            display: emergencyContactData.relationship,
          },
        ],
      },
    ];
    if (emergencyContactAddress) {
      emergencyContactResourceToPut.address = [emergencyContactAddress];
    } else {
      delete emergencyContactResourceToPut.address;
    }
    puts.push({
      method: 'PUT',
      url: `RelatedPerson/${existingEmergencyContact.id}`,
      resource: emergencyContactResourceToPut,
    });
  } else if (emergencyContactData) {
    const emergencyContactResourceToCreate: RelatedPerson = {
      resourceType: 'RelatedPerson',
      patient: {
        reference: `Patient/${patient.id}`,
      },
      relationship: [
        {
          coding: [
            {
              system: 'http://terminology.hl7.org/CodeSystem/v2-0131',
              code: 'EP',
              display: emergencyContactData.relationship,
            },
          ],
        },
      ],
    };
    const givenNames = [emergencyContactData?.firstName];
    if (emergencyContactData?.middleName) {
      givenNames.push(emergencyContactData.middleName);
    }
    emergencyContactResourceToCreate.name = [
      {
        given: givenNames,
        family: emergencyContactData?.lastName,
      },
    ];
    emergencyContactResourceToCreate.telecom = [
      {
        value: formatPhoneNumber(emergencyContactData?.number),
        system: 'phone',
      },
    ];
    if (emergencyContactAddress) {
      emergencyContactResourceToCreate.address = [emergencyContactAddress];
    }
    emergencyContactPost = {
      method: 'POST',
      url: 'RelatedPerson',
      resource: emergencyContactResourceToCreate,
    };
  }

  if (employerInformation || shouldClearEmployerInformation) {
    const effectiveEmployerInformation = employerInformation ?? {};
    let employerOrganizationReference: string | undefined = existingEmployerOrganization?.id
      ? `Organization/${existingEmployerOrganization.id}`
      : existingWorkersCompAccount?.owner?.reference;

    if (existingEmployerOrganization?.id) {
      employerOrganizationPut = {
        method: 'PUT',
        url: `Organization/${existingEmployerOrganization.id}`,
        resource: buildEmployerOrganization(effectiveEmployerInformation, existingEmployerOrganization.id),
      };
    } else if (employerInformation) {
      employerOrganizationReference = `urn:uuid:${randomUUID()}`;
      employerOrganizationPost = {
        method: 'POST',
        url: 'Organization',
        fullUrl: employerOrganizationReference,
        resource: buildEmployerOrganization(effectiveEmployerInformation),
      };
    }

    let workersCompCoverageReference: string | undefined = undefined;

    if (employerInformation) {
      let workersCompCoverage: Coverage | undefined = undefined;
      const workersCompInsurance = employerInformation.workersCompInsurance;
      const workersCompMemberId = employerInformation.workersCompMemberId;
      const workersCompInsuranceOrg = findOrgMatchingReference(workersCompInsurance, organizationResources);
      const payerId = getPayerId(workersCompInsuranceOrg);
      if (existingCoverages.workersComp) {
        workersCompCoverage = existingCoverages.workersComp;
        const updatedWorkersCompCoverage = { ...workersCompCoverage };
        workersCompCoverageReference = `Coverage/${workersCompCoverage.id}`;
        if (workersCompMemberId && workersCompInsuranceOrg) {
          updatedWorkersCompCoverage.identifier = [
            createCoverageMemberIdentifier(workersCompMemberId, workersCompInsuranceOrg),
          ];
          updatedWorkersCompCoverage.subscriberId = workersCompMemberId;
        }
        if (workersCompInsuranceOrg && payerId) {
          updatedWorkersCompCoverage.payor = [
            {
              reference: isValidUUID(workersCompInsuranceOrg.id ?? '')
                ? `Organization/${workersCompInsuranceOrg.id}`
                : getPayerUrl(payerId),
            },
          ];
          updatedWorkersCompCoverage.class = [
            {
              type: {
                coding: [
                  {
                    system: 'http://terminology.hl7.org/CodeSystem/coverage-class',
                    code: 'plan',
                  },
                ],
              },
              value: payerId,
              name: `${workersCompInsuranceOrg.name ?? ''}`,
            },
          ];
        }
        if (workersCompCoverage !== updatedWorkersCompCoverage) {
          puts.push({
            method: 'PUT',
            url: `Coverage/${workersCompCoverage.id}`,
            resource: updatedWorkersCompCoverage,
          });
        }
      } else if (workersCompInsuranceOrg && payerId) {
        workersCompCoverageReference = `urn:uuid:${randomUUID()}`;
        workersCompCoverage = {
          id: workersCompCoverageReference,
          identifier: workersCompMemberId
            ? [createCoverageMemberIdentifier(workersCompMemberId, workersCompInsuranceOrg)]
            : undefined,
          resourceType: 'Coverage',
          status: 'active',
          beneficiary: {
            type: 'Patient',
            reference: `Patient/${patient.id}`,
          },
          type: { coding: [{ system: CANDID_PLAN_TYPE_SYSTEM, code: 'WC' }] },
          payor: [
            {
              reference: isValidUUID(workersCompInsuranceOrg.id ?? '')
                ? `Organization/${workersCompInsuranceOrg.id}`
                : getPayerUrl(workersCompInsuranceOrg.id!),
            },
          ],
          relationship: {
            coding: [
              {
                system: 'http://terminology.hl7.org/CodeSystem/subscriber-relationship',
                code: 'other',
                display: 'Other',
              },
            ],
          },
          // todo labs subscriber is needed for submit lab but we might need to change later
          subscriber: {
            reference: `Patient/${patient.id}`,
          },
          subscriberId: workersCompMemberId,
          class: [
            {
              type: {
                coding: [
                  {
                    system: 'http://terminology.hl7.org/CodeSystem/coverage-class',
                    code: 'plan',
                  },
                ],
              },
              value: payerId,
              name: `${workersCompInsuranceOrg?.name ?? ''}`,
            },
          ],
        };
        coveragePosts.push({
          method: 'POST',
          fullUrl: workersCompCoverage.id,
          url: 'Coverage',
          resource: { ...workersCompCoverage },
        });
      }
    }

    if (existingWorkersCompAccount?.id && employerOrganizationReference) {
      const workersCompAccountResource = buildEmployerAccountResource({
        patientId: patient.id!,
        existingAccount: existingWorkersCompAccount,
        organizationReference: employerOrganizationReference,
        accountTypeCoding: WORKERS_COMP_ACCOUNT_TYPE,
        coverageReference: workersCompCoverageReference,
        employerInformation: effectiveEmployerInformation,
      });

      workersCompAccountPut = {
        method: 'PUT',
        url: `Account/${existingWorkersCompAccount.id}`,
        resource: {
          ...workersCompAccountResource,
          id: existingWorkersCompAccount.id,
        },
      };
    } else if (employerInformation && employerOrganizationReference) {
      workersCompAccountPost = buildEmployerAccountResource({
        patientId: patient.id!,
        organizationReference: employerOrganizationReference,
        accountTypeCoding: WORKERS_COMP_ACCOUNT_TYPE,
        coverageReference: workersCompCoverageReference,
        employerInformation: effectiveEmployerInformation,
      });
    }
  }

  if (shouldClearOccupationalMedicineEmployer && existingOccupationalMedicineAccount?.id) {
    // Field was explicitly cleared - delete the existing account
    occupationalMedicineAccountDelete = {
      method: 'DELETE',
      url: `Account/${existingOccupationalMedicineAccount.id}`,
    };
  } else if (occupationalMedicineEmployerReference?.reference) {
    const occupationalMedicineAccountResource = buildEmployerAccountResource({
      patientId: patient.id!,
      existingAccount: existingOccupationalMedicineAccount,
      organizationReference: occupationalMedicineEmployerReference.reference,
      organizationDisplay: occupationalMedicineEmployerReference.display,
      accountTypeCoding: OCCUPATIONAL_MEDICINE_ACCOUNT_TYPE,
      employerInformation,
    });

    if (existingOccupationalMedicineAccount?.id) {
      occupationalMedicineAccountPut = {
        method: 'PUT',
        url: `Account/${existingOccupationalMedicineAccount.id}`,
        resource: {
          ...occupationalMedicineAccountResource,
          id: existingOccupationalMedicineAccount.id,
        },
      };
    } else {
      occupationalMedicineAccountPost = occupationalMedicineAccountResource;
    }
  }

  if (attorneyInformation) {
    if (existingAttorneyRelatedPerson?.id) {
      attorneyRelatedPersonPut = {
        method: 'PUT',
        url: `RelatedPerson/${existingAttorneyRelatedPerson.id}`,
        resource: buildAttorneyRelatedPerson(
          attorneyInformation,
          patient.id!,
          existingAttorneyRelatedPerson.id,
          existingAttorneyRelatedPerson
        ),
      };
    } else {
      attorneyRelatedPersonPost = {
        method: 'POST',
        url: 'RelatedPerson',
        resource: buildAttorneyRelatedPerson(attorneyInformation, patient.id!),
      };
    }
  }

  return {
    coveragePosts,
    accountPost,
    patch,
    put: puts,
    emergencyContactPost,
    employerOrganizationPost,
    employerOrganizationPut,
    workersCompAccountPost,
    workersCompAccountPut,
    occupationalMedicineAccountPost,
    occupationalMedicineAccountPut,
    occupationalMedicineAccountDelete,
    attorneyRelatedPersonPost,
    attorneyRelatedPersonPut,
  };
};

interface CreateAccountInput {
  patientId: string;
  coverage: Account['coverage'];
  guarantor: AccountGuarantor[];
  contained: Account['contained'];
}
// this function is exported for testing purposes
export const createAccount = (input: CreateAccountInput): Account => {
  const { patientId, guarantor, coverage, contained } = input;

  const account: Account = {
    contained,
    resourceType: 'Account',
    type: { ...PATIENT_BILLING_ACCOUNT_TYPE },
    status: 'active',
    subject: [{ reference: `Patient/${patientId}` }],
    coverage,
    guarantor,
    description: 'Patient account',
  };
  return account;
};

interface CompareCoverageInput {
  patient: Patient;
  newCoverages: OrderedCoverages;
  existingCoverages: OrderedCoveragesWithSubscribers;
  preserveOmittedCoverages?: boolean;
}
interface CompareCoverageResult {
  suggestedNewCoverageObject: Account['coverage'];
  deactivatedCoverages: Coverage[];
  coverageUpdates: Record<string, Operation[]>; // key is coverage id
  relatedPersonUpdates: Record<string, Operation[]>; // key is related person id
}

// this function is exported for testing purposes
export const resolveCoverageUpdates = (input: CompareCoverageInput): CompareCoverageResult => {
  const { patient, existingCoverages, newCoverages, preserveOmittedCoverages } = input;
  const suggestedNewCoverageObject: Account['coverage'] = [];
  const deactivatedCoverages: Coverage[] = [];
  const coverageUpdates: Record<string, Operation[]> = {};
  const relatedPersonUpdates: Record<string, Operation[]> = {};

  const existingPrimaryCoverage = existingCoverages.primary;
  const existingSecondaryCoverage = existingCoverages.secondary;
  const existingPrimarySubscriber = existingCoverages.primarySubscriber;
  const existingSecondarySubscriber = existingCoverages.secondarySubscriber;

  // here we're assuming a resource is persisted if it has an id that is a valid uuid
  const existingPrimarySubscriberIsPersisted = isValidUUID(existingPrimarySubscriber?.id ?? '');
  const existingSecondarySubscriberIsPersisted = isValidUUID(existingSecondarySubscriber?.id ?? '');

  const addCoverageUpdates = (key: string, updates: Operation[]): void => {
    const existing = coverageUpdates[key] ?? [];
    coverageUpdates[key] = [...existing, ...updates];
  };

  const addRelatedPersonUpdates = (key: string, updates: Operation[]): void => {
    const existing = relatedPersonUpdates[key] ?? [];
    relatedPersonUpdates[key] = [...existing, ...updates];
  };

  // A matching standalone subscriber is patched in place and the rest of its Coverage is left alone (patching it from
  // the form would repoint the subscriber to a contained one), but Coverage.relationship, which also holds the "Other"
  // relationship text, still has to follow the form.
  const addCoverageRelationshipUpdate = (source: Coverage, target: Coverage | undefined): void => {
    if (!target?.id || !source.relationship || _.isEqual(source.relationship, target.relationship)) return;
    addCoverageUpdates(target.id, [
      { op: target.relationship ? 'replace' : 'add', path: '/relationship', value: source.relationship },
    ]);
  };

  const primaryCoverageFromPaperwork = newCoverages.primary;
  let secondaryCoverageFromPaperwork = newCoverages.secondary;

  let primarySubscriberFromPaperwork: RelatedPerson | Patient | undefined = undefined;
  let secondarySubscriberFromPaperwork: RelatedPerson | Patient | undefined = undefined;

  if (primaryCoverageFromPaperwork) {
    if (primaryCoverageFromPaperwork.subscriber?.reference?.startsWith('#')) {
      primarySubscriberFromPaperwork = primaryCoverageFromPaperwork.contained?.[0] as RelatedPerson;
    } else {
      const [resourceType, resourceId] = primaryCoverageFromPaperwork.subscriber?.reference?.split('/') ?? [];
      if (`${resourceType}/${resourceId}` === `Patient/${patient.id}`) {
        primarySubscriberFromPaperwork = patient;
      }
    }
  }
  if (secondaryCoverageFromPaperwork) {
    if (secondaryCoverageFromPaperwork.subscriber?.reference?.startsWith('#')) {
      secondarySubscriberFromPaperwork = secondaryCoverageFromPaperwork.contained?.[0] as RelatedPerson;
    } else {
      const [resourceType, resourceId] = secondaryCoverageFromPaperwork.subscriber?.reference?.split('/') ?? [];
      if (`${resourceType}/${resourceId}` === `Patient/${patient.id}`) {
        secondarySubscriberFromPaperwork = patient;
      }
    }
  }

  if (primaryCoverageFromPaperwork && coveragesAreSame(primaryCoverageFromPaperwork, secondaryCoverageFromPaperwork)) {
    secondaryCoverageFromPaperwork = undefined;
  }

  if (primaryCoverageFromPaperwork && primarySubscriberFromPaperwork) {
    if (
      coveragesAreSame(primaryCoverageFromPaperwork, existingPrimaryCoverage) &&
      relatedPersonsAreSame(primarySubscriberFromPaperwork, existingPrimarySubscriber)
    ) {
      suggestedNewCoverageObject.push({
        coverage: { reference: `Coverage/${existingPrimaryCoverage?.id}` },
        priority: 1,
      });

      if (
        existingPrimarySubscriber?.id &&
        existingPrimarySubscriberIsPersisted &&
        existingPrimarySubscriber.resourceType === 'RelatedPerson'
      ) {
        const ops = patchOpsForRelatedPerson({
          source: primarySubscriberFromPaperwork as RelatedPerson,
          target: existingPrimarySubscriber,
        });
        addRelatedPersonUpdates(existingPrimarySubscriber.id, ops);
        addCoverageRelationshipUpdate(primaryCoverageFromPaperwork, existingPrimaryCoverage);
      } else if (existingPrimaryCoverage?.id) {
        const ops = patchOpsForCoverage({
          source: primaryCoverageFromPaperwork,
          target: existingPrimaryCoverage,
        });
        addCoverageUpdates(existingPrimaryCoverage.id, ops);
      }
    } else if (
      coveragesAreSame(primaryCoverageFromPaperwork, existingSecondaryCoverage) &&
      relatedPersonsAreSame(primarySubscriberFromPaperwork, existingSecondarySubscriber)
    ) {
      suggestedNewCoverageObject.push({
        coverage: { reference: `Coverage/${existingSecondaryCoverage?.id}` },
        priority: 1,
      });
      if (
        existingSecondarySubscriber?.id &&
        existingSecondarySubscriberIsPersisted &&
        existingSecondarySubscriber.resourceType === 'RelatedPerson'
      ) {
        const ops = patchOpsForRelatedPerson({
          source: primarySubscriberFromPaperwork as RelatedPerson,
          target: existingSecondarySubscriber,
        });
        addRelatedPersonUpdates(existingSecondarySubscriber.id, ops);
        addCoverageRelationshipUpdate(primaryCoverageFromPaperwork, existingSecondaryCoverage);
      } else if (existingSecondaryCoverage?.id) {
        const ops = patchOpsForCoverage({
          source: primaryCoverageFromPaperwork,
          target: existingSecondaryCoverage,
        });
        addCoverageUpdates(existingSecondaryCoverage.id, ops);
      }
    } else if (coveragesAreSame(primaryCoverageFromPaperwork, existingPrimaryCoverage) && existingPrimaryCoverage?.id) {
      const ops = patchOpsForCoverage({
        source: primaryCoverageFromPaperwork,
        target: existingPrimaryCoverage,
      });
      addCoverageUpdates(existingPrimaryCoverage.id, ops);
      suggestedNewCoverageObject.push({
        coverage: { reference: `Coverage/${existingPrimaryCoverage?.id}` },
        priority: 1,
      });
    } else if (
      coveragesAreSame(primaryCoverageFromPaperwork, existingSecondaryCoverage) &&
      existingSecondaryCoverage?.id
    ) {
      const ops = patchOpsForCoverage({
        source: primaryCoverageFromPaperwork,
        target: existingSecondaryCoverage,
      });
      addCoverageUpdates(existingSecondaryCoverage.id, ops);
      suggestedNewCoverageObject.push({
        coverage: { reference: `Coverage/${existingSecondaryCoverage?.id}` },
        priority: 1,
      });
    } else {
      suggestedNewCoverageObject.push({
        coverage: { reference: primaryCoverageFromPaperwork.id },
        priority: 1,
      });
    }
  }

  if (secondaryCoverageFromPaperwork && secondarySubscriberFromPaperwork) {
    if (
      coveragesAreSame(secondaryCoverageFromPaperwork, existingSecondaryCoverage) &&
      relatedPersonsAreSame(secondarySubscriberFromPaperwork, existingSecondarySubscriber)
    ) {
      suggestedNewCoverageObject.push({
        coverage: { reference: `Coverage/${existingSecondaryCoverage?.id}` },
        priority: 2,
      });
      if (
        existingSecondarySubscriber?.id &&
        existingSecondarySubscriberIsPersisted &&
        existingSecondarySubscriber.resourceType === 'RelatedPerson'
      ) {
        const ops = patchOpsForRelatedPerson({
          source: secondarySubscriberFromPaperwork as RelatedPerson,
          target: existingSecondarySubscriber,
        });
        addRelatedPersonUpdates(existingSecondarySubscriber.id, ops);
        addCoverageRelationshipUpdate(secondaryCoverageFromPaperwork, existingSecondaryCoverage);
      } else if (existingSecondaryCoverage?.id) {
        const ops = patchOpsForCoverage({
          source: secondaryCoverageFromPaperwork,
          target: existingSecondaryCoverage,
        });
        addCoverageUpdates(existingSecondaryCoverage.id, ops);
      }
    } else if (
      coveragesAreSame(secondaryCoverageFromPaperwork, existingPrimaryCoverage) &&
      relatedPersonsAreSame(secondarySubscriberFromPaperwork, existingPrimarySubscriber)
    ) {
      suggestedNewCoverageObject.push({
        coverage: { reference: `Coverage/${existingPrimaryCoverage?.id}` },
        priority: 2,
      });
      if (
        existingPrimarySubscriber?.id &&
        existingPrimarySubscriberIsPersisted &&
        existingPrimarySubscriber.resourceType === 'RelatedPerson'
      ) {
        const ops = patchOpsForRelatedPerson({
          source: secondarySubscriberFromPaperwork as RelatedPerson,
          target: existingPrimarySubscriber,
        });
        addRelatedPersonUpdates(existingPrimarySubscriber.id, ops);
        addCoverageRelationshipUpdate(secondaryCoverageFromPaperwork, existingPrimaryCoverage);
      } else if (existingPrimaryCoverage?.id) {
        const ops = patchOpsForCoverage({
          source: secondaryCoverageFromPaperwork,
          target: existingPrimaryCoverage,
        });
        addCoverageUpdates(existingPrimaryCoverage.id, ops);
      }
    } else if (
      coveragesAreSame(secondaryCoverageFromPaperwork, existingSecondaryCoverage) &&
      existingSecondaryCoverage?.id
    ) {
      const ops = patchOpsForCoverage({
        source: secondaryCoverageFromPaperwork,
        target: existingSecondaryCoverage,
      });
      addCoverageUpdates(existingSecondaryCoverage.id, ops);
      suggestedNewCoverageObject.push({
        coverage: { reference: `Coverage/${existingSecondaryCoverage?.id}` },
        priority: 2,
      });
    } else if (
      coveragesAreSame(secondaryCoverageFromPaperwork, existingPrimaryCoverage) &&
      existingPrimaryCoverage?.id
    ) {
      const ops = patchOpsForCoverage({
        source: secondaryCoverageFromPaperwork,
        target: existingPrimaryCoverage,
      });
      addCoverageUpdates(existingPrimaryCoverage.id, ops);
      suggestedNewCoverageObject.push({
        coverage: { reference: `Coverage/${existingPrimaryCoverage?.id}` },
        priority: 2,
      });
    } else {
      suggestedNewCoverageObject.push({
        coverage: { reference: secondaryCoverageFromPaperwork.id },
        priority: 2,
      });
    }
  }

  // we should only split if it's an actual reference, and not a bare id like urn:uuid etc
  const getNewCoverageRefId = (coverageRef: Reference | undefined): string | undefined => {
    const ref = coverageRef?.reference;
    return ref?.startsWith('Coverage/') ? getIdFromReference(ref, 'Coverage') : ref;
  };

  const newPrimaryCoverage = suggestedNewCoverageObject.find((c) => c.priority === 1)?.coverage;
  const newPrimaryCoverageId = getNewCoverageRefId(newPrimaryCoverage);
  const newSecondaryCoverage = suggestedNewCoverageObject.find((c) => c.priority === 2)?.coverage;
  const newSecondaryCoverageId = getNewCoverageRefId(newSecondaryCoverage);

  if (
    existingCoverages.primary &&
    existingCoverages.primary.id !== newPrimaryCoverageId &&
    existingCoverages.primary.id !== newSecondaryCoverageId
  ) {
    if (!preserveOmittedCoverages || newPrimaryCoverageId !== undefined) {
      deactivatedCoverages.push(existingCoverages.primary);
    }
  }

  if (
    existingCoverages.secondary &&
    existingCoverages.secondary.id !== newSecondaryCoverageId &&
    existingCoverages.secondary.id !== newPrimaryCoverageId
  ) {
    if (!preserveOmittedCoverages || newSecondaryCoverageId !== undefined) {
      deactivatedCoverages.push(existingCoverages.secondary);
    }
  }

  // An omitted coverage is kept in its slot only if it didn't move to the other one (e.g. a sole primary coverage
  // changed to secondary by the insurance section save); otherwise it would end up in both slots.
  if (
    preserveOmittedCoverages &&
    existingCoverages.primary &&
    !newPrimaryCoverage &&
    existingCoverages.primary.id !== newSecondaryCoverageId
  ) {
    suggestedNewCoverageObject.push({
      coverage: { reference: `Coverage/${existingCoverages.primary.id}` },
      priority: 1,
    });
  }
  if (
    preserveOmittedCoverages &&
    existingCoverages.secondary &&
    !newSecondaryCoverage &&
    existingCoverages.secondary.id !== newPrimaryCoverageId
  ) {
    suggestedNewCoverageObject.push({
      coverage: { reference: `Coverage/${existingCoverages.secondary.id}` },
      priority: 2,
    });
  }
  suggestedNewCoverageObject.sort((a, b) => (a?.priority ?? Number.MAX_VALUE) - (b?.priority ?? Number.MAX_VALUE));

  /*
  console.log('existing primary coverage', JSON.stringify(existingCoverages.primary, null, 2));
  console.log('new primary coverage', JSON.stringify(newPrimaryCoverage, null, 2));
  console.log('existing secondary coverage', JSON.stringify(existingCoverages.secondary, null, 2));
  console.log('new secondary coverage', JSON.stringify(newSecondaryCoverage, null, 2));
  console.log('deactivated coverages', JSON.stringify(deactivatedCoverages, null, 2));
  console.log('coverage updates', JSON.stringify(coverageUpdates, null, 2));
  */

  return {
    suggestedNewCoverageObject,
    deactivatedCoverages,
    coverageUpdates,
    relatedPersonUpdates,
  };
};

interface ResolveGuarantorInput {
  patientId: string;
  guarantorFromQuestionnaire: ResponsiblePartyContact | undefined;
  existingGuarantorResource?: RelatedPerson | Patient;
  existingGuarantorReferences?: AccountGuarantor[];
  existingContained?: FhirResource[];
  timestamp?: string;
}
interface ResolveGuarantorOutput {
  guarantors: AccountGuarantor[];
  contained: FhirResource[] | undefined;
  // patch for the current guarantor when it's a standalone RelatedPerson that stays the guarantor
  guarantorPatch?: { relatedPersonId: string; operations: Operation[] };
}
// exporting for testing purposes
export const resolveGuarantor = (input: ResolveGuarantorInput): ResolveGuarantorOutput => {
  const {
    patientId,
    guarantorFromQuestionnaire,
    existingGuarantorResource,
    existingGuarantorReferences = [],
    existingContained,
    timestamp,
  } = input;
  console.log('guarantorFromQuestionnaire', JSON.stringify(guarantorFromQuestionnaire, null, 2));
  if (guarantorFromQuestionnaire === undefined) {
    return { guarantors: existingGuarantorReferences, contained: existingContained };
  } else if (guarantorFromQuestionnaire.relationship === 'Self') {
    const currentGuarantorIsPatient = existingGuarantorReferences.some((g) => {
      return g.party.reference === `Patient/${patientId}` && g.period?.end === undefined;
    });
    if (currentGuarantorIsPatient) {
      return { guarantors: existingGuarantorReferences, contained: existingContained };
    }
    console.log('guarantorFromQuestionnaire is undefined or relationship is self 1');
    const newGuarantor = {
      party: {
        reference: `Patient/${patientId}`,
        type: 'Patient',
      },
    };
    return {
      guarantors: replaceCurrentGuarantor(newGuarantor, existingGuarantorReferences, timestamp),
      contained: existingContained,
    };
  }
  // the new guarantor is not the patient...
  const existingResourceIsPersisted = existingGuarantorReferences.some((r) => {
    const ref = r.party.reference;
    if (r.period?.end !== undefined) return false;
    return `${existingGuarantorResource?.resourceType}/${existingGuarantorResource?.id}` === ref;
  });
  const existingResourceType = existingGuarantorResource?.resourceType;
  const rpFromGuarantorData = createContainedGuarantor(guarantorFromQuestionnaire, patientId);
  if (existingResourceType === 'RelatedPerson') {
    if (existingResourceIsPersisted && relatedPersonsAreSame(existingGuarantorResource!, rpFromGuarantorData)) {
      // we won't bother with trying to update the rest of the existing RelatedPerson resource, but its relationship
      // (read back from relationship[0], including any "Other" relationship text) follows the form
      const existingRelationship = (existingGuarantorResource as RelatedPerson).relationship;
      const newRelationship = rpFromGuarantorData.relationship?.[0];
      let operations: Operation[] = [];
      if (!existingRelationship?.length) {
        operations = [{ op: 'add', path: '/relationship', value: rpFromGuarantorData.relationship }];
      } else if (newRelationship && !_.isEqual(existingRelationship[0], newRelationship)) {
        operations = [{ op: 'replace', path: '/relationship/0', value: newRelationship }];
      }
      return {
        guarantors: existingGuarantorReferences,
        contained: existingContained,
        guarantorPatch: operations.length ? { relatedPersonId: existingGuarantorResource!.id!, operations } : undefined,
      };
    } else if (relatedPersonsAreSame(existingGuarantorResource!, rpFromGuarantorData)) {
      const contained = existingContained?.map((c) => {
        if (c.id === existingGuarantorResource!.id) {
          // just take the latest full content and leave the id as is
          return { ...rpFromGuarantorData, id: c.id };
        }
        return c;
      });
      return {
        guarantors: existingGuarantorReferences,
        contained,
      };
    } else {
      const newGuarantor = {
        party: {
          reference: `#${rpFromGuarantorData.id}`,
          type: 'RelatedPerson',
        },
      };
      return {
        guarantors: replaceCurrentGuarantor(newGuarantor, existingGuarantorReferences, timestamp),
        contained: [rpFromGuarantorData, ...(existingContained ?? [])],
      };
    }
  } else {
    if (existingContained?.length) {
      rpFromGuarantorData.id += `-${existingContained.length}`;
    }
    const newGuarantor = {
      party: {
        reference: `#${rpFromGuarantorData.id}`,
        type: 'RelatedPerson',
      },
    };
    return {
      guarantors: replaceCurrentGuarantor(newGuarantor, existingGuarantorReferences, timestamp),
      contained: [rpFromGuarantorData, ...(existingContained ?? [])],
    };
  }
};

export const coveragesAreSame = (coverage1: Coverage, coverage2: Coverage | undefined): boolean => {
  if (!coverage2) return false;
  let coverage1MemberId = getMemberIdFromCoverage(coverage1);
  let coverage2MemberId = getMemberIdFromCoverage(coverage2);

  if (coverage1MemberId === undefined) {
    const { subscriberId } = coverage1;
    if (!subscriberId) return false;
    coverage1MemberId = subscriberId;
  }
  if (coverage2MemberId === undefined) {
    const { subscriberId } = coverage2;
    if (!subscriberId) return false;
    coverage2MemberId = subscriberId;
  }

  if (coverage1MemberId !== coverage2MemberId) return false;

  const coverage1Payor = coverage1.payor?.[0].reference;
  const coverage2Payor = coverage2.payor?.[0].reference;

  return coverage1Payor !== undefined && coverage2Payor !== undefined && coverage1Payor === coverage2Payor;
};

export const relatedPersonsAreSame = (
  relatedPersons1: RelatedPerson | Patient,
  relatedPerson2: RelatedPerson | Patient | undefined
): boolean => {
  if (!relatedPerson2) return false;
  if (relatedPersons1.resourceType !== relatedPerson2.resourceType) return false;
  const fullName1 = getFullName(relatedPersons1);
  const fullName2 = getFullName(relatedPerson2);
  const dob1 = relatedPersons1.birthDate;
  const dob2 = relatedPerson2.birthDate;

  if (!fullName1 || !fullName2 || !dob1 || !dob2) return false;

  return fullName1 === fullName2 && dob1 === dob2;
};

interface GetRelatedPersonPatchOperationsInput {
  source: RelatedPerson;
  target: RelatedPerson;
}
const patchOpsForRelatedPerson = (input: GetRelatedPersonPatchOperationsInput): Operation[] => {
  const keysToUpdate = ['address', 'gender', 'relationship', 'telecom'];
  const ops: Operation[] = [];

  for (const key of Object.keys(input.source)) {
    if (keysToUpdate.includes(key)) {
      const sourceValue = (input.source as any)[key];
      const targetValue = (input.target as any)[key];
      if (key === 'contained' && sourceValue === undefined && targetValue !== undefined) {
        ops.push({
          op: 'remove',
          path: `/${key}`,
        });
      }
      if (sourceValue && !_.isEqual(sourceValue, targetValue) && targetValue === undefined) {
        ops.push({
          op: 'add',
          path: `/${key}`,
          value: sourceValue,
        });
      } else if (sourceValue && !_.isEqual(sourceValue, targetValue)) {
        if (key === 'telecom') {
          ops.push({
            op: 'replace',
            path: `/${key}`,
            value: deduplicateContactPoints([...sourceValue, ...targetValue]),
          });
        } else if (key === 'address') {
          ops.push({
            op: 'replace',
            path: `/${key}`,
            value: deduplicateObjectsByStrictKeyValEquality([...sourceValue, ...targetValue]),
          });
        } else {
          ops.push({
            op: 'replace',
            path: `/${key}`,
            value: sourceValue,
          });
        }
      }
    }
  }
  return ops;
};

interface GetCoveragePatchOpsInput {
  source: Coverage;
  target: Coverage;
}

const patchOpsForCoverage = (input: GetCoveragePatchOpsInput): Operation[] => {
  const { source, target } = input;
  const ops: Operation[] = [];

  const keysToExclude = ['id', 'resourceType'];
  const keysToCheck = Object.keys(source).filter((k) => !keysToExclude.includes(k));
  for (const key of keysToCheck) {
    const sourceValue = (source as any)[key];
    const targetValue = (target as any)[key];
    if (key === 'contained' && sourceValue === undefined && targetValue !== undefined) {
      ops.push({
        op: 'remove',
        path: `/${key}`,
      });
    }
    if (key === 'type' && sourceValue === undefined && targetValue !== undefined) {
      ops.push({
        op: 'remove',
        path: `/${key}`,
      });
    }
    if (sourceValue && !_.isEqual(sourceValue, targetValue) && targetValue === undefined) {
      ops.push({
        op: 'add',
        path: `/${key}`,
        value: sourceValue,
      });
    } else if (sourceValue && !_.isEqual(sourceValue, targetValue)) {
      if (key === 'identifier') {
        const newIdentifiers = deduplicateIdentifiers([...sourceValue, ...targetValue]);
        ops.push({
          op: 'replace',
          path: `/${key}`,
          value: newIdentifiers,
        });
      }
      ops.push({
        op: 'replace',
        path: `/${key}`,
        value: sourceValue,
      });
    }
  }

  const targetKeys = Object.keys(target).filter((k) => !keysToExclude.includes(k));
  console.log('targetKeys', targetKeys);
  if (target.extension && Array.isArray(target.extension)) {
    const additionalInfoExtensionUrls = [COVERAGE_ADDITIONAL_INFORMATION_URL];

    const sourceExtensions = source.extension || [];
    const sourceExtensionUrls = sourceExtensions.map((ext) => ext.url);

    target.extension.forEach((ext, index) => {
      if (additionalInfoExtensionUrls.includes(ext.url) && !sourceExtensionUrls.includes(ext.url)) {
        ops.push({
          op: 'remove',
          path: `/extension/${index}`,
        });
      }
    });
  } else {
    for (const key of targetKeys) {
      const additionalInfoFields: string[] = [];

      if (
        additionalInfoFields.includes(key) &&
        !keysToCheck.includes(key) &&
        key !== 'contained' &&
        (target as any)[key] !== undefined
      ) {
        ops.push({
          op: 'remove',
          path: `/${key}`,
        });
      }
    }
  }

  return ops;
};

export const createContainedGuarantor = (guarantor: ResponsiblePartyContact, patientId: string): RelatedPerson => {
  const guarantorId = 'accountGuarantorId';
  const policyHolderName = createFhirHumanName(guarantor.firstName, undefined, guarantor.lastName);
  const relationshipCode = SUBSCRIBER_RELATIONSHIP_CODE_MAP[guarantor.relationship] || 'other';
  const number = guarantor.number;
  const email = guarantor.email;
  let telecom: RelatedPerson['telecom'];
  if (number || email) {
    telecom = [];
  }
  if (number) {
    telecom?.push({
      value: formatPhoneNumber(number),
      system: 'phone',
    });
  }
  if (email && !guarantor.noEmail) {
    telecom?.push({
      value: email,
      system: 'email',
    });
  }
  const extension: Extension[] | undefined = guarantor.noEmail
    ? [{ url: RESPONSIBLE_PARTY_NO_EMAIL_URL, valueBoolean: true }]
    : undefined;
  return {
    resourceType: 'RelatedPerson',
    id: guarantorId,
    name: policyHolderName ? policyHolderName : undefined,
    birthDate: guarantor.dob,
    gender: mapBirthSexToGender(guarantor.birthSex),
    telecom,
    patient: { reference: `Patient/${patientId}` },
    address: [guarantor.address],
    extension,
    relationship: [
      {
        coding: [
          {
            system: 'http://hl7.org/fhir/ValueSet/relatedperson-relationshiptype',
            code: relationshipCode,
            display: guarantor.relationship,
          },
        ],
        ...(guarantor.otherRelationship ? { text: guarantor.otherRelationship } : {}),
      },
    ],
  };
};

const replaceCurrentGuarantor = (
  newGuarantor: AccountGuarantor,
  currentGuarantors: AccountGuarantor[],
  timestamp?: string
): AccountGuarantor[] => {
  const combined = deduplicateObjectsByStrictKeyValEquality([newGuarantor, ...currentGuarantors]);
  const periodEnd = timestamp ?? DateTime.now().toISO();
  return combined.map((guarantor, idx) => {
    if (idx !== 0) {
      return {
        ...guarantor,
        period: {
          ...(guarantor.period ?? {}),
          end: guarantor.period?.end ? guarantor.period?.end : periodEnd,
        },
      };
    }
    return guarantor;
  });
};

export const isAttorneyRelatedPerson = (relatedPerson: RelatedPerson): boolean =>
  Boolean(
    relatedPerson.relationship?.some(
      (rel) => rel.coding?.some((coding) => coding.code === 'OTHER' && coding.display === 'MVA Attorney')
    )
  );

type UnbundledAccountResources = (Account | Coverage | RelatedPerson | Patient | Organization)[];
interface UnbundledAccountResourceWithInsuranceResources {
  patient: Patient;
  resources: UnbundledAccountResources;
}
// this function is exported for testing purposes
export const getCoverageUpdateResourcesFromUnbundled = (
  input: UnbundledAccountResourceWithInsuranceResources
): PatientAccountAndCoverageResources => {
  const { patient, resources: unfilteredResources } = input;
  const resources = deduplicateUnbundledResources(unfilteredResources);
  const accountResources = resources.filter((res): res is Account => res.resourceType === 'Account');
  const coverageResources = resources.filter((res): res is Coverage => res.resourceType === 'Coverage');

  const { existingAccount, workersCompAccount, occupationalMedicineAccount } = organizeAccounts(accountResources);

  let existingGuarantorResource: RelatedPerson | Patient | undefined;

  const employerOrganization: Organization | undefined = resources.find(
    (res): res is Organization =>
      res.resourceType === 'Organization' &&
      organizationMatchesType(
        res,
        codeableConcept('workers-comp-employer', FHIR_EXTENSION.Organization.organizationType.url)
      )
  );

  const occupationalMedicineEmployerOrganization: Organization | undefined = resources.find(
    (res): res is Organization =>
      res.resourceType === 'Organization' &&
      organizationMatchesType(
        res,
        codeableConcept('occupational-medicine-employer', FHIR_EXTENSION.Organization.organizationType.url)
      )
  );

  const attorneyRelatedPerson: RelatedPerson | undefined = resources.find(
    (res): res is RelatedPerson => res.resourceType === 'RelatedPerson' && isAttorneyRelatedPerson(res)
  );

  const existingCoverages: OrderedCoveragesWithSubscribers = {};
  if (existingAccount) {
    const guarantorReference = existingAccount.guarantor?.find((gRef) => {
      return gRef.period?.end === undefined;
    })?.party?.reference;
    if (guarantorReference) {
      existingGuarantorResource = takeContainedOrFind(guarantorReference, resources, existingAccount);
    }
    existingAccount.coverage?.forEach((cov) => {
      const coverage = coverageResources.find((c) => c.id === getIdFromReference(cov.coverage?.reference));
      if (coverage) {
        if (cov.priority === 1) {
          existingCoverages.primary = coverage;
        } else if (cov.priority === 2) {
          existingCoverages.secondary = coverage;
        }
      }
    });
  } else {
    // find the free-floating existing coverages
    const primaryCoverages = coverageResources
      .filter((cov) => cov.order === 1 && cov.status === 'active')
      .sort((covA, covB) => {
        const covALastUpdate = covA.meta?.lastUpdated;
        const covBLastUpdate = covB.meta?.lastUpdated;
        if (covALastUpdate && covBLastUpdate) {
          const covALastUpdateDate = DateTime.fromISO(covALastUpdate);
          const covBLastUpdateDate = DateTime.fromISO(covBLastUpdate);
          if (covALastUpdateDate.isValid && covBLastUpdateDate.isValid) {
            return covALastUpdateDate.diff(covBLastUpdateDate).milliseconds;
          }
        }
        return 0;
      });
    const secondaryCoverages = coverageResources
      .filter((cov) => cov.order === 2 && cov.status === 'active')
      .sort((covA, covB) => {
        const covALastUpdate = covA.meta?.lastUpdated;
        const covBLastUpdate = covB.meta?.lastUpdated;
        if (covALastUpdate && covBLastUpdate) {
          const covALastUpdateDate = DateTime.fromISO(covALastUpdate);
          const covBLastUpdateDate = DateTime.fromISO(covBLastUpdate);
          if (covALastUpdateDate.isValid && covBLastUpdateDate.isValid) {
            return covALastUpdateDate.diff(covBLastUpdateDate).milliseconds;
          }
        }
        return 0;
      });

    if (primaryCoverages.length) {
      existingCoverages.primary = primaryCoverages[0];
    }
    if (secondaryCoverages.length) {
      existingCoverages.secondary = secondaryCoverages[0];
    }
  }

  if (workersCompAccount?.coverage) {
    existingCoverages.workersComp = coverageResources.find((coverage) => {
      return coverage.id === getIdFromReference(workersCompAccount?.coverage?.[0]?.coverage?.reference);
    });
  }

  const primarySubscriberReference = existingCoverages.primary?.subscriber?.reference;
  if (primarySubscriberReference && existingCoverages.primary) {
    const subscriberResult = takeContainedOrFind<RelatedPerson>(
      primarySubscriberReference,
      resources,
      existingCoverages.primary
    );
    // console.log('checked primary subscriber reference:', subscriberResult);
    existingCoverages.primarySubscriber = subscriberResult;
  }

  const secondarySubscriberReference = existingCoverages.secondary?.subscriber?.reference;
  if (secondarySubscriberReference && existingCoverages.secondary) {
    const subscriberResult = takeContainedOrFind<RelatedPerson>(
      secondarySubscriberReference,
      resources,
      existingCoverages.secondary
    );
    // console.log('checked secondary subscriber reference:', subscriberResult);
    existingCoverages.secondarySubscriber = subscriberResult;
  }

  const insuranceOrgs: Organization[] = resources.filter(
    (res): res is Organization =>
      res.resourceType === 'Organization' &&
      organizationMatchesType(res, codeableConcept('pay', FHIR_EXTENSION.Organization.organizationType.url))
  );

  const emergencyContactResource = resources.find(
    (res): res is RelatedPerson => res.resourceType === 'RelatedPerson' && isEmergencyContactRelatedPerson(res)
  );

  return {
    patient,
    account: existingAccount,
    workersCompAccount,
    occupationalMedicineAccount,
    employerOrganization,
    occupationalMedicineEmployerOrganization,
    attorneyRelatedPerson,
    coverages: existingCoverages,
    insuranceOrgs,
    guarantorResource: existingGuarantorResource,
    emergencyContactResource,
  };
};

export const organizeAccounts = (
  accountResources: Account[]
): {
  existingAccount: Account | undefined;
  workersCompAccount: Account | undefined;
  occupationalMedicineAccount: Account | undefined;
} => {
  let existingAccount: Account | undefined;
  let workersCompAccount: Account | undefined;
  let occupationalMedicineAccount: Account | undefined;

  if (accountResources.length > 0) {
    existingAccount = accountResources.find((account) => accountMatchesType(account, PATIENT_BILLING_ACCOUNT_TYPE));
    workersCompAccount = accountResources.find((account) => accountMatchesType(account, WORKERS_COMP_ACCOUNT_TYPE));
    occupationalMedicineAccount = accountResources.find((account) =>
      accountMatchesType(account, OCCUPATIONAL_MEDICINE_ACCOUNT_TYPE)
    );
    if (!existingAccount) {
      existingAccount = accountResources.find(
        (account) =>
          !accountMatchesType(account, WORKERS_COMP_ACCOUNT_TYPE) &&
          !accountMatchesType(account, OCCUPATIONAL_MEDICINE_ACCOUNT_TYPE)
      );
    }
  }

  return { existingAccount, workersCompAccount, occupationalMedicineAccount };
};

enum InsuranceCarrierKeys {
  primary = 'insurance-carrier',
  secondary = 'insurance-carrier-2',
  workersComp = 'workers-comp-insurance-name',
}

export const PATIENT_ACCOUNT_AND_COVERAGE_SEARCH_INCLUDES: { name: string; value: string }[] = [
  { name: '_revinclude', value: 'Account:patient' },
  { name: '_include:iterate', value: 'Account:owner' },
  { name: '_revinclude', value: 'RelatedPerson:patient' },
  { name: '_revinclude', value: 'Coverage:patient' },
  { name: '_include:iterate', value: 'Coverage:subscriber' },
  { name: '_include:iterate', value: 'Coverage:payor' },
];

const isInsuranceOrganization = (resource: FhirResource): resource is Organization =>
  resource.resourceType === 'Organization' &&
  organizationMatchesType(resource, codeableConcept('pay', FHIR_EXTENSION.Organization.organizationType.url));

export const getCoveragePayorReferences = (resources: FhirResource[]): string[] =>
  resources
    .filter((res): res is Coverage => res.resourceType === 'Coverage')
    .flatMap<string | undefined>((cov) => cov.payor.map((ref) => ref.reference))
    .filter<string>((ref): ref is string => !!ref);

export const assemblePatientAccountAndCoverageResources = (
  patient: Patient,
  searchResults: FhirResource[],
  insuranceOrgs: Organization[]
): PatientAccountAndCoverageResources => {
  const resources = searchResults.filter((resource) => {
    if (resource.resourceType === 'Account') {
      return resource.status === 'active';
    }

    return !isInsuranceOrganization(resource);
  }) as UnbundledAccountResources;

  return getCoverageUpdateResourcesFromUnbundled({
    patient,
    resources: [...resources, ...insuranceOrgs],
  });
};

export const getAccountAndCoverageResourcesForPatient = async (
  patientId: string,
  oystehr: Oystehr
): Promise<PatientAccountAndCoverageResources> => {
  console.time('querying for Patient account resources');
  const accountAndCoverageResources = (
    await oystehr.fhir.search<Account | Coverage | RelatedPerson | Patient | Organization>({
      resourceType: 'Patient',
      params: [
        {
          name: '_id',
          value: patientId,
        },
        ...PATIENT_ACCOUNT_AND_COVERAGE_SEARCH_INCLUDES,
      ],
    })
  ).unbundle();
  console.timeEnd('querying for Patient account resources');

  console.log(`fetched ${accountAndCoverageResources?.length} resources related to Patient/${patientId}`);

  const patientResource = accountAndCoverageResources.find(
    (r) => r.resourceType === 'Patient' && r.id === patientId
  ) as Patient;

  if (!patientResource) {
    throw PATIENT_NOT_FOUND_ERROR;
  }

  // Get payer info for coverages
  const insuranceOrgs = await searchInsuranceInformation(
    oystehr,
    getCoveragePayorReferences(accountAndCoverageResources),
    accountAndCoverageResources.filter(isInsuranceOrganization)
  );

  // Get EHR-facing payer notes
  const ehrPayerList = await getInsuranceOverrideList(oystehr, ListName.EHR);
  for (const org of insuranceOrgs) {
    const override = ehrPayerList.entry?.find((override) => override.item.reference === getPayerUrl(org.id!));
    if (override) {
      const extensions = [...(org.extension ?? []), ...(override.extension ?? [])];
      org.extension = extensions;
    }
  }

  return assemblePatientAccountAndCoverageResources(patientResource, accountAndCoverageResources, insuranceOrgs);
};

export interface UpdatePatientAccountInput {
  patientId: string;
  /**
   * Optional already-loaded Patient resource. When provided, this Patient is used
   * for downstream address resolution instead of the one returned by the
   * subsequent re-fetch — important when the caller has just patched the
   * Patient and needs same-as-patient address resolution to see the post-patch
   * state without depending on read-after-write consistency.
   */
  patient?: Patient;
  questionnaireResponseItem: QuestionnaireResponse['item'];
  preserveOmittedCoverages?: boolean;
  questionnaireForEnableWhenFiltering?: Questionnaire;
}

export const updatePatientAccountFromQuestionnaire = async (
  input: UpdatePatientAccountInput,
  oystehr: Oystehr
): Promise<Bundle> => {
  const {
    patientId,
    patient: patientFromInput,
    questionnaireResponseItem,
    preserveOmittedCoverages,
    questionnaireForEnableWhenFiltering,
  } = input;

  let flattenedPaperwork = flattenIntakeQuestionnaireItems(
    questionnaireResponseItem as IntakeQuestionnaireItem[]
  ) as QuestionnaireResponseItem[];

  // Remove hidden removable fields based on enableWhen conditions
  // This prevents accidental deletion when field is just hidden (not explicitly cleared)
  if (questionnaireForEnableWhenFiltering) {
    flattenedPaperwork = filterHiddenRemovableFields(flattenedPaperwork, questionnaireForEnableWhenFiltering);
  }

  // get insurance additional information
  const insuranceOrgs = [];

  const primaryInsuranceOrg = flattenedPaperwork.find((item) => item.linkId === InsuranceCarrierKeys.primary)
    ?.answer?.[0]?.valueReference?.reference;
  if (primaryInsuranceOrg) insuranceOrgs.push(primaryInsuranceOrg);

  const secondaryInsuranceOrg = flattenedPaperwork.find((item) => item.linkId === InsuranceCarrierKeys.secondary)
    ?.answer?.[0]?.valueReference?.reference;
  if (secondaryInsuranceOrg) insuranceOrgs.push(secondaryInsuranceOrg);

  const workersCompInsuranceOrg = flattenedPaperwork.find((item) => item.linkId === InsuranceCarrierKeys.workersComp)
    ?.answer?.[0]?.valueReference?.reference;
  if (workersCompInsuranceOrg) insuranceOrgs.push(workersCompInsuranceOrg);

  const organizationResources = await searchInsuranceInformation(oystehr, insuranceOrgs);

  // Harvest fires several page-level Tasks concurrently (six paperwork pages run the
  // account-coverage strategy), each of which reads the Account, recomputes its coverage
  // array, and writes the whole Account back via an optimistically-locked PUT (see the
  // If-Match in getAccountOperations). On a concurrent change the transaction fails with
  // 412; re-read the latest Account and retry so we reconcile against the current coverages
  // instead of clobbering them to an empty/partial list (which surfaces as a blank
  // insurance carrier). The first iteration also conditionally creates the billing Account
  // (below) to collapse the create race. With up to six concurrent writers a single Task
  // can lose several optimistic-lock rounds before winning, so allow generous retries.
  const MAX_ACCOUNT_UPDATE_ATTEMPTS = 10;
  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_ACCOUNT_UPDATE_ATTEMPTS; attempt++) {
    const {
      patient: existingPatient,
      coverages: existingCoverages,
      account: existingAccount,
      guarantorResource: existingGuarantorResource,
      emergencyContactResource: existingEmergencyContact,
      workersCompAccount: existingWorkersCompAccount,
      occupationalMedicineAccount: existingOccupationalMedicineAccount,
      employerOrganization: existingEmployerOrganization,
      attorneyRelatedPerson: existingAttorneyRelatedPerson,
    } = await getAccountAndCoverageResourcesForPatient(patientId, oystehr);

    // Prefer the patient passed in by the caller (already reflects any in-flight
    // patches) so same-as-patient address resolution doesn't silently use a stale
    // copy when read-after-write isn't guaranteed.
    const patient = patientFromInput ?? existingPatient;

    // Ensure exactly one billing Account exists before computing the update.
    // Concurrent account-coverage Tasks can each POST their own Account when
    // none is found on the first round, leaving duplicate billing Accounts — one populated
    // with coverage, the rest empty — after which the read path's Account selection is a
    // coin flip and insurance intermittently reads blank. A conditional create (If-None-Exist)
    // serializes this: the first Task creates the Account, the rest match it and no-op. We
    // then re-read so every Task applies its own data to that single Account through the
    // optimistically-locked PUT below, rather than creating a competing one.
    if (!existingAccount) {
      const billingType = PATIENT_BILLING_ACCOUNT_TYPE?.coding?.[0];
      // `ifNoneExist` is a single query string (set verbatim as the
      // If-None-Exist header). URLSearchParams encodes the `|` in `system|code`.
      const ifNoneExist = new URLSearchParams({
        patient: `Patient/${patientId}`,
        type: `${billingType?.system}|${billingType?.code}`,
        status: 'active',
      }).toString();
      await oystehr.fhir.create(
        {
          resourceType: 'Account',
          status: 'active',
          type: { ...PATIENT_BILLING_ACCOUNT_TYPE },
          subject: [{ reference: `Patient/${patientId}` }],
          description: 'Patient account',
        },
        { ifNoneExist }
      );
      // Re-read so the now-existing Account is treated as existing (and merged via the
      // PUT path) instead of created again. Skips computing/committing this iteration.
      continue;
    }

    /*
    console.log('existing coverages', JSON.stringify(existingCoverages, null, 2));
    console.log('existing account', JSON.stringify(existingAccount, null, 2));
    console.log('existing guarantor resource', JSON.stringify(existingGuarantorResource, null, 2));
  */
    const accountOperations = getAccountOperations({
      patient,
      questionnaireResponseItem: flattenedPaperwork,
      organizationResources,
      existingCoverages,
      existingAccount,
      existingGuarantorResource,
      preserveOmittedCoverages,
      existingEmergencyContact,
      existingWorkersCompAccount,
      existingOccupationalMedicineAccount,
      existingEmployerOrganization,
      existingAttorneyRelatedPerson,
    });

    console.log('account and coverage operations created', JSON.stringify(accountOperations, null, 2));

    const {
      patch,
      accountPost,
      put,
      coveragePosts,
      emergencyContactPost,
      employerOrganizationPost,
      employerOrganizationPut,
      workersCompAccountPost,
      workersCompAccountPut,
      occupationalMedicineAccountPost,
      occupationalMedicineAccountPut,
      occupationalMedicineAccountDelete,
      attorneyRelatedPersonPost,
      attorneyRelatedPersonPut,
    } = accountOperations;

    const transactionRequests: BatchInputRequest<Account | RelatedPerson | Coverage | Patient | Organization>[] = [
      ...coveragePosts,
      ...patch,
      ...put,
    ];
    if (employerOrganizationPost) {
      transactionRequests.push(employerOrganizationPost);
    }
    if (employerOrganizationPut) {
      transactionRequests.push(employerOrganizationPut);
    }
    if (attorneyRelatedPersonPost) {
      transactionRequests.push(attorneyRelatedPersonPost);
    }
    if (attorneyRelatedPersonPut) {
      transactionRequests.push(attorneyRelatedPersonPut);
    }
    if (workersCompAccountPut) {
      transactionRequests.push(workersCompAccountPut);
    }
    if (occupationalMedicineAccountPut) {
      transactionRequests.push(occupationalMedicineAccountPut);
    }
    if (occupationalMedicineAccountDelete) {
      transactionRequests.push(occupationalMedicineAccountDelete);
    }
    if (accountPost) {
      transactionRequests.push({
        url: '/Account',
        method: 'POST',
        resource: accountPost,
      });
    }
    if (workersCompAccountPost) {
      transactionRequests.push({
        url: '/Account',
        method: 'POST',
        resource: workersCompAccountPost,
      });
    }
    if (occupationalMedicineAccountPost) {
      transactionRequests.push({
        url: '/Account',
        method: 'POST',
        resource: occupationalMedicineAccountPost,
      });
    }
    if (emergencyContactPost) {
      transactionRequests.push(emergencyContactPost);
    }

    try {
      const bundle = await oystehr.fhir.transaction({ requests: transactionRequests });
      // return the bundle to allow writing AuditEvents, etc.
      return bundle;
    } catch (error: unknown) {
      const is412 =
        (error as any)?.code === 412 ||
        (error as any)?.statusCode === 412 ||
        (typeof (error as any)?.message === 'string' && (error as any).message.includes('412'));
      if (is412 && attempt < MAX_ACCOUNT_UPDATE_ATTEMPTS - 1) {
        lastError = error;
        console.log(
          `Account update conflict (412) for patient ${patientId}, re-reading and retrying (attempt ${attempt + 1}/${
            MAX_ACCOUNT_UPDATE_ATTEMPTS - 1
          })`
        );
        continue;
      }
      console.log(`Failed to update Account: ${JSON.stringify(error)}`);
      throw error;
    }
  }

  // Loop only exits via return or throw above; this satisfies the type checker
  // and guards against an unexpected fall-through after exhausting retries.
  throw lastError ?? new Error(`Failed to update Account for patient ${patientId} after optimistic-lock retries`);
};

interface UpdateStripeCustomerInput {
  account: Account;
  guarantorResource: RelatedPerson | Patient;
  stripeClient: Stripe;
}
export const updateStripeCustomer = async (input: UpdateStripeCustomerInput): Promise<void> => {
  const { guarantorResource, account, stripeClient } = input;
  console.log('updating Stripe customer for account', account.id);
  console.log('guarantor resource:', `${guarantorResource?.resourceType}/${guarantorResource?.id}`);

  const email = getEmailForIndividual(guarantorResource);
  const name = getFullName(guarantorResource);
  const phone = getPhoneNumberForIndividual(guarantorResource);

  const stripeCustomerAccountPairs = getAllStripeCustomerAccountPairs(account);
  for (const pair of stripeCustomerAccountPairs) {
    try {
      await stripeClient.customers.update(
        pair.customerId,
        { email, name, phone },
        { stripeAccount: pair.stripeAccount }
      );
    } catch (stripeError: any) {
      if (stripeError?.type === 'StripeInvalidRequestError' && stripeError?.param === 'email') {
        console.warn(`Stripe rejected email for customer ${pair.customerId}, updating without email`);
        await stripeClient.customers.update(pair.customerId, { name, phone }, { stripeAccount: pair.stripeAccount });
      } else {
        throw stripeError;
      }
    }
  }
};

function getAnswer(linkId: string, items: QuestionnaireResponseItem[]): QuestionnaireResponseItemAnswer | undefined {
  return items.find((data) => data.linkId === linkId)?.answer?.[0];
}

export const makeEncounterAccountPatchOp = (
  currentEncounter: Encounter,
  account: Account | undefined,
  workersCompAccount: Account | undefined
): Operation[] => {
  const ops: Operation[] = [];

  const patientAccountReference = account?.id ? `Account/${account.id}` : undefined;
  const workersCompAccountReference = workersCompAccount?.id ? `Account/${workersCompAccount.id}` : undefined;

  const { accounts: updatedEncounterAccounts, changed: accountsChanged } = mergeEncounterAccounts(
    currentEncounter.account,
    [patientAccountReference, workersCompAccountReference]
  );

  if (accountsChanged && updatedEncounterAccounts) {
    ops.push({
      op: currentEncounter.account ? 'replace' : 'add',
      path: '/account',
      value: updatedEncounterAccounts,
    });
  }

  return ops;
};

export const mergeEncounterAccounts = (
  existingAccounts: Encounter['account'],
  references: (string | undefined)[]
): { accounts?: Encounter['account']; changed: boolean } => {
  const sanitizedReferences = references.filter((reference): reference is string => Boolean(reference));
  if (!sanitizedReferences.length) {
    return { accounts: existingAccounts, changed: false };
  }

  const normalizedAccounts: Encounter['account'] = existingAccounts ? [...existingAccounts] : [];
  const existingRefSet = new Set(
    (existingAccounts ?? [])
      .map((account) => account.reference)
      .filter((reference): reference is string => Boolean(reference))
  );
  let changed = false;

  sanitizedReferences.forEach((reference) => {
    if (!existingRefSet.has(reference)) {
      normalizedAccounts.push({ reference });
      existingRefSet.add(reference);
      changed = true;
    }
  });

  return {
    accounts: changed ? normalizedAccounts : existingAccounts,
    changed,
  };
};
