import Oystehr from '@oystehr/sdk';
import { randomUUID } from 'crypto';
import {
  ActivityDefinition,
  Coding,
  DiagnosticReport,
  DocumentReference,
  Encounter,
  Location,
  Observation,
  Patient,
  Practitioner,
  Provenance,
  Quantity,
  Reference,
  Schedule,
  ServiceRequest,
  Specimen,
  Task,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import { Color, PDFImage } from 'pdf-lib';
import { BUCKET_NAMES } from 'utils/lib/fhir/constants';
import { createFilesDocumentReferences } from 'utils/lib/fhir/helpers';
import { getFullestAvailableName, getNPIIdentifier, getPatientFriendlyId } from 'utils/lib/fhir/patient';
import { formatPhoneNumberDisplay, formatZipcodeForDisplay } from 'utils/lib/helpers/helpers';
import { convertActivityDefinitionToDataEntryTestItem, quantityRangeFormat } from 'utils/lib/helpers/in-house-labs';
import {
  getAdditionalPlacerId,
  getOrderNumber,
  getOrderNumberFromDr,
  getPatientIdForLabOrder,
  getTestItemCodeFromDr,
  isPSCOrder,
} from 'utils/lib/helpers/labs/helpers';
import { uploadObjectToZ3 } from 'utils/lib/helpers/presigned-file-url/helpers';
import { BRANDING_CONFIG } from 'utils/lib/ottehr-config/branding';
import { Secrets } from 'utils/lib/secrets';
import {
  IN_HOUSE_LAB_OD_NULL_OPTION_CONFIG,
  IN_HOUSE_OBS_DEF_ID_SYSTEM,
  OBSERVATION_CODES,
  OBSERVATION_INTERPRETATION_SYSTEM,
} from 'utils/lib/types/data/in-house/in-house.constants';
import {
  EXTERNAL_LAB_RESULT_PDF_BASE_NAME,
  IN_HOUSE_LAB_RESULT_PDF_BASE_NAME,
  LAB_OBS_VALUE_WITH_PRECISION_EXT,
  LAB_ORDER_DOC_REF_CODING_CODE,
  LAB_ORDER_TASK,
  LAB_RESULT_DOC_REF_CODING_CODE,
  LABCORP_SNOMED_CODE_SYSTEM,
  ObsContentType,
  OYSTEHR_EXTERNAL_LABS_ATTACHMENT_EXT_SYSTEM,
  OYSTEHR_LABS_ADDITIONAL_LAB_CODE_SYSTEM,
  OYSTEHR_LABS_CLINICAL_INFO_EXT_URL,
  OYSTEHR_LABS_FASTING_STATUS_EXT_URL,
  OYSTEHR_LABS_OBSERVATION_RATIO_SEPARATOR_EXT_URL,
  OYSTEHR_LABS_PATIENT_VISIT_NOTE_EXT_URL,
  OYSTEHR_LABS_RESULT_ORDERING_PROVIDER_EXT_URL,
  OYSTEHR_LABS_RESULT_SPECIMEN_COLLECTION_VOLUME_SYSTEM,
  OYSTEHR_LABS_RESULT_SPECIMEN_SOURCE_SYSTEM,
  OYSTEHR_LABS_TRANSMISSION_ACCOUNT_NUMBER_IDENTIFIER_SYSTEM,
  OYSTEHR_OBR_NOTE_CODING_SYSTEM,
  OYSTEHR_OBS_CONTENT_TYPES,
  PERFORMING_PHYSICIAN_EXTENSION_URLS,
  PERFORMING_SITE_INFO_EXTENSION_URLS,
  SupportedObsImgAttachmentTypes,
} from 'utils/lib/types/data/labs/labs.constants';
import { LabDrTypeTagCode, LabType } from 'utils/lib/types/data/labs/labs.types';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { compareDates } from 'utils/lib/utils/dateUtils';
import { formatDateTimeForLabs, formatStringTimestampForLabs, getTimezoneForLabs } from '../../ehr/lab/shared/helpers';
import {
  fetchResultResourcesForRelatedServiceRequest,
  provenanceIsInHouseLabResultEntry,
} from '../../ehr/lab/shared/in-house-labs';
import {
  extractResultSpecimensFromDr,
  getExternalLabOrderResourcesViaDiagnosticReport,
  getExternalLabOrderResourcesViaServiceRequest,
  isLabDrTypeTagCode,
} from '../../ehr/lab/shared/labs';
import { makeZ3Url } from '../presigned-file-urls/helpers';
import { createPresignedUrl } from '../z3Utils';
import {
  drawFieldLine,
  drawFieldLineRight,
  drawFourColumnText,
  getLabListResource,
  getPdfClientForLabsPDFs,
  LAB_PDF_STYLES,
  LABS_PDF_LEFT_INDENTATION_XPOS,
  LabsPDFTextStyleConfig,
  makeLabResultDocRefMeta,
} from './lab-pdf-utils';
import { ICON_STYLE, STANDARD_FONT_SIZE, STANDARD_NEW_LINE } from './pdf-consts';
import { calculateAge, PdfInfo, SEPARATED_LINE_STYLE } from './pdf-utils';
import {
  ExternalLabResult,
  ExternalLabResultAttachments,
  ExternalLabResultsData,
  InHouseLabResult,
  InHouseLabResultConfig,
  InHouseLabResultsData,
  LabResultsData,
  PageStyles,
  PdfClient,
  ReflexExternalLabResultsData,
  ResultDataConfig,
  ResultSpecimenInfo,
  UnsolicitedExternalLabResultsData,
} from './types';

interface CommonDataConfigResources {
  location: Location | undefined;
  timezone: string;
  serviceRequest: ServiceRequest;
  patient: Patient;
  diagnosticReport: DiagnosticReport;
  providerName: string | undefined;
  providerNPI: string | undefined;
  testName: string | undefined;
  testItemCode: string | undefined;
}

type ExternalLabSpecificResources = {
  externalLabResults: ExternalLabResult[];
  collectionDateInTz: string;
  specimenReceivedDateTimeInTz: string;
  orderSubmitDate: string;
  reviewed: boolean;
  reviewingProvider: Practitioner | undefined;
  reviewDateInTz: string | undefined;
  resultsReceivedDateInTz: string;
  resultInterpretations: string[];
  attachments: ExternalLabResultAttachments;
  timezone: string;
};

type LabTypeSpecificResources =
  | {
      type: LabType.external;
      specificResources: ExternalLabSpecificResources;
    }
  | { type: LabType.inHouse; specificResources: { inHouseLabResults: InHouseLabResultConfig[] } }
  | {
      type: LabDrTypeTagCode;
      specificResources: Omit<ExternalLabSpecificResources, 'orderSubmitDate'> & {
        testName: string | undefined;
        testItemCode: string | undefined;
        patient: Patient;
        diagnosticReport: DiagnosticReport;
        serviceRequest?: ServiceRequest;
      };
    };

const getResultDataConfigForDrResources = (
  specificResourceConfig: Extract<LabTypeSpecificResources, { type: LabDrTypeTagCode }>,
  type: LabDrTypeTagCode
): ResultDataConfig => {
  console.log('configuring diagnostic report result data to create pdf');
  const now = DateTime.now();

  const { specificResources } = specificResourceConfig;

  console.log('configuring data for drawing pdf');

  const {
    testName,
    testItemCode,
    diagnosticReport,
    patient,
    externalLabResults,
    reviewed,
    reviewingProvider,
    reviewDateInTz,
    resultsReceivedDateInTz,
    resultInterpretations,
    attachments,
    collectionDateInTz,
    specimenReceivedDateTimeInTz,
    serviceRequest,
    timezone,
  } = specificResources;

  const baseData: LabResultsData = {
    locationName: undefined,
    locationStreetAddress: undefined,
    locationCity: undefined,
    locationState: undefined,
    locationZip: undefined,
    locationPhone: undefined,
    locationFax: undefined,
    ...getProviderNameAndNpiFromDr(diagnosticReport),
    patientFirstName: patient.name?.[0].given?.[0] || '',
    patientMiddleName: patient.name?.[0].given?.[1],
    patientLastName: patient.name?.[0].family || '',
    patientSex: patient.gender || '',
    patientDOB: patient.birthDate ? DateTime.fromFormat(patient.birthDate, 'yyyy-MM-dd').toFormat('MM/dd/yyyy') : '',
    patientId: patient.id || '',
    patientPhone: formatPhoneNumberDisplay(
      patient.telecom?.find((telecomTemp) => telecomTemp.system === 'phone')?.value || ''
    ),
    todayDate: formatDateTimeForLabs(now, timezone),
    dateIncludedInFileName: diagnosticReport.effectiveDateTime || '',
    orderPriority: '',
    testName: testName || '',
    testItemCode: testItemCode || '',
    orderAssessments: [],
    resultStatus: diagnosticReport.status.toUpperCase(),
    isPscOrder: false,
    accountNumber: getAccountNumberFromDr(diagnosticReport) || '',
    resultSpecimenInfo: getResultSpecimenInfoFromDr(diagnosticReport),
    patientVisitNote: diagnosticReport.extension?.find((ext) => ext.url === OYSTEHR_LABS_PATIENT_VISIT_NOTE_EXT_URL)
      ?.valueString,
    clinicalInfo: diagnosticReport.extension?.find((ext) => ext.url === OYSTEHR_LABS_CLINICAL_INFO_EXT_URL)
      ?.valueString,
    fastingStatus: diagnosticReport.extension?.find((ext) => ext.url === OYSTEHR_LABS_FASTING_STATUS_EXT_URL)
      ?.valueString,
  };

  const unsolicitedResultData: Omit<UnsolicitedExternalLabResultsData, keyof LabResultsData> = {
    accessionNumber: diagnosticReport.identifier?.find((item) => item.type?.coding?.[0].code === 'FILL')?.value || '',
    alternatePlacerId: getAdditionalPlacerId(diagnosticReport),
    reviewed,
    reviewingProvider,
    reviewDateInTz,
    resultInterpretations,
    attachments,
    externalLabResults,
    resultsReceivedDateInTz,
    collectionDateInTz,
    specimenReceivedDateTimeInTz,
  };

  // need to determine for each DR based result type whether or not to use the friendly patient id.
  // in both cases, if there is a ServiceRequest, it will dictate whether we use it or not
  // in the unsolicited case, if there is no ServiceRequest, we will just use either the patient.id or the friendly id if it exists
  // NOTE: the ServiceRequest for the reflex result is not necessarily its true parent test. It is an SR from the same bundle, which is sufficient to determine friendly id status
  if (type === LabType.reflex) {
    console.log('reflex result pdf to be made');
    const orderNumber = getOrderNumberFromDr(diagnosticReport) || '';

    const patientIdForOrder = serviceRequest ? getPatientIdForLabOrder(serviceRequest, patient) : baseData.patientId;
    console.log('this is patientIdForOrder for the reflex test, using SR', patientIdForOrder, serviceRequest?.id ?? '');

    const reflexResultData: Omit<ReflexExternalLabResultsData, keyof LabResultsData> = {
      ...unsolicitedResultData,
      orderNumber,
    };
    const data = {
      ...baseData,
      ...reflexResultData,
      patientId: patientIdForOrder,
    };
    const config: ResultDataConfig = { type, data };
    return config;
  } else if (type === LabType.unsolicited) {
    console.log('unsolicited result pdf to be made');

    const getPatientIdForUnsolicited = (): string => {
      if (serviceRequest) {
        // if the unsolicited result was matched to an SR, we should let that original SR dictate whether we display the friendly id
        return getPatientIdForLabOrder(serviceRequest, patient);
      } else {
        return getPatientFriendlyId(patient) || baseData.patientId;
      }
    };

    const data: UnsolicitedExternalLabResultsData = {
      ...baseData,
      ...unsolicitedResultData,
      patientId: getPatientIdForUnsolicited(),
    };
    const config: ResultDataConfig = { type, data };
    return config;
  }

  throw Error(`an unexpected type was passed: ${type}`);
};

const getResultDataConfig = (
  commonResourceConfig: CommonDataConfigResources,
  specificResourceConfig: LabTypeSpecificResources
): ResultDataConfig => {
  console.log('configuring data to create pdf');
  let config: ResultDataConfig | undefined;
  const now = DateTime.now();

  const {
    location,
    timezone,
    serviceRequest,
    patient,
    diagnosticReport,
    providerName,
    providerNPI,
    testName,
    testItemCode,
  } = commonResourceConfig;
  const { type, specificResources } = specificResourceConfig;

  const patientIdForOrder = getPatientIdForLabOrder(serviceRequest, patient);

  const baseData: LabResultsData = {
    locationName: location?.name,
    locationStreetAddress: location?.address?.line?.join(','),
    locationCity: location?.address?.city,
    locationState: location?.address?.state,
    locationZip: location?.address?.postalCode,
    locationPhone:
      formatPhoneNumberDisplay(location?.telecom?.find((t) => t.system === 'phone')?.value || '') || undefined,
    locationFax: location?.telecom?.find((t) => t.system === 'fax')?.value,
    providerName: providerName || '',
    providerNPI: (providerNPI || '') as string,
    patientFirstName: patient.name?.[0].given?.[0] || '',
    patientMiddleName: patient.name?.[0].given?.[1],
    patientLastName: patient.name?.[0].family || '',
    patientSex: patient.gender || '',
    patientDOB: patient.birthDate ? DateTime.fromFormat(patient.birthDate, 'yyyy-MM-dd').toFormat('MM/dd/yyyy') : '',
    patientId: patientIdForOrder,
    patientPhone: formatPhoneNumberDisplay(
      patient.telecom?.find((telecomTemp) => telecomTemp.system === 'phone')?.value || ''
    ),
    todayDate: formatDateTimeForLabs(now, timezone),
    dateIncludedInFileName: serviceRequest.authoredOn || '',
    orderPriority: serviceRequest.priority || '',
    testName: testName || '',
    testItemCode: testItemCode || '',
    orderAssessments:
      serviceRequest?.reasonCode?.map((code) => ({
        code: code.coding?.[0].code || '',
        name: code.text || '',
      })) || [],
    resultStatus: diagnosticReport.status.toUpperCase(),
    isPscOrder: isPSCOrder(serviceRequest),
    accountNumber: getAccountNumberFromDr(diagnosticReport) || '',
    resultSpecimenInfo: getResultSpecimenInfoFromDr(diagnosticReport),
    patientVisitNote: diagnosticReport.extension?.find((ext) => ext.url === OYSTEHR_LABS_PATIENT_VISIT_NOTE_EXT_URL)
      ?.valueString,
    clinicalInfo: diagnosticReport.extension?.find((ext) => ext.url === OYSTEHR_LABS_CLINICAL_INFO_EXT_URL)
      ?.valueString,
    fastingStatus: diagnosticReport.extension?.find((ext) => ext.url === OYSTEHR_LABS_FASTING_STATUS_EXT_URL)
      ?.valueString,
  };

  if (type === LabType.inHouse) {
    const { inHouseLabResults } = specificResources;
    const orderCreateDate = formatStringTimestampForLabs(serviceRequest.authoredOn, timezone);
    const inHouseData: Omit<InHouseLabResultsData, keyof LabResultsData> = {
      inHouseLabResults,
      timezone,
      serviceRequestID: serviceRequest.id || '',
      orderCreateDate,
    };
    const data: InHouseLabResultsData = { ...baseData, ...inHouseData };
    config = { type: LabType.inHouse, data };
  }

  if (type === LabType.external) {
    const {
      externalLabResults,
      collectionDateInTz,
      specimenReceivedDateTimeInTz,
      orderSubmitDate,
      reviewed,
      reviewingProvider,
      reviewDateInTz,
      resultsReceivedDateInTz,
      resultInterpretations,
      attachments,
    } = specificResources;
    const orderNumber = getOrderNumber(serviceRequest);
    if (!orderNumber) {
      throw Error(`requisition number could not be parsed from the service request ${serviceRequest.id}`);
    }

    const externalLabData: Omit<ExternalLabResultsData, keyof LabResultsData> = {
      orderNumber,
      alternatePlacerId: getAdditionalPlacerId(diagnosticReport),
      accessionNumber: diagnosticReport.identifier?.find((item) => item.type?.coding?.[0].code === 'FILL')?.value || '',
      collectionDateInTz,
      specimenReceivedDateTimeInTz,
      orderSubmitDate,
      reviewed,
      reviewingProvider,
      reviewDateInTz,
      resultInterpretations,
      attachments,
      externalLabResults,
      resultsReceivedDateInTz,
    };
    const data: ExternalLabResultsData = { ...baseData, ...externalLabData };
    config = { type: LabType.external, data };
  }

  if (!config)
    throw new Error(
      `no config could be formed for this lab result, type: ${type}, serviceRequest Id: ${serviceRequest.id} `
    );

  return config;
};

export function getLabFileName(labName: string): string {
  return labName.replace(/ /g, '-').replace(/[^a-zA-Z0-9-]/g, '');
}

const getTaskCompletedByAndWhen = async (
  oystehr: Oystehr,
  task: Task
): Promise<{
  reviewingProvider: Practitioner;
  reviewDate: DateTime;
}> => {
  console.log('getting provenance for task', task.id);
  console.log('task relevant history', task.relevantHistory);
  const provenanceId = task.relevantHistory?.[0].reference?.replace('Provenance/', '');
  console.log('provenance id', provenanceId);
  const provenanceRequestTemp = (
    await oystehr.fhir.search<Provenance | Practitioner>({
      resourceType: 'Provenance',
      params: [
        {
          name: '_id',
          value: provenanceId || '',
        },
        {
          name: '_include',
          value: 'Provenance:agent',
        },
      ],
    })
  )?.unbundle();

  const taskProvenanceTemp: Provenance[] | undefined = provenanceRequestTemp?.filter(
    (resourceTemp): resourceTemp is Provenance => resourceTemp.resourceType === 'Provenance'
  );
  const taskPractitionersTemp: Practitioner[] | undefined = provenanceRequestTemp?.filter(
    (resourceTemp): resourceTemp is Practitioner => resourceTemp.resourceType === 'Practitioner'
  );

  if (taskProvenanceTemp.length !== 1) throw new Error('provenance is not found');
  if (taskPractitionersTemp.length !== 1) throw new Error('practitioner is not found');

  const taskProvenance = taskProvenanceTemp[0];
  const taskPractitioner = taskPractitionersTemp[0];

  const reviewDate = DateTime.fromISO(taskProvenance.recorded);

  return {
    reviewingProvider: taskPractitioner,
    reviewDate,
  };
};

export async function createExternalLabResultPDFBasedOnDr(
  oystehr: Oystehr,
  type: LabDrTypeTagCode,
  diagnosticReportID: string,
  reviewed: boolean,
  secrets: Secrets | null,
  token: string
): Promise<void> {
  // we expect reflex tests to have a servicerequest, and we expect unsolicited results matched to a patient AND test to have it as well
  const { patient, labOrganization, diagnosticReport, observations, schedule, serviceRequest } =
    await getExternalLabOrderResourcesViaDiagnosticReport(oystehr, diagnosticReportID, type);

  if (!patient.id) throw new Error('patient.id is undefined');

  const timezone = getTimezoneForLabs(schedule);

  const {
    reviewingProvider,
    reviewDateInTz,
    externalLabResults,
    resultsReceivedDateInTz,
    resultInterpretationDisplays,
    obsAttachments,
  } = await getResultsDetailsForPDF(oystehr, diagnosticReport, observations, timezone);

  const { collectedDateTime: collectionTimeFromDr, specimenReceivedDateTime } =
    getResultSpecimenInfoFromDr(diagnosticReport) ?? {};

  const collectionDateInTz = formatStringTimestampForLabs(collectionTimeFromDr, timezone);

  const specimenReceivedDateTimeInTz = formatStringTimestampForLabs(specimenReceivedDateTime, timezone);

  const externalSpecificResources: LabTypeSpecificResources = {
    type,
    specificResources: {
      testName: diagnosticReport.code.coding?.[0]?.display,
      testItemCode: getTestItemCodeFromDr(diagnosticReport),
      patient,
      diagnosticReport,
      externalLabResults,
      reviewed,
      reviewingProvider,
      reviewDateInTz,
      resultsReceivedDateInTz,
      resultInterpretations: resultInterpretationDisplays,
      attachments: obsAttachments,
      collectionDateInTz,
      specimenReceivedDateTimeInTz,
      serviceRequest,
      timezone,
    },
  };

  const dataConfig = getResultDataConfigForDrResources(externalSpecificResources, type);
  const pdfDetail = await createLabsResultsFormPDF(dataConfig, patient.id, secrets, token);

  await makeLabPdfDocumentReference({
    oystehr,
    secrets,
    type,
    pdfInfo: pdfDetail,
    patientUuid: patient.id,
    encounterID: undefined,
    related: makeRelatedForLabsPDFDocRef({ diagnosticReportIds: [diagnosticReportID] }),
    labDetails: {
      type: dataConfig.type,
      testName: dataConfig.data.testName,
      testItemCode: dataConfig.data.testItemCode,
      fillerLab: labOrganization?.name ?? '',
    },
    diagnosticReportIds: [diagnosticReportID],
    reviewed,
  });
}

export async function createExternalLabResultPDF(
  oystehr: Oystehr,
  serviceRequestID: string,
  diagnosticReport: DiagnosticReport,
  reviewed: boolean,
  secrets: Secrets | null,
  token: string
): Promise<void> {
  const {
    serviceRequest,
    patient,
    practitioner: provider,
    preSubmissionTask: pstTask,
    encounter,
    schedule,
    // labOrganization,
    observations,
    specimens,
  } = await getExternalLabOrderResourcesViaServiceRequest(oystehr, serviceRequestID);

  const locationID = serviceRequest.locationReference?.[0].reference?.replace('Location/', '');
  const activityDef = serviceRequest.contained?.find(
    (resource) => resource.resourceType === 'ActivityDefinition'
  ) as ActivityDefinition;
  const fillerLab = activityDef?.publisher;

  const timezone = getTimezoneForLabs(schedule);

  const [locationResult, pstTaskCompletionResult, resultsDetailsResult] = await Promise.allSettled([
    locationID
      ? oystehr.fhir.get<Location>({
          resourceType: 'Location',
          id: locationID,
        })
      : undefined,
    getTaskCompletedByAndWhen(oystehr, pstTask),
    getResultsDetailsForPDF(oystehr, diagnosticReport, observations, timezone),
  ]);
  const location = settledValueOrThrow(locationResult);

  if (!encounter.id) throw new Error('encounter id is undefined');
  if (!patient.id) throw new Error('patient.id is undefined');
  if (!diagnosticReport.id) throw new Error('diagnosticReport id is undefined');

  // orderSubmitDate comes back in whatever timezone was initially recorded, so probably utc
  const { reviewDate: orderSubmitDate } = settledValueOrThrow(pstTaskCompletionResult);

  const {
    reviewingProvider,
    reviewDateInTz,
    externalLabResults,
    resultsReceivedDateInTz,
    resultInterpretationDisplays,
    obsAttachments,
  } = settledValueOrThrow(resultsDetailsResult);

  const sortedSpecimens = specimens?.sort((a, b) =>
    compareDates(a.collection?.collectedDateTime, b.collection?.collectedDateTime)
  );

  // we want the earliest date, and the sort puts cruft at the end
  let specimenCollectionDate: string | undefined;
  for (let i = sortedSpecimens.length - 1; i >= 0; i--) {
    const date = sortedSpecimens[i]?.collection?.collectedDateTime;
    if (date) {
      specimenCollectionDate = date;
      break;
    }
  }

  const collectionDateInTz = formatStringTimestampForLabs(specimenCollectionDate, timezone);

  // the received date comes from the contained specimen on DiagnosticReport
  const specimenReceivedDateTime = getResultSpecimenInfoFromDr(diagnosticReport)?.specimenReceivedDateTime ?? '';
  const specimenReceivedDateTimeInTz = formatStringTimestampForLabs(specimenReceivedDateTime, timezone);

  const externalSpecificResources: LabTypeSpecificResources = {
    type: LabType.external,
    specificResources: {
      externalLabResults,
      collectionDateInTz,
      specimenReceivedDateTimeInTz,
      orderSubmitDate: formatDateTimeForLabs(orderSubmitDate, timezone),
      reviewed,
      reviewingProvider,
      reviewDateInTz,
      resultsReceivedDateInTz,
      resultInterpretations: resultInterpretationDisplays,
      attachments: obsAttachments,
      timezone,
    },
  };
  const commonResources: CommonDataConfigResources = {
    location,
    timezone,
    serviceRequest,
    patient,
    diagnosticReport,
    providerName: getFullestAvailableName(provider),
    providerNPI: getNPIIdentifier(provider)?.value,
    testName: diagnosticReport.code.coding?.[0].display,
    testItemCode: getTestItemCodeFromDr(diagnosticReport),
  };
  const dataConfig = getResultDataConfig(commonResources, externalSpecificResources);
  const pdfDetail = await createLabsResultsFormPDF(dataConfig, patient.id, secrets, token);

  await makeLabPdfDocumentReference({
    oystehr,
    secrets,
    type: 'results',
    pdfInfo: pdfDetail,
    patientUuid: patient.id,
    encounterID: encounter.id,
    related: makeRelatedForLabsPDFDocRef({ diagnosticReportIds: [diagnosticReport.id] }),
    labDetails: {
      type: dataConfig.type,
      testName: dataConfig.data.testName,
      testItemCode: dataConfig.data.testItemCode,
      fillerLab,
    },
    diagnosticReportIds: [diagnosticReport.id],
    reviewed,
  });
}

export async function createInHouseLabResultPDF(
  oystehr: Oystehr,
  serviceRequest: ServiceRequest,
  encounter: Encounter,
  patient: Patient,
  location: Location | undefined,
  schedule: Schedule,
  attendingPractitioner: Practitioner,
  attendingPractitionerName: string | undefined,
  provenance: Provenance,
  observations: Observation[],
  diagnosticReport: DiagnosticReport,
  secrets: Secrets | null,
  token: string,
  activityDefinition: ActivityDefinition,
  relatedServiceRequests: ServiceRequest[] | undefined,
  specimen: Specimen
): Promise<void> {
  console.log('starting create in-house lab result pdf');
  if (!encounter.id) throw new Error('encounter id is undefined');
  if (!patient.id) throw new Error('patient.id is undefined');

  const timezone = getTimezoneForLabs(schedule);

  const inHouseLabResults = await getFormattedInHouseLabResults(
    activityDefinition,
    observations,
    specimen,
    provenance,
    timezone,
    diagnosticReport
  );

  let additionalResultsForRelatedSrs: InHouseLabResultConfig[] = [];
  if (relatedServiceRequests) {
    console.log('configuring additional results for related tests');
    additionalResultsForRelatedSrs = await getAdditionalResultsForRelated(
      oystehr,
      relatedServiceRequests,
      activityDefinition,
      timezone
    );
  }

  const allResults = [inHouseLabResults, ...additionalResultsForRelatedSrs];
  const allResultsSorted = allResults.sort((a, b) =>
    compareDates(a.finalResultDateTime.toISO() || '', b.finalResultDateTime.toISO() || '')
  );

  const inHouseSpecificResources: LabTypeSpecificResources = {
    type: LabType.inHouse,
    specificResources: { inHouseLabResults: allResultsSorted },
  };
  const commonResources: CommonDataConfigResources = {
    location,
    timezone,
    serviceRequest,
    patient,
    diagnosticReport,
    providerName: attendingPractitionerName,
    providerNPI: getNPIIdentifier(attendingPractitioner)?.value,
    testName: activityDefinition.title,
    testItemCode: undefined, // we don't care about the codes for in house labs
  };
  const dataConfig = getResultDataConfig(commonResources, inHouseSpecificResources);

  const pdfDetail = await createLabsResultsFormPDF(dataConfig, patient.id, secrets, token);

  const diagnosticReportIdSet = new Set(allResultsSorted.map((resultConfig) => resultConfig.diagnosticReportId));
  const diagnosticReportIds = [...diagnosticReportIdSet];

  await makeLabPdfDocumentReference({
    oystehr,
    secrets,
    type: 'results',
    pdfInfo: pdfDetail,
    patientUuid: patient.id,
    encounterID: encounter.id,
    related: makeRelatedForLabsPDFDocRef({ diagnosticReportIds }),
    labDetails: {
      type: dataConfig.type,
      testName: dataConfig.data.testName,
      testItemCode: dataConfig.data.testItemCode, // we don't care about in house lab item codes
      fillerLab: undefined,
    }, // no placerLab because inhouse
    diagnosticReportIds,
    reviewed: false,
  });
}

async function getResultsDetailsForPDF(
  oystehr: Oystehr,
  diagnosticReport: DiagnosticReport,
  observations: Observation[],
  timezone: string
): Promise<{
  reviewingProvider: Practitioner | undefined;
  reviewDateInTz: string | undefined;
  resultsReceivedDateInTz: string;
  externalLabResults: ExternalLabResult[];
  resultInterpretationDisplays: string[];
  obsAttachments: ExternalLabResultAttachments;
}> {
  // todo i am pretty sure we can get these resources from an earlier call and just pass them in
  // this function is also called for pdf creation with service requests (existing logic)
  // so i will leave the refactor for later atm
  const taskSearchForFinalOrCorrected = (
    await oystehr.fhir.search<Task>({
      resourceType: 'Task',
      params: [
        {
          name: 'based-on',
          value: `DiagnosticReport/${diagnosticReport.id}`,
        },
        {
          name: 'status',
          value: 'completed,ready,in-progress',
        },
        {
          name: 'code',
          value: `${LAB_ORDER_TASK.code.reviewFinalResult},${LAB_ORDER_TASK.code.reviewCorrectedResult}`,
        },
      ],
    })
  )?.unbundle();

  const completedFinalOrCorrected = taskSearchForFinalOrCorrected.reduce((acc: Task[], task) => {
    if (task.status === 'completed') acc.push(task);
    return acc;
  }, []);

  const sortedCompletedFinalOrCorrected = completedFinalOrCorrected?.sort((a, b) =>
    compareDates(a.authoredOn, b.authoredOn)
  );

  const latestReviewTask = sortedCompletedFinalOrCorrected[0];
  console.log(`>>> in labs-results-form-pdf, this is the latestReviewTask`, latestReviewTask?.id);

  let reviewDateTime: DateTime | undefined = undefined,
    reviewingProvider = undefined;

  if (latestReviewTask) {
    if (latestReviewTask.status === 'completed') {
      ({ reviewingProvider, reviewDate: reviewDateTime } = await getTaskCompletedByAndWhen(oystehr, latestReviewTask));
    }
  }

  const resultsReceivedDateInTz = formatStringTimestampForLabs(diagnosticReport.effectiveDateTime, timezone);

  const resultInterpretationDisplays: string[] = [];
  const externalLabResults: ExternalLabResult[] = [];
  const obsAttachments: ExternalLabResultAttachments = {
    pdfAttachments: [],
    pngAttachments: [],
    jpgAttachments: [],
  };

  const filteredAndSortedObservations = filterAndSortObservations(observations, diagnosticReport);
  filteredAndSortedObservations.forEach((observation) => {
    const { labResult, interpretationDisplay, base64PdfAttachment, base64PngAttachment, base64JpgAttachment } =
      parseObservationForPDF(observation, oystehr);
    externalLabResults.push(labResult);
    if (interpretationDisplay) resultInterpretationDisplays.push(interpretationDisplay);
    if (base64PdfAttachment) obsAttachments.pdfAttachments.push(base64PdfAttachment);
    if (base64PngAttachment) obsAttachments.pngAttachments.push(base64PngAttachment);
    if (base64JpgAttachment) obsAttachments.jpgAttachments.push(base64JpgAttachment);
  });

  return {
    reviewingProvider,
    reviewDateInTz: reviewDateTime ? formatDateTimeForLabs(reviewDateTime, timezone) : undefined,
    resultsReceivedDateInTz,
    externalLabResults,
    resultInterpretationDisplays,
    obsAttachments,
  };
}

const isObrNoteObs = (obs: Observation): boolean => {
  return !!obs.code.coding?.some((c) => c.system === OYSTEHR_OBR_NOTE_CODING_SYSTEM);
};

// function to ensure the order of the observations from dr.result is preserved
function filterAndSortObservations(observations: Observation[], diagnosticReport: DiagnosticReport): Observation[] {
  const obrNotes: Observation[] = [];
  const otherObs: Observation[] = [];

  diagnosticReport.result?.forEach((obsRef) => {
    const isObs = obsRef.reference?.startsWith('Observation/');
    if (isObs) {
      const obsId = obsRef.reference?.replace('Observation/', '');
      const fhirObs = observations.find((obs) => obs.id === obsId);
      if (fhirObs) {
        const isObrNote = isObrNoteObs(fhirObs);
        if (isObrNote) {
          obrNotes.push(fhirObs);
        } else {
          otherObs.push(fhirObs);
        }
      }
    }
  });

  const sortedObservations = [...obrNotes, ...otherObs];
  return sortedObservations;
}

async function createLabsResultsFormPdfBytes(dataConfig: ResultDataConfig): Promise<Uint8Array> {
  const { type, data } = dataConfig;

  let pdfBytes: Uint8Array | undefined;
  if (type === LabType.unsolicited || type === LabType.reflex || type === LabType.external) {
    console.log('Getting pdf bytes for general external lab results');
    pdfBytes = await setUpAndDrawAllExternalLabResultTypesFormPdfBytes(dataConfig);
  } else if (type === LabType.inHouse) {
    console.log('Getting pdf bytes for in house lab results');
    pdfBytes = await createInHouseLabsResultsFormPdfBytes(data);
  }
  if (!pdfBytes) throw new Error('pdfBytes could not be drawn');
  return pdfBytes;
}

/**
 * Draws Patient Info, Location Info, Big Result Header
 * @param pdfClient
 * @param textStyles
 * @param icons
 * @param data
 * @returns
 */
async function drawCommonLabsElements(
  pdfClient: PdfClient,
  textStyles: LabsPDFTextStyleConfig,
  icons: { faxIcon: PDFImage; callIcon: PDFImage },
  data:
    | ExternalLabResultsData
    | InHouseLabResultsData
    | UnsolicitedExternalLabResultsData
    | ReflexExternalLabResultsData
): Promise<PdfClient> {
  console.log('Drawing common elements');

  const { faxIcon, callIcon } = icons;

  console.log(
    `Drawing patient name. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
  );
  if (data.patientMiddleName) {
    pdfClient.drawText(
      `${data.patientLastName}, ${data.patientFirstName}, ${data.patientMiddleName}`,
      textStyles.textBold
    );
  } else {
    pdfClient.drawText(`${data.patientLastName}, ${data.patientFirstName}`, textStyles.textBold);
  }

  console.log(
    `Drawing location name. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
  );
  pdfClient.drawText(
    `${BRANDING_CONFIG.projectName ? BRANDING_CONFIG.projectName + ' ' : ''}${data.locationName || ''}`,
    textStyles.textBoldRight
  );
  pdfClient.newLine(STANDARD_NEW_LINE);

  const locationCityStateZip = `${data.locationCity?.toUpperCase() || ''}${data.locationCity ? ', ' : ''}${
    data.locationState?.toUpperCase() || ''
  }${data.locationState ? ' ' : ''}${data.locationZip?.toUpperCase() || ''}`;

  console.log(
    `Drawing patient dob and sex. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
  );
  pdfClient.drawText(`${data.patientDOB}, ${calculateAge(data.patientDOB)} Y, ${data.patientSex}`, textStyles.text);
  console.log(
    `Drawing location city, state, zip. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
  );
  pdfClient.drawText(locationCityStateZip, textStyles.textRight);

  pdfClient.newLine(STANDARD_NEW_LINE);

  console.log(
    `Drawing patient id. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
  );
  pdfClient.drawText(`ID: ${data.patientId}`, textStyles.text);

  let margin =
    pdfClient.getRightBound() -
    pdfClient.getLeftBound() -
    ICON_STYLE.width -
    pdfClient.getTextDimensions(` ${data.locationPhone}`, textStyles.text).width -
    5;

  if (data.locationFax) {
    margin -= ICON_STYLE.width + pdfClient.getTextDimensions(` ${data.locationFax}`, textStyles.text).width + 10;
  }

  let iconStyleTemp = { ...ICON_STYLE, margin: { left: margin } };
  if (data.locationPhone) {
    console.log(
      `Drawing phone. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
    );
    pdfClient.drawImage(callIcon, iconStyleTemp, textStyles.text);
    pdfClient.drawTextSequential(` ${data.locationPhone}`, textStyles.text);
  }
  if (data.locationFax) {
    if (data.locationPhone) {
      margin = 10;
    } else {
      margin =
        pdfClient.getRightBound() -
        pdfClient.getLeftBound() -
        ICON_STYLE.width -
        pdfClient.getTextDimensions(` ${data.locationFax}`, textStyles.text).width -
        5;
    }
    iconStyleTemp = { ...iconStyleTemp, margin: { left: margin } };
    console.log(
      `Drawing fax. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
    );
    pdfClient.drawImage(faxIcon, iconStyleTemp, textStyles.text);
    pdfClient.drawTextSequential(` ${data.locationFax}`, textStyles.text);
  }

  console.log(
    `Drawing patient phone. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
  );
  pdfClient.newLine(STANDARD_NEW_LINE);
  pdfClient.drawText(data.patientPhone, textStyles.text);
  pdfClient.newLine(STANDARD_NEW_LINE);

  console.log(
    `Drawing result header. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
  );
  pdfClient.drawText('RESULT STATUS:', textStyles.subHeaderRight);
  pdfClient.newLine(STANDARD_NEW_LINE);
  pdfClient.drawText(`${data.resultStatus} RESULT`, textStyles.headerRight);
  pdfClient.newLine(STANDARD_NEW_LINE);
  pdfClient.drawSeparatedLine(SEPARATED_LINE_STYLE);

  return pdfClient;
}

/**
 * Draws "General Comments and Information" and related info
 * @param pdfClient
 * @param textStyles
 * @param data
 * @returns
 */
async function drawCommonExternalLabElements(
  pdfClient: PdfClient,
  textStyles: LabsPDFTextStyleConfig,
  data: ExternalLabResultsData | ReflexExternalLabResultsData | UnsolicitedExternalLabResultsData
): Promise<PdfClient> {
  console.log('Drawing common external lab elements');

  pdfClient.drawText(`GENERAL COMMENTS AND INFORMATION`, textStyles.textBold);
  pdfClient.newLine(STANDARD_NEW_LINE);
  let sectionHasContent = false;

  if (data.clinicalInfo) {
    console.log('Drawing Clinical info');
    sectionHasContent = true;

    pdfClient.drawText('Clinical Info:', textStyles.textBold);
    pdfClient.newLine(STANDARD_NEW_LINE);

    // adding a little bit of a left indent for clinical info which could be multiple lines
    pdfClient.drawTextSequential(data.clinicalInfo, textStyles.text, {
      leftBound: 50,
      rightBound: pdfClient.getRightBound(),
    });
    pdfClient.newLine(STANDARD_NEW_LINE);
    pdfClient.newLine(STANDARD_NEW_LINE);
  }

  if (data.fastingStatus) {
    console.log('Drawing fasting status');
    sectionHasContent = true;
    pdfClient = drawFieldLine(pdfClient, textStyles, 'Fasting Status: ', data.fastingStatus);
    pdfClient.newLine(STANDARD_NEW_LINE);
  }

  if (data.resultSpecimenInfo) {
    console.log('Drawing result specimen info', JSON.stringify(data.resultSpecimenInfo));
    if (data.resultSpecimenInfo.quantityString || data.resultSpecimenInfo.bodySite) sectionHasContent = true;

    if (data.resultSpecimenInfo.quantityString) {
      console.log('Drawing specimen quantity/volume info');
      pdfClient = drawFieldLine(
        pdfClient,
        textStyles,
        'Specimen Volume:',
        `${data.resultSpecimenInfo.quantityString}${
          data.resultSpecimenInfo.unit ? ` ${data.resultSpecimenInfo.unit}` : ''
        }`
      );
      pdfClient.newLine(STANDARD_NEW_LINE);
    }

    if (data.resultSpecimenInfo.bodySite) {
      console.log('Drawing specimen bodysite info');
      pdfClient = drawFieldLine(pdfClient, textStyles, 'Specimen Source:', data.resultSpecimenInfo.bodySite);
      pdfClient.newLine(STANDARD_NEW_LINE);
    }
  }

  if ((data.fastingStatus || data.resultSpecimenInfo) && sectionHasContent) {
    pdfClient.newLine(STANDARD_NEW_LINE);
  }

  if (data.patientVisitNote) {
    console.log('Drawing patient visit note');
    sectionHasContent = true;

    pdfClient.drawText('General Notes:', textStyles.textBold);
    pdfClient.newLine(STANDARD_NEW_LINE);

    // adding a little bit of a left indent for clinical info which could be multiple lines
    pdfClient.drawTextSequential(data.patientVisitNote, textStyles.text, {
      leftBound: LABS_PDF_LEFT_INDENTATION_XPOS,
      rightBound: pdfClient.getRightBound(),
    });
    pdfClient.newLine(STANDARD_NEW_LINE);
  }

  if (!sectionHasContent) {
    pdfClient.drawText('None', textStyles.text);
    pdfClient.newLine(STANDARD_NEW_LINE);
  }

  pdfClient.drawSeparatedLine(SEPARATED_LINE_STYLE);
  return pdfClient;
}

async function setUpAndDrawAllExternalLabResultTypesFormPdfBytes(
  dataConfig: ResultDataConfig
): Promise<Uint8Array | undefined> {
  console.log('Setting up common external lab elements');
  const { data, type } = dataConfig;

  // make typescript happy and make sure the data isn't for inHouse
  if (type === LabType.inHouse) {
    console.error('Tried to make general external labs results but received in house lab data');
    return undefined;
  }

  const clientInfo = await getPdfClientForLabsPDFs();
  const { callIcon, faxIcon, textStyles, initialPageStyles } = clientInfo;
  let pdfClient = clientInfo.pdfClient;

  const drawRowHelper = (data: { col1: string; col2: string }): void => {
    const wideColumn = (pdfClient.getRightBound() - pdfClient.getLeftBound() - 20) / 2;
    const columnConstants: { [key: string]: { startXPos: number; width: number } } = {
      column1: { startXPos: pdfClient.getLeftBound(), width: wideColumn },
      column2: { startXPos: pdfClient.getLeftBound() + wideColumn + 20, width: wideColumn },
    };

    pdfClient.drawVariableWidthColumns(
      [
        {
          startXPos: columnConstants.column1.startXPos,
          width: columnConstants.column1.width,
          content: data.col1,
          textStyle: textStyles.pageHeaderGrey,
        },
        {
          startXPos: columnConstants.column2.startXPos,
          width: columnConstants.column2.width,
          content: data.col2,
          textStyle: textStyles.pageHeaderGrey,
        },
      ],
      pdfClient.getY(),
      pdfClient.getCurrentPageIndex()
    );

    pdfClient.newLine(STANDARD_NEW_LINE - 4);
  };

  // This is header of each page
  const drawLabsHeader = (): void => {
    console.log(
      `Drawing external labs header on page ${pdfClient.getCurrentPageIndex() + 1}. currYPos is ${pdfClient.getY()}`
    );

    const getReqNumOrAltFillerId = (): string => {
      if (data.alternatePlacerId) return data.alternatePlacerId;
      else if (type !== LabType.unsolicited) return data.orderNumber;
      else return 'N/A';
    };

    drawRowHelper({
      col1: `Patient Name: ${data.patientLastName}, ${data.patientFirstName}${
        data.patientMiddleName ? `, ${data.patientMiddleName}` : ''
      }`,
      col2: `Req #: ${getReqNumOrAltFillerId()}`,
    });

    drawRowHelper({
      col1: `DOB: ${data.patientDOB}`,
      col2: `Accession #: ${data.accessionNumber}`,
    });

    drawRowHelper({
      col1: `Age: ${calculateAge(data.patientDOB)} Y`, // TODO LABS: what if this is an infant, is Y appropriate. I think the labs label has a better helper for this
      col2: `Client ID: ${data.accountNumber}`,
    });

    drawRowHelper({
      col1: `Sex: ${data.patientSex}`,
      col2: `Collected Date & Time: ${data.collectionDateInTz ? data.collectionDateInTz : ''}`,
    });

    drawRowHelper({
      col1: `Patient ID: ${data.patientId}`,
      col2: `Received Date & Time: ${data.specimenReceivedDateTimeInTz ? data.specimenReceivedDateTimeInTz : ''}`,
    });

    drawRowHelper({
      col1: `Ordering Phys.: ${data.providerName}`,
      col2: `Result Status: ${data.resultStatus}`,
    });

    drawRowHelper({
      col1: `NPI: ${data.providerNPI}`,
      col2: `Reported Date & Time: ${data.resultsReceivedDateInTz}`,
    });

    pdfClient.drawSeparatedLine({ ...SEPARATED_LINE_STYLE, thickness: 2, color: LAB_PDF_STYLES.color.purple });
  };

  // We can't set this headline in initial styles, so we draw it and add
  // it as a header for all subsequent pages to set automatically
  drawLabsHeader();
  const pageStylesWithHeadline: PageStyles = {
    ...initialPageStyles.initialPage,
    setHeadline: drawLabsHeader,
  };
  pdfClient.setPageStyles(pageStylesWithHeadline);

  // Now we can actually start putting content down
  pdfClient = await drawCommonLabsElements(pdfClient, textStyles, { callIcon, faxIcon }, data);
  pdfClient = await drawCommonExternalLabElements(pdfClient, textStyles, data);

  if (type === LabType.external) {
    console.log('Getting pdf bytes for external lab results');
    return await createExternalLabsResultsFormPdfBytes(pdfClient, textStyles, data);
  } else if (type === LabType.unsolicited || type === LabType.reflex) {
    console.log('Getting pdf bytes for unsolicited or reflex external lab results');
    return await createDiagnosticReportExternalLabsResultsFormPdfBytes(pdfClient, textStyles, data);
  } else {
    // this is an issue
    console.error('Received unknown external lab data type. Unable to setUpAndDraw remaining content');
    return undefined;
  }
}

