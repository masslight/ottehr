import Oystehr from '@oystehr/sdk';
import { randomUUID } from 'crypto';
import { Basic, FhirResource, Patient, Person, Practitioner, RelatedPerson } from 'fhir/r4b';
import { Server } from 'http';
import type { AddressInfo } from 'net';
import { M2MClientMockType } from 'utils/lib/auth/user-me.helper';
import { PRIVATE_EXTENSION_BASE_URL } from 'utils/lib/fhir/constants';
import { RoleType } from 'utils/lib/types/api/user.types';
import type { TestProject } from 'vitest/node';
import billingZambdasSpec from '../../../../config/billing-app-core/zambdas.json';
import { INVOICE_NUMBER_COUNTER_KEY, setInvoiceNumberCounterKey } from '../../src/billing/invoice-number';
import app, { localServerZambdaApiUrl, routeZambdaCallsToLocalServer } from '../../src/local-server/index';
import { SKIP_APPOINTMENT_PREPROCESSING_ENV } from '../../src/shared/appointment/preprocessing';
import { FHIR_COUNTER_CODE_SYSTEM } from '../../src/shared/fhir-counter';
import { getAuth0Token } from '../../src/shared/getAuth0Token';
import { SECRETS } from '../data/secrets';
import { assertNoLeakedResourcesForRun } from './integration-leak-gate';
import { addRunTagToResource } from './integration-tags';

let server: Server | undefined;

// Base names for the two shared integration-test M2M clients. The suite uses exactly one
// provider-profile client and one patient-profile client per run (a single M2M client can only
// carry one profile), instead of one per test file. provisionSharedClient appends the per-run id
// to these (see below) so concurrent runs — two CI jobs, or local + CI — never resolve, rotate, or
// delete each other's client/profile. Provisioned in setup() and deleted in teardown.
const SHARED_M2M_NAME: Record<M2MClientMockType, string> = {
  [M2MClientMockType.provider]: 'integration-tests-shared-provider',
  [M2MClientMockType.patient]: 'integration-tests-shared-patient',
};

interface ProvisionedClient {
  m2mId: string;
  profile: string;
  profileResourceType: 'Practitioner' | 'Patient';
  profileId: string;
  token: string;
}

/**
 * Finds (by per-run name) or creates the shared M2M client for a given mock type,
 * rotates its secret once, and exchanges it for an Auth0 token. Returns the
 * token + profile so tests can act as that machine user without each test file
 * minting its own client.
 */
