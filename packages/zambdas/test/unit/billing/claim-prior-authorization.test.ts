import Oystehr from '@oystehr/sdk';
import { Claim, ClaimItem, ClaimSupportingInfo } from 'fhir/r4b';
import { UpdateBillingResourceInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import { describe, expect, it, vi } from 'vitest';
import { performEffect as deleteAttachment } from '../../../src/billing/delete-claim-attachment/index';
import { buildCms1500FormData, Cms1500Resources } from '../../../src/billing/get-billing-claim-cms1500/helpers';
import { diffResources } from '../../../src/billing/provenance';
import {
  pruneUnreferencedPriorAuthorizationNumbers,
  readClaimItemPriorAuthorizationNumber,
  readClaimPriorAuthorizationNumber,
  removeClaimSupportingInfo,
  setClaimItemPriorAuthorizationNumbers,
  setClaimPriorAuthorizationNumber,
} from '../../../src/billing/shared';

const CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/claiminformationcategory';
const DATE_SYSTEM = 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-date-type';
const info = (
  sequence: number,
  system: string,
  code: string,
  rest: Partial<ClaimSupportingInfo>
): ClaimSupportingInfo => ({
  sequence,
  category: { coding: [{ system: CATEGORY_SYSTEM, code: 'info' }] },
  code: { coding: [{ system, code }] },
  ...rest,
});
const claimNumber = (sequence: number, valueString: string): ClaimSupportingInfo =>
  info(sequence, 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-info-number-type', 'G1', { valueString });
const lineNumber = (sequence: number, valueString: string): ClaimSupportingInfo =>
  info(sequence, 'https://terminology.fhir.oystehr.com/CodeSystem/rcm-claim-item-info-type', 'prior-authorization', {
    valueString,
  });
const accidentDate = (sequence: number): ClaimSupportingInfo =>
  info(sequence, DATE_SYSTEM, '439', { timingDate: '2026-01-01' });

const item = (sequence: number, informationSequence?: number[]): ClaimItem => ({
  sequence,
  productOrService: { coding: [{ code: '99213' }] },
  ...(informationSequence ? { informationSequence } : {}),
});

const claimWith = (overrides: Partial<Claim>): Claim => ({
  resourceType: 'Claim',
  id: 'claim-1',
  status: 'draft',
  use: 'claim',
  type: { coding: [{ code: 'professional' }] },
  created: '2026-01-01',
  patient: { reference: 'Patient/p' },
  provider: { display: 'Unknown' },
  priority: { coding: [{ code: 'normal' }] },
  insurance: [],
  ...overrides,
});

const lineNumbers = (claim: Claim): (string | undefined)[] =>
  (claim.item ?? []).map((line) => readClaimItemPriorAuthorizationNumber(claim, line));

describe('claim prior authorization number', () => {
  it('is added, replaced and removed as a G1 entry', () => {
    const claim = claimWith({ supportingInfo: [accidentDate(1)] });
    setClaimPriorAuthorizationNumber(claim, 'AUTH123');
    expect(claim.supportingInfo).toEqual([accidentDate(1), claimNumber(2, 'AUTH123')]);

    setClaimPriorAuthorizationNumber(claim, 'AUTH456');
    expect(claim.supportingInfo).toEqual([accidentDate(1), claimNumber(2, 'AUTH456')]);
    expect(readClaimPriorAuthorizationNumber(claim)).toBe('AUTH456');

    setClaimPriorAuthorizationNumber(claim, '');
    expect(claim.supportingInfo).toEqual([accidentDate(1)]);
  });
});

describe('claim prior authorization number on a claim with sparse sequences', () => {
  it('is inserted above the highest sequence and keeps it when replaced', () => {
    const claim = claimWith({
      supportingInfo: [accidentDate(1), lineNumber(3, 'AUTH456')],
      item: [item(1, [3])],
    });
    setClaimPriorAuthorizationNumber(claim, 'CLAIM1');
    expect(claim.supportingInfo).toEqual([accidentDate(1), lineNumber(3, 'AUTH456'), claimNumber(4, 'CLAIM1')]);

    setClaimPriorAuthorizationNumber(claim, 'CLAIM2');
    expect(claim.supportingInfo?.[2]).toEqual(claimNumber(4, 'CLAIM2'));
    expect(lineNumbers(claim)).toEqual(['AUTH456']);
  });
});

describe('service line prior authorization numbers', () => {
  it('are entries the lines reference, shared by lines with the same number', () => {
    const claim = claimWith({ supportingInfo: [claimNumber(1, 'CLAIM1')], item: [1, 2, 3, 4].map((n) => item(n)) });
    setClaimItemPriorAuthorizationNumbers(claim, ['AUTH456', 'AUTH789', undefined, 'AUTH456']);

    expect(claim.supportingInfo).toEqual([
      claimNumber(1, 'CLAIM1'),
      lineNumber(2, 'AUTH456'),
      lineNumber(3, 'AUTH789'),
    ]);
    expect(claim.item?.map((line) => line.informationSequence)).toEqual([[2], [3], undefined, [2]]);
    expect(lineNumbers(claim)).toEqual(['AUTH456', 'AUTH789', undefined, 'AUTH456']);
    expect(readClaimPriorAuthorizationNumber(claim)).toBe('CLAIM1');
  });

  it('replace the previous ones without touching other entries or references', () => {
    const note = info(3, 'other', 'note', { valueString: 'note' });
    const claim = claimWith({
      supportingInfo: [lineNumber(1, 'OLD'), accidentDate(2), note],
      item: [item(1, [1, 3]), item(2, [1])],
    });
    setClaimItemPriorAuthorizationNumbers(claim, [undefined, 'NEW']);

    expect(claim.supportingInfo).toEqual([accidentDate(2), note, lineNumber(4, 'NEW')]);
    expect(claim.item?.map((line) => line.informationSequence)).toEqual([[3], [4]]);
  });

  it('stay with their lines when an earlier entry is removed', () => {
    const claim = claimWith({
      supportingInfo: [accidentDate(1), lineNumber(2, 'AUTH456'), lineNumber(3, 'AUTH789')],
      item: [item(1, [2]), item(2, [3])],
    });
    removeClaimSupportingInfo(claim, CATEGORY_SYSTEM, 'info', DATE_SYSTEM, '439');
    expect(lineNumbers(claim)).toEqual(['AUTH456', 'AUTH789']);
    expect(claim.item?.map((line) => line.informationSequence)).toEqual([[2], [3]]);
  });

  it('are pruned once no line references them', () => {
    const claim = claimWith({
      supportingInfo: [lineNumber(1, 'GONE'), claimNumber(2, 'CLAIM1'), lineNumber(3, 'KEPT')],
      item: [item(1, [3])],
    });
    pruneUnreferencedPriorAuthorizationNumbers(claim);
    expect(claim.supportingInfo).toEqual([claimNumber(2, 'CLAIM1'), lineNumber(3, 'KEPT')]);
    expect(lineNumbers(claim)).toEqual(['KEPT']);
  });

  it('keep their lines when an attachment is deleted, which takes only its own references along', async () => {
    const claim = claimWith({
      supportingInfo: [
        { sequence: 1, category: { coding: [] }, valueReference: { reference: 'DocumentReference/doc-1' } },
        lineNumber(2, 'AUTH456'),
      ],
      item: [item(1, [1]), item(2, [1, 2]), item(3, [2])],
    });
    const documentReference = {
      resourceType: 'DocumentReference',
      id: 'doc-1',
      status: 'current',
      context: { related: [{ reference: 'Claim/claim-1' }] },
      content: [
        { attachment: { title: 'a.pdf', url: 'https://api/z3/project-billing-app/claim-attachments/claim-1/a.pdf' } },
      ],
    };
    const transaction = vi.fn().mockResolvedValue({});
    const resources = [claim, documentReference];
    const oystehr = {
      fhir: {
        get: vi.fn(async ({ resourceType }) => resources.find((r) => r.resourceType === resourceType)),
        search: vi.fn(async ({ resourceType }) => ({
          unbundle: () => resources.filter((r) => r.resourceType === resourceType),
        })),
        transaction,
        delete: vi.fn(),
      },
      z3: { deleteObject: vi.fn() },
    } as unknown as Oystehr;

    await deleteAttachment(
      oystehr,
      {
        claimId: 'claim-1',
        documentReferenceId: 'doc-1',
        secrets: { PROJECT_ID: 'project', PROJECT_API: 'https://api' },
      } as unknown as Parameters<typeof deleteAttachment>[1],
      { agent: { who: { reference: 'Practitioner/x' } } }
    );

    const [{ requests }] = transaction.mock.calls[0];
    expect(JSON.parse(atob(requests[0].resource.data))).toEqual([
      { op: 'replace', path: '/supportingInfo', value: [lineNumber(2, 'AUTH456')] },
      { op: 'remove', path: '/item/0/informationSequence' },
      { op: 'replace', path: '/item/1/informationSequence', value: [2] },
    ]);
  });
});

describe('prior authorization numbers elsewhere', () => {
  it('are recorded in the claim history', () => {
    const before = claimWith({ item: [item(1), item(2)] });
    const after = structuredClone(before);
    setClaimPriorAuthorizationNumber(after, 'CLAIM1');
    setClaimItemPriorAuthorizationNumbers(after, [undefined, 'AUTH789']);
    expect(diffResources(before, after)).toEqual([
      {
        field: 'priorAuthorizationNumber',
        label: 'Prior Authorization Number',
        previousValue: null,
        newValue: 'CLAIM1',
      },
      {
        field: 'linePriorAuthorizationNumbers',
        label: 'Service Line Prior Authorization Numbers',
        previousValue: null,
        newValue: 'Line 2: AUTH789',
      },
    ]);
  });

  it('print only the claim number on the CMS-1500, in item 23', () => {
    const claim = claimWith({
      supportingInfo: [claimNumber(1, 'CLAIM1'), lineNumber(2, 'AUTH456')],
      item: [item(1, [2])],
    });
    const form = buildCms1500FormData({
      claim,
      coverages: [],
      subscribers: [],
      payers: new Map(),
      patientPaid: 0,
    } as unknown as Cms1500Resources);
    expect(form.priorAuthorizationNumber).toBe('CLAIM1');
    expect(form.additionalClaimInformation).toBeUndefined();
    expect(form.serviceLines[0].supplementalInformation).toBeUndefined();
  });

  it.each([
    ['a service line save', (claim: Claim) => setClaimItemPriorAuthorizationNumbers(claim, ['NEW'])],
    ['a line removal', pruneUnreferencedPriorAuthorizationNumbers],
  ])("keep a removed line's text off item 19 of the CMS-1500 after %s", (_name, change) => {
    // Line text is numbered 101+; its line is gone, so nothing references it.
    const lineText = info(101, 'other', 'note', { valueString: 'line text' });
    const claim = claimWith({ supportingInfo: [lineNumber(1, 'GONE'), lineText], item: [item(1)] });
    change(claim);
    expect(claim.supportingInfo).toContainEqual(lineText);
    const form = buildCms1500FormData({
      claim,
      coverages: [],
      subscribers: [],
      payers: new Map(),
      patientPaid: 0,
    } as unknown as Cms1500Resources);
    expect(form.additionalClaimInformation).toBeUndefined();
  });

  it.each([
    ['AUTH123', true],
    ['', true],
    ['A'.repeat(50), true],
    ['A'.repeat(51), false],
    ['AUTH-123', false],
  ])('validates %j on update as %s', (priorAuthorizationNumber, valid) => {
    const id = '5f2b8c9e-1a3d-4e6f-8a7b-9c0d1e2f3a4b';
    const result = UpdateBillingResourceInputSchema.safeParse({
      resourceType: 'Claim',
      resourceId: id,
      claimId: id,
      fields: { priorAuthorizationNumber },
    });
    expect(result.success).toBe(valid);
  });
});
