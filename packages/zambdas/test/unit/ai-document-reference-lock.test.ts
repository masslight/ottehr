import { DocumentReference } from 'fhir/r4b';
import { AMBIENT_SCRIBE_RECORDING_PENDING_CODING } from 'utils/lib/fhir/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createResourcesFromAiInterview, transcribeAndCreateResourcesFromZ3Audio } from '../../src/shared/ai';

vi.mock('../../src/shared/z3Utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/shared/z3Utils')>()),
  createPresignedUrl: vi.fn(async () => 'https://z3.example.com/presigned-download'),
}));
vi.mock('../../src/ehr/easy-chart-shared/narrative', () => ({ generateNarrative: vi.fn(async () => ({ lines: [] })) }));

const Z3_URL = 'https://project-api.zapehr.com/v1/z3/recordings/enc-1/audio.webm';
const secrets = {
  ENVIRONMENT: 'local',
  GOOGLE_CLOUD_PROJECT_ID: 'gcp-project',
  GOOGLE_CLOUD_API_KEY: 'gcp-key',
  PROJECT_ID: 'test-project-id',
} as any;

const vertexText = (text: string): Response =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });

const documentReference = (): DocumentReference => ({
  resourceType: 'DocumentReference',
  id: 'doc-ref-1',
  meta: { versionId: '7' },
  status: 'current',
  type: { coding: [AMBIENT_SCRIBE_RECORDING_PENDING_CODING] },
  content: [{ attachment: { url: Z3_URL, title: 'Audio recording (00:15)' } }],
  context: { encounter: [{ reference: 'Encounter/enc-1' }] },
});

const makeOystehr = (): any => ({
  fhir: {
    search: vi.fn(async () => ({
      unbundle: () => [{ resourceType: 'Encounter', id: 'enc-1', subject: { reference: 'Patient/patient-1' } }],
    })),
    transaction: vi.fn(async () => ({ entry: [] })),
  },
});

const documentReferencePut = (oystehr: any): Record<string, unknown> =>
  oystehr.fhir.transaction.mock.calls[0][0].requests.find((request: { method: string }) => request.method === 'PUT');

describe('writing AI results onto an existing DocumentReference', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (!url.includes('aiplatform.googleapis.com')) {
          return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'Content-Type': 'audio/webm' } });
        }
        return String(init?.body).includes('inlineData')
          ? vertexText('0:01 Provider: What happened?\n0:03 Patient: I twisted my ankle.')
          : vertexText(JSON.stringify({ historyOfPresentIllness: 'Twisted ankle.' }));
      })
    );
  });

  it('locks a recording to the version the run read', async () => {
    const oystehr = makeOystehr();

    await transcribeAndCreateResourcesFromZ3Audio(
      oystehr,
      'm2m-token',
      {
        encounterID: 'enc-1',
        z3URL: Z3_URL,
        providerUserProfile: 'Practitioner/practitioner-1',
        existingDocumentReference: documentReference(),
      },
      secrets
    );

    expect(documentReferencePut(oystehr)).toMatchObject({ url: '/DocumentReference/doc-ref-1', ifMatch: 'W/"7"' });
  });

  it('does not lock an edited Easy Chart transcript', async () => {
    const oystehr = makeOystehr();

    await createResourcesFromAiInterview(
      oystehr,
      'enc-1',
      'Provider: What happened?\nPatient: I twisted my ankle.',
      null,
      undefined,
      null,
      'Practitioner/practitioner-1',
      documentReference(),
      secrets,
      'easy-chart-save-transcript'
    );

    expect(documentReferencePut(oystehr)).toMatchObject({ url: '/DocumentReference/doc-ref-1' });
    expect(documentReferencePut(oystehr)).not.toHaveProperty('ifMatch');
  });
});