async function createDiagnosticReportExternalLabsResultsFormPdfBytes(
  pdfClient: PdfClient,
  textStyles: LabsPDFTextStyleConfig,
  data: UnsolicitedExternalLabResultsData | ReflexExternalLabResultsData
): Promise<Uint8Array> {
  // we may map physician info in the future
  // console.log(
  //   `Drawing requesting physician. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
  // );
  // pdfClient = drawFieldLine(pdfClient, textStyles, 'Requesting Physician:', data.providerName);
  // pdfClient.newLine(STANDARD_NEW_LINE);

  drawTestNameHeader(data.testName, data.testItemCode, pdfClient, textStyles);

  console.log(
    `Drawing results. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
  );
  for (const labResult of data.externalLabResults) {
    writeResultDetailLinesInPdf(pdfClient, labResult, textStyles);
  }

  pdfClient.newLine(STANDARD_NEW_LINE);
  pdfClient.drawSeparatedLine(SEPARATED_LINE_STYLE);
  pdfClient.newLine(STANDARD_NEW_LINE);

  // Reviewed by
  if (data.reviewed) {
    console.log(
      `Drawing reviewed by. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
    );
    pdfClient.drawSeparatedLine(SEPARATED_LINE_STYLE);
    pdfClient.newLine(STANDARD_NEW_LINE);
    const name = data.reviewingProvider ? getFullestAvailableName(data.reviewingProvider) : '';
    pdfClient = drawFieldLine(pdfClient, textStyles, `Reviewed: ${data.reviewDateInTz} by`, name || '');
  }

  const { pdfAttachments, pngAttachments, jpgAttachments } = data.attachments;
  if (pdfAttachments.length > 0) {
    for (const attachmentString of pdfAttachments) {
      await pdfClient.embedPdfFromBase64(attachmentString);
    }
  }
  if (pngAttachments.length > 0) {
    for (const pngAttachmentString of pngAttachments) {
      await pdfClient.embedImageFromBase64(pngAttachmentString, 'PNG');
    }
  }
  if (jpgAttachments.length > 0) {
    for (const jpgAttachmentString of jpgAttachments) {
      await pdfClient.embedImageFromBase64(jpgAttachmentString, 'JPG');
    }
  }

  pdfClient.numberPages(textStyles.pageNumber);
  return await pdfClient.save();
}

