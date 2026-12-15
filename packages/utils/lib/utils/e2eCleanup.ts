import Oystehr, { BatchInputDeleteRequest, BatchInputGetRequest, FhirSearchParams } from '@oystehr/sdk';
import { Operation } from 'fast-json-patch';
import {
  Account,
  Appointment,
  AuditEvent,
  ClinicalImpression,
  Coding,
  Communication,
  Consent,
  Coverage,
  DiagnosticReport,
  DocumentReference,
  Encounter,
  FhirResource,
  HealthcareService,
  Location,
  MedicationAdministration,
  MedicationRequest,
  MedicationStatement,
  Observation,
  Patient,
  Person,
  Procedure,
  Questionnaire,
  QuestionnaireResponse,
  RelatedPerson,
  Schedule,
  ServiceRequest,
  Slot,
  Specimen,
  Task,
} from 'fhir/r4b';
import { chunkThings } from '../fhir/chat';
import { getAllFhirSearchPages } from '../fhir/getAllFhirSearchPages';
import { getIdFromReference } from '../fhir/reference';
import { removePrefix, sleep } from '../helpers/helpers';
import { assertZ3Url, z3ForUrl } from '../helpers/presigned-file-url/helpers';

/**
 * What the appointment graph search below returns: the appointment, and every type one of its includes names. The
 * delete requests are built from what comes back, so a type missing here is one the sweep deletes without the
 * permission generator knowing.
 */
type AppointmentGraphResource =
  | Appointment
  | Patient
  | Slot
  | Location
  | Task
  | RelatedPerson
  | Encounter
  | DocumentReference
  | QuestionnaireResponse
  | Person
  | Communication
  | MedicationAdministration
  | MedicationStatement
  | ClinicalImpression
  | AuditEvent
  | ServiceRequest
  | DiagnosticReport
  | Specimen
  | Account
  | Consent
  | Coverage
  | MedicationRequest
  | Procedure;

/** The same for the integration tests' appointments, which are searched with fewer includes. */
type IntegrationTestAppointmentResource =
  | Appointment
  | Patient
  | Slot
  | Encounter
  | QuestionnaireResponse
  | RelatedPerson
  | Person;

export const cleanAppointmentGraph = async (tag: Coding, oystehr: Oystehr): Promise<boolean> => {
  const allResources = await getAppointmentGraphByTag(oystehr, tag);

  const [deleteRequests, persons] = generateDeleteRequestsAndPerson(allResources, tag);

  await Promise.all(persons.map((person) => patchPerson(oystehr, person, allResources)));

  try {
    console.log(`Deleting resources...`);
    const chunkedRequests = chunkThings(deleteRequests, 100);
    for (let i = 0; i < chunkedRequests.length; i++) {
      try {
        const result = await oystehr.fhir.transaction({ requests: [...chunkedRequests[i]] });
        console.log(`successfully deleted resources, chunk ${i + 1} of ${chunkedRequests.length}`);
        console.log('delete result:', result?.entry?.[0]?.response?.status);
      } catch (e) {
        console.log(`Error deleting resources, chunk ${i + 1} of ${chunkedRequests.length}: ${e}`, JSON.stringify(e));
        console.log('Continuing with additional requests...');
      }
      await sleep(250);
    }
    return true;
  } catch (e) {
    console.log(`Error deleting resources: ${e}`, JSON.stringify(e));
    return false;
  }
};

// these things are important environment infra rather than ephemeral test data, so leave them alone
export const NEVER_DELETE = [
  'Person',
  'Location',
  'Schedule',
  'Organization',
  'Practitioner',
  'PractitionerRole',
  'HealthcareService',
];

export const resourceBelongsToRunTag = (resource: FhirResource, runTag: Coding | undefined): boolean => {
  if (!runTag?.code || !resource.meta?.tag) {
    return false;
  }

  return resource.meta.tag.some((t) => t.system === runTag.system && t.code === runTag.code);
};