async function provisionSharedClient(
  oystehrAdmin: Oystehr,
  mockType: M2MClientMockType,
  runId: string
): Promise<ProvisionedClient> {
  const { AUTH0_ENDPOINT, AUTH0_AUDIENCE } = SECRETS;
  // Per-run name so two runs against the same project never resolve the same client — otherwise the
  // first to finish would rotate/delete the shared client + profile out from under the other run.
  const name = `${SHARED_M2M_NAME[mockType]}-${runId}`;

  const existing = (await oystehrAdmin.m2m.listV2({ name })).data;
  let m2mId: string;
  let profile: string;

  if (existing.length > 0) {
    const found = await oystehrAdmin.m2m.get({ id: existing[0].id });
    m2mId = found.id;
    profile = found.profile;
  } else {
    const roles = await oystehrAdmin.role.list();
    if (mockType === M2MClientMockType.patient) {
      const patientRoleId = roles.find((r) => r.name === 'Patient')?.id;
      if (!patientRoleId) throw new Error('Patient role not found for shared M2M client');
      const patient = await oystehrAdmin.fhir.create<Patient>(
        addRunTagToResource(
          {
            resourceType: 'Patient',
            name: [{ given: ['Integration'], family: 'TestsPatient' }],
            birthDate: '1990-01-01',
            telecom: [{ system: 'phone', value: '+11231231234', use: 'mobile' }],
          },
          runId
        ) as Patient
      );
      const created = await oystehrAdmin.m2m.create({
        name,
        description: M2MClientMockType.patient,
        profile: `Patient/${patient.id}`,
        roles: [patientRoleId],
      });
      m2mId = created.id;
      profile = created.profile;
    } else {
      // The shared provider client stands in for a fully-privileged staff user
      // so it can exercise both provider endpoints and the admin/manager/
      // customer-support-gated ones (several admin-* zambdas call
      // requireUserWithRole). Grant every staff role the project defines
      // (excluding Patient and Inactive).
      const providerRoleNames = [
        RoleType.Provider,
        RoleType.Administrator,
        RoleType.Manager,
        RoleType.CustomerSupport,
        'CustomerSupport',
        RoleType.Staff,
      ] as string[];
      const providerRoleIds = roles.filter((r) => providerRoleNames.includes(r.name)).map((r) => r.id);
      if (providerRoleIds.length === 0) throw new Error('No provider/staff roles found for shared M2M client');
      const practitioner = await oystehrAdmin.fhir.create<Practitioner>(
        addRunTagToResource(
          {
            resourceType: 'Practitioner',
            name: [{ given: ['Integration'], family: 'TestsProvider' }],
            birthDate: '1990-01-01',
            telecom: [{ system: 'phone', value: '+11231231234', use: 'mobile' }],
          },
          runId
        ) as Practitioner
      );
      const created = await oystehrAdmin.m2m.create({
        name,
        description: M2MClientMockType.provider,
        profile: `Practitioner/${practitioner.id}`,
        roles: providerRoleIds,
      });
      m2mId = created.id;
      profile = created.profile;
    }
  }

  const { secret } = await oystehrAdmin.m2m.rotateSecret({ id: m2mId });
  const clientId = (await oystehrAdmin.m2m.get({ id: m2mId })).clientId;
  const token = await getAuth0Token({
    AUTH0_ENDPOINT,
    AUTH0_CLIENT: clientId,
    AUTH0_SECRET: secret,
    AUTH0_AUDIENCE,
  });

  const [profileResourceType, profileId] = profile.split('/') as ['Practitioner' | 'Patient', string];
  return { m2mId, profile, profileResourceType, profileId, token };
}

const SHARED_PATIENT_USER_PHONE = '+11231231234';

// Own Person: tests create and delete their own Persons for this phone, which would drop a shared link.
async function linkSharedPatientToUser(
  oystehrAdmin: Oystehr,
  patientId: string,
  runId: string
): Promise<{ personId: string; relatedPersonId: string }> {
  const bundle = await oystehrAdmin.fhir.transaction<FhirResource>({
    requests: [
      {
        method: 'POST',
        url: '/RelatedPerson',
        fullUrl: 'urn:uuid:shared-patient-user-related-person',
        resource: addRunTagToResource(
          {
            resourceType: 'RelatedPerson',
            patient: { reference: `Patient/${patientId}` },
            relationship: [
              { coding: [{ system: `${PRIVATE_EXTENSION_BASE_URL}/relationship`, code: 'user-relatedperson' }] },
            ],
            telecom: [
              { system: 'phone', value: SHARED_PATIENT_USER_PHONE },
              { system: 'sms', value: SHARED_PATIENT_USER_PHONE },
            ],
          },
          runId
        ),
      },
      {
        method: 'POST',
        url: '/Person',
        resource: addRunTagToResource(
          {
            resourceType: 'Person',
            telecom: [{ system: 'phone', value: SHARED_PATIENT_USER_PHONE }],
            link: [{ target: { reference: 'urn:uuid:shared-patient-user-related-person' } }],
          },
          runId
        ),
      },
    ],
  });

  const resources = (bundle.entry ?? []).map((entry) => entry.resource);
  const personId = resources.find((r): r is Person => r?.resourceType === 'Person')?.id;
  const relatedPersonId = resources.find((r): r is RelatedPerson => r?.resourceType === 'RelatedPerson')?.id;

  if (!personId || !relatedPersonId) throw new Error('Failed to link the shared patient profile to its user');

  return { personId, relatedPersonId };
}

