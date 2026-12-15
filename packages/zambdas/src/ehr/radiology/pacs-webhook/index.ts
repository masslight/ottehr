import Oystehr, { BatchInputPostRequest, BatchInputRequest } from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Operation } from 'fast-json-patch';
import {
  DiagnosticReport,
  Encounter,
  FhirResource,
  Location,
  Patient,
  Practitioner,
  ServiceRequest,
  Task,
} from 'fhir/r4b';
import { ImagingStudy as ImagingStudyR5 } from 'fhir/r5';
import { DateTime } from 'luxon';
import { makeOptimisticLockIfMatchHeader } from 'utils/lib/fhir/helpers';
import {
  ACCESSION_NUMBER_CODE_SYSTEM,
  ADVAPACS_FHIR_BASE_URL,
  ADVAPACS_FHIR_RESOURCE_ID_CODE_SYSTEM,
  createOurDiagnosticReport,
  HL7_IDENTIFIER_TYPE_CODE_SYSTEM,
  HL7_IDENTIFIER_TYPE_CODE_SYSTEM_ACCESSION_NUMBER,
  ORDER_TYPE_CODE_SYSTEM,
  SERVICE_REQUEST_PERFORMED_ON_EXTENSION_URL,
} from 'utils/lib/fhir/radiology';
import { getPatchBinary } from 'utils/lib/fhir/resourcePatch';
import { isDeletedServiceRequest } from 'utils/lib/helpers/order-status.helper';
import { getSecret, Secrets, SecretsKeys } from 'utils/lib/secrets';
import { RADIOLOGY_ERROR } from 'utils/lib/types/errors';
import { checkOrCreateM2MClientToken } from '../../../shared/auth';
import { createClinicalOystehrClient } from '../../../shared/helpers';
import { buildPreliminaryReportSnapshot, isFinalizedRadiologyReport } from '../../../shared/radiology';
import { wrapHandler } from '../../../shared/sentry';
import { ZambdaInput } from '../../../shared/types/common';
import {
  AllRadTaskResources,
  configReviewResultTask,
  parseRadiologyResourcesForTask,
  ResourcesForTask,
  validateResourcesAgainstDR,
} from '../shared';
import { advaPacsFetch } from '../shared/advapacs';
import { validateInput, validateSecrets } from './validation';

// Types
export interface PacsWebhookBody {
  body: unknown;
}

export interface ValidatedInput {
  resource: ServiceRequest | DiagnosticReport | ImagingStudyR5;
}

// Lifting up value to outside of the handler allows it to stay in memory across warm lambda invocations
let m2mToken: string;

const ZAMBDA_NAME = 'radiology-pacs-webhook';

export const index = wrapHandler(ZAMBDA_NAME, async (unsafeInput: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const secrets = validateSecrets(unsafeInput.secrets);

  m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
  const oystehr = createClinicalOystehrClient(m2mToken, secrets);

  const validatedInput = await validateInput(unsafeInput);

  await accessCheck(unsafeInput.headers, secrets);

  await performEffect(validatedInput, oystehr, secrets);

  return {
    statusCode: 200,
    body: JSON.stringify({}),
  };
});

const accessCheck = async (headers: any, secrets: Secrets): Promise<void> => {
  if (headers == null || !headers.Authorization) {
    throw new Error('Unauthorized');
  }

  if (headers.Authorization.split('Bearer ')[1] !== getSecret(SecretsKeys.ADVAPACS_WEBHOOK_SECRET, secrets)) {
    throw new Error('Forbidden');
  }
};

const performEffect = async (validatedInput: ValidatedInput, oystehr: Oystehr, secrets: Secrets): Promise<void> => {
  const { resource } = validatedInput;

  if (resource.id == null) {
    throw new Error('Resource ID is required');
  }

  if (resource.resourceType === 'ServiceRequest') {
    await handleServiceRequest(resource as ServiceRequest, oystehr);
  } else if (resource.resourceType === 'DiagnosticReport') {
    await handleDiagnosticReport(resource as DiagnosticReport, oystehr, secrets);
  } else if (resource.resourceType === 'ImagingStudy') {
    await handleImagingStudy(resource as ImagingStudyR5, oystehr, secrets);
  } else {
    throw new Error('Unexpected resource type in performEffect');
  }
};

