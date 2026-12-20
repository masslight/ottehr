import { captureException } from '@sentry/node-core/light';
import { APIGatewayProxyResult } from 'aws-lambda';
import { DocumentReference } from 'fhir/r4b';
import { createOystehrClient } from 'utils/lib/helpers/helpers';
import { getPresignedURL } from 'utils/lib/helpers/presigned-file-url/helpers';
import { INSURANCE_CARD_EXTRACTION_EXTENSION_URL, InsuranceCardExtraction } from 'utils/lib/types/data/documents';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invokeChatbotVertexAI } from '../../../shared/ai';
import { getAuth0Token } from '../../../shared/getAuth0Token';
import { ZambdaInput } from '../../../shared/types/common';
import { EXTRACTION_PROMPT, parseModelResponse } from '../helpers';
import { index } from '../index';
import { validateRequestParameters } from '../validateRequestParameters';
import { makePlainJpeg } from './image-fixtures';

vi.mock('../../../shared/ai', () => ({
  invokeChatbotVertexAI: vi.fn(),
}));

vi.mock('../../../shared/getAuth0Token', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/getAuth0Token')>();
  return {
    ...actual,
    getAuth0Token: vi.fn(),
  };
});

vi.mock('utils/lib/helpers/helpers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('utils/lib/helpers/helpers')>();
  return {
    ...actual,
    createOystehrClient: vi.fn(),
  };
});

vi.mock('utils/lib/helpers/presigned-file-url/helpers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('utils/lib/helpers/presigned-file-url/helpers')>();
  return {
    ...actual,
    getPresignedURL: vi.fn(),
  };
});

const Z3_URL = 'https://project-api.zapehr.com/v1/z3/test-project-insurance-cards/patient-1/insurance-card-front.jpg';
const PRESIGNED_URL = 'https://signed.example.com/insurance-card-front.jpg';
const IMAGE_BYTES = await makePlainJpeg(40, 24);

const SECRETS = {
  FHIR_API: 'https://fhir-api.example.com',
  PROJECT_API: 'https://project-api.zapehr.com/v1',
  PROJECT_ID: 'test-project',
  ENVIRONMENT: 'local',
};

const HAPPY_MODEL_RESPONSE = {
  isInsuranceCard: true,
  payer: 'Aetna',
  memberFirstName: 'JOHN',
  memberMiddleName: 'Q',
  memberLastName: 'SAMPLE',
  memberId: 'W123456789',
  groupNumber: 'GRP-0001',
  payerId: '60054',
  rxBin: '610502',
  rxPcn: 'ADV',
  rxGroup: 'RX1234',
  insuranceType: 'PPO',
  effectiveDate: '2024-01-01',
  readable: true,
};

function makeDocRef(overrides: Partial<DocumentReference> = {}): DocumentReference {
  return {
    resourceType: 'DocumentReference',
    id: 'docref-1',
    status: 'current',
    type: { coding: [{ system: 'http://loinc.org', code: '64290-0' }] },
    content: [{ attachment: { url: Z3_URL, title: 'insurance-card-front', contentType: 'image/jpeg' } }],
    ...overrides,
  } as DocumentReference;
}

function makeInput(docRef: DocumentReference): ZambdaInput {
  return {
    body: JSON.stringify({ documentReferenceId: docRef.id }),
    headers: {},
    secrets: SECRETS,
  } as unknown as ZambdaInput;
}