// for testing
async function provisionRunInvoiceNumberCounter(oystehrAdmin: Oystehr, runId: string): Promise<string> {
  const key = `${INVOICE_NUMBER_COUNTER_KEY}-${runId}`;
  const seed = billingZambdasSpec.fhirResources.INVOICE_NUMBER_COUNTER.resource as Basic;
  const counter = await oystehrAdmin.fhir.create<Basic>(
    addRunTagToResource(
      {
        ...seed,
        code: {
          coding: [
            {
              system: FHIR_COUNTER_CODE_SYSTEM,
              code: key,
            },
          ],
        },
      },
      runId
    ) as Basic
  );
  setInvoiceNumberCounterKey(key);
  return counter.id!;
}

/**
 * Intercepts outbound calls to AdvaPACS (the radiology PACS vendor) and returns
 * a successful empty transaction-response Bundle, so integration tests never hit
 * the real third-party service. The zambda handlers run in THIS (global-setup)
 * process — the in-process express server lives here — so patching the global
 * `fetch` here covers their AdvaPACS calls. All non-AdvaPACS requests (real
 * Oystehr/FHIR traffic) pass straight through to the original fetch.
 *
 * Returns a function that restores the original fetch.
 */
function installAdvaPacsFetchMock(): () => void {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url;
    if (url && url.includes('advapacs')) {
      const method = (init?.method ?? 'GET').toUpperCase();
      console.log(`[advapacs-mock] intercepted ${method} ${url}`);
      // A GET search for a ServiceRequest must resolve to exactly one entry with
      // an id (callers fetch it, then PUT a status update back). Everything else
      // (the create-order transaction POST, the revoke PUT, etc.) just needs a 2xx.
      let body: unknown;
      if (url.includes('/viewer/launch')) {
        // launch-viewer expects the response to carry a viewer `url`.
        body = { url: 'https://advapacs-mock.example/viewer/launch/session' };
      } else if (method === 'GET' && url.includes('/ServiceRequest')) {
        // Callers fetch the AdvaPACS ServiceRequest then PUT a status update; the
        // search must resolve to exactly one entry with an id.
        body = {
          resourceType: 'Bundle',
          type: 'searchset',
          entry: [
            { resource: { resourceType: 'ServiceRequest', id: 'advapacs-mock-service-request', status: 'active' } },
          ],
        };
      } else if (url.includes('/DiagnosticReport')) {
        // save-preliminary-report POSTs a DiagnosticReport and builds our local
        // copy from the response — it must carry a status and id. The id is
        // unique per invocation so concurrent radiology tests never share one
        // AdvaPACS-resource identifier (which the pacs-webhook handler matches
        // on); each test's local DiagnosticReport gets a distinct identifier.
        body = {
          resourceType: 'DiagnosticReport',
          id: `advapacs-mock-diagnostic-report-${randomUUID()}`,
          status: 'preliminary',
          code: { coding: [{ system: 'http://loinc.org', code: '18748-4', display: 'Diagnostic imaging study' }] },
        };
      } else {
        body = { resourceType: 'Bundle', type: 'transaction-response', entry: [] };
      }
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/fhir+json' },
      });
    }
    return realFetch(input, init);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = realFetch;
  };
}

