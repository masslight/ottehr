import { APIGatewayProxyResult } from 'aws-lambda';
import { DocumentReference } from 'fhir/r4b';
import { AMBIENT_SCRIBE_RECORDING_PENDING_CODING } from 'utils/lib/fhir/constants';
import { VISIT_CONSULT_NOTE_DOC_REF_CODING_CODE } from 'utils/lib/types/api/appointment.types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { transcribeAndCreateResourcesFromZ3Audio } from '../../src/shared/ai';
import { index } from '../../src/subscriptions/document-reference/process-audio-recording';

vi.mock('@sentry/node-core/light', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  init: vi.fn(),
  isInitialized: vi.fn(() => true),
  setTag: vi.fn(),
  setTags: vi.fn(),
  setContext: vi.fn(),
  flush: vi.fn(async () => true),
  withIsolationScope: (cb: () => unknown) => cb(),
  continueTrace: (_traceHeaders: unknown, cb: () => unknown) => cb(),
  startSpan: (_options: unknown, cb: () => unknown) => cb(),
}));
vi.mock('../../src/shared/ai', () => ({ transcribeAndCreateResourcesFromZ3Audio: vi.fn() }));
vi.mock('../../src/shared/getAuth0Token', () => ({ getAuth0Token: vi.fn(async () => 'm2m-token') }));

const fhirGet = vi.fn();
vi.mock('utils/lib/helpers/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('utils/lib/helpers/helpers')>()),
  createOystehrClient: vi.fn(() => ({ fhir: { get: fhirGet } })),
}));

const secrets = {
  ENVIRONMENT: 'local',
  FHIR_API: 'https://fhir.example.com',
  PROJECT_API: 'https://project.example.com',
} as any;

const recording = (versionId: string, coding = AMBIENT_SCRIBE_RECORDING_PENDING_CODING): DocumentReference => ({
  resourceType: 'DocumentReference',
  id: 'doc-ref-1',
  meta: { versionId },
  status: 'current',
  type: { coding: [coding] },
  content: [{ attachment: { url: 'https://project-api.zapehr.com/v1/z3/recordings/audio.webm' } }],
  context: { encounter: [{ reference: 'Encounter/enc-1' }] },
});

const run = (payload: DocumentReference): Promise<APIGatewayProxyResult> =>
  (index as unknown as (input: unknown) => Promise<APIGatewayProxyResult>)({
    headers: null,
    body: JSON.stringify(payload),
    secrets,
  });

describe('process-audio-recording', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('transcribes the stored recording, so the write is locked to its current version', async () => {
    fhirGet.mockResolvedValue(recording('2'));
    vi.mocked(transcribeAndCreateResourcesFromZ3Audio).mockResolvedValue('DocumentReference/doc-ref-1');

    const response = await run(recording('1'));

    expect(response.statusCode).toBe(200);
    expect(fhirGet).toHaveBeenCalledWith({ resourceType: 'DocumentReference', id: 'doc-ref-1' });
    const [, , args] = vi.mocked(transcribeAndCreateResourcesFromZ3Audio).mock.calls[0];
    expect(args.existingDocumentReference?.meta?.versionId).toBe('2');
  });

  it('skips a recording another run already processed, without transcribing it', async () => {
    fhirGet.mockResolvedValue(recording('2', VISIT_CONSULT_NOTE_DOC_REF_CODING_CODE));

    const response = await run(recording('1'));

    expect(response).toMatchObject({ statusCode: 200, body: JSON.stringify('Already processed; skipped') });
    expect(transcribeAndCreateResourcesFromZ3Audio).not.toHaveBeenCalled();
  });

  it('returns 200 when another run saved the results first', async () => {
    fhirGet.mockResolvedValue(recording('1'));
    vi.mocked(transcribeAndCreateResourcesFromZ3Audio).mockRejectedValue({ code: 412, message: 'Precondition Failed' });

    const response = await run(recording('1'));

    expect(response).toMatchObject({ statusCode: 200, body: JSON.stringify('Already processed; skipped') });
  });

  it.each([
    ['another status code', { code: 400, message: 'Bad Request' }],
    ['a message that only mentions 412', new Error('Vertex AI request failed: 412 upstream')],
  ])('still fails on %s', async (_case, error) => {
    fhirGet.mockResolvedValue(recording('1'));
    vi.mocked(transcribeAndCreateResourcesFromZ3Audio).mockRejectedValue(error);

    const response = await run(recording('1'));

    expect(response.statusCode).not.toBe(200);
    expect(response.body).not.toContain('Already processed');
  });
});
