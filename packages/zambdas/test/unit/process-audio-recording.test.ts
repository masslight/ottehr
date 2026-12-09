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

  it.each([
    ['a 412', { code: 412, message: 'Precondition Failed' }],
    [
      'a transaction precondition failure',
      { code: 4120, message: 'Pre condition Failed! - PUT DocumentReference/doc-ref-1' },
    ],
    [
      'a differently worded precondition failure',
      { code: 4120, message: 'Precondition Failed! - PUT DocumentReference/doc-ref-1' },
    ],
  ])('returns 200 when another run saved the results first (%s)', async (_case, error) => {
    fhirGet
      .mockResolvedValueOnce(recording('1'))
      .mockResolvedValueOnce(recording('2', VISIT_CONSULT_NOTE_DOC_REF_CODING_CODE));
    vi.mocked(transcribeAndCreateResourcesFromZ3Audio).mockRejectedValue(error);

    const response = await run(recording('1'));

    expect(response).toMatchObject({ statusCode: 200, body: JSON.stringify('Already processed; skipped') });
  });

  it('reports the version conflict, not the re-read, when the re-read fails', async () => {
    const conflict = { code: 412, message: 'Precondition Failed' };
    fhirGet.mockResolvedValueOnce(recording('1')).mockRejectedValueOnce(new Error('FHIR read timed out'));
    vi.mocked(transcribeAndCreateResourcesFromZ3Audio).mockRejectedValue(conflict);

    const response = await run(recording('1'));

    expect(response.statusCode).not.toBe(200);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Error in handler'), conflict);
  });

  it('still fails on a version conflict when the recording is still pending', async () => {
    fhirGet.mockResolvedValueOnce(recording('1')).mockResolvedValueOnce(recording('2'));
    vi.mocked(transcribeAndCreateResourcesFromZ3Audio).mockRejectedValue({ code: 412, message: 'Precondition Failed' });

    const response = await run(recording('1'));

    expect(response.statusCode).not.toBe(200);
    expect(response.body).not.toContain('Already processed');
  });

  it.each([
    ['another status code', { code: 400, message: 'Bad Request' }],
    ['a message that only mentions 412', new Error('Vertex AI request failed: 412 upstream')],
    ['a Z3 download refused with 412', new Error('Failed to download audio from Z3: 412 Precondition Failed')],
  ])('still fails on %s', async (_case, error) => {
    fhirGet.mockResolvedValue(recording('1'));
    vi.mocked(transcribeAndCreateResourcesFromZ3Audio).mockRejectedValue(error);

    const response = await run(recording('1'));

    expect(response.statusCode).not.toBe(200);
    expect(response.body).not.toContain('Already processed');
  });
});