const handleServiceRequest = async (advaPacsServiceRequest: ServiceRequest, oystehr: Oystehr): Promise<void> => {
  console.log('processing ServiceRequest');
  const accessionNumber = advaPacsServiceRequest.identifier?.find((i) => {
    return (
      i.type?.coding?.[0].system === HL7_IDENTIFIER_TYPE_CODE_SYSTEM &&
      i.type?.coding?.[0].code === HL7_IDENTIFIER_TYPE_CODE_SYSTEM_ACCESSION_NUMBER &&
      i.system === ACCESSION_NUMBER_CODE_SYSTEM
    );
  })?.value;
  if (accessionNumber == null) {
    throw new Error('Accession number is required');
  }

  const srResults = (
    await oystehr.fhir.search<ServiceRequest>({
      resourceType: 'ServiceRequest',
      params: [
        {
          name: '_tag',
          value: `${ORDER_TYPE_CODE_SYSTEM}|radiology`,
        },
        {
          name: 'identifier',
          // TODO can we include also the type.coding.system & code to be super exact here?
          value: `${ACCESSION_NUMBER_CODE_SYSTEM}|${accessionNumber}`,
        },
      ],
    })
  ).unbundle();

  if (srResults.length === 0) {
    console.log('No matching ServiceRequest found in Oystehr. Doing nothing for accession number: ', accessionNumber);
    return;
    // throw new Error('No ServiceRequest found with the given accession number');
  }

  if (srResults.length > 1) {
    throw new Error('Multiple ServiceRequests found with the given accession number');
  }

  const srToUpdate = srResults[0];
  console.log('Updating our ServiceRequest with ID: ', srToUpdate.id);

  if (srToUpdate.id == null) {
    throw new Error('ServiceRequest ID is required');
  }

  // A deleted order must stay deleted: AdvaPACS puts a revoked order that already has a study back to
  // `completed` on its own and calls back with it, which would resurrect the order here.
  if (isDeletedServiceRequest(srToUpdate)) {
    console.log(
      `Ignoring a ${advaPacsServiceRequest.status} callback for ServiceRequest/${srToUpdate.id}, which is already ${srToUpdate.status}`
    );
    return;
  }

  const operations: Operation[] = [
    {
      op: 'replace',
      path: '/status',
      value: advaPacsServiceRequest.status,
    },
  ];

  // The idea is that the first time we get a ServiceRequest in the completed state, that should be the time
  // that the order was performed. Keyed on the extension alone, which is what makes it exactly-once: also
  // requiring our status to still be pre-completed meant an order that reached `completed` by any other route
  // (a direct patch, a seeded fixture, a callback whose patch landed while the response was lost) could never
  // pick the stamp up afterwards, and with no stamp the order history has no `performed` row at all.
  if (advaPacsServiceRequest.status === 'completed') {
    if (srToUpdate.extension?.find((e) => e.url === SERVICE_REQUEST_PERFORMED_ON_EXTENSION_URL) == null) {
      operations.push({
        op: 'add',
        path: '/extension/-',
        value: {
          url: SERVICE_REQUEST_PERFORMED_ON_EXTENSION_URL,
          valueDateTime: DateTime.now().toISO(),
        },
      });
    }
  }

  // TODO make a good plan for practitioner sync
  // operations.push({
  //   op: 'add',
  //   path: '/performer',
  //   value: resource.performer,
  // });

  const patchResponse = await oystehr.fhir.patch<ServiceRequest>({
    resourceType: 'ServiceRequest',
    id: srToUpdate.id,
    operations,
  });
  console.log('Patch succeeded: ', JSON.stringify(patchResponse, null, 2));
};

const DIAGNOSTIC_REPORT_CALLBACK_MAX_ATTEMPTS = 3;

class ReportStatusChangedWhileApplyingError extends Error {
  constructor(reportRead: DiagnosticReport, currentStatus: DiagnosticReport['status'], cause: unknown) {
    super(`DiagnosticReport/${reportRead.id} went from ${reportRead.status} to ${currentStatus} after it was read`, {
      cause,
    });
    this.name = 'ReportStatusChangedWhileApplyingError';
  }
}

const handleDiagnosticReport = async (
  advaPacsDiagnosticReport: DiagnosticReport,
  oystehr: Oystehr,
  secrets: Secrets
): Promise<void> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await applyDiagnosticReportCallback(advaPacsDiagnosticReport, oystehr, secrets);
    } catch (error) {
      if (!(error instanceof ReportStatusChangedWhileApplyingError)) throw error;
      console.log(`${error.message} (attempt ${attempt}/${DIAGNOSTIC_REPORT_CALLBACK_MAX_ATTEMPTS})`, error.cause);
      if (attempt >= DIAGNOSTIC_REPORT_CALLBACK_MAX_ATTEMPTS) throw error.cause;
    }
  }
};