async function createExternalLabsResultsFormPdfBytes(
  pdfClient: PdfClient,
  textStyles: LabsPDFTextStyleConfig,
  data: ExternalLabResultsData
): Promise<Uint8Array> {
  console.log(
    `Drawing diagnoses. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
  );
  pdfClient = drawFieldLine(
    pdfClient,
    textStyles,
    'Dx:',
    data.orderAssessments.map((assessment) => `${assessment.code} (${assessment.name})`).join('; ')
  );

  drawTestNameHeader(data.testName, data.testItemCode, pdfClient, textStyles);

  console.log(
    `Drawing results. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
  );
  for (const labResult of data.externalLabResults) {
    writeResultDetailLinesInPdf(pdfClient, labResult, textStyles);
  }

  pdfClient.newLine(STANDARD_NEW_LINE);
  pdfClient.drawSeparatedLine(SEPARATED_LINE_STYLE);
  pdfClient.newLine(STANDARD_NEW_LINE);

  // Reviewed by
  if (data.reviewed) {
    console.log(
      `Drawing reviewed by. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
    );
    pdfClient.drawSeparatedLine(SEPARATED_LINE_STYLE);
    pdfClient.newLine(STANDARD_NEW_LINE);
    const name = data.reviewingProvider ? getFullestAvailableName(data.reviewingProvider) : '';
    pdfClient = drawFieldLine(pdfClient, textStyles, `Reviewed: ${data.reviewDateInTz} by`, name || '');
  }

  const { pdfAttachments, pngAttachments, jpgAttachments } = data.attachments;
  if (pdfAttachments.length > 0) {
    for (const attachmentString of pdfAttachments) {
      await pdfClient.embedPdfFromBase64(attachmentString);
    }
  }
  if (pngAttachments.length > 0) {
    for (const pngAttachmentString of pngAttachments) {
      await pdfClient.embedImageFromBase64(pngAttachmentString, 'PNG');
    }
  }
  if (jpgAttachments.length > 0) {
    for (const jpgAttachmentString of jpgAttachments) {
      await pdfClient.embedImageFromBase64(jpgAttachmentString, 'JPG');
    }
  }

  pdfClient.numberPages(textStyles.pageNumber);

  return await pdfClient.save();
}

async function createInHouseLabsResultsFormPdfBytes(data: InHouseLabResultsData): Promise<Uint8Array> {
  const clientInfo = await getPdfClientForLabsPDFs();
  const { callIcon, faxIcon, textStyles } = clientInfo;
  let pdfClient = clientInfo.pdfClient;

  pdfClient = await drawCommonLabsElements(pdfClient, textStyles, { callIcon, faxIcon }, data);

  // Order details
  pdfClient = drawFieldLine(pdfClient, textStyles, 'Order Number:', data.serviceRequestID);
  pdfClient.newLine(STANDARD_FONT_SIZE + 4);
  pdfClient = drawFieldLine(pdfClient, textStyles, 'Ordering Physician:', data.providerName);
  pdfClient.newLine(STANDARD_FONT_SIZE + 4);
  pdfClient = drawFieldLine(pdfClient, textStyles, 'Order Date:', data.orderCreateDate);
  pdfClient.newLine(STANDARD_FONT_SIZE + 4);
  pdfClient.drawText('IQC Valid', textStyles.textBold);
  pdfClient.newLine(STANDARD_FONT_SIZE + 4);

  pdfClient.drawSeparatedLine(SEPARATED_LINE_STYLE);

  pdfClient = drawFieldLine(
    pdfClient,
    textStyles,
    'Dx:',
    data.orderAssessments.length
      ? data.orderAssessments.map((assessment) => `${assessment.code} (${assessment.name})`).join('; ')
      : 'Not specified'
  );
  pdfClient.newLine(30);

  for (const labResult of data.inHouseLabResults) {
    pdfClient.drawText(labResult.testName.toUpperCase(), textStyles.header);

    pdfClient = drawFieldLine(pdfClient, textStyles, 'Specimen source:', labResult.specimenSource);
    pdfClient.newLine(STANDARD_FONT_SIZE);

    pdfClient.newLine(STANDARD_NEW_LINE);
    pdfClient.drawSeparatedLine(SEPARATED_LINE_STYLE);

    const resultHasUnits = labResult.results.some((result) => result.units);
    pdfClient = drawFourColumnText(
      pdfClient,
      textStyles,
      { name: 'NAME', startXPos: pdfClient.getLeftBound() },
      { name: 'VALUE', startXPos: 230 },
      { name: resultHasUnits ? 'UNITS' : '', startXPos: 350 },
      { name: 'REFERENCE RANGE', startXPos: 410 }
    );
    pdfClient.newLine(STANDARD_NEW_LINE);
    pdfClient.drawSeparatedLine(SEPARATED_LINE_STYLE);
    for (const resultDetail of labResult.results) {
      let resultRange = undefined;
      if (resultDetail.rangeString) {
        resultRange = resultDetail.rangeString.join(', ');
      } else if (resultDetail.rangeQuantity) {
        resultRange = quantityRangeFormat(resultDetail.rangeQuantity);
      } else {
        resultRange = '';
      }

      const valueStringToWrite =
        resultDetail.value === IN_HOUSE_LAB_OD_NULL_OPTION_CONFIG.valueCode ? 'Inconclusive' : resultDetail.value;
      pdfClient = drawFourColumnText(
        pdfClient,
        textStyles,
        { name: resultDetail.name, startXPos: pdfClient.getLeftBound() },
        { name: valueStringToWrite || '', startXPos: 230 },
        { name: resultDetail.units || '', startXPos: 350 },
        { name: resultRange, startXPos: 410 },
        getInHouseResultRowDisplayColor(resultDetail)
      );
      pdfClient.newLine(STANDARD_NEW_LINE);
      pdfClient.drawSeparatedLine(SEPARATED_LINE_STYLE);
    }
    pdfClient.newLine(3);
    pdfClient = drawFieldLineRight(pdfClient, textStyles, 'Collection Date:', labResult.collectionDate);
    pdfClient.newLine(STANDARD_FONT_SIZE + 3);
    pdfClient = drawFieldLineRight(
      pdfClient,
      textStyles,
      'Results Date:',
      formatDateTimeForLabs(labResult.finalResultDateTime, data.timezone)
    );
    pdfClient.newLine(30);
  }

  pdfClient.numberPages(textStyles.pageNumber);

  return await pdfClient.save();
}

// function getResultValueToDisplay(resultInterpretations: string[]): string {
//   const resultInterpretationsLen = resultInterpretations?.length;
//   if (resultInterpretationsLen === 0) {
//     return '';
//   }
//   if (resultInterpretationsLen === 1) {
//     return resultInterpretations[0].toUpperCase();
//   } else {
//     return 'See below for details';
//   }
// }

function getResultRowDisplayColor(resultInterpretations: string[]): Color {
  if (resultInterpretations.every((interpretation) => interpretation.toUpperCase() === 'NORMAL')) {
    // return colors.black;
    return LAB_PDF_STYLES.color.black;
  } else {
    return LAB_PDF_STYLES.color.red;
  }
}

function getInHouseResultRowDisplayColor(labResult: InHouseLabResult): Color {
  console.log('>>>in getInHouseResultRowDisplayColor, this is the result', labResult);
  const { interpretationCoding } = labResult;
  if (interpretationCoding?.code === OBSERVATION_CODES.ABNORMAL) {
    return LAB_PDF_STYLES.color.red;
  }
  return LAB_PDF_STYLES.color.black;
}

async function uploadPDF(pdfBytes: Uint8Array, token: string, baseFileUrl: string): Promise<void> {
  const presignedUrl = await createPresignedUrl(token, baseFileUrl, 'upload');
  await uploadObjectToZ3(pdfBytes, presignedUrl);
}

async function createLabsResultsFormPDF(
  dataConfig: ResultDataConfig,
  patientUuid: string,
  secrets: Secrets | null,
  token: string
): Promise<PdfInfo> {
  console.log('Creating labs order form pdf bytes');
  const pdfBytes = await createLabsResultsFormPdfBytes(dataConfig).catch((error) => {
    throw new Error('failed creating labs order form pdfBytes: ' + error.message);
  });

  console.debug(`Created external labs order form pdf bytes`);
  const bucketName = BUCKET_NAMES.LABS;
  let fileName = undefined;
  const { type, data } = dataConfig;
  if (type === LabType.external || type === LabType.unsolicited || type === LabType.reflex) {
    fileName = generateLabResultFileName(
      type,
      dataConfig.data.testName,
      dataConfig.data.dateIncludedInFileName,
      data.resultStatus,
      !!data.reviewed
    );
  } else if (type === 'in-house') {
    fileName = `${IN_HOUSE_LAB_RESULT_PDF_BASE_NAME}-${getLabFileName(dataConfig.data.testName)}-${DateTime.fromISO(
      dataConfig.data.dateIncludedInFileName
    ).toFormat('yyyy-MM-dd')}-${dataConfig.data.resultStatus}.pdf`;
  } else {
    throw new Error(`lab type is unexpected ${type}`);
  }
  console.log('Creating base file url');
  const baseFileUrl = makeZ3Url({ secrets, fileName, bucketName, patientID: patientUuid });
  console.log('Uploading file to bucket');
  await uploadPDF(pdfBytes, token, baseFileUrl).catch((error) => {
    throw new Error('failed uploading pdf to z3: ' + error.message);
  });

  return { title: fileName, uploadURL: baseFileUrl };
}

function generateLabResultFileName(
  type: string,
  testName: string,
  dateIncludedInFileName: string,
  resultStatus: string,
  reviewed: boolean
): string {
  const typeForUrl = (() => {
    switch (type) {
      case 'unsolicited':
        return 'Unsolicited-';
      case 'reflex':
        return 'Reflex-';
      default:
        return '';
    }
  })();
  const formattedTestName = testName ? `-${getLabFileName(testName)}` : '';
  const formattedDate = dateIncludedInFileName
    ? `-${DateTime.fromISO(dateIncludedInFileName).toFormat('yyyy-MM-dd')}`
    : '';
  const reviewStatus = (() => {
    if (resultStatus === 'preliminary') return '';
    // cSpell:disable-next unreviewed
    return reviewed ? '-reviewed' : '-unreviewed';
  })();

  return `${typeForUrl}${EXTERNAL_LAB_RESULT_PDF_BASE_NAME}${formattedTestName}${formattedDate}-${resultStatus}${reviewStatus}.pdf`;
}

export async function makeLabPdfDocumentReference({
  oystehr,
  secrets,
  type,
  pdfInfo,
  patientUuid,
  encounterID,
  related,
  labDetails,
  diagnosticReportIds,
  reviewed,
}: {
  oystehr: Oystehr;
  secrets: Secrets | null;
  type: 'order' | 'results' | LabDrTypeTagCode;
  pdfInfo: PdfInfo;
  patientUuid: string;
  encounterID: string | undefined; // will be undefined for unsolicited results;
  related: Reference[];
  diagnosticReportIds?: string[];
  reviewed?: boolean;
  labDetails?: { type: LabType; testName: string; testItemCode: string | undefined; fillerLab: string | undefined }; // will only be passed in for results (not orders)
}): Promise<DocumentReference> {
  const typeIsLabDrTypeTagCode = isLabDrTypeTagCode(type);
  if (!typeIsLabDrTypeTagCode && !encounterID) {
    throw Error('encounterID is required for solicited results and order document references');
  }

  let docType;
  if (type === 'results' || typeIsLabDrTypeTagCode) {
    docType = {
      coding: [LAB_RESULT_DOC_REF_CODING_CODE],
      text: 'Lab result document',
    };
  } else if (type === 'order') {
    docType = {
      coding: [LAB_ORDER_DOC_REF_CODING_CODE],
      text: 'Lab order document',
    };
  } else {
    throw new Error('Invalid type of lab document');
  }
  // this function is also called for creating order pdfs which will not have a DR
  const searchParams = diagnosticReportIds
    ? [{ name: 'related', value: `${diagnosticReportIds.map((drId) => `DiagnosticReport/${drId}`).join(',')}` }]
    : [{ name: 'subject', value: `Patient/${patientUuid}` }];

  const docRefContext: DocumentReference['context'] = {
    related,
  };
  if (encounterID) {
    docRefContext.encounter = [{ reference: `Encounter/${encounterID}` }];
  }

  const labListResource = await getLabListResource(oystehr, patientUuid, secrets, pdfInfo.title);

  const { docRefs } = await createFilesDocumentReferences({
    files: [
      {
        url: pdfInfo.uploadURL,
        title: pdfInfo.title,
      },
    ],
    type: docType,
    references: {
      subject: {
        reference: `Patient/${patientUuid}`,
      },
      context: docRefContext,
    },
    docStatus: !reviewed ? 'preliminary' : 'final',
    dateCreated: DateTime.now().setZone('UTC').toISO() ?? '',
    oystehr,
    generateUUID: randomUUID,
    meta: labDetails ? makeLabResultDocRefMeta(labDetails) : undefined,
    searchParams,
    listResources: labListResource ? [labListResource] : [], // when passed as empty, the doc will not be added to the patient labs folder
  });

  console.log(
    'Got these lab DocRefs back from createFilesDocumentReferences: ',
    docRefs.map((dr) => `DocumentReference/${dr.id}`)
  );
  return docRefs[0];
}

type LabDocRelatedReferenceInput = { serviceRequestIds: string[] } | { diagnosticReportIds: string[] };
export const makeRelatedForLabsPDFDocRef = (input: LabDocRelatedReferenceInput): Reference[] => {
  if ('serviceRequestIds' in input) {
    return input.serviceRequestIds.map((id) => ({
      reference: `ServiceRequest/${id}`,
    }));
  } else {
    return input.diagnosticReportIds.map((drId) => ({ reference: `DiagnosticReport/${drId}` }));
  }
};

const getFormattedInHouseLabResults = async (
  activityDefinition: ActivityDefinition,
  observations: Observation[],
  specimen: Specimen,
  provenance: Provenance,
  timezone: string,
  diagnosticReport: DiagnosticReport
): Promise<InHouseLabResultConfig> => {
  if (!diagnosticReport.id) {
    throw new Error(`This diagnostic report is misconfigured: ${JSON.stringify(diagnosticReport)}`);
  }
  if (!specimen?.collection?.collectedDateTime) {
    throw new Error('in-house lab collection date is not defined');
  }

  const specimenSource =
    specimen?.collection?.bodySite?.coding?.map((coding) => coding.display).join(', ') || 'Not provided';
  const finalResultDateTime = DateTime.fromISO(provenance.recorded);

  const collectionDate = formatStringTimestampForLabs(specimen.collection.collectedDateTime, timezone);

  const results: InHouseLabResult[] = [];
  const components = convertActivityDefinitionToDataEntryTestItem(activityDefinition, observations).components;
  const componentsAll = components.type === 'grouped' || components.type === 'radio' ? components.components : [];
  const interpretationByComponentIdMap = new Map<string, Coding | undefined>(
    observations
      .map((ob) => {
        const componentId = ob.extension
          ?.find((ext) => ext.url === IN_HOUSE_OBS_DEF_ID_SYSTEM && ext.valueString)
          ?.valueString?.replace(/^#/, '');

        console.log('this is the componentId for the map', componentId);

        if (!componentId) return undefined;

        const interpretationCoding = ob.interpretation
          ?.flatMap((interp) => interp.coding ?? [])
          .find((coding) => coding.system === OBSERVATION_INTERPRETATION_SYSTEM);

        return [componentId, interpretationCoding];
      })
      .filter((entry): entry is [string, Coding | undefined] => entry !== undefined)
  );

  componentsAll.forEach((item) => {
    const interpretationFromObs = interpretationByComponentIdMap.get(item.observationDefinitionId);
    console.log('this is the interpretationFromObs for componentName', item.componentName, interpretationFromObs);
    if (item.dataType === 'CodeableConcept') {
      results.push({
        name: item.componentName,
        type: item.dataType,
        value: item.result?.entry !== undefined ? item.result?.entry : '',
        units: item.unit,
        rangeString: item.valueSet
          .filter((value) => !item.abnormalValues.map((val) => val.code).includes(value.code))
          .map((value) => value.display),
        interpretationCoding: interpretationFromObs,
      });
    } else if (item.dataType === 'Quantity') {
      results.push({
        name: item.componentName,
        type: item.dataType,
        value: item.result?.entry,
        units: item.unit,
        rangeQuantity: item,
        interpretationCoding: interpretationFromObs,
      });
    } else if (item.dataType === 'string') {
      results.push({
        name: item.componentName,
        type: item.dataType,
        value: item.result?.entry,
        interpretationCoding: interpretationFromObs,
      });
    }
  });

  const resultConfig: InHouseLabResultConfig = {
    collectionDate,
    finalResultDateTime,
    specimenSource,
    results,
    testName: activityDefinition.title || '',
    diagnosticReportId: diagnosticReport.id,
  };

  return resultConfig;
};

const getAdditionalResultsForRelated = async (
  oystehr: Oystehr,
  relatedSRs: ServiceRequest[],
  activityDefinition: ActivityDefinition,
  timezone: string
): Promise<InHouseLabResultConfig[]> => {
  const { additionalActivityDefinitions, srResourceMap } = await fetchResultResourcesForRelatedServiceRequest(
    oystehr,
    relatedSRs
  );
  const configs: InHouseLabResultConfig[] = [];

  for (const [srId, resources] of Object.entries(srResourceMap)) {
    const { diagnosticReports, observations, specimens, relatedAdUrlCanonicalUrl, provenances } = resources;

    const resultEntryProvenances = provenances.filter((provenance) => provenanceIsInHouseLabResultEntry(provenance));
    const mostRecentResultEntryProvenance = resultEntryProvenances.sort(
      (a, b) => DateTime.fromISO(b.recorded).toMillis() - DateTime.fromISO(a.recorded).toMillis()
    )[0];

    const specimen = specimens[0];

    if (!mostRecentResultEntryProvenance || !specimen) {
      throw new Error(`issue getting resultEntryProvenance or specimen for repeat service request: ${srId}`);
    }

    let relatedAd = activityDefinition;
    if (relatedAdUrlCanonicalUrl) {
      if (relatedAdUrlCanonicalUrl !== `${activityDefinition.url}|${activityDefinition.version}`) {
        additionalActivityDefinitions.forEach((AD) => {
          const canonicalUrl = `${AD.url}|${AD.version}`;
          if (relatedAdUrlCanonicalUrl === canonicalUrl) {
            relatedAd = AD;
          }
        });
      }
    }

    if (diagnosticReports.length !== 1) {
      throw new Error(
        `There is an unexpected number of diagnostic reports for ServiceRequest/${srId}. DRs: ${diagnosticReports
          .map((dr) => `DiagnosticReport/${dr.id}`)
          .join(' ')}`
      );
    }

    const config = await getFormattedInHouseLabResults(
      relatedAd,
      observations,
      specimen,
      mostRecentResultEntryProvenance,
      timezone,
      diagnosticReports[0]
    );
    configs.push(config);
  }
  return configs;
};

export const parseObservationForPDF = (
  observation: Observation,
  oystehr: Oystehr
): {
  labResult: ExternalLabResult;
  interpretationDisplay: string | undefined;
  base64PdfAttachment?: string;
  base64PngAttachment?: string;
  base64JpgAttachment?: string;
} => {
  console.log('parsing observation for pdf', observation.id);
  const base64PdfAttachment = checkObsForAttachment(observation, OYSTEHR_OBS_CONTENT_TYPES.pdf);
  const base64PngAttachment = checkObsForAttachment(observation, OYSTEHR_OBS_CONTENT_TYPES.image, ['PNG']);
  const base64JpgAttachment = checkObsForAttachment(observation, OYSTEHR_OBS_CONTENT_TYPES.image, ['JPG', 'JPEG']);
  if (base64PdfAttachment || base64PngAttachment || base64JpgAttachment) {
    const initialText = base64PdfAttachment ? 'A pdf' : 'An image';
    const attachmentResult: ExternalLabResult = {
      resultCodeAndDisplay: '',
      loincCodeAndDisplay: '',
      snomedDisplay: '',
      resultValue: '',
      attachmentText: `${initialText} attachment is included at the end of this document`,
      observationStatus: observation.status,
      additionalLabCode: getAdditionalLabCode(observation),
    };
    return {
      labResult: attachmentResult,
      interpretationDisplay: undefined,
      base64PdfAttachment,
      base64PngAttachment,
      base64JpgAttachment,
    };
  }

  const interpretationDisplay = observation.interpretation?.[0].coding?.[0].display;
  let value = undefined;
  if (observation.valueQuantity) {
    const valueWithPrecision = observation.valueQuantity.extension?.find(
      (ext) => ext.url === LAB_OBS_VALUE_WITH_PRECISION_EXT
    )?.valueString;

    if (valueWithPrecision !== undefined) {
      value = `${valueWithPrecision} ${observation.valueQuantity?.code || ''}`;
    } else {
      value = `${observation.valueQuantity?.value !== undefined ? observation.valueQuantity.value : ''} ${
        observation.valueQuantity?.code || ''
      }`;
    }

    // Some labs like Quest send comparators for their quantity values, like >100
    const comparator = observation.valueQuantity.comparator;
    if (comparator) value = `${comparator}${value}`;
  } else if (observation.valueString) {
    value = observation.valueString;
  } else if (observation.valueCodeableConcept) {
    // when it's a codeable concept, oystehr writes OBX-5 in coding.code, and then if there was also a note, we stick it in display as well as in observation.note
    // so as a result, you end up with duplicated info. so we'll split it out based on whether or not there's a note
    if (observation.note?.length) {
      value = observation.valueCodeableConcept.coding?.find((coding) => coding.code)?.code || '';
    } else {
      value = observation.valueCodeableConcept.coding?.map((coding) => coding.display).join(', ') || '';
    }
  } else if (observation.valueRange) {
    // some labs like Quest send values like "4-6" as a range
    const formatRangeValue = (rangeVal: Quantity | undefined): string => {
      if (!rangeVal) return '';
      return `${rangeVal.value ?? ''}${rangeVal.code ? `${rangeVal.code}` : ''}`;
    };

    const rangeLow = observation.valueRange.low;
    const rangeHigh = observation.valueRange.high;
    if (!rangeLow) console.warn(`Observation/${observation.id} had a missing valueRange.low`);
    if (!rangeHigh) console.warn(`Observation/${observation.id} had a missing valueRange.high`);

    value = `${formatRangeValue(rangeLow)}-${formatRangeValue(rangeHigh)}`;
  } else if (observation.valueRatio) {
    // some labs like Quest send ratios this way. We could get a value like 1:180 for a titer, or something like 7/8.
    // check the extension for the separator

    const formatRatioValue = (ratioVal: Quantity | undefined, includeUnit: boolean): string => {
      if (!ratioVal) return '';
      return `${ratioVal.value?.toString() ?? 'Unknown'}${includeUnit && ratioVal.code ? ` ${ratioVal.code}` : ''}`;
    };

    const separator = observation.valueRatio.extension?.find(
      (ext) => ext.url === OYSTEHR_LABS_OBSERVATION_RATIO_SEPARATOR_EXT_URL && ext.valueCode
    )?.valueCode;
    const numerator = observation.valueRatio.numerator;
    const numeratorComparator = observation.valueRatio.numerator?.comparator;
    const denominator = observation.valueRatio.denominator;
    if (!numerator) console.warn(`Observation/${observation.id} had a missing valueRatio.numerator`);
    if (!denominator) console.warn(`Observation/${observation.id} had a missing valueRatio.denominator`);

    // if the units are the same, we will consolidate them.
    // Otherwise we'll render the unit for both the numerator and denominator
    const includeUnitOnEach = numerator?.code !== denominator?.code;

    // if the units are the same, can just grab one to consolidate
    // we consolidate the unit because otherwise you end up with "1 titer : 180 titer" which isn't correct
    const consolidatedUnit = numerator?.code;

    value = `${numeratorComparator ?? ''}${formatRatioValue(numerator, includeUnitOnEach)}${
      separator ?? ' '
    }${formatRatioValue(denominator, includeUnitOnEach)}${
      !includeUnitOnEach && consolidatedUnit ? ` ${consolidatedUnit}` : ''
    }`;
  } else if (!isObrNoteObs(observation)) {
    console.error(`Observation/${observation.id} has an unrecognized value type`);
  }

  const referenceRangeText = observation.referenceRange
    ? observation.referenceRange
        .reduce((acc, refRange) => {
          if (refRange.text) {
            acc.push(refRange.text);
          }
          return acc;
        }, [] as string[])
        .join('. ')
    : undefined;

  let resultCodeCodings: Coding[] | undefined;
  let resultLoincCodings: Coding[] | undefined;
  let resultSnomedDisplays: string[] | undefined;
  observation.code.coding?.forEach((coding) => {
    if (coding.system === `http://loinc.org`) {
      if (resultLoincCodings !== undefined) {
        console.info(`Found multiple loinc codings in Observation/${observation.id} code`);
        resultLoincCodings.push(coding);
        return;
      }
      resultLoincCodings = [coding];
    } else if (coding.system === LABCORP_SNOMED_CODE_SYSTEM && coding.display) {
      // labcorp doesn't want to see the actual code, just the display
      if (resultSnomedDisplays !== undefined) {
        console.info(`Found multiple snomed codings in Observation/${observation.id} code`);
        resultSnomedDisplays.push(coding.display);
        return;
      }
      resultSnomedDisplays = [coding.display];
    } else if (
      ![OYSTEHR_OBR_NOTE_CODING_SYSTEM, OYSTEHR_LABS_ADDITIONAL_LAB_CODE_SYSTEM].includes(coding.system || '')
    ) {
      if (resultCodeCodings !== undefined) {
        console.info(`Found multiple code codings in Observation/${observation.id} code`);
        resultCodeCodings.push(coding);
        return;
      }
      resultCodeCodings = [coding];
    }
  });

  const formatResultCodeAndDisplay = (coding: Coding): string => {
    if (!coding.code) return '';
    return `${coding.code}${coding.display ? ` (${coding.display})` : ''}`;
  };

  const resultCodesAndDisplays = resultCodeCodings?.map((coding) => formatResultCodeAndDisplay(coding)).join(', ');
  const loincCodesAndDisplays = resultLoincCodings?.map((coding) => formatResultCodeAndDisplay(coding)).join(', ');
  const snomedDisplays = resultSnomedDisplays?.join(', ');

  const labResult: ExternalLabResult = {
    resultCodeAndDisplay: resultCodesAndDisplays || '',
    loincCodeAndDisplay: loincCodesAndDisplays || '',
    snomedDisplay: snomedDisplays || '',
    resultInterpretation: observation.interpretation?.[0].coding?.[0].code,
    resultInterpretationDisplay: interpretationDisplay,
    resultValue: value || '',
    referenceRangeText,
    resultNotes: observation.note?.map((note) => note.text),
    performingLabName: getPerformingLabNameFromObs(observation),
    performingLabAddress: getPerformingLabAddressFromObs(observation, oystehr),
    performingLabPhone: getPerformingLabPhoneFromObs(observation),
    performingLabDirectorFullName: getPerformingLabDirectorNameFromObs(observation, oystehr),
    observationStatus: observation.status,
    additionalLabCode: getAdditionalLabCode(observation),
  };

  return { labResult, interpretationDisplay };
};