const generateDeleteRequestsAndPerson = (
  allResources: FhirResource[],
  runCleanupTag?: Coding
): [BatchInputDeleteRequest[], Person[]] => {
  const deleteRequests: BatchInputDeleteRequest[] = [];

  const personsSoFar = new Set<string>();
  const persons = allResources.filter((resourceTemp) => {
    if (resourceTemp.resourceType === 'Person' && resourceTemp.id && !personsSoFar.has(resourceTemp.id)) {
      personsSoFar.add(resourceTemp.id);
      return true;
    }
    return false;
  }) as Person[];
  const addedSoFar = new Set<string>();
  deleteRequests.push(
    ...allResources.flatMap((resourceTemp) => {
      if (NEVER_DELETE.includes(resourceTemp.resourceType) && !resourceBelongsToRunTag(resourceTemp, runCleanupTag)) {
        return [] as BatchInputDeleteRequest[];
      }
      const url = `${resourceTemp.resourceType}/${resourceTemp.id}`;
      if (addedSoFar.has(url)) {
        return [] as BatchInputDeleteRequest[];
      }
      addedSoFar.add(url);

      if (NEVER_DELETE.includes(resourceTemp.resourceType)) {
        console.log(`[cleanAppointmentGraph] deleting ${url}`);
      }

      return [{ method: 'DELETE', url }] as BatchInputDeleteRequest[];
    })
  );

  const deleteMap = [...deleteRequests].reduce(
    (accum, request) => {
      const [resourceType] = request.url.split('/');
      if (resourceType) {
        const currentCount = accum[resourceType] || 0;
        accum[resourceType] = currentCount + 1;
      }
      return accum;
    },
    {} as Record<string, number>
  );
  const deleteSummary = Object.entries(deleteMap)
    .map(([resourceType, count]) => `${resourceType}: ${count}`)
    .join(', \n');
  console.log('Resources to be deleted: ', deleteSummary);

  if (persons) {
    console.log(`Persons to be patched: ${persons.map((p) => `Person/${p.id}`).join(', ')}`);
  } else {
    console.log('No Person resource found');
  }

  return [deleteRequests, persons];
};

const patchPerson = async (oystehr: Oystehr, person: Person, allResources: FhirResource[]): Promise<void> => {
  if (!person) {
    return;
  }

  try {
    console.log(`Patching Person...`);

    const relatedPersons = allResources.filter((resourceTemp) => resourceTemp.resourceType === 'RelatedPerson');

    let retries = 0;
    while (retries < 20) {
      const operations: Operation[] = [];
      const newLink = (person.link ?? []).filter((linkTemp) => {
        return !relatedPersons.some(
          (relatedPerson) => linkTemp.target?.reference === `RelatedPerson/${relatedPerson.id}`
        );
      });
      operations.push({ op: 'replace', path: '/link', value: newLink });
      try {
        if (operations.length > 0) {
          await oystehr.fhir.patch<Person>(
            { resourceType: 'Person', id: person.id!, operations },
            { optimisticLockingVersionId: person.meta!.versionId! }
          );
        } else {
          console.log(`No operations to patch Person/${person.id}`);
          break;
        }
        console.log(`Patching Person complete`);

        break;
      } catch (e) {
        console.error(`Error patching resource: ${e}`, JSON.stringify(e));
        retries++;
        await new Promise((resolve) => setTimeout(resolve, 200));
        const personReFetched = (
          await oystehr.fhir.search<Person>({
            resourceType: 'Person',
            params: [{ name: '_id', value: person.id! }],
          })
        ).unbundle()[0];

        if (personReFetched) {
          person.meta!.versionId = personReFetched.meta!.versionId!;
          person.link = personReFetched.link;
        }
      }
    }
  } catch (e) {
    console.error(`Error patching resources: ${e}`, JSON.stringify(e));
  }
};

