import Oystehr, { SearchParam } from '@oystehr/sdk';
import {
  ActivityDefinition,
  Appointment,
  BundleEntry,
  DiagnosticReport,
  Encounter,
  FhirResource,
  Location,
  Observation,
  Practitioner,
  Provenance,
  Resource,
  Schedule,
  ServiceRequest,
  Slot,
  Specimen,
  Task,
} from 'fhir/r4b';
import { getFullestAvailableName } from 'utils/lib/fhir/patient';
import { getAttendingPractitionerId } from 'utils/lib/fhir/practitioners';
import { convertActivityDefinitionToDataEntryTestItem } from 'utils/lib/helpers/in-house-labs';
import { fetchDocumentReferencesForDiagnosticReports } from 'utils/lib/helpers/presigned-file-url/helpers';
import { DiagnosisDTO } from 'utils/lib/types/api/chart-data/chart-data.types';
import {
  DEFAULT_IN_HOUSE_LABS_ITEMS_PER_PAGE,
  IN_HOUSE_TEST_CODE_SYSTEM,
} from 'utils/lib/types/data/in-house/in-house.constants';
import {
  InHouseGetOrdersResponseDTO,
  InHouseOrderDetailPageItemDTO,
  InHouseOrderListPageItemDTO,
  InHouseOrdersSearchBy,
  TestStatus,
} from 'utils/lib/types/data/in-house/in-house.types';
import { EMPTY_PAGINATION } from 'utils/lib/types/data/labs/labs.constants';
import { LabDocumentRelatedToDiagnosticReport } from 'utils/lib/types/data/labs/labs.types';
import { Pagination } from 'utils/lib/types/data/pagination.types';
import { settledValueOrThrow } from 'utils/lib/utils/concurrency';
import { compareDates } from 'utils/lib/utils/dateUtils';
import { isPositiveNumberOrZero } from 'utils/lib/validation/helper';
import { sendErrors } from '../../../../shared/errors';
import { getMyPractitionerId } from '../../../../shared/practitioners';
import { getObservationsForDiagnosticReportResults } from '../../shared/helpers';
import {
  buildOrderHistory,
  determineOrderStatus,
  fetchResultResourcesForRelatedServiceRequest,
  getInHouseLabTestUrlAndVersionForADFromServiceRequest,
  getRelatedServiceRequests,
  getSpecimenDetails,
  taskIsBasedOnServiceRequest,
} from '../../shared/in-house-labs';
import { fetchLabDocumentPresignedUrls, parseTimezoneForAppointmentSchedule } from '../../shared/labs';
import { GetZambdaInHouseOrdersParams } from './validateRequestParameters';

export const mapResourcesToInHouseOrderDTOs = <SearchBy extends InHouseOrdersSearchBy>(
  searchBy: SearchBy,
  serviceRequests: ServiceRequest[],
  tasks: Task[],
  practitioners: Practitioner[],
  encounters: Encounter[],
  appointments: Appointment[],
  provenances: Provenance[],
  activityDefinitions: ActivityDefinition[],
  specimens: Specimen[],
  observations: Observation[],
  diagnosticReports: DiagnosticReport[],
  resultsPDFs: LabDocumentRelatedToDiagnosticReport[],
  ENVIRONMENT: string,
  appointmentScheduleMap: Record<string, Schedule>,
  currentPractitioner?: Practitioner
): InHouseGetOrdersResponseDTO<SearchBy>['data'] => {
  const result: InHouseGetOrdersResponseDTO<SearchBy>['data'] = [];

  for (const serviceRequest of serviceRequests) {
    try {
      const relatedDiagnosticReports = diagnosticReports.filter(
        (dr) => dr.basedOn?.some((ref) => ref.reference === `ServiceRequest/${serviceRequest.id}`)
      );

      // todo labs team should we be validating the number of items in the array is 1?
      // we should probably fix this in the future, if we ever have a case where a diagnostic report gets linked to more than one service request we will have an issue
      const relatedDiagnosticReport = relatedDiagnosticReports[0];
      const drId = relatedDiagnosticReport?.id;
      const resultsPDF = drId ? resultsPDFs.find((pdf) => pdf.diagnosticReportIds.includes(drId)) : undefined;

      result.push(
        parseOrderData({
          searchBy,
          serviceRequest,
          tasks,
          practitioners,
          encounters,
          appointments,
          provenances,
          activityDefinitions,
          specimens,
          observations,
          relatedDiagnosticReport,
          appointmentScheduleMap,
          resultsPDF,
          currentPractitionerName: currentPractitioner ? getFullestAvailableName(currentPractitioner) || '' : '',
          currentPractitionerId: currentPractitioner?.id || '',
        })
      );
    } catch (error) {
      console.error(`Error parsing order data for service request ${serviceRequest.id}:`, error);
      void sendErrors(error, ENVIRONMENT);
    }
  }

  return result;
};

