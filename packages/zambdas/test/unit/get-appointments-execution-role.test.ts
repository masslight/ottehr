import { Appointment, Encounter, FhirResource, Location, Patient, RelatedPerson } from 'fhir/r4b';
import { PRIVATE_EXTENSION_BASE_URL, TIMEZONE_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { GetAppointmentsZambdaOutput } from 'utils/lib/types/api/get-appointments.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import zambdaRolesSpec from '../../../../config/oystehr-core/zambda-roles.json';
import zambdasSpec from '../../../../config/oystehr-core/zambdas.json';
import { createMockSecrets, createMockZambdaInput } from './validate-request-parameters/helpers';

/**
 * get-appointments runs under an execution role (ZAMBDA_GET_APPOINTMENTS) instead of the shared M2M client, so a
 * FHIR read the role does not allow is a 403 in a deployed environment, while the local server and the integration
 * tests, which have no Zambda service to hand out the role's token, keep passing on the shared client.
 *
 * This runs the handler against a client that records every FHIR request and checks each one against the role, in
 * both directions: nothing the handler reads is missing from the role, and the role allows nothing it does not read.
 */

type FhirAction = 'FHIR:Read' | 'FHIR:Search';

// What each `_include` the handler asks for can bring back in an Ottehr project. An include that is not listed
// fails the test: list it, and give the role its target types.
const INCLUDE_TARGETS: Record<string, string[]> = {
  'Appointment:patient': ['Patient'],
  'Appointment:location': ['Location'],
  'Appointment:actor': ['Patient', 'Location', 'Practitioner', 'HealthcareService'],
  'Communication:sender': ['RelatedPerson'],
  'ServiceRequest:instantiates-canonical': ['ActivityDefinition'],
  'ServiceRequest:requester': ['Practitioner'],
  'MedicationAdministration:subject': ['Patient'],
  'MedicationAdministration:performer': ['Practitioner'],
  'DeviceRequest:requester': ['Practitioner'],
  'Observation:performer': ['Practitioner'],
};

const { fhirRequests, mockOystehr, getAuth0Token, boardResources } = vi.hoisted(() => {
  // A search is recorded as its parameters, a batch entry as its URL (`Type?name=value&...`).
  const fhirRequests: (
    | { action: string; resourceType: string; params: { name: string; value: string }[] }
    | { action: string; url: string }
  )[] = [];
  const boardResources: { current: unknown[] } = { current: [] };
  const searchResult = (resources: unknown[]): unknown => ({
    entry: resources.map((resource) => ({ resource })),
    unbundle: () => resources,
  });
  const search = async (request: {
    resourceType: string;
    params?: { name: string; value: unknown }[];
  }): Promise<unknown> => {
    fhirRequests.push({
      action: 'FHIR:Search',
      resourceType: request.resourceType,
      params: (request.params ?? []).map(({ name, value }) => ({ name, value: String(value) })),
    });
    return searchResult(request.resourceType === 'Appointment' ? boardResources.current : []);
  };
  const mockOystehr = {
    fhir: {
      search,
      searchAndGetAllPages: search,
      get: async ({ resourceType, id }: { resourceType: string; id: string }) => {
        fhirRequests.push({ action: 'FHIR:Read', resourceType, params: [] });
        return {
          resourceType,
          id,
          extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/timezone', valueString: 'America/New_York' }],
        };
      },
      // Every entry answers with an empty searchset: the board's order icons and vitals stay empty.
      batch: async ({ requests }: { requests: { method: string; url: string }[] }) => {
        requests.forEach(({ url }) => fhirRequests.push({ action: 'FHIR:Search', url }));
        return {
          entry: requests.map(() => ({
            response: { status: '200' },
            resource: { resourceType: 'Bundle', type: 'searchset', entry: [] },
          })),
        };
      },
      formatHumanName: () => 'Jordan Rivera',
    },
  };
  return { fhirRequests, mockOystehr, getAuth0Token: vi.fn(), boardResources };
});

vi.mock('../../src/shared/helpers', async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  createClinicalOystehrClient: vi.fn(() => mockOystehr),
}));

vi.mock('../../src/shared/getAuth0Token', () => ({ getAuth0Token }));

import { index as getAppointments } from '../../src/ehr/get-appointments';
import { buildTrackingBoardSearches } from '../../src/ehr/get-appointments/tracking-board';
import { createClinicalOystehrClient } from '../../src/shared/helpers';

const LOCATION_ID = '11111111-1111-4111-8111-111111111111';
const PROVIDER_ID = '22222222-2222-4222-8222-222222222222';

const appointment: Appointment = {
  resourceType: 'Appointment',
  id: 'appt-1',
  status: 'arrived',
  start: '2026-12-04T15:00:00.000Z',
  participant: [
    { actor: { reference: 'Patient/pat-1' }, status: 'accepted' },
    { actor: { reference: `Location/${LOCATION_ID}` }, status: 'accepted' },
  ],
};
const patient: Patient = { resourceType: 'Patient', id: 'pat-1', name: [{ given: ['Ada'], family: 'Lovelace' }] };
const location: Location = {
  resourceType: 'Location',
  id: LOCATION_ID,
  extension: [{ url: TIMEZONE_EXTENSION_URL, valueString: 'America/New_York' }],
};
// An attending practitioner and a parent encounter outside the search results, so their follow-up searches run.
const encounter: Encounter = {
  resourceType: 'Encounter',
  id: 'enc-1',
  status: 'arrived',
  class: { code: 'AMB' },
  appointment: [{ reference: 'Appointment/appt-1' }],
  participant: [{ individual: { reference: `Practitioner/${PROVIDER_ID}` } }],
  partOf: { reference: 'Encounter/parent-enc' },
  location: [{ location: { reference: `Location/${LOCATION_ID}` } }],
};
// A chat recipient with a number, so the SMS Communication search runs.
const relatedPerson: RelatedPerson = {
  resourceType: 'RelatedPerson',
  id: 'rp-1',
  patient: { reference: 'Patient/pat-1' },
  relationship: [{ coding: [{ system: `${PRIVATE_EXTENSION_BASE_URL}/relationship`, code: 'user-relatedperson' }] }],
  telecom: [{ system: 'sms', value: '+15555550100' }],
};