const getAppointmentGraphByTag = async (
  oystehr: Oystehr,
  tag: Coding,
  includeObservations = false
): Promise<FhirResource[]> => {
  const { system, code } = tag;
  const params = [
    {
      name: '_tag',
      value: `${system}|${code}`,
    },
    {
      name: '_sort',
      value: '-_lastUpdated',
    },
    {
      name: '_include',
      value: 'Appointment:patient',
    },
    {
      name: '_include',
      value: 'Appointment:slot',
    },
    {
      name: '_include',
      value: 'Appointment:location',
    },
    {
      name: '_revinclude',
      value: 'Task:focus',
    },
    {
      name: '_revinclude:iterate',
      value: 'RelatedPerson:patient',
    },
    {
      name: '_revinclude:iterate',
      value: 'Encounter:participant',
    },
    {
      name: '_revinclude:iterate',
      value: 'Encounter:appointment',
    },
    {
      name: '_revinclude:iterate',
      value: 'DocumentReference:patient',
    },
    {
      name: '_revinclude:iterate',
      value: 'QuestionnaireResponse:encounter',
    },
    {
      name: '_revinclude:iterate',
      value: 'Person:relatedperson',
    },
    {
      name: '_revinclude:iterate',
      value: 'Communication:patient',
    },
    {
      name: '_revinclude:iterate',
      value: 'MedicationAdministration:context',
    },
    {
      name: '_revinclude:iterate',
      value: 'MedicationStatement:part-of',
    },
    {
      name: '_revinclude:iterate',
      value: 'ClinicalImpression:patient',
    },
    {
      name: '_revinclude:iterate',
      value: 'AuditEvent:patient',
    },
    {
      name: '_revinclude:iterate',
      value: 'ServiceRequest:patient',
    },
    {
      name: '_revinclude:iterate',
      value: 'DiagnosticReport:patient',
    },
    {
      name: '_revinclude:iterate',
      value: 'Specimen:patient',
    },
    {
      name: '_revinclude:iterate',
      value: 'Account:patient',
    },
    {
      // Integration tests seed a Consent referencing the patient; without this revinclude it is
      // unreachable from the Appointment graph and survives cleanup (a leak).
      name: '_revinclude:iterate',
      value: 'Consent:patient',
    },
    {
      name: '_revinclude:iterate',
      value: 'Coverage:patient',
    },
    {
      name: '_revinclude:iterate',
      value: 'MedicationRequest:patient',
    },
    {
      name: '_revinclude:iterate',
      value: 'Procedure:patient',
    },
    {
      name: '_revinclude:iterate',
      value: 'Task:based-on',
    },
    {
      name: '_revinclude:iterate',
      value: 'Task:encounter',
    },
  ];
  if (!code) {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();

    // Always exclude fresh resources (< 1 hour) to protect currently running tests
    params.push({
      name: '_lastUpdated',
      value: `lt${oneHourAgo}`,
    });
  }
  const appointmentSearchParams: FhirSearchParams<AppointmentGraphResource> = {
    resourceType: 'Appointment',
    params,
  };

  // we limit the matches per search to 20 because the include list is very large and we want to avoid swelling the overall
  // response size to the point that it exceeds the API Gateway limits
  const allResources = await getAllFhirSearchPages(appointmentSearchParams, oystehr, 10);
  const allPatientRefs = allResources
    .filter((resourceTemp) => resourceTemp.resourceType === 'Patient')
    .map((p) => `Patient/${p.id}`);

  const allObservations: Observation[] = [];

  if (includeObservations) {
    const chunksOfPatients = chunkThings(allPatientRefs, 50);

    for (const chunk of chunksOfPatients) {
      const chunkParams = [{ name: 'patient', value: chunk.join(',') }];
      const chunkObservations = await getAllFhirSearchPages<Observation>(
        { resourceType: 'Observation', params: chunkParams },
        oystehr
      );
      allObservations.push(...chunkObservations);
    }
    console.log(`Found ${allResources.length} non-observation resources and ${allObservations.length} observations`);
  } else {
    console.log(`Found ${allResources.length} resources to delete`);
  }
  const beforeDedupe = [...allResources, ...allObservations];

  const startLength = beforeDedupe.length;

  const resourceIdSet = new Set<string>();
  const dedupedResources = beforeDedupe.filter((resource) => {
    const key = `${resource.resourceType}/${resource.id}`;
    if (resourceIdSet.has(key)) {
      return false;
    }
    resourceIdSet.add(key);
    return true;
  });
  const dedupedLength = dedupedResources.length;
  console.log(`Removed ${startLength - dedupedLength} duplicate resources`);
  return dedupedResources;
};

export const cleanupE2ELocations = async (oystehr: Oystehr, tag: string): Promise<void> => {
  const params = [
    {
      name: '_tag',
      value: tag,
    },
  ];
  const processId = tag.split('|')[1];
  if (!processId) {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    params.push({
      name: '_lastUpdated',
      value: `lt${oneHourAgo}`,
    });
  }
  const locationsToDelete = (
    await oystehr.fhir.search({
      resourceType: 'Location',
      params,
    })
  ).unbundle();

  const batchDeleteRequests: BatchInputDeleteRequest[] = locationsToDelete.map((location) => ({
    method: 'DELETE',
    url: `Location/${location.id}`,
  }));

  await oystehr.fhir.batch({
    requests: batchDeleteRequests,
  });

  console.log(`Deleted ${locationsToDelete.length} E2E test locations`);
};