export const parseOrderData = <SearchBy extends InHouseOrdersSearchBy>({
  searchBy,
  serviceRequest,
  tasks,
  practitioners,
  encounters,
  appointments,
  provenances,
  activityDefinitions,
  specimens,
  observations,
  relatedDiagnosticReport,
  appointmentScheduleMap,
  resultsPDF,
  currentPractitionerName,
  currentPractitionerId,
}: {
  searchBy: SearchBy;
  serviceRequest: ServiceRequest;
  tasks: Task[];
  practitioners: Practitioner[];
  encounters: Encounter[];
  appointments: Appointment[];
  provenances: Provenance[];
  activityDefinitions: ActivityDefinition[];
  specimens: Specimen[];
  observations: Observation[];
  relatedDiagnosticReport: DiagnosticReport;
  appointmentScheduleMap: Record<string, Schedule>;
  resultsPDF?: LabDocumentRelatedToDiagnosticReport;
  currentPractitionerName?: string;
  currentPractitionerId?: string;
}): InHouseGetOrdersResponseDTO<SearchBy>['data'][number] => {
  if (!serviceRequest.id) {
    throw new Error('ServiceRequest ID is required');
  }

  const appointmentId = parseAppointmentId(serviceRequest, encounters);
  const appointment = appointments.find((a) => a.id === appointmentId);
  const encounter = encounters.find((e) => e.id === parseEncounterId(serviceRequest));

  const activityDefinition = findActivityDefinitionForServiceRequest(serviceRequest, activityDefinitions);

  if (!activityDefinition) {
    console.error(`ActivityDefinition not found for ServiceRequest ${serviceRequest.id}`);
    throw new Error(`ActivityDefinition not found for ServiceRequest ${serviceRequest.id}`);
  }

  const testItem = convertActivityDefinitionToDataEntryTestItem(
    activityDefinition,
    observations,
    serviceRequest,
    relatedDiagnosticReport
  );
  const orderStatus = determineOrderStatus(serviceRequest, tasks);
  const attendingPractitioner = parseAttendingPractitioner(encounter, practitioners);
  const diagnosisDTO = parseDiagnoses(serviceRequest);

  const listPageDTO: InHouseOrderListPageItemDTO = {
    appointmentId: appointmentId,
    testItemName: testItem.name,
    status: orderStatus,
    visitDate: parseVisitDate(appointment),
    orderingPhysicianFullName: attendingPractitioner ? getFullestAvailableName(attendingPractitioner) || '' : '',
    resultReceivedDate: parseResultsReceivedDate(serviceRequest, tasks),
    diagnosesDTO: diagnosisDTO,
    timezone: parseTimezoneForAppointmentSchedule(appointment, appointmentScheduleMap),
    orderAddedDate: parseOrderAddedDate(serviceRequest, tasks),
    serviceRequestId: serviceRequest.id,
    labDetails: testItem,
  };

  if (searchBy.searchBy.field === 'serviceRequestId') {
    console.log('searchBy field === serviceRequestId - indicates request was triggered on detail page');
    const relatedSpecimen = specimens.find(
      (specimen) => specimen.request?.some((req) => req.reference === `ServiceRequest/${serviceRequest.id}`)
    );
    const orderHistory = buildOrderHistory(provenances, serviceRequest, relatedSpecimen); // Pass specimen if available
    const relatedSpecimens = specimens.filter(
      (s) => s.request?.some((req) => req.reference === `ServiceRequest/${serviceRequest.id}`)
    );

    const detailedPageDTO: InHouseOrderDetailPageItemDTO = {
      ...listPageDTO,
      labDetails: testItem,
      orderingPhysicianId: attendingPractitioner?.id || '',
      currentUserFullName: currentPractitionerName || '',
      currentUserId: currentPractitionerId || '',
      resultsPDFUrl: resultsPDF?.presignedURL,
      orderHistory,
      specimen: relatedSpecimens[0] ? getSpecimenDetails(relatedSpecimens[0]) : undefined,
      notes: serviceRequest.note?.[0]?.text || '',
    };

    return detailedPageDTO;
  }

  return listPageDTO;
};

