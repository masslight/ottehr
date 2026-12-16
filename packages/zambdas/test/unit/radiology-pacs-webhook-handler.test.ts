import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { DiagnosticReport, Encounter, Patient, Practitioner, ServiceRequest } from 'fhir/r4b';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZambdaInput } from '../../src/shared/types/common';

type ZambdaHandler = (input: ZambdaInput) => Promise<APIGatewayProxyResult>;

const { mockOystehr, mockAdvaPacsFetch } = vi.hoisted(() => ({
  mockOystehr: {
    fhir: {
      search: vi.fn(),
      get: vi.fn(),
      transaction: vi.fn(),
      patch: vi.fn(),
    },
  },
  mockAdvaPacsFetch: vi.fn(),
}));

vi.mock('../../src/shared/helpers', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    createClinicalOystehrClient: vi.fn(() => mockOystehr),
  };
});

vi.mock('../../src/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    checkOrCreateM2MClientToken: vi.fn().mockResolvedValue('mock-token'),
  };
});

vi.mock('../../src/ehr/radiology/shared/advapacs', () => ({
  advaPacsFetch: mockAdvaPacsFetch,
}));

vi.mock('@sentry/node-core/light', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    init: vi.fn(),
    isInitialized: vi.fn(() => true),
    setTag: vi.fn(),
    setTags: vi.fn(),
    captureException: vi.fn(),
    captureMessage: vi.fn(),
  };
});

import {
  ACCESSION_NUMBER_CODE_SYSTEM,
  ADVAPACS_FHIR_RESOURCE_ID_CODE_SYSTEM,
  HL7_IDENTIFIER_TYPE_CODE_SYSTEM,
  HL7_IDENTIFIER_TYPE_CODE_SYSTEM_ACCESSION_NUMBER,
} from 'utils/lib/fhir/radiology';
import { APIErrorCode } from 'utils/lib/types/errors';
import { index as pacsWebhookRaw } from '../../src/ehr/radiology/pacs-webhook/index';

const pacsWebhook = pacsWebhookRaw as unknown as ZambdaHandler;

const ADVAPACS_REPORT_ID = 'advapacs-report-1';
const WEBHOOK_SECRET = 'webhook-secret';

const secrets = {
  AUTH0_ENDPOINT: 'https://auth.example.com',
  AUTH0_CLIENT: 'client',
  AUTH0_SECRET: 'secret',
  AUTH0_AUDIENCE: 'audience',
  FHIR_API: 'https://fhir.example.com',
  PROJECT_API: 'https://project-api.example.com',
  ADVAPACS_CLIENT_ID: 'advapacs-client',
  ADVAPACS_CLIENT_SECRET: 'advapacs-secret',
  ADVAPACS_WEBHOOK_SECRET: WEBHOOK_SECRET,
  ENVIRONMENT: 'local',
};

const callback = (status: DiagnosticReport['status']): ZambdaInput => ({
  headers: { Authorization: `Bearer ${WEBHOOK_SECRET}` },
  body: JSON.stringify({
    resourceType: 'DiagnosticReport',
    id: ADVAPACS_REPORT_ID,
    status,
    code: { text: 'Diagnostic imaging study' },
    presentedForm: [{ contentType: 'text/html', data: 'UHJlbGltaW5hcnk=' }],
  }),
  secrets,
});

const ourReport = (status: DiagnosticReport['status']): DiagnosticReport => ({
  resourceType: 'DiagnosticReport',
  id: 'our-report-1',
  meta: { versionId: 'version-7' },
  status,
  code: { text: 'Diagnostic imaging study' },
  identifier: [{ system: ADVAPACS_FHIR_RESOURCE_ID_CODE_SYSTEM, value: ADVAPACS_REPORT_ID }],
  basedOn: [{ reference: 'ServiceRequest/service-request-1' }],
  subject: { reference: 'Patient/patient-1' },
  presentedForm: [{ contentType: 'text/html', data: 'RmluYWw=' }],
  performer: [{ reference: 'Practitioner/practitioner-1', display: 'Dr. Author' }],
});

const orderResources = [
  {
    resourceType: 'ServiceRequest',
    id: 'service-request-1',
    status: 'completed',
    intent: 'order',
    subject: { reference: 'Patient/patient-1' },
  } as ServiceRequest,
  { resourceType: 'Patient', id: 'patient-1' } as Patient,
  { resourceType: 'Encounter', id: 'encounter-1', status: 'in-progress', class: { code: 'AMB' } } as Encounter,
  { resourceType: 'Practitioner', id: 'practitioner-1' } as Practitioner,
];