export const cleanupE2ESchedules = async (oystehr: Oystehr, tag: string): Promise<void> => {
  const params = [
    {
      name: '_tag',
      value: tag,
    },
  ];
  const processId = tag.split('|')[1];
  if (!processId) {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    params.push({
      name: '_lastUpdated',
      value: `lt${oneHourAgo}`,
    });
  }
  const schedulesToDelete = (
    await oystehr.fhir.search({
      resourceType: 'Schedule',
      params,
    })
  ).unbundle();

  const batchDeleteRequests: BatchInputDeleteRequest[] = schedulesToDelete.map((schedule) => ({
    method: 'DELETE',
    url: `Schedule/${schedule.id}`,
  }));

  await oystehr.fhir.batch({
    requests: batchDeleteRequests,
  });

  console.log(`Deleted ${schedulesToDelete.length} E2E test schedules`);
};

export const cleanupIntegrationTestLocations = async (oystehr: Oystehr): Promise<void> => {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  // Clean up both in-person and telemed test locations
  const testLocationNames = ['BusySlotsTestLocation', 'BusySlotsTestTelemedLocation'];

  for (const locationName of testLocationNames) {
    const locationsToDelete = (
      await oystehr.fhir.search<Location | Schedule>({
        resourceType: 'Location',
        params: [
          {
            name: 'name',
            value: locationName,
          },
          {
            name: '_lastUpdated',
            value: `lt${oneHourAgo}`,
          },
          {
            name: '_revinclude',
            value: 'Schedule:actor',
          },
        ],
      })
    ).unbundle();

    if (locationsToDelete.length > 0) {
      console.log(`Found ${locationsToDelete.length} "${locationName}" resources to delete`);

      const batchDeleteRequests: BatchInputDeleteRequest[] = locationsToDelete.map((res) => ({
        method: 'DELETE',
        url: `${res.resourceType}/${res.id}`,
      }));

      await oystehr.fhir.batch({
        requests: batchDeleteRequests,
      });
    }
  }
};

/**
 * Per-file tag the zambda integration suite stamps on every resource it creates. Mirrors
 * INTEGRATION_TEST_PROCESS_ID_SYSTEM in packages/zambdas/test/helpers/integration-tags.ts, which can't be
 * imported from here.
 */
export const INTEGRATION_TEST_PROCESS_ID_SYSTEM = 'INTEGRATION_TEST_PROCESS_ID_SYSTEM';

/**
 * Removes Locations (and the Schedules that act for them) left behind by the zambda integration suite.
 *
 * cleanAppointmentGraph never deletes a Location, so a Location a test failed to remove itself has no other
 * way out; thousands of unnamed ones built up this way and sort to the top of the admin Locations list. The
 * day-long age filter keeps this clear of any run still in progress on the shared environment.
 */
export const cleanupStaleIntegrationTestLocations = async (oystehr: Oystehr): Promise<void> => {
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const resources = await getAllFhirSearchPages<Location | Schedule>(
    {
      resourceType: 'Location',
      params: [
        {
          name: '_tag',
          value: `${INTEGRATION_TEST_PROCESS_ID_SYSTEM}|`,
        },
        {
          name: '_lastUpdated',
          value: `lt${oneDayAgo}`,
        },
        {
          name: '_revinclude',
          value: 'Schedule:actor',
        },
      ],
    },
    oystehr
  );

  if (resources.length === 0) {
    console.log('No stale integration test Locations found to clean up');
    return;
  }

  // Schedules go first so no chunk deletes a Location while a Schedule still points at it.
  const schedules = resources.filter((res) => res.resourceType === 'Schedule');
  const locations = resources.filter((res) => res.resourceType === 'Location');
  console.log(
    `Found ${locations.length} stale integration test Locations and ${schedules.length} Schedules to clean up`
  );

  const batchDeleteRequests: BatchInputDeleteRequest[] = [...schedules, ...locations]
    .filter((res) => res.id)
    .map((res) => ({
      method: 'DELETE',
      url: `${res.resourceType}/${res.id}`,
    }));

  const chunkedRequests = chunkThings(batchDeleteRequests, 100);
  for (let i = 0; i < chunkedRequests.length; i++) {
    try {
      await oystehr.fhir.batch({ requests: [...chunkedRequests[i]] });
      console.log(`Successfully deleted stale integration test Locations, chunk ${i + 1} of ${chunkedRequests.length}`);
    } catch (e) {
      console.log(
        `Error deleting stale integration test Locations, chunk ${i + 1} of ${chunkedRequests.length}: ${e}`,
        JSON.stringify(e)
      );
    }
    await sleep(250);
  }
};