export const parseTasks = (
  tasks: Task[],
  serviceRequest: ServiceRequest
): {
  allTasks: Task[];
  latestTask: Task | null;
} => {
  if (!serviceRequest.id) {
    return {
      allTasks: [],
      latestTask: null,
    };
  }

  const relatedTasks = tasks
    .filter((task) => taskIsBasedOnServiceRequest(task, serviceRequest))
    .sort((a, b) => compareDates(a.authoredOn, b.authoredOn));

  return {
    allTasks: relatedTasks,
    latestTask: relatedTasks[0] || null,
  };
};

export const getInHouseResources = async (
  oystehr: Oystehr,
  params: GetZambdaInHouseOrdersParams,
  searchBy: InHouseOrdersSearchBy,
  m2mToken: string,
  userToken?: string
): Promise<{
  serviceRequests: ServiceRequest[];
  tasks: Task[];
  practitioners: Practitioner[];
  encounters: Encounter[];
  locations: Location[];
  appointments: Appointment[];
  provenances: Provenance[];
  activityDefinitions: ActivityDefinition[];
  specimens: Specimen[];
  observations: Observation[];
  pagination: Pagination;
  diagnosticReports: DiagnosticReport[];
  resultsPDFs: LabDocumentRelatedToDiagnosticReport[];
  currentPractitioner?: Practitioner;
  appointmentScheduleMap: Record<string, Schedule>;
}> => {
  const searchParams = createInHouseServiceRequestSearchParams(params);
  console.log('createInHouseServiceRequestSearchParams', searchParams);

  const inHouseOrdersResponse = await oystehr.fhir.search({
    resourceType: 'ServiceRequest',
    params: searchParams,
  });

  const resources = inHouseOrdersResponse.unbundle().filter((res): res is FhirResource => Boolean(res)) || [];

  const pagination = parsePaginationFromResponse(inHouseOrdersResponse);

  const {
    serviceRequests,
    tasks,
    encounters,
    locations,
    provenances,
    specimens,
    observations,
    diagnosticReports,
    activityDefinitions,
    appointments,
    appointmentScheduleMap,
  } = extractInHouseResources(resources);

  const isDetailPageRequest = searchBy.searchBy.field === 'serviceRequestId';

  const getDetailPageResources = async (
    detailUserToken: string
  ): Promise<{
    currentPractitioner: Practitioner | undefined;
    resultsPDFs: LabDocumentRelatedToDiagnosticReport[];
  }> => {
    const [relatedResourcesResult, currentPractitionerResult] = await Promise.allSettled([
      (async (): Promise<void> => {
        // if more than one ServiceRequest is returned for when this is called from the detail page
        // we can assume that there are related tests via the repeat test workflow OR reflex test workflow
        // either the service request id passed was the initial test (no basedOn)
        // or it was a repeat/reflex test (will have a baseOn property)
        if (serviceRequests.length > 1) {
          const relatedSrs = getRelatedServiceRequests(serviceRequests, searchBy.searchBy.value as string);
          // we need to grab additional resources for these additional SRs that will be rendered on the detail page
          const {
            additionalDiagnosticReports,
            additionalObservations,
            additionalProvenances,
            additionalTasks,
            additionalSpecimens,
            additionalActivityDefinitions,
          } = await fetchResultResourcesForRelatedServiceRequest(oystehr, relatedSrs);
          diagnosticReports.push(...additionalDiagnosticReports);
          observations.push(...additionalObservations);
          provenances.push(...additionalProvenances);
          tasks.push(...additionalTasks);
          specimens.push(...additionalSpecimens);
          activityDefinitions.push(...additionalActivityDefinitions);
        }
      })(),
      getMyPractitionerId(detailUserToken, params.secrets).then((myPractitionerId) =>
        myPractitionerId
          ? oystehr.fhir.get<Practitioner>({
              resourceType: 'Practitioner',
              id: myPractitionerId,
            })
          : undefined
      ),
    ]);
    settledValueOrThrow(relatedResourcesResult);
    const currentPractitioner = settledValueOrThrow(currentPractitionerResult);

    let resultsPDFs: LabDocumentRelatedToDiagnosticReport[] = [];
    if (diagnosticReports.length > 0) {
      const resultsDocumentReferences = await fetchDocumentReferencesForDiagnosticReports(oystehr, diagnosticReports); // todo i think we can get this from the big query
      const documents = await fetchLabDocumentPresignedUrls(resultsDocumentReferences, m2mToken);
      if (documents) resultsPDFs = documents.resultPDFs;
    }
    return { currentPractitioner, resultsPDFs };
  };

  const [detailPageResourcesResult, practitionersResult] = await Promise.allSettled([
    isDetailPageRequest && userToken ? getDetailPageResources(userToken) : undefined,
    fetchPractitionersForServiceRequests(oystehr, serviceRequests, encounters, params.secrets.ENVIRONMENT),
  ]);
  const detailPageResources = settledValueOrThrow(detailPageResourcesResult);
  const practitioners = settledValueOrThrow(practitionersResult);
  const currentPractitioner = detailPageResources?.currentPractitioner;
  const resultsPDFs = detailPageResources?.resultsPDFs ?? [];

  return {
    serviceRequests,
    tasks,
    practitioners,
    encounters,
    locations,
    appointments,
    provenances,
    activityDefinitions,
    specimens,
    observations,
    pagination,
    diagnosticReports,
    resultsPDFs,
    currentPractitioner,
    appointmentScheduleMap,
  };
};