describe('radiology-pacs-webhook - DiagnosticReport callback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOystehr.fhir.search.mockReset();
    mockOystehr.fhir.get.mockReset();
    mockOystehr.fhir.transaction.mockReset().mockResolvedValue({});
  });

  const storedReportIs = (report: DiagnosticReport): void => {
    mockOystehr.fhir.search.mockResolvedValue({ unbundle: () => [report, ...orderResources] });
  };

  it('ignores a preliminary callback for a read already finalized here', async () => {
    storedReportIs(ourReport('final'));

    const response = await pacsWebhook(callback('preliminary'));

    expect(response.statusCode).toBe(200);
    expect(mockOystehr.fhir.transaction).not.toHaveBeenCalled();
  });

  it('updates the report only if it is still the version that was read', async () => {
    storedReportIs(ourReport('preliminary'));

    const response = await pacsWebhook(callback('preliminary'));

    expect(response.statusCode).toBe(200);
    const [patch] = mockOystehr.fhir.transaction.mock.calls[0][0].requests;
    expect(patch).toMatchObject({
      method: 'PATCH',
      url: '/DiagnosticReport/our-report-1',
      ifMatch: 'W/"version-7"',
      resource: { resourceType: 'Binary', contentType: 'application/json-patch+json' },
    });
    expect(JSON.parse(atob(patch.resource.data))).toContainEqual({
      op: 'replace',
      path: '/status',
      value: 'preliminary',
    });
  });

  const fhirError = (code: number, text: string): Error =>
    new Oystehr.OystehrFHIRError({
      code,
      error: { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'failed', details: { text } }] },
    });
  const withVersion = (report: DiagnosticReport, versionId: string): DiagnosticReport => ({
    ...report,
    meta: { versionId },
  });

  it('re-reads the report and drops a preliminary callback that lost the race to "Mark as final"', async () => {
    const finalizedHere = withVersion(ourReport('final'), 'version-8');
    mockOystehr.fhir.search
      .mockResolvedValueOnce({ unbundle: () => [ourReport('preliminary'), ...orderResources] })
      .mockResolvedValueOnce({ unbundle: () => [finalizedHere, ...orderResources] });
    mockOystehr.fhir.transaction.mockRejectedValueOnce(fhirError(412, 'Pre condition Failed!'));
    mockOystehr.fhir.get.mockResolvedValue(finalizedHere);

    const response = await pacsWebhook(callback('preliminary'));

    expect(response.statusCode).toBe(200);
    expect(mockOystehr.fhir.transaction).toHaveBeenCalledTimes(1);
  });

  it('re-applies a duplicate final callback without a second review task once the first one finalized the report', async () => {
    const { performer: _removedByFirstCallback, ...finalizedByFirstCallback } = withVersion(
      ourReport('final'),
      'version-8'
    );
    mockOystehr.fhir.search
      .mockResolvedValueOnce({ unbundle: () => [ourReport('preliminary'), ...orderResources] })
      .mockResolvedValueOnce({ unbundle: () => [finalizedByFirstCallback, ...orderResources] });
    mockOystehr.fhir.transaction.mockRejectedValueOnce(
      fhirError(422, 'Cannot perform the operation at a path that does not exist')
    );
    mockOystehr.fhir.get.mockResolvedValue(finalizedByFirstCallback);

    const response = await pacsWebhook(callback('final'));

    expect(response.statusCode).toBe(200);
    expect(mockOystehr.fhir.transaction).toHaveBeenCalledTimes(2);
    const retriedRequests = mockOystehr.fhir.transaction.mock.calls[1][0].requests;
    expect(retriedRequests).toHaveLength(1);
    expect(retriedRequests[0]).toMatchObject({ url: '/DiagnosticReport/our-report-1', ifMatch: 'W/"version-8"' });
    expect(JSON.parse(atob(retriedRequests[0].resource.data))).not.toContainEqual({ op: 'remove', path: '/performer' });
  });

  it('gives up after three attempts when the report keeps changing status', async () => {
    storedReportIs(ourReport('preliminary'));
    mockOystehr.fhir.transaction.mockRejectedValue(fhirError(412, 'Pre condition Failed!'));
    mockOystehr.fhir.get.mockResolvedValue(withVersion(ourReport('final'), 'version-8'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const response = await pacsWebhook(callback('final'));

    expect(response.statusCode).not.toBe(200);
    expect(mockOystehr.fhir.transaction).toHaveBeenCalledTimes(3);
    expect(consoleError).toHaveBeenCalledWith(expect.stringMatching(/Top level catch[\s\S]*"code":412/));
    consoleError.mockRestore();
  });

  it('keeps the lock on a report whose text was edited in the EHR after it was read', async () => {
    storedReportIs(ourReport('preliminary'));
    mockOystehr.fhir.transaction.mockRejectedValueOnce(fhirError(412, 'Pre condition Failed!'));
    mockOystehr.fhir.get.mockResolvedValue(withVersion(ourReport('preliminary'), 'version-8'));

    const response = await pacsWebhook(callback('preliminary'));

    expect(response.statusCode).not.toBe(200);
    expect(mockOystehr.fhir.get).toHaveBeenCalledTimes(1);
    expect(mockOystehr.fhir.transaction).toHaveBeenCalledTimes(1);
  });

  it('fails without retrying when the report cannot be re-read', async () => {
    storedReportIs(ourReport('preliminary'));
    mockOystehr.fhir.transaction.mockRejectedValueOnce(fhirError(412, 'Pre condition Failed!'));
    mockOystehr.fhir.get.mockRejectedValue(fhirError(429, 'Too Many Requests'));

    const response = await pacsWebhook(callback('preliminary'));

    expect(response.statusCode).not.toBe(200);
    expect(mockOystehr.fhir.get).toHaveBeenCalledWith({ resourceType: 'DiagnosticReport', id: 'our-report-1' });
    expect(mockOystehr.fhir.transaction).toHaveBeenCalledTimes(1);
  });

  it('rethrows a failure that is not a version conflict without re-reading the report', async () => {
    storedReportIs(ourReport('preliminary'));
    mockOystehr.fhir.transaction.mockRejectedValueOnce(fhirError(400, 'Invalid resource'));

    const response = await pacsWebhook(callback('preliminary'));

    expect(response.statusCode).not.toBe(200);
    expect(mockOystehr.fhir.get).not.toHaveBeenCalled();
    expect(mockOystehr.fhir.transaction).toHaveBeenCalledTimes(1);
  });
});