const getPerformingLabNameFromObs = (obs: Observation): string | undefined => {
  const siteExt = obs.extension?.find((ext) => ext.url === PERFORMING_SITE_INFO_EXTENSION_URLS.parentExtUrl);
  if (siteExt) {
    const name = siteExt.extension?.find((ext) => ext.url === PERFORMING_SITE_INFO_EXTENSION_URLS.name)?.valueString;
    return name;
  }
  return;
};

const getPerformingLabAddressFromObs = (obs: Observation, oystehr: Oystehr): string | undefined => {
  const siteExt = obs.extension?.find((ext) => ext.url === PERFORMING_SITE_INFO_EXTENSION_URLS.parentExtUrl);
  if (siteExt) {
    const address = siteExt.extension?.find((ext) => ext.url === PERFORMING_SITE_INFO_EXTENSION_URLS.address)
      ?.valueAddress;
    if (address) return formatZipcodeForDisplay(oystehr.fhir.formatAddress(address));
  }
  return;
};

const getPerformingLabPhoneFromObs = (obs: Observation): string | undefined => {
  const siteExt = obs.extension?.find((ext) => ext.url === PERFORMING_SITE_INFO_EXTENSION_URLS.parentExtUrl);
  if (siteExt) {
    const phone = siteExt.extension?.find((ext) => ext.url === PERFORMING_SITE_INFO_EXTENSION_URLS.phone)
      ?.valueContactPoint?.value;
    return formatPhoneNumberDisplay(phone || '');
  }
  return;
};

