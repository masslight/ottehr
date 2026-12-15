import Oystehr from '@oystehr/sdk';
import { CLAIM_PROVENANCE_ACTIVITY } from 'utils/lib/types/data/billing/claim-history';
import { Mock, vi } from 'vitest';
import { complexValidation, performEffect } from '../../../src/billing/rename-claim-attachment';
import { fetchById } from '../../../src/billing/shared';
import { claimHistoryRequest, historyChanges } from './claim-history-fixtures';

vi.mock('../../../src/billing/shared', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchById: vi.fn(),
}));
vi.mock('../../../src/billing/provenance', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveClaimActor: vi.fn(async () => (await import('./claim-history-fixtures')).TEST_AGENT),
}));

const rename = async (
  oystehr: Oystehr,
  params: Parameters<typeof performEffect>[1]
): Promise<Awaited<ReturnType<typeof performEffect>>> =>
  performEffect(oystehr, params, await complexValidation(oystehr, params, 'Bearer test-token'));

function makeClient(): Oystehr {
  return {
    fhir: {
      transaction: vi.fn(),
    },
  } as unknown as Oystehr;
}

describe('rename-claim-attachment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it('fails on empty content', async () => {
    (fetchById as Mock<typeof fetchById>).mockResolvedValueOnce({
      resourceType: 'DocumentReference',
      id: 'document-reference-id',
      status: 'current',
      content: [],
    });
    const oystehr = makeClient();
    await expect(() =>
      rename(oystehr, {
        documentReferenceId: 'document-reference-id',
        name: 'File.new.pdf',
        secrets: {},
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(`
      {
        "code": 4340,
        "message": "Missing attachment information for DocumentReference document-reference-id",
      }
    `);
  });
  it('fails on a document not attached to a claim', async () => {
    (fetchById as Mock<typeof fetchById>).mockResolvedValueOnce({
      resourceType: 'DocumentReference',
      id: 'document-reference-id',
      status: 'current',
      context: {
        related: [
          {
            reference: 'PaymentReconciliation/era-id',
          },
        ],
      },
      content: [
        {
          attachment: {
            title: 'File.pdf',
          },
        },
      ],
    });
    const oystehr = makeClient();
    await expect(() =>
      rename(oystehr, {
        documentReferenceId: 'document-reference-id',
        name: 'File.new.pdf',
        secrets: {},
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(`
      {
        "code": 4340,
        "message": "DocumentReference document-reference-id is not attached to a claim",
      }
    `);
    expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
  });
  it('refuses a document a deletion already retired', async () => {
    (fetchById as Mock<typeof fetchById>).mockResolvedValueOnce({
      resourceType: 'DocumentReference',
      id: 'document-reference-id',
      status: 'entered-in-error',
      context: {
        related: [
          {
            reference: 'Claim/claim-id',
          },
        ],
      },
      content: [
        {
          attachment: {
            title: 'File.pdf',
          },
        },
      ],
    });
    const oystehr = makeClient();
    await expect(
      rename(oystehr, {
        documentReferenceId: 'document-reference-id',
        name: 'File.new.pdf',
        secrets: {},
      })
    ).rejects.toMatchObject({
      message: 'DocumentReference document-reference-id was deleted',
    });
    expect(oystehr.fhir.transaction).not.toHaveBeenCalled();
  });
  it('succeeds changing doc ref content title', async () => {
    (fetchById as Mock<typeof fetchById>).mockResolvedValueOnce({
      resourceType: 'DocumentReference',
      id: 'document-reference-id',
      status: 'current',
      context: {
        related: [
          {
            reference: 'Claim/claim-id',
          },
        ],
      },
      content: [
        {
          attachment: {
            url: 'https://project-api.zapehr.com/v1/z3/some-bucket/some-path/File.pdf',
            contentType: 'application/pdf',
            title: 'File.pdf',
          },
        },
      ],
    });
    const oystehr = makeClient();
    await expect(
      rename(oystehr, {
        documentReferenceId: 'document-reference-id',
        name: 'File.new.pdf',
        secrets: { PROJECT_API: 'https://project-api.zapehr.com/v1' },
      })
    ).resolves.toBeUndefined();
    expect(oystehr.fhir.transaction).toBeCalledTimes(1);
    expect(oystehr.fhir.transaction).toBeCalledWith({
      requests: [
        expect.objectContaining({
          method: 'PATCH',
          url: '/DocumentReference/document-reference-id',
        }),
        claimHistoryRequest({
          target: 'DocumentReference/document-reference-id',
          claimId: 'claim-id',
          activity: CLAIM_PROVENANCE_ACTIVITY.update,
        }),
      ],
    });
    const [{ requests }] = (oystehr.fhir.transaction as Mock).mock.calls[0];
    expect(JSON.parse(atob(requests[0].resource.data))).toEqual([
      {
        op: 'replace',
        path: '/content',
        value: [
          {
            attachment: {
              url: 'https://project-api.zapehr.com/v1/z3/some-bucket/some-path/File.pdf',
              contentType: 'application/pdf',
              title: 'File.new.pdf',
            },
          },
        ],
      },
    ]);
    expect(historyChanges(requests)).toEqual([
      {
        field: 'name',
        label: 'Name',
        previousValue: 'File.pdf',
        newValue: 'File.new.pdf',
      },
    ]);
  });
  it('locks the rename to the version its history was read at', async () => {
    (fetchById as Mock<typeof fetchById>).mockResolvedValueOnce({
      resourceType: 'DocumentReference',
      id: 'document-reference-id',
      meta: {
        versionId: '2',
      },
      status: 'current',
      context: {
        related: [
          {
            reference: 'Claim/claim-id',
          },
        ],
      },
      content: [
        {
          attachment: {
            url: 'https://project-api.zapehr.com/v1/z3/some-bucket/some-path/File.pdf',
            title: 'File.pdf',
          },
        },
      ],
    });
    const oystehr = makeClient();

    await rename(oystehr, {
      documentReferenceId: 'document-reference-id',
      name: 'File.new.pdf',
      secrets: {
        PROJECT_API: 'https://project-api.zapehr.com/v1',
      },
    });

    const [{ requests }] = (oystehr.fhir.transaction as Mock).mock.calls[0];
    expect(requests[0]).toMatchObject({
      url: '/DocumentReference/document-reference-id',
      ifMatch: 'W/"2"',
    });
  });
});