const transactAgainstReportRead = async (
  requests: BatchInputRequest<FhirResource>[],
  reportRead: DiagnosticReport,
  oystehr: Oystehr
): Promise<void> => {
  try {
    await oystehr.fhir.transaction({ requests });
  } catch (error) {
    // A stale patch can fail on one of its operations (422) before Oystehr checks If-Match (412).
    if (!(error instanceof Oystehr.OystehrFHIRError && [412, 422].includes(error.code))) throw error;
    const current = await oystehr.fhir
      .get<DiagnosticReport>({ resourceType: 'DiagnosticReport', id: reportRead.id! })
      .catch((readError) => {
        console.log(`Could not re-read DiagnosticReport/${reportRead.id} after the failed transaction`, readError);
        return undefined;
      });
    if (current && current.status !== reportRead.status) {
      throw new ReportStatusChangedWhileApplyingError(reportRead, current.status, error);
    }
    throw error;
  }
};

const applyDiagnosticReportCallback = async (
  advaPacsDiagnosticReport: DiagnosticReport,
  oystehr: Oystehr,
  secrets: Secrets
): Promise<void> => {
  console.log('processing DiagnosticReport');
  // First we want to figure out if we need to create or update, so we search for the DR in our FHIR store
  const drSearchResults = (
    await oystehr.fhir.search<DiagnosticReport | ServiceRequest | Patient | Encounter | Practitioner | Location>({
      resourceType: 'DiagnosticReport',
      params: [
        {
          name: 'identifier',
          // TODO can we include also the type.coding.system & code to be super exact here?
          value: `${ADVAPACS_FHIR_RESOURCE_ID_CODE_SYSTEM}|${advaPacsDiagnosticReport.id}`,
        },
        {
          name: '_include',
          value: 'DiagnosticReport:based-on', // service request
        },
        {
          name: '_include',
          value: 'DiagnosticReport:subject', // patient
        },
        {
          name: '_include:iterate',
          value: 'ServiceRequest:encounter',
        },
        {
          name: '_include:iterate',
          value: 'ServiceRequest:requester',
        },
        {
          name: '_include:iterate',
          value: 'Encounter:location', // to get location name to record on task for displays
        },
      ],
    })
  ).unbundle();

  const { diagnosticReports, ...additionalResources } = parseRadiologyResourcesForTask(drSearchResults);

  if (diagnosticReports.length > 1) {
    console.log(
      `Found ${diagnosticReports.length} DiagnosticReports with the given advaPacs DR id: ${advaPacsDiagnosticReport.id}; updating the most recent and retiring the rest`
    );

    const [drToUpdate, ...drsToRetire] = [...diagnosticReports].sort((a, b) => {
      const aLastIssued = a.issued ? DateTime.fromISO(a.issued).toMillis() : 0;
      const bLastIssued = b.issued ? DateTime.fromISO(b.issued).toMillis() : 0;
      return bLastIssued - aLastIssued;
    });

    const retireRequests = drsToRetire.map(buildRetireDiagnosticReportRequest);

    const updateRequests = handleUpdateDiagnosticReportRequests(
      drToUpdate,
      advaPacsDiagnosticReport,
      additionalResources
    );

    console.log('making transaction request to update DiagnosticReport and retire its duplicate(s)');
    await transactAgainstReportRead([...updateRequests, ...retireRequests], drToUpdate, oystehr);
  } else if (diagnosticReports.length === 1) {
    const drToUpdate = diagnosticReports[0];

    const requests = handleUpdateDiagnosticReportRequests(drToUpdate, advaPacsDiagnosticReport, additionalResources);
    if (requests.length === 0) return;

    console.log('making transaction request for handleUpdateDiagnosticReport');
    await transactAgainstReportRead(requests, drToUpdate, oystehr);
  } else if (drSearchResults.length === 0) {
    await handleCreateDiagnosticReport(advaPacsDiagnosticReport, oystehr, secrets);
  }
};