export const createInHouseServiceRequestSearchParams = (params: GetZambdaInHouseOrdersParams): SearchParam[] => {
  const { searchBy, visitDate, itemsPerPage = DEFAULT_IN_HOUSE_LABS_ITEMS_PER_PAGE, pageIndex = 0 } = params;

  const searchParams: SearchParam[] = [
    {
      name: '_total',
      value: 'accurate',
    },
    {
      name: '_offset',
      value: `${pageIndex * itemsPerPage}`,
    },
    {
      name: '_count',
      value: `${itemsPerPage}`,
    },
    {
      name: '_sort',
      value: '-_lastUpdated',
    },
    {
      name: 'code:missing',
      value: 'false',
    },
    {
      name: 'code',
      // empty value will search any code value for given system
      value: `${IN_HOUSE_TEST_CODE_SYSTEM}|${params.orderableItemCode || ''}`,
    },
    {
      name: '_include',
      value: 'ServiceRequest:encounter',
    },
    {
      name: '_revinclude',
      value: 'Task:based-on',
    },
    {
      name: '_revinclude',
      value: 'Provenance:target',
    },
    {
      name: '_include:iterate',
      value: 'Encounter:location',
    },
    {
      name: '_include',
      value: 'ServiceRequest:instantiates-canonical',
    },
    {
      name: '_include:iterate',
      value: 'Encounter:appointment',
    },
    // Include slot to get reliable timezone info
    {
      name: '_include:iterate',
      value: 'Appointment:slot',
    },
    {
      name: '_include:iterate',
      value: 'Slot:schedule',
    },
    // filter out any soft deleted orders
    {
      name: 'status:not',
      value: 'revoked',
    },
  ];

  // Search by specific criteria
  if (searchBy.field === 'encounterId') {
    searchParams.push({
      name: 'encounter',
      value: `Encounter/${searchBy.value}`,
    });
  }

  if (searchBy.field === 'encounterIds') {
    searchParams.push({
      name: 'encounter',
      value: searchBy.value.map((id) => `Encounter/${id}`).join(','),
    });
  }

  if (searchBy.field === 'patientId') {
    searchParams.push({
      name: 'subject',
      value: `Patient/${searchBy.value}`,
    });
  }

  // Both the list page and the detail page need results now, so grab DR and obs
  // Include the DR for grabbing pdf url
  searchParams.push({
    name: '_revinclude',
    value: 'DiagnosticReport:based-on',
  });

  // Include observations for lab details
  searchParams.push({
    name: '_include:iterate',
    value: 'DiagnosticReport:result',
  });

  if (searchBy.field === 'serviceRequestId') {
    searchParams.push({
      name: '_id',
      value: searchBy.value,
    });

    // Include specimens for detailed view
    searchParams.push({
      name: '_include',
      value: 'ServiceRequest:specimen',
    });

    // Include any related repeat test SRs
    searchParams.push({
      name: '_include:iterate',
      value: 'ServiceRequest:based-on',
    });
    searchParams.push({
      name: '_revinclude:iterate',
      value: 'ServiceRequest:based-on',
    });
  }

  if (visitDate) {
    searchParams.push({
      name: 'encounter.appointment.date',
      value: visitDate,
    });
  }

  return searchParams;
};