const getPerformingLabDirectorNameFromObs = (obs: Observation, oystehr: Oystehr): string | undefined => {
  const labDirectorExt = obs.extension?.find((ext) => ext.url === PERFORMING_PHYSICIAN_EXTENSION_URLS.parentExtUrl);
  if (labDirectorExt) {
    const humanName = labDirectorExt.extension?.find((ext) => ext.url === PERFORMING_SITE_INFO_EXTENSION_URLS.name)
      ?.valueHumanName;
    if (humanName) return oystehr.fhir.formatHumanName(humanName);
  }
  return;
};

const checkObsForAttachment = (
  obs: Observation,
  obsContentType: ObsContentType,
  imgType?: SupportedObsImgAttachmentTypes[]
): string | undefined => {
  const attachmentExt = obs.extension?.find((ext) => ext.url === OYSTEHR_EXTERNAL_LABS_ATTACHMENT_EXT_SYSTEM)
    ?.valueAttachment;
  const contentTypeCaps = attachmentExt?.contentType?.toUpperCase();

  // logic on the oystehr side is that the file type and and file extension are mapped to the contentType field
  // PDFs should be AP/PDF (where AP designates file type and PDF the file extension)
  // similarly an image could be IM/PNG (where IM indicates an image file and png is the extension)

  if (attachmentExt && contentTypeCaps && contentTypeCaps.startsWith(obsContentType)) {
    if (!imgType) {
      return attachmentExt.data;
    } else {
      for (const type of imgType) {
        if (contentTypeCaps.endsWith(type)) {
          return attachmentExt.data;
        }
      }
    }
  }
  return;
};