function makeStoredExtraction(overrides: Partial<InsuranceCardExtraction> = {}): InsuranceCardExtraction {
  return {
    version: 1,
    isInsuranceCard: true,
    fields: {
      payer: 'Aetna',
      memberFirstName: 'JOHN',
      memberMiddleName: 'Q',
      memberLastName: 'SAMPLE',
      memberId: 'W123456789',
      groupNumber: 'GRP-0001',
      payerId: '60054',
      rxBin: '610502',
      rxPcn: 'ADV',
      rxGroup: 'RX1234',
      insuranceType: 'PPO',
      effectiveDate: '2024-01-01',
    },
    readable: true,
    sourceDocRefId: 'docref-1',
    sourceAttachmentUrl: Z3_URL,
    model: 'gemini-3.1-flash-lite',
    extractedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const mockSearch = vi.fn();
const mockPatch = vi.fn();
const mockOystehr = { fhir: { search: mockSearch, patch: mockPatch } };
const fetchMock = vi.fn();

async function invokeHandler(input: ZambdaInput): Promise<APIGatewayProxyResult> {
  // vitest.setup.ts mocks sentry's wrapHandler as a pass-through, so the handler is directly callable
  return (await (index as unknown as (input: ZambdaInput) => Promise<APIGatewayProxyResult>)(input))!;
}

function imageFetchResponse(bytes: Buffer, contentType = 'image/jpeg'): Record<string, unknown> {
  return {
    ok: true,
    status: 200,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null) },
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

function setupHappyMocks(docRefInFhir: DocumentReference, imageBytes: Buffer = IMAGE_BYTES): void {
  mockSearch.mockResolvedValue({ unbundle: () => [docRefInFhir] });
  mockPatch.mockResolvedValue(docRefInFhir);
  vi.mocked(getPresignedURL).mockResolvedValue(PRESIGNED_URL);
  fetchMock.mockResolvedValue(imageFetchResponse(imageBytes));
  vi.mocked(invokeChatbotVertexAI).mockResolvedValue(JSON.stringify(HAPPY_MODEL_RESPONSE));
}

/** Finds the patch call that writes the extraction extension. */
function getPatchedExtraction(): InsuranceCardExtraction {
  expect(mockPatch).toHaveBeenCalledTimes(1);
  const { operations } = mockPatch.mock.calls[0][0];
  expect(operations).toHaveLength(1);
  const extension =
    operations[0].op === 'add' && operations[0].path === '/extension' ? operations[0].value[0] : operations[0].value;
  expect(extension.url).toBe(INSURANCE_CARD_EXTRACTION_EXTENSION_URL);
  return JSON.parse(extension.valueString);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(getAuth0Token).mockResolvedValue('mock-m2m-token');
  vi.mocked(createOystehrClient).mockReturnValue(mockOystehr as any);
});

describe('extract-insurance-card validateRequestParameters', () => {
  it('throws MISSING_REQUEST_BODY when there is no body', () => {
    expect(() => validateRequestParameters({ headers: {}, secrets: null } as unknown as ZambdaInput)).toThrow();
  });

  it('rejects a body missing documentReferenceId', () => {
    const input = { body: JSON.stringify({}), headers: {}, secrets: null };
    try {
      validateRequestParameters(input as unknown as ZambdaInput);
      expect.unreachable('should have thrown');
    } catch (error: any) {
      expect(error.message).toContain('documentReferenceId');
    }
  });

  it('rejects a non-string documentReferenceId', () => {
    const input = { body: JSON.stringify({ documentReferenceId: 42 }), headers: {}, secrets: null };
    try {
      validateRequestParameters(input as unknown as ZambdaInput);
      expect.unreachable('should have thrown');
    } catch (error: any) {
      expect(error.message).toContain('documentReferenceId');
    }
  });

  it('returns the documentReferenceId and secrets on success', () => {
    const docRef = makeDocRef();
    const result = validateRequestParameters(makeInput(docRef));
    expect(result).toEqual({ documentReferenceId: 'docref-1', secrets: SECRETS });
  });
});

describe('extract-insurance-card handler', () => {
  it('extracts and stores a well-formed InsuranceCardExtraction on the DocumentReference (happy path)', async () => {
    const docRef = makeDocRef();
    setupHappyMocks(docRef);

    const result = await invokeHandler(makeInput(docRef));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toMatchObject({ documentReferenceId: 'docref-1', extracted: true });

    // model call: prompt + inline image + schema
    expect(invokeChatbotVertexAI).toHaveBeenCalledTimes(1);
    const [parts, , , schema] = vi.mocked(invokeChatbotVertexAI).mock.calls[0];
    expect(parts[0]).toEqual({ text: EXTRACTION_PROMPT });
    expect((parts[1] as any).inlineData.mimeType).toBe('image/jpeg');
    expect((parts[1] as any).inlineData.data).toBe(IMAGE_BYTES.toString('base64'));
    expect((schema as any).properties.isInsuranceCard).toEqual({ type: 'boolean' });
    // schema regression guard: the orientation signal must be requested on every call
    expect((schema as any).properties.readable).toEqual({ type: 'boolean', nullable: true });
    expect((schema as any).required).toContain('readable');

    const stored = getPatchedExtraction();
    expect(stored).toMatchObject({
      version: 1,
      isInsuranceCard: true,
      fields: {
        payer: 'Aetna',
        memberFirstName: 'JOHN',
        memberMiddleName: 'Q',
        memberLastName: 'SAMPLE',
        memberId: 'W123456789',
        groupNumber: 'GRP-0001',
        payerId: '60054',
        rxBin: '610502',
        rxPcn: 'ADV',
        rxGroup: 'RX1234',
        insuranceType: 'PPO',
        effectiveDate: '2024-01-01',
      },
      readable: true,
      sourceDocRefId: 'docref-1',
      sourceAttachmentUrl: Z3_URL,
      model: 'gemini-3.1-flash-lite',
    });
    expect(stored.notACard).toBeUndefined();
    expect(typeof stored.extractedAt).toBe('string');

    // patch shape: DocRef had no extensions -> add /extension
    expect(mockPatch.mock.calls[0][0]).toMatchObject({
      resourceType: 'DocumentReference',
      id: 'docref-1',
      operations: [expect.objectContaining({ op: 'add', path: '/extension' })],
    });
  });

  it('stores readable=false when the model judges the card mis-oriented but still extracts fields', async () => {
    const docRef = makeDocRef();
    setupHappyMocks(docRef);
    vi.mocked(invokeChatbotVertexAI).mockResolvedValue(JSON.stringify({ ...HAPPY_MODEL_RESPONSE, readable: false }));

    const result = await invokeHandler(makeInput(docRef));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toMatchObject({ extracted: true });
    const stored = getPatchedExtraction();
    expect(stored.readable).toBe(false);
    expect(stored.fields).toMatchObject({ memberId: 'W123456789' });
    expect(stored.notACard).toBeUndefined();
  });

  it('appends to an existing extension array with add /extension/-', async () => {
    const docRef = makeDocRef({ extension: [{ url: 'https://example.com/other-extension', valueString: 'x' }] });
    setupHappyMocks(docRef);

    const result = await invokeHandler(makeInput(docRef));

    expect(result.statusCode).toBe(200);
    expect(mockPatch.mock.calls[0][0].operations[0]).toMatchObject({ op: 'add', path: '/extension/-' });
  });

  it('writes the notACard marker (fields null) and no-ops when isInsuranceCard is false', async () => {
    const docRef = makeDocRef();
    setupHappyMocks(docRef);
    vi.mocked(invokeChatbotVertexAI).mockResolvedValue(
      JSON.stringify({
        isInsuranceCard: false,
        payer: null,
        memberFirstName: null,
        memberMiddleName: null,
        memberLastName: null,
        memberId: null,
        groupNumber: null,
        payerId: null,
        rxBin: null,
        rxPcn: null,
        rxGroup: null,
        insuranceType: null,
        effectiveDate: null,
        readable: null,
      })
    );

    const result = await invokeHandler(makeInput(docRef));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toMatchObject({ extracted: false, notACard: true });

    const stored = getPatchedExtraction();
    expect(stored.notACard).toBe(true);
    expect(stored.isInsuranceCard).toBe(false);
    expect(stored.fields).toBeNull();
    expect(stored.readable).toBeNull();
    expect(stored.sourceAttachmentUrl).toBe(Z3_URL);
  });

  it('is idempotent: a repeat fire with the same attachment no-ops without calling the model', async () => {
    const docRef = makeDocRef({
      extension: [
        {
          url: INSURANCE_CARD_EXTRACTION_EXTENSION_URL,
          valueString: JSON.stringify(makeStoredExtraction()),
        },
      ],
    });
    setupHappyMocks(docRef);

    const result = await invokeHandler(makeInput(docRef));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toMatchObject({ documentReferenceId: 'docref-1', alreadyProcessed: true });
    expect(getPresignedURL).not.toHaveBeenCalled();
    expect(invokeChatbotVertexAI).not.toHaveBeenCalled();
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('is idempotent for a stored notACard marker too', async () => {
    const docRef = makeDocRef({
      extension: [
        {
          url: INSURANCE_CARD_EXTRACTION_EXTENSION_URL,
          valueString: JSON.stringify(makeStoredExtraction({ isInsuranceCard: false, fields: null, notACard: true })),
        },
      ],
    });
    setupHappyMocks(docRef);

    const result = await invokeHandler(makeInput(docRef));

    expect(JSON.parse(result.body)).toMatchObject({ alreadyProcessed: true });
    expect(invokeChatbotVertexAI).not.toHaveBeenCalled();
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('re-extracts (replace) when the stored extraction is for a different attachment url', async () => {
    const docRef = makeDocRef({
      extension: [
        {
          url: INSURANCE_CARD_EXTRACTION_EXTENSION_URL,
          valueString: JSON.stringify(
            makeStoredExtraction({ sourceAttachmentUrl: 'https://project-api.zapehr.com/v1/z3/old-image.jpg' })
          ),
        },
      ],
    });
    setupHappyMocks(docRef);

    const result = await invokeHandler(makeInput(docRef));

    expect(result.statusCode).toBe(200);
    expect(invokeChatbotVertexAI).toHaveBeenCalledTimes(1);
    expect(mockPatch.mock.calls[0][0].operations[0]).toMatchObject({ op: 'replace', path: '/extension/0' });
  });

  it('no-ops when the DocumentReference was superseded between trigger and execution', async () => {
    const docRef = makeDocRef();
    setupHappyMocks({ ...docRef, status: 'superseded' });

    const result = await invokeHandler(makeInput(docRef));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toMatchObject({ skipped: true });
    expect(getPresignedURL).not.toHaveBeenCalled();
    expect(invokeChatbotVertexAI).not.toHaveBeenCalled();
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('no-ops when the DocumentReference has no attachment URL', async () => {
    const docRef = makeDocRef({ content: [{ attachment: { title: 'insurance-card-front' } }] });
    setupHappyMocks(docRef);

    const result = await invokeHandler(makeInput(docRef));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toMatchObject({ skipped: true });
    expect(invokeChatbotVertexAI).not.toHaveBeenCalled();
  });

  it('propagates a retryable 500 (not a 200 no-op) when the card image download fails transiently', async () => {
    // A 5xx/network download failure is often transient; returning 200 would tell the caller
    // "handled" and permanently strand the card unprocessed, so this must surface as a non-200.
    const docRef = makeDocRef();
    setupHappyMocks(docRef);
    fetchMock.mockResolvedValue({ ok: false, status: 503, headers: { get: () => null } });

    const result = await invokeHandler(makeInput(docRef));

    expect(result.statusCode).toBe(500);
    expect(captureException).toHaveBeenCalled();
    expect(invokeChatbotVertexAI).not.toHaveBeenCalled();
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('returns a 422 (not a 500, no Sentry report) when storage permanently rejects the card image with 403', async () => {
    const docRef = makeDocRef();
    setupHappyMocks(docRef);
    fetchMock.mockResolvedValue({ ok: false, status: 403, headers: { get: () => null } });

    const result = await invokeHandler(makeInput(docRef));

    expect(result.statusCode).toBe(422);
    expect(captureException).not.toHaveBeenCalled();
    expect(invokeChatbotVertexAI).not.toHaveBeenCalled();
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it("falls back to the attachment's own contentType when Z3 returns application/octet-stream", async () => {
    // Z3 returns the generic application/octet-stream when the object's content type wasn't
    // recorded at upload time; a real card image must not be marked unsupported because of that.
    const docRef = makeDocRef({
      content: [{ attachment: { url: Z3_URL, title: 'insurance-card-front', contentType: 'image/jpeg' } }],
    });
    setupHappyMocks(docRef);
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'application/octet-stream' : null) },
      arrayBuffer: async () =>
        IMAGE_BYTES.buffer.slice(IMAGE_BYTES.byteOffset, IMAGE_BYTES.byteOffset + IMAGE_BYTES.byteLength),
    });

    const result = await invokeHandler(makeInput(docRef));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toMatchObject({ extracted: true });
    const [parts] = vi.mocked(invokeChatbotVertexAI).mock.calls[0];
    expect((parts[1] as any).inlineData.mimeType).toBe('image/jpeg');
  });

  it('writes a permanent notACard marker for unsupported (non-image, non-pdf) content', async () => {
    const docRef = makeDocRef();
    setupHappyMocks(docRef);
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'text/html; charset=utf-8' : null) },
      arrayBuffer: async () =>
        IMAGE_BYTES.buffer.slice(IMAGE_BYTES.byteOffset, IMAGE_BYTES.byteOffset + IMAGE_BYTES.byteLength),
    });

    const result = await invokeHandler(makeInput(docRef));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toMatchObject({ skipped: true, notACard: true });
    expect(invokeChatbotVertexAI).not.toHaveBeenCalled();
    const stored = getPatchedExtraction();
    expect(stored.notACard).toBe(true);
    expect(stored.fields).toBeNull();
    expect(stored.readable).toBeNull();
  });

  it('returns 500 (retryable) and reports when the model returns unparseable JSON', async () => {
    const docRef = makeDocRef();
    setupHappyMocks(docRef);
    vi.mocked(invokeChatbotVertexAI).mockResolvedValue('this is not json');

    const result = await invokeHandler(makeInput(docRef));

    expect(result.statusCode).toBe(500);
    expect(captureException).toHaveBeenCalled();
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('returns 200 skipped for a DocumentReference whose title is not a card image slot', async () => {
    const docRef = makeDocRef({
      content: [{ attachment: { url: Z3_URL, title: 'fullInsuranceCard', contentType: 'application/pdf' } }],
    });
    setupHappyMocks(docRef);

    const result = await invokeHandler(makeInput(docRef));

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toMatchObject({ skipped: true });
    expect(invokeChatbotVertexAI).not.toHaveBeenCalled();
  });
});

describe('extract-insurance-card helpers', () => {
  it('EXTRACTION_PROMPT carries the 80840 and no-guessing instructions and asks for isInsuranceCard', () => {
    expect(EXTRACTION_PROMPT).toContain('80840');
    expect(EXTRACTION_PROMPT).toContain('isInsuranceCard');
    expect(EXTRACTION_PROMPT.toLowerCase()).toContain('do not guess');
    expect(EXTRACTION_PROMPT.toLowerCase()).toContain('not part of the insurance card');
  });

  it('EXTRACTION_PROMPT asks for the readable orientation judgment (right-side-up)', () => {
    expect(EXTRACTION_PROMPT).toContain('readable');
    expect(EXTRACTION_PROMPT.toLowerCase()).toContain('right-side-up');
    expect(EXTRACTION_PROMPT.toLowerCase()).toContain('upside-down');
  });

  it('parseModelResponse normalizes empty strings to null and folds an all-null result into fields=null', () => {
    const allEmpty = parseModelResponse(
      JSON.stringify({
        isInsuranceCard: true,
        payer: '',
        memberFirstName: '  ',
        memberMiddleName: null,
        memberLastName: null,
        memberId: null,
        groupNumber: null,
        payerId: null,
        rxBin: null,
        rxPcn: null,
        rxGroup: null,
        insuranceType: null,
        effectiveDate: null,
      })
    );
    expect(allEmpty.isInsuranceCard).toBe(true);
    expect(allEmpty.fields).toBeNull();

    const some = parseModelResponse(JSON.stringify({ isInsuranceCard: true, memberId: ' W1 ' }));
    expect(some.fields).toMatchObject({ memberId: 'W1', payer: null });
  });

  it('parseModelResponse passes through a boolean readable and nulls it on the notACard / all-null paths', () => {
    // boolean readable is preserved alongside extracted fields
    const sideways = parseModelResponse(JSON.stringify({ isInsuranceCard: true, memberId: 'W1', readable: false }));
    expect(sideways.readable).toBe(false);
    const upright = parseModelResponse(JSON.stringify({ isInsuranceCard: true, memberId: 'W1', readable: true }));
    expect(upright.readable).toBe(true);

    // a missing / non-boolean readable is never fabricated
    const missing = parseModelResponse(JSON.stringify({ isInsuranceCard: true, memberId: 'W1' }));
    expect(missing.readable).toBeNull();
    const junk = parseModelResponse(JSON.stringify({ isInsuranceCard: true, memberId: 'W1', readable: 'yes' }));
    expect(junk.readable).toBeNull();

    // notACard -> null even if the model volunteered a boolean
    const notACard = parseModelResponse(JSON.stringify({ isInsuranceCard: false, readable: true }));
    expect(notACard.readable).toBeNull();

    // all-null extraction folds to fields=null and readable is nulled with it
    const allNull = parseModelResponse(JSON.stringify({ isInsuranceCard: true, readable: false }));
    expect(allNull.fields).toBeNull();
    expect(allNull.readable).toBeNull();
  });

  it('EXTRACTION_PROMPT tells the model to use the TRICARE Benefits Number (not the DoD ID) as memberId', () => {
    expect(EXTRACTION_PROMPT).toContain('TRICARE');
    expect(EXTRACTION_PROMPT).toContain('Benefits Number');
    expect(EXTRACTION_PROMPT).toContain('Beneficiary DoD ID');
    expect(EXTRACTION_PROMPT).toContain('Sponsor Name');
  });

  it('EXTRACTION_PROMPT covers branded TRICARE cards: DoD Benefits Number label, DoD Identification Number exclusion, group number', () => {
    expect(EXTRACTION_PROMPT).toContain('DoD Benefits Number');
    expect(EXTRACTION_PROMPT).toContain('DoD Identification Number');
    expect(EXTRACTION_PROMPT).toContain('Group Number');
    expect(EXTRACTION_PROMPT).toContain('01 JAN 2025');
  });

  describe('TRICARE memberId normalization', () => {
    const tricareBack = (memberId: string | null): string =>
      JSON.stringify({
        isInsuranceCard: true,
        payer: 'TRICARE',
        insuranceType: 'TRICARE',
        memberId,
        effectiveDate: '2019-07-01',
        readable: true,
      });

    it('strips the hyphen from an 11-digit Benefits Number', () => {
      expect(parseModelResponse(tricareBack('123456789-02')).fields?.memberId).toBe('12345678902');
      expect(parseModelResponse(tricareBack('12345678902')).fields?.memberId).toBe('12345678902');
    });

    it('keeps a plain 11-digit DoD Benefits Number from a branded TRICARE card with a TRICARE Select plan', () => {
      const result = parseModelResponse(
        JSON.stringify({
          isInsuranceCard: true,
          payer: 'TRICARE',
          insuranceType: 'TRICARE Select',
          memberId: '98765432101',
          groupNumber: 'T0001',
          effectiveDate: '2025-01-01',
        })
      );
      expect(result.fields).toMatchObject({
        memberId: '98765432101',
        groupNumber: 'T0001',
        effectiveDate: '2025-01-01',
      });
    });

    it('drops a 10-digit DoD ID so it cannot override the back-of-card Benefits Number', () => {
      const result = parseModelResponse(tricareBack('1010101010'));
      expect(result.fields?.memberId).toBeNull();
      expect(result.fields?.payer).toBe('TRICARE');
    });

    it('leaves non-TRICARE member IDs untouched', () => {
      const result = parseModelResponse(
        JSON.stringify({ isInsuranceCard: true, payer: 'Aetna', memberId: 'W-123 45' })
      );
      expect(result.fields?.memberId).toBe('W-123 45');
    });
  });

  it('parseModelResponse throws on a response missing the boolean isInsuranceCard', () => {
    expect(() => parseModelResponse(JSON.stringify({ memberId: 'W1' }))).toThrow();
  });
});