/**
 * Clean up appointments and related resources from integration tests.
 *
 * Integration tests use the OTTEHR_AUTOMATED_TEST tag system with DELETE_ME-{processId} codes.
 * This function finds appointments with this tag and cleans up the entire appointment graph.
 */
export const INTEGRATION_TEST_TAG_SYSTEM = 'OTTEHR_AUTOMATED_TEST';

/**
 * Removes DocumentReferences left behind by integration tests, and the objects they point at.
 *
 * Anchored on the tag rather than on a patient, which the appointment sweep above cannot be. Two kinds of
 * document need collecting and only one of them has a subject: a prefilled or returned form belongs to a
 * patient, but a form *template* is project-level, so nothing reachable from an appointment graph leads to
 * it. Both are written by zambdas rather than by the test, so the test stamps the tag on afterwards.
 *
 * The age filter is what makes this safe to run against a shared environment: a document a test is still
 * working with is minutes old, so only abandoned ones are in range.
 */
export const cleanupIntegrationTestDocumentReferences = async (
  oystehr: Oystehr,
  /** Used to delete the stored bytes. Only ever sent to a URL under `z3BaseUrl`. */
  token: string,
  /** `{PROJECT_API}/z3/{PROJECT_ID}-`. Anything not under it is left alone — see below. */
  z3BaseUrl: string
): Promise<void> => {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  const documents = await getAllFhirSearchPages<DocumentReference>(
    {
      resourceType: 'DocumentReference',
      params: [
        { name: '_tag', value: `${INTEGRATION_TEST_TAG_SYSTEM}|` },
        { name: '_lastUpdated', value: `lt${oneHourAgo}` },
      ],
    },
    oystehr
  );

  if (documents.length === 0) {
    console.log('No integration test DocumentReferences found to clean up');
    return;
  }

  console.log(`Found ${documents.length} integration test DocumentReferences to clean up`);

  // The stored bytes go first: once the reference is gone, nothing records where they were, and an
  // orphaned object in a PHI bucket is the thing this sweep exists to prevent.
  //
  // Only objects belonging to this project. A test can legitimately record a DocumentReference pointing
  // somewhere else entirely — one existing test uses `https://example.com/...` — and a DELETE carries the
  // M2M token, so an unchecked URL here would hand that token to whatever host a test happened to name.
  for (const doc of documents) {
    for (const attachmentUrl of (doc.content ?? []).map((entry) => entry.attachment?.url)) {
      if (!attachmentUrl) continue;

      let z3Url: string;

      try {
        z3Url = assertZ3Url(attachmentUrl);
      } catch {
        continue;
      }

      if (!z3Url.startsWith(z3BaseUrl)) continue;

      // The HTTP status tells an object that is already gone from a delete that failed, so it is read from the
      // response itself.
      let status: number | undefined;
      const { z3, object } = z3ForUrl(z3Url, token, async (request) => {
        status = undefined;
        const response = await fetch(request);
        status = response.status;
        return response;
      });
      try {
        await z3.deleteObject(object);
      } catch (e) {
        // 404 means someone already removed it, which is the outcome this wanted.
        if (status !== 404) console.log(`Could not delete ${attachmentUrl}: ${status ?? ''} ${e}`);
      }
    }
  }

  const deleteRequests: BatchInputDeleteRequest[] = documents
    .filter((doc) => doc.id)
    .map((doc) => ({ method: 'DELETE', url: `DocumentReference/${doc.id}` }));

  for (const chunk of chunkThings(deleteRequests, 100)) {
    try {
      await oystehr.fhir.transaction({ requests: [...chunk] });
    } catch (e) {
      // One bad chunk should not stop the rest; the next run will retry whatever survived.
      console.log(`Error deleting integration test DocumentReferences: ${e}`);
    }
    await sleep(250);
  }
};