/**
 * Starts a fresh integration-test zambda server on an OS-assigned free port so
 * the suite never depends on (or conflicts with) whatever the developer might
 * have running on port 3000, and provisions the shared auth tokens used by all
 * integration tests. Published to tests via vitest `inject`.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const restoreFetch = installAdvaPacsFetchMock();
  // The local server runs zambdas in this process; keep create-appointment from triggering the
  // prefilling subscription deployed in the shared test project.
  process.env[SKIP_APPOINTMENT_PREPROCESSING_ENV] = 'true';
  const port = await new Promise<number>((resolve, reject) => {
    const listener = app.listen(0, () => {
      const address = listener.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Failed to determine bound port for test server'));
        return;
      }
      server = listener;
      const boundPort = (address as AddressInfo).port;
      console.log(`Test zambda server started on port ${boundPort}`);
      resolve(boundPort);
    });
    listener.on('error', (error) => {
      console.error('Server failed to start:', error);
      reject(error);
    });
  });

  project.provide('EXECUTE_ZAMBDA_URL', localServerZambdaApiUrl(port));
  routeZambdaCallsToLocalServer(port);

  // Provision shared auth once for the whole suite.
  const { AUTH0_ENDPOINT, AUTH0_AUDIENCE, FHIR_API, PROJECT_ID } = SECRETS;
  const adminToken = await getAuth0Token({
    AUTH0_ENDPOINT,
    AUTH0_CLIENT: SECRETS.AUTH0_CLIENT_TESTS,
    AUTH0_SECRET: SECRETS.AUTH0_SECRET_TESTS,
    AUTH0_AUDIENCE,
  });
  const oystehrAdmin = new Oystehr({ accessToken: adminToken, fhirApiUrl: FHIR_API, projectId: PROJECT_ID });

  // One id for the whole run, stamped on every resource the suite creates so the leak gate in
  // teardown can verify they were all cleaned up — isolated from any concurrent run on this backend.
  const runId = randomUUID();

  // The two clients are independent (distinct per-run names, profiles, and roles), so provision
  // them concurrently to keep the suite's serial startup cost down.
  const [provider, patient] = await Promise.all([
    provisionSharedClient(oystehrAdmin, M2MClientMockType.provider, runId),
    provisionSharedClient(oystehrAdmin, M2MClientMockType.patient, runId),
  ]);

  const invoiceNumberCounterId = await provisionRunInvoiceNumberCounter(oystehrAdmin, runId);

  const patientUserLink = await linkSharedPatientToUser(oystehrAdmin, patient.profileId, runId);

  project.provide('ADMIN_TOKEN', adminToken);
  project.provide('INTEGRATION_TEST_RUN_ID', runId);
  project.provide('M2M_PROVIDER_TOKEN', provider.token);
  project.provide('M2M_PROVIDER_PROFILE', provider.profile);
  project.provide('M2M_PATIENT_TOKEN', patient.token);
  project.provide('M2M_PATIENT_PROFILE', patient.profile);

  console.log('Provisioned shared integration-test M2M clients (provider + patient)');

  // Teardown: delete the two shared M2M clients and their profile resources,
  // then stop the server.
  return async () => {
    for (const [resourceType, id] of [
      ['Person', patientUserLink.personId],
      ['RelatedPerson', patientUserLink.relatedPersonId],
    ] as const) {
      try {
        await oystehrAdmin.fhir.delete({ resourceType, id });
      } catch {
        // best-effort; the leak gate sweeps it
      }
    }

    for (const c of [provider, patient]) {
      try {
        await oystehrAdmin.m2m.delete({ id: c.m2mId });
      } catch {
        // best-effort
      }
      try {
        await oystehrAdmin.fhir.delete({ resourceType: c.profileResourceType, id: c.profileId });
      } catch {
        // best-effort
      }
    }
    console.log('Deleted shared integration-test M2M clients');

    try {
      await oystehrAdmin.fhir.delete({
        resourceType: 'Basic',
        id: invoiceNumberCounterId,
      });
    } catch {
      // best-effort; the leak gate reports it
    }

    restoreFetch();

    if (server) {
      await new Promise<void>((resolve) => {
        server!.close(() => {
          console.log('Test zambda server stopped');
          resolve();
        });
      });
    }

    // Suite-wide leak gate: by now every test file's cleanup has run and the shared M2M profiles
    // are deleted, so anything still tagged with this runId escaped cleanup. This throws (failing
    // the run) if so. Runs last so it doesn't skip the teardown above.
    await assertNoLeakedResourcesForRun(oystehrAdmin, runId);
  };
}