describe('radiology-pacs-webhook - ImagingStudy callback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const imagingStudyInput = (accessionNumber: string): ZambdaInput => ({
    headers: { Authorization: `Bearer ${WEBHOOK_SECRET}` },
    body: JSON.stringify({
      resourceType: 'ImagingStudy',
      id: 'imaging-study-1',
      status: 'available',
      identifier: [
        {
          type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'ACSN' }] },
          system: ACCESSION_NUMBER_CODE_SYSTEM,
          value: accessionNumber,
        },
      ],
    }),
    secrets,
  });

  it('returns 400 when AdvaPACS has no ServiceRequest for the accession number', async () => {
    mockAdvaPacsFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ resourceType: 'Bundle', total: 0 }),
    });

    const response = await pacsWebhook(imagingStudyInput('999999'));

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body);
    expect(body.code).toBe(APIErrorCode.RADIOLOGY_GENERAL);
    expect(body.message).toContain('No service request found in AdvaPACS');
  });
});

describe('radiology-pacs-webhook - ServiceRequest callback', () => {
  const ACCESSION_NUMBER = '2026120208350901';

  const serviceRequestCallback = (status: ServiceRequest['status']): ZambdaInput => ({
    headers: { Authorization: `Bearer ${WEBHOOK_SECRET}` },
    body: JSON.stringify({
      resourceType: 'ServiceRequest',
      id: 'advapacs-service-request-1',
      status,
      intent: 'order',
      subject: { reference: 'Patient/advapacs-patient-1' },
      identifier: [
        {
          type: {
            coding: [
              { system: HL7_IDENTIFIER_TYPE_CODE_SYSTEM, code: HL7_IDENTIFIER_TYPE_CODE_SYSTEM_ACCESSION_NUMBER },
            ],
          },
          system: ACCESSION_NUMBER_CODE_SYSTEM,
          value: ACCESSION_NUMBER,
        },
      ],
    }),
    secrets,
  });

  const storedServiceRequestIs = (status: ServiceRequest['status']): void => {
    mockOystehr.fhir.search.mockResolvedValue({
      unbundle: () => [
        {
          resourceType: 'ServiceRequest',
          id: 'service-request-1',
          status,
          intent: 'order',
          subject: { reference: 'Patient/patient-1' },
          extension: [],
        } as ServiceRequest,
      ],
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockOystehr.fhir.patch.mockResolvedValue({});
  });

  it('does not bring back an order deleted here when AdvaPACS reports it completed', async () => {
    storedServiceRequestIs('revoked');

    const response = await pacsWebhook(serviceRequestCallback('completed'));

    expect(response.statusCode).toBe(200);
    expect(mockOystehr.fhir.patch).not.toHaveBeenCalled();
  });

  it('syncs the status of an order that is not deleted', async () => {
    storedServiceRequestIs('active');

    const response = await pacsWebhook(serviceRequestCallback('completed'));

    expect(response.statusCode).toBe(200);
    expect(mockOystehr.fhir.patch).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceType: 'ServiceRequest',
        id: 'service-request-1',
        operations: expect.arrayContaining([{ op: 'replace', path: '/status', value: 'completed' }]),
      })
    );
  });
});