export const cleanupIntegrationTestAppointments = async (oystehr: Oystehr): Promise<void> => {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  // Search for appointments tagged with OTTEHR_AUTOMATED_TEST system
  // The code starts with DELETE_ME- but we search by system only to catch all
  const appointmentSearchParams: FhirSearchParams<IntegrationTestAppointmentResource> = {
    resourceType: 'Appointment',
    params: [
      {
        name: '_tag',
        value: `${INTEGRATION_TEST_TAG_SYSTEM}|`,
      },
      {
        name: '_lastUpdated',
        value: `lt${oneHourAgo}`,
      },
      {
        name: '_sort',
        value: '-_lastUpdated',
      },
      {
        name: '_include',
        value: 'Appointment:patient',
      },
      {
        name: '_include',
        value: 'Appointment:slot',
      },
      {
        name: '_revinclude',
        value: 'Encounter:appointment',
      },
      {
        name: '_revinclude:iterate',
        value: 'QuestionnaireResponse:encounter',
      },
      {
        name: '_revinclude:iterate',
        value: 'RelatedPerson:patient',
      },
      {
        name: '_revinclude:iterate',
        value: 'Person:relatedperson',
      },
    ],
  };

  const allResources = await getAllFhirSearchPages(appointmentSearchParams, oystehr, 10);

  if (allResources.length === 0) {
    console.log('No integration test appointments found to clean up');
    return;
  }

  console.log(`Found ${allResources.length} integration test resources to clean up`);

  const [deleteRequests, persons] = generateDeleteRequestsAndPerson(allResources);

  // Patch Person resources to remove links to RelatedPersons we're about to delete
  await Promise.all(persons.map((person) => patchPerson(oystehr, person, allResources)));

  // Delete resources in batches
  try {
    const chunkedRequests = chunkThings(deleteRequests, 100);
    for (let i = 0; i < chunkedRequests.length; i++) {
      try {
        const result = await oystehr.fhir.transaction({ requests: [...chunkedRequests[i]] });
        console.log(
          `Successfully deleted integration test resources, chunk ${i + 1} of ${chunkedRequests.length}`,
          result?.entry?.[0]?.response?.status
        );
      } catch (e) {
        console.log(
          `Error deleting integration test resources, chunk ${i + 1} of ${chunkedRequests.length}: ${e}`,
          JSON.stringify(e)
        );
        console.log('Continuing with additional requests...');
      }
      await sleep(250);
    }
  } catch (e) {
    console.log(`Error deleting integration test resources: ${e}`, JSON.stringify(e));
  }
};

/**
 * Clean up Patients tagged with OTTEHR_AUTOMATED_TEST that may have been orphaned.
 * These are created by integration tests for new patient scenarios.
 */
export const cleanupIntegrationTestPatients = async (oystehr: Oystehr): Promise<void> => {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  const patientsToDelete = (
    await oystehr.fhir.search<Patient | RelatedPerson | Person>({
      resourceType: 'Patient',
      params: [
        {
          name: '_tag',
          value: `${INTEGRATION_TEST_TAG_SYSTEM}|`,
        },
        {
          name: '_lastUpdated',
          value: `lt${oneHourAgo}`,
        },
        {
          name: '_revinclude',
          value: 'RelatedPerson:patient',
        },
        {
          name: '_revinclude:iterate',
          value: 'Person:relatedperson',
        },
      ],
    })
  ).unbundle();

  if (patientsToDelete.length === 0) {
    console.log('No integration test patients found to clean up');
    return;
  }

  console.log(`Found ${patientsToDelete.length} integration test patient resources to clean up`);

  const [deleteRequests, persons] = generateDeleteRequestsAndPerson(patientsToDelete);

  // Patch Person resources to remove links to RelatedPersons we're about to delete
  await Promise.all(persons.map((person) => patchPerson(oystehr, person, patientsToDelete)));

  // Delete resources in batches
  try {
    const chunkedRequests = chunkThings(deleteRequests, 100);
    for (let i = 0; i < chunkedRequests.length; i++) {
      try {
        await oystehr.fhir.transaction({ requests: [...chunkedRequests[i]] });
        console.log(`Successfully deleted integration test patients, chunk ${i + 1} of ${chunkedRequests.length}`);
      } catch (e) {
        console.log(
          `Error deleting integration test patients, chunk ${i + 1} of ${chunkedRequests.length}: ${e}`,
          JSON.stringify(e)
        );
      }
      await sleep(250);
    }
  } catch (e) {
    console.log(`Error deleting integration test patients: ${e}`, JSON.stringify(e));
  }
};

