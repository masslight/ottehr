import { APIGatewayProxyResult } from 'aws-lambda';
import { FhirResource } from 'fhir/r4b';
import { FHIR_IDENTIFIER_CODE_NPI, FHIR_IDENTIFIER_NPI, FHIR_IDENTIFIER_SYSTEM } from 'utils/lib/fhir/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../../src/shared/types/common';

type ZambdaHandler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;

const { mockOystehr } = vi.hoisted(() => ({
  mockOystehr: {
    fhir: {
      search: vi.fn(),
      create: vi.fn(),
      transaction: vi.fn(),
      batch: vi.fn(),
      patch: vi.fn(),
    },
  },
}));

vi.mock('../../../src/shared/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('m2m-token'),
}));

vi.mock('../../../src/billing/shared', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createBillingClient: vi.fn(() => mockOystehr),
}));

vi.mock('../../../src/billing/provenance', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveClaimActor: vi.fn().mockResolvedValue({ who: { reference: 'Practitioner/test-user' } }),
}));

import { index as rawIndex } from '../../../src/billing/create-billing-claim/index';

const index = rawIndex as unknown as ZambdaHandler;

const PATIENT_ID = '5f2b8c9e-1a3d-4e6f-8a7b-9c0d1e2f3a4b';
const ORDERING_PROVIDER_ID = '7a1c2d3e-4b5f-4a6b-9c8d-0e1f2a3b4c5d';

const npi = {
  system: FHIR_IDENTIFIER_NPI,
  value: '1234567893',
};

const stored: FhirResource[] = [
  {
    resourceType: 'Patient',
    id: PATIENT_ID,
  },
  {
    resourceType: 'Practitioner',
    id: ORDERING_PROVIDER_ID,
    identifier: [npi],
  },
];

describe('create-billing-claim handler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOystehr.fhir.search.mockResolvedValue({ unbundle: () => [] });
    mockOystehr.fhir.batch.mockResolvedValue({
      resourceType: 'Bundle',
      type: 'batch-response',
      entry: [
        {
          response: {
            status: '200',
            outcome: {
              resourceType: 'OperationOutcome',
              id: 'ok',
              issue: [],
            },
          },
          resource: {
            resourceType: 'Bundle',
            type: 'searchset',
            entry: stored.map((resource) => ({ resource })),
          },
        },
      ],
    });
    mockOystehr.fhir.transaction.mockImplementation(async ({ requests }) => ({
      entry: requests.map(({ resource }: { resource: FhirResource }) => ({
        resource: {
          ...resource,
          id: `created-${resource.resourceType}`,
        },
      })),
    }));
  });

  it('adds the NPI the 837 export reads to a selected ordering provider that lacks it', async () => {
    const result = await index({
      headers: { Authorization: 'Bearer user-token' },
      body: JSON.stringify({
        patientId: PATIENT_ID,
        serviceLines: [
          {
            cptCode: '99213',
            units: 1,
            charges: 150,
            serviceDate: '2026-01-01',
            placeOfService: '11',
            orderingProvider: {
              firstName: 'Gregory',
              lastName: 'House',
              providerId: ORDERING_PROVIDER_ID,
            },
          },
        ],
      }),
      secrets: { ENVIRONMENT: 'local' },
    });

    expect(result.statusCode).toBe(200);
    expect(mockOystehr.fhir.patch).toHaveBeenCalledTimes(1);
    const [{ id, operations }] = mockOystehr.fhir.patch.mock.calls[0];
    expect(id).toBe(ORDERING_PROVIDER_ID);
    expect(operations[0].value).toEqual({
      type: {
        coding: [
          {
            system: FHIR_IDENTIFIER_SYSTEM,
            code: FHIR_IDENTIFIER_CODE_NPI,
          },
        ],
      },
      value: '1234567893',
    });
  });
});