export const extractInHouseResources = (
  resources: FhirResource[]
): {
  serviceRequests: ServiceRequest[];
  tasks: Task[];
  encounters: Encounter[];
  locations: Location[];
  provenances: Provenance[];
  specimens: Specimen[];
  observations: Observation[];
  diagnosticReports: DiagnosticReport[];
  activityDefinitions: ActivityDefinition[];
  appointments: Appointment[];
  appointmentScheduleMap: Record<string, Schedule>;
} => {
  const serviceRequests: ServiceRequest[] = [];
  const tasks: Task[] = [];
  const encounters: Encounter[] = [];
  const locations: Location[] = [];
  const provenances: Provenance[] = [];
  const specimens: Specimen[] = [];
  const allObservations: Observation[] = [];
  const diagnosticReports: DiagnosticReport[] = [];
  const activityDefinitions: ActivityDefinition[] = [];
  const appointments: Appointment[] = [];
  const slots: Slot[] = [];
  const scheduleMap: Record<string, Schedule> = {};
  const appointmentScheduleMap: Record<string, Schedule> = {};

  for (const resource of resources) {
    if (resource.resourceType === 'ServiceRequest' && resource.status !== 'revoked') {
      serviceRequests.push(resource);
    } else if (resource.resourceType === 'Task' && resource.status !== 'cancelled') {
      tasks.push(resource);
    } else if (resource.resourceType === 'Encounter') {
      encounters.push(resource);
    } else if (resource.resourceType === 'Location') {
      locations.push(resource);
    } else if (resource.resourceType === 'Provenance') {
      provenances.push(resource);
    } else if (resource.resourceType === 'Specimen') {
      specimens.push(resource);
    } else if (resource.resourceType === 'Observation') {
      allObservations.push(resource);
    } else if (resource.resourceType === 'DiagnosticReport') {
      diagnosticReports.push(resource);
    } else if (resource.resourceType === 'ActivityDefinition') {
      activityDefinitions.push(resource);
    } else if (resource.resourceType === 'Appointment') {
      appointments.push(resource);
    } else if (resource.resourceType === 'Slot') {
      slots.push(resource);
    } else if (resource.resourceType === 'Schedule') {
      const scheduleId = resource.id;
      if (scheduleId && !scheduleMap[scheduleId]) {
        scheduleMap[scheduleId] = resource;
      }
    }
  }

  for (const appointment of appointments) {
    const slot = slots.find((slot) => {
      const slotRef = `Slot/${slot.id}`;
      return appointment.slot?.some((s) => s.reference === slotRef);
    });
    const scheduleId = slot?.schedule.reference?.replace('Schedule/', '');
    if (scheduleId) {
      const schedule = scheduleMap[scheduleId];
      if (schedule && appointment.id && !appointmentScheduleMap[appointment.id]) {
        appointmentScheduleMap[appointment.id] = schedule;
      }
    }
  }

  // todo labs i don't think this additional work is necessary anymore, the query has been updated to only grab observations from diagnostic report results
  const observations = getObservationsForDiagnosticReportResults(allObservations, diagnosticReports);

  return {
    serviceRequests,
    tasks,
    encounters,
    locations,
    provenances,
    specimens,
    observations,
    diagnosticReports,
    activityDefinitions,
    appointments,
    appointmentScheduleMap,
  };
};