/**
 * Clean up HealthcareServices tagged with OTTEHR_AUTOMATED_TEST that may have been orphaned.
 * Created by integration tests that exercise the service-category catalog or group scoping
 * (e.g. get-service-categories tests).
 */
export const cleanupIntegrationTestHealthcareServices = async (oystehr: Oystehr): Promise<void> => {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  // Paginated: matches the pattern used for Appointments above so older
  // orphans on later pages aren't left behind.
  const servicesToDelete = await getAllFhirSearchPages<HealthcareService>(
    {
      resourceType: 'HealthcareService',
      params: [
        {
          name: '_tag',
          value: `${INTEGRATION_TEST_TAG_SYSTEM}|`,
        },
        {
          name: '_lastUpdated',
          value: `lt${oneHourAgo}`,
        },
      ],
    },
    oystehr
  );

  if (servicesToDelete.length === 0) {
    console.log('No integration test HealthcareServices found to clean up');
    return;
  }

  console.log(`Found ${servicesToDelete.length} integration test HealthcareService resources to clean up`);

  const batchDeleteRequests: BatchInputDeleteRequest[] = servicesToDelete
    .filter((res) => res.id)
    .map((res) => ({
      method: 'DELETE',
      url: `HealthcareService/${res.id}`,
    }));

  try {
    const chunkedRequests = chunkThings(batchDeleteRequests, 100);
    for (let i = 0; i < chunkedRequests.length; i++) {
      try {
        await oystehr.fhir.batch({ requests: [...chunkedRequests[i]] });
        console.log(
          `Successfully deleted integration test HealthcareServices, chunk ${i + 1} of ${chunkedRequests.length}`
        );
      } catch (e) {
        console.log(
          `Error deleting integration test HealthcareServices, chunk ${i + 1} of ${chunkedRequests.length}: ${e}`,
          JSON.stringify(e)
        );
      }
      await sleep(250);
    }
  } catch (e) {
    console.log(`Error deleting integration test HealthcareServices: ${e}`, JSON.stringify(e));
  }
};

export const cleanupIntegrationTestQuestionnaires = async (oystehr: Oystehr): Promise<void> => {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  const questionnairesToDelete = await getAllFhirSearchPages<Questionnaire>(
    {
      resourceType: 'Questionnaire',
      params: [
        {
          name: '_tag',
          value: `${INTEGRATION_TEST_TAG_SYSTEM}|`,
        },
        {
          name: '_lastUpdated',
          value: `lt${oneHourAgo}`,
        },
      ],
    },
    oystehr
  );

  if (questionnairesToDelete.length === 0) {
    console.log('No integration test Questionnaires found to clean up');
    return;
  }

  console.log(`Found ${questionnairesToDelete.length} integration test Questionnaire resources to clean up`);

  const batchDeleteRequests: BatchInputDeleteRequest[] = questionnairesToDelete
    .filter((res) => res.id)
    .map((res) => ({
      method: 'DELETE',
      url: `Questionnaire/${res.id}`,
    }));

  try {
    const chunkedRequests = chunkThings(batchDeleteRequests, 100);
    for (let i = 0; i < chunkedRequests.length; i++) {
      try {
        await oystehr.fhir.batch({ requests: [...chunkedRequests[i]] });
        console.log(`Successfully deleted integration test Questionnaire, chunk ${i + 1} of ${chunkedRequests.length}`);
      } catch (e) {
        console.log(
          `Error deleting integration test Questionnaire, chunk ${i + 1} of ${chunkedRequests.length}: ${e}`,
          JSON.stringify(e)
        );
      }
      await sleep(250);
    }
  } catch (e) {
    console.log(`Error deleting integration test Questionnaires: ${e}`, JSON.stringify(e));
  }
};

const ORPHANED_ENCOUNTER_PAGE_SIZE = 500;
const ORPHANED_ENCOUNTER_BATCH_SIZE = 100;
const ORPHANED_ENCOUNTER_CONCURRENT_BATCHES = 5;