const handleCreateDiagnosticReport = async (
  advaPacsDiagnosticReport: DiagnosticReport,
  oystehr: Oystehr,
  secrets: Secrets
): Promise<void> => {
  console.log('Processing DiagnosticReport create');
  // Now look up the SR via DR.basedOn, so we can create our own DR with our own SR basedOn
  const pacsServiceRequestRelativeReference = advaPacsDiagnosticReport.basedOn?.[0]?.reference;
  if (pacsServiceRequestRelativeReference == null) {
    throw new Error('The DiagnosticReport was not associated with any ServiceRequest');
  }

  const pacsServiceRequest = await getAdvaPacsServiceRequestByID(pacsServiceRequestRelativeReference, secrets);
  console.log('Found PACS ServiceRequest: ', pacsServiceRequest);
  const pacsServiceRequestAccessionNumber = pacsServiceRequest.identifier?.find(
    (i) => i.system === ACCESSION_NUMBER_CODE_SYSTEM
  )?.value;
  if (pacsServiceRequestAccessionNumber == null) {
    throw new Error('The ServiceRequest was not associated with any accession number');
  }
  const ourServiceRequest = await getOurServiceRequestByAccessionNumber(pacsServiceRequestAccessionNumber, oystehr);
  if (ourServiceRequest == null) {
    console.log(
      'No matching ServiceRequest found in Oystehr. Will not create DR for SR with accession number: ',
      pacsServiceRequestAccessionNumber
    );
    return;
  }
  console.log('Found our ServiceRequest: ', ourServiceRequest);
  await createOurDiagnosticReport(ourServiceRequest, advaPacsDiagnosticReport, undefined, oystehr);
};

const isPreFinalReport = (report: DiagnosticReport): boolean =>
  ['registered', 'partial', 'preliminary'].includes(report.status);

/** returns requests to update our diagnostic report and potentially also a request to post review task */
const handleUpdateDiagnosticReportRequests = (
  drToUpdate: DiagnosticReport,
  advaPacsDiagnosticReport: DiagnosticReport,
  additionalResources: Omit<AllRadTaskResources, 'diagnosticReports'>
): BatchInputRequest<FhirResource>[] => {
  if (drToUpdate.id == null) throw new Error('DiagnosticReport ID is required');

  // A read finalized here leaves AdvaPACS holding the preliminary copy, whose callback can arrive afterwards.
  if (isFinalizedRadiologyReport(drToUpdate) && isPreFinalReport(advaPacsDiagnosticReport)) {
    console.log(
      `Ignoring a ${advaPacsDiagnosticReport.status} callback for DiagnosticReport/${drToUpdate.id}, which is already ${drToUpdate.status}`
    );
    return [];
  }

  const resourcesForTask = validateResourcesAgainstDR({ ...additionalResources, diagnosticReport: drToUpdate });
  const requests = buildUpdateDiagnosticReportRequests(advaPacsDiagnosticReport, drToUpdate, resourcesForTask);

  return requests;
};