export const fetchPractitionersForServiceRequests = async (
  oystehr: Oystehr,
  serviceRequests: ServiceRequest[],
  encounters: Encounter[],
  environment: string
): Promise<Practitioner[]> => {
  const practitionerIds = new Set<string>();

  serviceRequests.forEach((sr) => {
    const practitionerId = sr.requester?.reference?.replace('Practitioner/', '');
    if (practitionerId) practitionerIds.add(practitionerId);
  });

  encounters.forEach((encounter) => {
    const attendingPractitionerId = getAttendingPractitionerId(encounter);

    if (attendingPractitionerId) practitionerIds.add(attendingPractitionerId);
  });

  if (practitionerIds.size === 0) {
    return [];
  }

  const practitionerRequests = Array.from(practitionerIds).map((id) => ({
    method: 'GET' as const,
    url: `Practitioner/${id}`,
  }));

  try {
    const practitionerResponse = await oystehr.fhir.batch({
      requests: practitionerRequests,
    });

    return mapResourcesFromBundleEntry<Practitioner>(practitionerResponse.entry as BundleEntry<Practitioner>[]).filter(
      (resource): resource is Practitioner => resource?.resourceType === 'Practitioner'
    );
  } catch (error) {
    await sendErrors(error, environment);
    console.error('Failed to fetch Practitioners', JSON.stringify(error, null, 2));
    return [];
  }
};

export const findActivityDefinitionForServiceRequest = (
  serviceRequest: ServiceRequest,
  activityDefinitions: ActivityDefinition[]
): ActivityDefinition | undefined => {
  const { url, version } = getInHouseLabTestUrlAndVersionForADFromServiceRequest(serviceRequest);

  return activityDefinitions.find((ad) => {
    const versionMatch = ad.version === version;
    const urlMatch = ad.url === url;
    return versionMatch && urlMatch;
  });
};

export const parseAppointmentId = (serviceRequest: ServiceRequest, encounters: Encounter[]): string => {
  const encounterId = parseEncounterId(serviceRequest);
  if (!encounterId) return '';

  const encounter = encounters.find((e) => e.id === encounterId);
  return encounter?.appointment?.[0]?.reference?.split('/').pop() || '';
};

export const parseEncounterId = (serviceRequest: ServiceRequest): string => {
  return serviceRequest.encounter?.reference?.split('/').pop() || '';
};

export const parseVisitDate = (appointment: Appointment | undefined): string => {
  return appointment?.start || '';
};

export const parseOrderAddedDate = (serviceRequest: ServiceRequest, tasks: Task[]): string => {
  // Use the first task's authoredOn date, or service request's authoredOn
  const relatedTasks = tasks.filter((task) => taskIsBasedOnServiceRequest(task, serviceRequest));

  const earliestTask = relatedTasks.sort(
    (a, b) => compareDates(b.authoredOn, a.authoredOn) // reverse to get earliest
  )[0];

  return earliestTask?.authoredOn || serviceRequest.authoredOn || '';
};