const findDeletedPatientIds = async (oystehr: Oystehr, patientIds: string[]): Promise<Set<string>> => {
  const deletedPatientIds = new Set<string>();
  const chunks = chunkThings(patientIds, ORPHANED_ENCOUNTER_BATCH_SIZE);
  for (const group of chunkThings(chunks, ORPHANED_ENCOUNTER_CONCURRENT_BATCHES)) {
    await Promise.all(
      group.map(async (chunk) => {
        try {
          const requests: BatchInputGetRequest[] = chunk.map((id) => ({ method: 'GET', url: `Patient/${id}` }));
          const result = await oystehr.fhir.batch<Patient>({ requests });
          result.entry?.forEach((entry, index) => {
            if (entry.response?.status?.startsWith('410')) deletedPatientIds.add(chunk[index]);
          });
        } catch (e) {
          console.log(`Error checking whether Patients were deleted: ${e}`, JSON.stringify(e));
        }
      })
    );
  }
  return deletedPatientIds;
};

export const cleanupOrphanedInProgressEncounters = async (oystehr: Oystehr, deadline: number): Promise<void> => {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  let offset = 0;
  let scannedEncounters = 0;
  let deletedEncounters = 0;
  let slowestPageMs = 0;
  let finished = false;

  while (Date.now() + slowestPageMs < deadline) {
    const pageStartedAt = Date.now();
    const resources = (
      await oystehr.fhir.search<Encounter | Patient>({
        resourceType: 'Encounter',
        params: [
          { name: 'status', value: 'in-progress' },
          { name: '_lastUpdated', value: `lt${oneHourAgo}` },
          { name: '_sort', value: '_lastUpdated,_id' },
          { name: '_count', value: `${ORPHANED_ENCOUNTER_PAGE_SIZE}` },
          { name: '_offset', value: `${offset}` },
          { name: '_include', value: 'Encounter:patient' },
        ],
      })
    ).unbundle();

    const encounters = resources.filter((resource): resource is Encounter => resource.resourceType === 'Encounter');
    if (encounters.length === 0) {
      finished = true;
      break;
    }
    scannedEncounters += encounters.length;

    const livePatientIds = new Set(
      resources.filter((resource) => resource.resourceType === 'Patient').map((resource) => resource.id)
    );
    const candidatePatientIds = [
      ...new Set(
        encounters
          .map((encounter) => getIdFromReference(encounter.subject?.reference, 'Patient'))
          .filter((id): id is string => id !== undefined && !livePatientIds.has(id))
      ),
    ];
    const deletedPatientIds = await findDeletedPatientIds(oystehr, candidatePatientIds);

    const orphanedEncounterUrls = encounters
      .filter((encounter) => deletedPatientIds.has(removePrefix('Patient/', encounter.subject?.reference ?? '') ?? ''))
      .map((encounter) => `Encounter/${encounter.id}`);

    let pageDeletedEncounters = 0;
    const chunks = chunkThings(orphanedEncounterUrls, ORPHANED_ENCOUNTER_BATCH_SIZE);
    for (const group of chunkThings(chunks, ORPHANED_ENCOUNTER_CONCURRENT_BATCHES)) {
      if (Date.now() >= deadline) break;
      await Promise.all(
        group.map(async (chunk) => {
          try {
            const requests: BatchInputDeleteRequest[] = chunk.map((url) => ({ method: 'DELETE', url }));
            const result = await oystehr.fhir.batch({ requests });
            pageDeletedEncounters +=
              result.entry?.filter((entry) => entry.response?.status?.startsWith('2')).length ?? 0;
          } catch (e) {
            console.log(`Error deleting orphaned Encounters: ${e}`, JSON.stringify(e));
          }
        })
      );
      await sleep(250);
    }

    deletedEncounters += pageDeletedEncounters;
    offset += encounters.length - pageDeletedEncounters;
    slowestPageMs = Math.max(slowestPageMs, Date.now() - pageStartedAt);
    if (encounters.length < ORPHANED_ENCOUNTER_PAGE_SIZE) {
      finished = true;
      break;
    }
  }

  console.log(
    `Orphaned in-progress Encounter cleanup: scanned ${scannedEncounters} Encounters, deleted ${deletedEncounters}${
      finished ? '' : ', stopped at the time budget'
    }`
  );
};