const BOARD: FhirResource[] = [appointment, patient, location, encounter, relatedPerson];

const parseSearchUrl = (url: string): { resourceType: string; params: { name: string; value: string }[] } => {
  const [resourceType, query = ''] = url.split('?');
  const params = query.split('&').map((pair) => {
    const separator = pair.indexOf('=');
    return { name: pair.slice(0, separator), value: pair.slice(separator + 1) };
  });
  return { resourceType, params };
};

/**
 * Every resource type the recorded requests, and any `alsoSearched` URLs, can return, with the action the role
 * needs for it.
 */
const permissionsNeeded = (alsoSearched: string[] = []): Map<string, Set<FhirAction>> => {
  const needed = new Map<string, Set<FhirAction>>();
  const need = (resourceType: string, action: FhirAction): void => {
    needed.set(resourceType, (needed.get(resourceType) ?? new Set<FhirAction>()).add(action));
  };
  [...fhirRequests, ...alsoSearched.map((url) => ({ action: 'FHIR:Search', url }))].forEach((request) => {
    const { resourceType, params } = 'url' in request ? parseSearchUrl(request.url) : request;
    need(resourceType, request.action as FhirAction);
    params.forEach(({ name, value }) => {
      const directive = name.split(':')[0];
      if (directive === '_revinclude') {
        need(value.split(':')[0], 'FHIR:Search');
      }
      if (directive === '_include') {
        const targets = INCLUDE_TARGETS[value];
        if (!targets) throw new Error(`${resourceType} search has an _include this test does not know: ${value}`);
        targets.forEach((target) => need(target, 'FHIR:Search'));
      }
    });
  });
  return needed;
};

const roleKey = /^#\{ref\/roles\/([^/]+)\/id\}$/.exec(zambdasSpec.zambdas['GET-APPOINTMENTS'].executionRoleId)?.[1];
const role = (zambdaRolesSpec.roles as Record<string, (typeof zambdaRolesSpec.roles)['ZAMBDA_GET_APPOINTMENTS']>)[
  roleKey ?? ''
];

const roleAllows = (resourceType: string, action: FhirAction): boolean =>
  role.accessPolicy.some(
    (rule) => rule.effect === 'Allow' && rule.resource.includes(`FHIR:${resourceType}`) && rule.action.includes(action)
  );

describe('get-appointments execution role', () => {
  beforeEach(() => {
    fhirRequests.length = 0;
    boardResources.current = BOARD;
    vi.mocked(createClinicalOystehrClient).mockClear();
    getAuth0Token.mockReset();
  });

  const loadBoard = async (accessToken?: string): Promise<GetAppointmentsZambdaOutput> => {
    const result = await getAppointments(
      createMockZambdaInput(
        {
          searchDateFrom: '2026-12-04',
          searchDateTo: '2026-12-04',
          timezone: 'America/New_York',
          locationIds: [LOCATION_ID],
          providerIds: [PROVIDER_ID],
          visitType: [],
        },
        { secrets: createMockSecrets({ ENVIRONMENT: 'local' }), accessToken }
      ),
      {} as never,
      () => undefined
    );
    expect(result?.statusCode).toBe(200);
    return JSON.parse(result!.body);
  };

  it('is the role the zambda spec attaches', () => {
    expect(roleKey).toBe('ZAMBDA_GET_APPOINTMENTS');
    expect(role).toBeDefined();
  });

  it('reads FHIR with the token the Zambda service hands it, without minting one', async () => {
    const board = await loadBoard('execution-role-token');

    expect(board.inOffice.map((row) => row.id)).toEqual(['appt-1']);
    expect(vi.mocked(createClinicalOystehrClient).mock.calls[0][0]).toBe('execution-role-token');
    expect(getAuth0Token).not.toHaveBeenCalled();
  });

  it('falls back to the shared M2M client when no token is handed to it', async () => {
    getAuth0Token.mockResolvedValue('shared-m2m-token');

    await loadBoard();

    expect(vi.mocked(createClinicalOystehrClient).mock.calls[0][0]).toBe('shared-m2m-token');
  });

  it('allows every FHIR read the handler makes', async () => {
    await loadBoard('execution-role-token');

    const missing = [...permissionsNeeded()].flatMap(([resourceType, actions]) =>
      [...actions].filter((action) => !roleAllows(resourceType, action)).map((action) => `${action} ${resourceType}`)
    );
    expect(missing).toEqual([]);
  });

  it('allows nothing the handler does not read', async () => {
    await loadBoard('execution-role-token');

    // DME orders are on the board only where the dmeOrdersEnabled feature flag is, and the role covers both.
    const withDmeOrders = buildTrackingBoardSearches(['enc-1'], true).map((search) => search.url);
    const read = [...permissionsNeeded(withDmeOrders).keys()].map((resourceType) => `FHIR:${resourceType}`).sort();
    const allowed = [...new Set(role.accessPolicy.flatMap((rule) => rule.resource))].sort();
    expect(allowed).toEqual(read);
    expect(role.accessPolicy.flatMap((rule) => rule.action).sort()).toEqual(['FHIR:Read', 'FHIR:Search']);
  });
});