export const parseResultsReceivedDate = (serviceRequest: ServiceRequest, tasks: Task[]): string | null => {
  const relatedTasks = tasks.filter((task) => taskIsBasedOnServiceRequest(task, serviceRequest));

  const latestTask = relatedTasks.sort((a, b) => compareDates(a.authoredOn, b.authoredOn))[0];

  return latestTask?.authoredOn || null;
};

export const parseAttendingPractitioner = (
  encounter: Encounter | undefined,
  practitioners: Practitioner[]
): Practitioner | undefined => {
  if (!encounter) return undefined;

  const practitionerId = getAttendingPractitionerId(encounter);

  if (!practitionerId) return undefined;

  return practitioners.find((p) => p.id === practitionerId);
};

export const parseDiagnoses = (serviceRequest: ServiceRequest): DiagnosisDTO[] => {
  if (!serviceRequest.reasonCode || serviceRequest.reasonCode.length === 0) {
    return [];
  }

  return serviceRequest.reasonCode.map((reasonCode) => {
    const coding = reasonCode.coding?.[0];
    return {
      code: coding?.code || '',
      display: coding?.display || reasonCode.text || '',
      system: coding?.system || '',
      isPrimary: false,
    };
  });
};

export const parseSpecimenSource = (specimen: Specimen): unknown => {
  return (
    specimen.collection?.bodySite?.coding?.find((c) => c.system === 'https://hl7.org/fhir/R4B/valueset-body-site')
      ?.display || 'Unknown'
  );
};

export const parseSpecimenCollectedBy = (_specimen: Specimen): unknown => {
  // todo: This would need to be implemented
  return 'Staff';
};

export const mapProvenanceStatusToTestStatus = (provenanceStatus: any): TestStatus => {
  // This mapping would depend on how provenance statuses map to TestStatus
  // This is a placeholder implementation
  switch (provenanceStatus) {
    case 'ordered':
      return 'ORDERED';
    case 'collected':
      return 'COLLECTED';
    case 'final':
      return 'FINAL';
    default:
      return 'ORDERED';
  }
};

// Utility functions
export const parsePaginationFromResponse = (data: {
  total?: number;
  link?: Array<{ relation: string; url: string }>;
}): Pagination => {
  if (!data || typeof data.total !== 'number' || !Array.isArray(data.link)) {
    return EMPTY_PAGINATION;
  }

  const selfLink = data.link.find((link) => link && link.relation === 'self');

  if (!selfLink || !selfLink.url) {
    return EMPTY_PAGINATION;
  }

  const totalItems = data.total;
  const selfUrl = new URL(selfLink.url);
  const itemsPerPageStr = selfUrl.searchParams.get('_count');

  if (!itemsPerPageStr) {
    return EMPTY_PAGINATION;
  }

  const itemsPerPage = parseInt(itemsPerPageStr, 10);

  if (!isPositiveNumberOrZero(itemsPerPage)) {
    return EMPTY_PAGINATION;
  }

  const selfOffsetStr = selfUrl.searchParams.get('_offset');
  const selfOffset = selfOffsetStr ? parseInt(selfOffsetStr, 10) : 0;
  const currentPageIndex = !isNaN(selfOffset) ? Math.floor(selfOffset / itemsPerPage) : 0;
  const totalPages = Math.ceil(totalItems / itemsPerPage);

  return {
    currentPageIndex,
    totalItems,
    totalPages,
  };
};

export const mapResourcesFromBundleEntry = <T = Resource>(bundleEntry: BundleEntry<T>[] | undefined): T[] => {
  return (bundleEntry || ([] as BundleEntry<T>[]))
    .filter((entry) => entry.response?.status?.startsWith('2'))
    .map((entry) => entry.resource)
    .filter(Boolean) as T[];
};