const writeResultDetailLinesInPdf = (
  pdfClient: PdfClient,
  labResult: ExternalLabResult,
  textStyles: LabsPDFTextStyleConfig
): void => {
  pdfClient.newLine(14);
  pdfClient.drawSeparatedLine(SEPARATED_LINE_STYLE);
  pdfClient.newLine(5);

  pdfClient.drawTextSequential(`Result status: `, textStyles.textBold);
  pdfClient.drawTextSequential(labResult.observationStatus, textStyles.text);
  pdfClient.newLine(STANDARD_NEW_LINE);

  if (labResult.attachmentText) {
    pdfClient.drawText(labResult.attachmentText, textStyles.text);
    pdfClient.newLine(STANDARD_NEW_LINE);
  }

  if (labResult.resultCodeAndDisplay) {
    console.log('writing code', labResult.resultCodeAndDisplay);
    pdfClient.drawText(`Code: ${labResult.resultCodeAndDisplay}`, textStyles.text);
    pdfClient.newLine(STANDARD_NEW_LINE);
  }

  if (labResult.loincCodeAndDisplay) {
    console.log('writing loinc code', labResult.loincCodeAndDisplay);
    pdfClient.drawText(`LOINC Code: ${labResult.loincCodeAndDisplay}`, textStyles.text);
    pdfClient.newLine(STANDARD_NEW_LINE);
  }

  // Add the snomed label for labcorp if present
  if (labResult.snomedDisplay) {
    console.log('writing snomed code', labResult.loincCodeAndDisplay);
    pdfClient.drawText(`SNOMED: ${labResult.snomedDisplay}`, textStyles.text);
    pdfClient.newLine(STANDARD_NEW_LINE);
  }

  // Add the LabCorp additional lab code if present
  if (labResult.additionalLabCode) {
    pdfClient.drawText(`Lab: ${labResult.additionalLabCode}`, textStyles.text);
    pdfClient.newLine(STANDARD_NEW_LINE);
  }

  if (labResult.resultInterpretation && labResult.resultInterpretationDisplay) {
    const fontStyleTemp = {
      ...textStyles.text,
      color: getResultRowDisplayColor([labResult.resultInterpretationDisplay]),
    };
    pdfClient.drawText(
      `Flag: ${labResult.resultInterpretation} (${labResult.resultInterpretationDisplay})`,
      fontStyleTemp
    );
    pdfClient.newLine(STANDARD_NEW_LINE);
  }

  if (labResult.resultValue) {
    pdfClient.drawText(`Result: ${labResult.resultValue}`, textStyles.text);
    pdfClient.newLine(STANDARD_NEW_LINE);
  }

  if (labResult.referenceRangeText) {
    pdfClient.drawText(`Reference interval: ${labResult.referenceRangeText}`, textStyles.text);
    pdfClient.newLine(STANDARD_NEW_LINE);
  }

  // add any notes included for the observation
  if (labResult.resultNotes?.length) {
    console.log(
      `Drawing observation notes. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
    );
    pdfClient.drawText('Notes:', textStyles.textBold);
    pdfClient.newLine(STANDARD_NEW_LINE);

    labResult.resultNotes?.forEach((note) => {
      const noteLines = note.split('\n');

      noteLines.forEach((noteLine) => {
        if (noteLine === '') pdfClient.newLine(STANDARD_NEW_LINE);
        else {
          // adding a little bit of a left indent for notes
          pdfClient.drawTextSequential(noteLine, textStyles.textNote, {
            leftBound: LABS_PDF_LEFT_INDENTATION_XPOS,
            rightBound: pdfClient.getRightBound(),
          });
          pdfClient.newLine(STANDARD_NEW_LINE);
        }
      });
    });
  }

  let performingLabString: string | undefined;
  if (labResult.performingLabName && labResult.performingLabAddress) {
    performingLabString = `${labResult.performingLabName} ${labResult.performingLabAddress}`;
  } else if (labResult.performingLabName) {
    performingLabString = labResult.performingLabName;
  } else if (labResult.performingLabAddress) {
    performingLabString = labResult.performingLabAddress;
  }

  let labDirector: string | undefined;
  if (labResult.performingLabDirectorFullName && labResult.performingLabPhone) {
    labDirector = `${labResult.performingLabDirectorFullName}, ${labResult.performingLabPhone}`;
  } else if (labResult.performingLabDirectorFullName) {
    labDirector = labResult.performingLabDirectorFullName;
  } else if (labResult.performingLabPhone) {
    labDirector = labResult.performingLabPhone;
  }

  console.log(
    `Drawing performing lab details. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
  );
  if (performingLabString) {
    pdfClient.newLine(6);
    pdfClient.drawText(`PERFORMING SITE: ${performingLabString}`, { ...textStyles.text, fontSize: 10 });
  }
  if (labDirector) {
    pdfClient.newLine(STANDARD_NEW_LINE);
    pdfClient.drawText(`LAB DIRECTOR: ${labDirector}`, { ...textStyles.text, fontSize: 10 });
  }
  pdfClient.newLine(STANDARD_NEW_LINE);
};

// Not deleting this for the moment in case LabCorp forces us to use it for multiple tests on one pdf
// const writeExternalLabResultColumns = (
//   pdfClient: PdfClient,
//   textStyles: LabsPDFTextStyleConfig,
//   data: UnsolicitedExternalLabResultsData | ReflexExternalLabResultsData
// ): PdfClient => {
//   console.log(
//     `Drawing column section. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
//   );
//   const columnConstants = {
//     nameCol: { startXPos: pdfClient.getLeftBound(), width: 260, textStyle: textStyles.text },
//     valueCol: { startXPos: pdfClient.getLeftBound() + 270, width: 150, textStyle: textStyles.text },
//     testCode: {
//       startXPos: pdfClient.getLeftBound() + 420,
//       width: pdfClient.getRightBound() - (pdfClient.getLeftBound() + 420),
//       textStyle: textStyles.text,
//     },
//   };
//   pdfClient.drawVariableWidthColumns(
//     [
//       { content: 'NAME', ...columnConstants.nameCol },
//       { content: 'VALUE', ...columnConstants.valueCol },
//       { content: 'LAB', ...columnConstants.testCode },
//     ],
//     pdfClient.getY(),
//     pdfClient.getCurrentPageIndex()
//   );

//   pdfClient.newLine(STANDARD_NEW_LINE);
//   pdfClient.drawSeparatedLine(SEPARATED_LINE_STYLE);
//   pdfClient.newLine(STANDARD_NEW_LINE);

//   console.log(
//     `Drawing four column text content. xPos is ${pdfClient.getX()}. yPos is ${pdfClient.getY()}. current page idx is ${pdfClient.getCurrentPageIndex()} of ${pdfClient.getTotalPages()}`
//   );
//   const styleBasedOnInterpretation: TextStyle = {
//     ...textStyles.text,
//     color: getResultRowDisplayColor(data.resultInterpretations),
//   };

//   pdfClient.drawVariableWidthColumns(
//     [
//       {
//         content: data.testName.toUpperCase(),
//         ...{ ...columnConstants.nameCol, textStyle: styleBasedOnInterpretation },
//       },
//       {
//         content: getResultValueToDisplay(data.resultInterpretations),
//         ...{ ...columnConstants.valueCol, textStyle: styleBasedOnInterpretation },
//       },
//       { content: data.testItemCode, ...{ ...columnConstants.testCode, textStyle: styleBasedOnInterpretation } },
//     ],
//     pdfClient.getY(),
//     pdfClient.getCurrentPageIndex()
//   );
//   pdfClient.newLine(STANDARD_NEW_LINE);

//   return pdfClient;
// };

const getAccountNumberFromDr = (diagnosticReport: DiagnosticReport): string | undefined => {
  const accountNumber = diagnosticReport.identifier?.find(
    (id) => id.system === OYSTEHR_LABS_TRANSMISSION_ACCOUNT_NUMBER_IDENTIFIER_SYSTEM
  )?.value;
  console.log(`Account number from DiagnosticReport/${diagnosticReport.id} is '${accountNumber}'`);
  return accountNumber;
};

const getResultSpecimenInfoFromDr = (diagnosticReport: DiagnosticReport): ResultSpecimenInfo | undefined => {
  const specimens = extractResultSpecimensFromDr(diagnosticReport);
  if (!specimens.length) return undefined;

  // Assumption: if there are multiple specimens on the DR, we are assuming they will have the same site and collection info
  // this may change in the future. But Ottehr does not currently handle multi-specimen setups
  const specimen = specimens[0];

  if (!specimen.collection && !specimen.receivedTime) {
    console.warn('No specimen collection info found, or no received time');
    return undefined;
  }

  const specimenInfo: ResultSpecimenInfo = {};

  if (specimen.collection) {
    const quantity = specimen.collection.quantity;
    if (quantity !== undefined && quantity.system === OYSTEHR_LABS_RESULT_SPECIMEN_COLLECTION_VOLUME_SYSTEM) {
      specimenInfo.quantityString = quantity.code;
      specimenInfo.unit = quantity.unit;
    }

    if (specimen.collection.bodySite) {
      specimenInfo.bodySite = specimen.collection.bodySite.coding?.find(
        (coding) => coding.system === OYSTEHR_LABS_RESULT_SPECIMEN_SOURCE_SYSTEM
      )?.display;
    }
    specimenInfo.collectedDateTime = specimen.collection.collectedDateTime;
  }

  specimenInfo.specimenReceivedDateTime = specimen.receivedTime;

  return Object.keys(specimenInfo).length ? specimenInfo : undefined;
};

function getProviderNameAndNpiFromDr(diagnosticReport: DiagnosticReport): {
  providerName: string;
  providerNPI: string;
} {
  console.log('Getting provider info from DR');
  const providerDetails = {
    providerName: '',
    providerNPI: '',
  };

  const providerRef = diagnosticReport.extension?.find(
    (ext) => ext.url === OYSTEHR_LABS_RESULT_ORDERING_PROVIDER_EXT_URL && ext.valueReference
  )?.valueReference?.reference;
  if (!providerRef) {
    console.log('No provider ref found in extension');
    return providerDetails;
  }

  const containedProvider = diagnosticReport.contained?.find(
    (res): res is Practitioner => res.id === providerRef.replace('#', '')
  );
  if (!containedProvider) {
    console.warn(
      `A provider ref existed in the extension of DiagnosticReport/${diagnosticReport.id} but no contained resource matched`
    );
    return providerDetails;
  }

  providerDetails.providerName = getFullestAvailableName(containedProvider) ?? '';
  providerDetails.providerNPI = getNPIIdentifier(containedProvider)?.value ?? '';

  return providerDetails;
}

function getAdditionalLabCode(observation: Observation): string | undefined {
  return observation.code.coding?.find((coding) => coding.system === OYSTEHR_LABS_ADDITIONAL_LAB_CODE_SYSTEM)?.code;
}

function drawTestNameHeader(
  testName: string,
  testCode: string,
  pdfClient: PdfClient,
  textStyles: LabsPDFTextStyleConfig
): PdfClient {
  pdfClient.newLine(30);
  pdfClient.drawTextSequential('Test: ', textStyles.textGreyBold);
  pdfClient.drawTextSequential(`${testName.toUpperCase()} (${testCode})`, textStyles.header);
  pdfClient.newLine(STANDARD_NEW_LINE);
  return pdfClient;
}