const buildUpdateDiagnosticReportRequests = (
  advaPacsDiagnosticReport: DiagnosticReport,
  ourDiagnosticReport: DiagnosticReport,
  resourcesForTask: ResourcesForTask
): BatchInputRequest<FhirResource>[] => {
  console.log('Updating our DiagnosticReport with ID: ', ourDiagnosticReport.id);

  const requests: BatchInputRequest<FhirResource>[] = [];
  const diagnosticReportPathOps: Operation[] = [
    {
      op: 'replace',
      path: '/status',
      value: advaPacsDiagnosticReport.status,
    },
    {
      op: 'add',
      path: '/presentedForm',
      value: advaPacsDiagnosticReport.presentedForm,
    },
  ];

  if (advaPacsDiagnosticReport.issued && ourDiagnosticReport.issued == null) {
    diagnosticReportPathOps.push({
      op: 'add',
      path: '/issued',
      value: advaPacsDiagnosticReport.issued,
    });
  } else if (advaPacsDiagnosticReport.issued && ourDiagnosticReport.issued) {
    diagnosticReportPathOps.push({
      op: 'replace',
      path: '/issued',
      value: advaPacsDiagnosticReport.issued,
    });
  } else if (
    ourDiagnosticReport.status !== advaPacsDiagnosticReport.status &&
    advaPacsDiagnosticReport.status === 'final'
  ) {
    diagnosticReportPathOps.push({
      op: 'add',
      path: '/issued',
      value: DateTime.now().toISO(),
    });
  }

  if (ourDiagnosticReport.status !== advaPacsDiagnosticReport.status && advaPacsDiagnosticReport.status === 'final') {
    const newTask = configReviewResultTask({ ...resourcesForTask, diagnosticReport: ourDiagnosticReport });
    const reviewTaskPostRequest: BatchInputPostRequest<Task> = {
      method: 'POST',
      url: 'Task/',
      resource: newTask,
    };
    console.log('task config to be made', JSON.stringify(reviewTaskPostRequest.resource));
    requests.push(reviewTaskPostRequest);

    // Teleradiology's read replaces the text in `presentedForm`, so keep a copy of the preliminary read the
    // provider treated on. Guarded by the same preliminary -> final transition check, so a re-delivered
    // callback (AdvaPACS retries) finds the report already `final` and takes no second snapshot.
    if (ourDiagnosticReport.status === 'preliminary' && ourDiagnosticReport.presentedForm?.length) {
      requests.push({
        method: 'POST',
        url: 'DiagnosticReport/',
        resource: buildPreliminaryReportSnapshot(ourDiagnosticReport),
      } as BatchInputPostRequest<DiagnosticReport>);
    }

    // The report is no longer the one our provider wrote, so it must stop naming them as its author — the
    // snapshot above took the preliminary read's `performer` with it. Left behind, it would credit
    // teleradiology's read to them and let them edit it.
    if (ourDiagnosticReport.performer?.length) {
      diagnosticReportPathOps.push({ op: 'remove', path: '/performer' });
    }
  }

  console.log('Updating our DiagnosticReport with operations: ', JSON.stringify(diagnosticReportPathOps, null, 2));

  // Binary so the version lock survives the transaction, which drops ifMatch from a JSON patch.
  requests.push(
    getPatchBinary({
      resourceType: 'DiagnosticReport',
      resourceId: ourDiagnosticReport.id!,
      patchOperations: diagnosticReportPathOps,
      ifMatch: makeOptimisticLockIfMatchHeader(ourDiagnosticReport),
    })
  );

  return requests;
};

const buildRetireDiagnosticReportRequest = (diagnosticReport: DiagnosticReport): BatchInputRequest<FhirResource> => {
  if (diagnosticReport.id == null) {
    throw new Error('DiagnosticReport ID is required');
  }
  console.log('Retiring duplicate DiagnosticReport with ID: ', diagnosticReport.id);
  return {
    method: 'PATCH',
    url: `DiagnosticReport/${diagnosticReport.id}`,
    operations: [
      {
        op: 'replace',
        path: '/status',
        value: 'entered-in-error',
      },
    ],
  };
};

const handleImagingStudy = async (
  advaPacsImagingStudy: ImagingStudyR5,
  oystehr: Oystehr,
  secrets: Secrets
): Promise<void> => {
  console.log('Processing ImagingStudy');
  const accessionNumber = advaPacsImagingStudy.identifier?.find(
    (identifier) => identifier.system === ACCESSION_NUMBER_CODE_SYSTEM
  )?.value;
  if (accessionNumber == null) {
    throw new Error('The ImagingStudy did not have an accession number');
  }
  await updateServiceRequestToCompletedInAdvaPacs(accessionNumber, secrets);
  console.log('PACS SR PUT succeeded in updating SR to completed');
};

const getAdvaPacsServiceRequestByID = async (
  serviceRequestRelativeReference: string,
  secrets: Secrets
): Promise<ServiceRequest> => {
  try {
    const advapacsClientId = getSecret(SecretsKeys.ADVAPACS_CLIENT_ID, secrets);
    const advapacsClientSecret = getSecret(SecretsKeys.ADVAPACS_CLIENT_SECRET, secrets);
    const advapacsAuthString = `ID=${advapacsClientId},Secret=${advapacsClientSecret}`;

    const advapacsResponse = await advaPacsFetch(`${ADVAPACS_FHIR_BASE_URL}/${serviceRequestRelativeReference}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/fhir+json',
        Authorization: advapacsAuthString,
      },
    });
    if (!advapacsResponse.ok) {
      throw new Error(
        `advapacs transaction errored out with statusCode ${advapacsResponse.status}, status text ${
          advapacsResponse.statusText
        }, and body ${JSON.stringify(await advapacsResponse.json(), null, 2)}`
      );
    }

    const maybeSR = await advapacsResponse.json();

    if (maybeSR.resourceType !== 'ServiceRequest') {
      throw new Error(`Expected ServiceRequest but got ${maybeSR.resourceType}`);
    }

    return maybeSR;
  } catch (error) {
    console.log('getAdvaPacsServiceRequestByID error: ', error);
    throw error;
  }
};

const getOurServiceRequestByAccessionNumber = async (
  accessionNumber: string,
  oystehr: Oystehr
): Promise<ServiceRequest | undefined> => {
  const srResults = (
    await oystehr.fhir.search<ServiceRequest>({
      resourceType: 'ServiceRequest',
      params: [
        {
          name: '_tag',
          value: `${ORDER_TYPE_CODE_SYSTEM}|radiology`,
        },
        {
          name: 'identifier',
          // TODO can we include also the type.coding.system & code to be super exact here?
          value: `${ACCESSION_NUMBER_CODE_SYSTEM}|${accessionNumber}`,
        },
      ],
    })
  ).unbundle();

  if (srResults.length === 0) {
    console.log('No matching ServiceRequest found in Oystehr. Accession number: ', accessionNumber);
    return undefined;
  }

  if (srResults.length > 1) {
    throw new Error('Multiple ServiceRequests found with the given accession number');
  }

  return srResults[0];
};

const updateServiceRequestToCompletedInAdvaPacs = async (accessionNumber: string, secrets: Secrets): Promise<void> => {
  try {
    const advapacsClientId = getSecret(SecretsKeys.ADVAPACS_CLIENT_ID, secrets);
    const advapacsClientSecret = getSecret(SecretsKeys.ADVAPACS_CLIENT_SECRET, secrets);
    const advapacsAuthString = `ID=${advapacsClientId},Secret=${advapacsClientSecret}`;

    if (!accessionNumber) {
      throw new Error('No accession number found in oystehr service request, cannot update AdvaPACS.');
    }

    // Advapacs doesn't support PATCH or optimistic locking right now so the best we can do is GET the latest, and PUT back with the status changed.
    // First, search up the SR in AdvaPACS by the accession number
    const findServiceRequestResponse = await advaPacsFetch(
      `${ADVAPACS_FHIR_BASE_URL}/ServiceRequest?identifier=${ACCESSION_NUMBER_CODE_SYSTEM}%7C${accessionNumber}`,
      {
        method: 'GET',
        headers: {
          'Content-Type': 'application/fhir+json',
          Authorization: advapacsAuthString,
        },
      }
    );

    if (!findServiceRequestResponse.ok) {
      throw new Error(
        `advapacs search errored out with statusCode ${findServiceRequestResponse.status}, status text ${
          findServiceRequestResponse.statusText
        }, and body ${JSON.stringify(await findServiceRequestResponse.json(), null, 2)}`
      );
    }

    const maybeAdvaPACSSr = await findServiceRequestResponse.json();

    if (maybeAdvaPACSSr.resourceType !== 'Bundle') {
      throw new Error(`Expected response to be Bundle but got ${maybeAdvaPACSSr.resourceType}`);
    }

    if (!maybeAdvaPACSSr.entry?.length) {
      throw RADIOLOGY_ERROR(`No service request found in AdvaPACS for accession number ${accessionNumber}`);
    }
    if (maybeAdvaPACSSr.entry.length > 1) {
      throw new Error(
        `Found multiple service requests in AdvaPACS for accession number ${accessionNumber}, cannot update.`
      );
    }

    const advapacsSR = maybeAdvaPACSSr.entry[0].resource as ServiceRequest;

    if (advapacsSR.status === 'completed') {
      console.log('ServiceRequest is already completed in AdvaPACS, no need to update');
      return;
    }

    // Update the AdvaPACS SR now that we have its latest data.
    const advapacsResponse = await advaPacsFetch(`${ADVAPACS_FHIR_BASE_URL}/ServiceRequest/${advapacsSR.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/fhir+json',
        Authorization: advapacsAuthString,
      },
      body: JSON.stringify({
        ...advapacsSR,
        status: 'completed',
      }),
    });
    if (!advapacsResponse.ok) {
      throw new Error(
        `advapacs transaction errored out with statusCode ${advapacsResponse.status}, status text ${
          advapacsResponse.statusText
        }, and body ${JSON.stringify(await advapacsResponse.json(), null, 2)}`
      );
    }
  } catch (error) {
    console.error('Error updating service request to complete in AdvaPacs:', error);
    throw error;
  }
};
