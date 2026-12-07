import Oystehr from '@oystehr/sdk';
import { captureException, captureMessage } from '@sentry/node-core/light';
import { Organization, PaymentNotice, Practitioner, Provenance, Resource } from 'fhir/r4b';
import {
  CLAIM_PROVENANCE_ACKNOWLEDGMENT_EXTENSION_URL,
  CLAIM_PROVENANCE_ACTIVITY,
  CLAIM_PROVENANCE_AGENT_TYPE,
  CLAIM_PROVENANCE_CHANGE_REF_URL,
  CLAIM_PROVENANCE_DIFF_EXTENSION_URL,
  CLAIM_PROVENANCE_NOTE_EXTENSION_URL,
  CLAIM_RULES_ENGINE_DEVICE_NAME,
  CLAIM_SUBMISSION_ERROR_FIELD,
  ClaimFieldChange,
  ClaimHistoryRuleRef,
} from 'utils/lib/types/data/billing/claim-history';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { performEffect } from '../../../src/billing/get-billing-claim-history';
import { SOURCE_IDENTIFIER_SYSTEM } from '../../../src/billing/shared';

vi.mock('@sentry/node-core/light', async (importActual) => ({
  ...(await importActual<typeof import('@sentry/node-core/light')>()),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));
const captureExceptionMock = vi.mocked(captureException);
const captureMessageMock = vi.mocked(captureMessage);

beforeEach(() => {
  captureExceptionMock.mockClear();
  captureMessageMock.mockClear();
});

const PAYER_URL = 'https://rcm-api.zapehr.com/v1/payer/123';

const diffExtension = (changes: Partial<ClaimFieldChange>[]): { url: string; valueString: string } => ({
  url: CLAIM_PROVENANCE_DIFF_EXTENSION_URL,
  valueString: JSON.stringify(changes),
});

const provenanceBase = (id: string, recorded: string): Provenance =>
  ({
    resourceType: 'Provenance',
    id,
    recorded,
    activity: { coding: [CLAIM_PROVENANCE_ACTIVITY.update] },
    target: [{ reference: 'Claim/c1' }],
    agent: [{ type: { coding: [CLAIM_PROVENANCE_AGENT_TYPE.human] }, who: { reference: 'Practitioner/u1' } }],
  }) as Provenance;

const practitionerU1: Practitioner = {
  resourceType: 'Practitioner',
  id: 'u1',
  name: [{ given: ['Jane'], family: 'Doe' }],
} as Practitioner;

// getAllFhirSearchPages reads entry (search.mode), total, and unbundle() off each page.
const pagedBundle = (matches: Resource[], includes: Resource[] = []): unknown => ({
  entry: [
    ...matches.map((resource) => ({ resource, search: { mode: 'match' } })),
    ...includes.map((resource) => ({ resource, search: { mode: 'include' } })),
  ],
  total: matches.length,
  unbundle: () => [...matches, ...includes],
});

const makeOystehr = (
  handlers: Record<string, (params?: unknown) => unknown>,
  history: (params: { resourceType: string; id: string; versionId: string }) => Promise<unknown> = () =>
    Promise.reject(new Error('unexpected history read'))
): Oystehr => {
  const search = vi.fn().mockImplementation(({ resourceType }: { resourceType: string }) => {
    const handler = handlers[resourceType];
    if (!handler) return Promise.resolve({ entry: [], total: 0, unbundle: () => [] });
    return Promise.resolve(handler());
  });
  const getPayerByUrl = vi
    .fn()
    .mockResolvedValue({ resourceType: 'Organization', id: 'pay1', name: 'Acme Health' } as Organization);
  return {
    fhir: { search, history: vi.fn().mockImplementation(history) },
    rcm: { getPayerByUrl },
  } as unknown as Oystehr;
};

describe('get-billing-claim-history performEffect', () => {
  it('maps a coverage update into a history entry with the actor resolved from the include', async () => {
    const provenance: Provenance = {
      ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
      target: [{ reference: 'Coverage/cov1' }, { reference: 'Claim/c1' }],
      extension: [diffExtension([{ field: 'memberId', label: 'Member ID', previousValue: 'A', newValue: 'B' }])],
    };
    const oystehr = makeOystehr({ Provenance: () => pagedBundle([provenance], [practitionerU1]) });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      activity: 'Update Coverage',
      actor: { type: 'user' },
      changes: [{ field: 'memberId', label: 'Member ID', previousValue: 'A', newValue: 'B' }],
    });
    expect(entries[0].actor.display).toContain('Doe');
  });

  it('labels raw payment statuses by the notice sign, without claiming a refund settled, and keeps stored labels', async () => {
    const paymentEntry = ({
      id,
      noticeId,
      changes,
    }: {
      id: string;
      noticeId: string;
      changes: Partial<ClaimFieldChange>[];
    }): Provenance => ({
      ...provenanceBase(id, '2026-06-01T10:00:00Z'),
      target: [
        {
          reference: `PaymentNotice/${noticeId}`,
        },
        {
          reference: 'Claim/c1',
        },
      ],
      extension: [diffExtension(changes)],
    });
    const created = (status: string): Partial<ClaimFieldChange>[] => [
      {
        field: 'status',
        label: 'Status',
        previousValue: null,
        newValue: status,
      },
    ];
    const voided: Partial<ClaimFieldChange>[] = [
      {
        field: 'status',
        label: 'Status',
        previousValue: 'active',
        newValue: 'cancelled',
      },
    ];
    const settled: Partial<ClaimFieldChange>[] = [
      {
        field: 'status',
        label: 'Status',
        previousValue: 'Refund pending',
        newValue: 'Refunded',
      },
    ];
    const notice = (id: string, amount: number): PaymentNotice =>
      ({
        resourceType: 'PaymentNotice',
        id,
        status: 'active',
        amount: {
          value: amount,
          currency: 'USD',
        },
      }) as PaymentNotice;
    const oystehr = makeOystehr({
      Provenance: () =>
        pagedBundle(
          [
            paymentEntry({
              id: 'paid',
              noticeId: 'pn-payment',
              changes: created('active'),
            }),
            paymentEntry({
              id: 'payment-voided',
              noticeId: 'pn-payment',
              changes: voided,
            }),
            paymentEntry({
              id: 'refund',
              noticeId: 'pn-refund',
              changes: created('active'),
            }),
            paymentEntry({
              id: 'refund-voided',
              noticeId: 'pn-refund',
              changes: voided,
            }),
            paymentEntry({
              id: 'refund-settled',
              noticeId: 'pn-refund',
              changes: settled,
            }),
            paymentEntry({
              id: 'unknown',
              noticeId: 'pn-payment',
              changes: created('on-hold'),
            }),
          ],
          [practitionerU1]
        ),
      PaymentNotice: () => pagedBundle([notice('pn-payment', 50), notice('pn-refund', -20)]),
    });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

    const statusChange = (id: string): Pick<ClaimFieldChange, 'previousValue' | 'newValue'> | undefined => {
      const change = entries.find((entry) => entry.id === id)?.changes.find(({ field }) => field === 'status');
      return (
        change && {
          previousValue: change.previousValue,
          newValue: change.newValue,
        }
      );
    };
    expect(statusChange('paid')).toEqual({
      previousValue: null,
      newValue: 'Paid',
    });
    expect(statusChange('payment-voided')).toEqual({
      previousValue: 'Paid',
      newValue: 'Cancelled',
    });
    expect(statusChange('refund')).toEqual({
      previousValue: null,
      newValue: 'Refund',
    });
    expect(statusChange('refund-voided')).toEqual({
      previousValue: 'Refund',
      newValue: 'Cancelled',
    });
    expect(statusChange('refund-settled')).toEqual({
      previousValue: 'Refund pending',
      newValue: 'Refunded',
    });
    expect(statusChange('unknown')).toEqual({
      previousValue: null,
      newValue: 'on-hold',
    });
  });

  it("keeps a payment's stored status and warns when its notice isn't found", async () => {
    const provenance: Provenance = {
      ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
      target: [
        {
          reference: 'PaymentNotice/pn-gone',
        },
        {
          reference: 'Claim/c1',
        },
      ],
      extension: [
        diffExtension([
          {
            field: 'status',
            label: 'Status',
            previousValue: null,
            newValue: 'active',
          },
        ]),
      ],
    };
    const oystehr = makeOystehr({ Provenance: () => pagedBundle([provenance], [practitionerU1]) });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: { ENVIRONMENT: 'staging' } });

    expect(entries[0].changes[0]).toMatchObject({
      newValue: 'active',
    });
    expect(captureMessageMock).toHaveBeenCalledWith('Claim history references PaymentNotices that were not found', {
      level: 'warning',
      extra: {
        paymentNoticeIds: ['pn-gone'],
      },
      tags: undefined,
    });
  });

  it('leaves a status change on anything but a payment as stored', async () => {
    const provenance: Provenance = {
      ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
      extension: [
        diffExtension([
          {
            field: 'status',
            label: 'Status',
            previousValue: 'draft',
            newValue: 'active',
          },
        ]),
      ],
    };
    const oystehr = makeOystehr({ Provenance: () => pagedBundle([provenance], [practitionerU1]) });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

    expect(entries[0].changes[0]).toMatchObject({
      previousValue: 'draft',
      newValue: 'active',
    });
  });

  it('maps a note provenance into an entry carrying the message and no changes', async () => {
    const provenance: Provenance = {
      ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
      activity: {
        coding: [CLAIM_PROVENANCE_ACTIVITY.note],
      },
      extension: [
        diffExtension([]),
        {
          url: CLAIM_PROVENANCE_NOTE_EXTENSION_URL,
          valueString: 'Called payer, claim is on hold pending medical records',
        },
      ],
    };
    const oystehr = makeOystehr({ Provenance: () => pagedBundle([provenance], [practitionerU1]) });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      activity: 'Note',
      message: 'Called payer, claim is on hold pending medical records',
      changes: [],
      actor: {
        type: 'user',
      },
    });
    expect(entries[0].actor.display).toContain('Doe');
    // An empty change set on a note is expected, not a data anomaly.
    expect(captureExceptionMock).not.toHaveBeenCalled();
  });

  it('leaves message unset on a non-note entry', async () => {
    const provenance: Provenance = {
      ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
      extension: [
        diffExtension([
          {
            field: 'memberId',
            label: 'Member ID',
            previousValue: 'A',
            newValue: 'B',
          },
        ]),
      ],
    };
    const oystehr = makeOystehr({ Provenance: () => pagedBundle([provenance], [practitionerU1]) });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

    expect(entries[0].message).toBeUndefined();
  });

  describe('claim-submission errors', () => {
    const raw =
      '"Claim.insurance[sequence=2].coverage.extension[https://extensions.fhir.oystehr.com/rcm-claim-insurance-type]" is undefined';
    const errorProvenance: Provenance = {
      ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
      activity: { coding: [CLAIM_PROVENANCE_ACTIVITY.submit] },
      entity: [{ role: 'revision', what: { reference: 'Claim/c1/_history/3' } }],
      extension: [
        diffExtension([
          { field: CLAIM_SUBMISSION_ERROR_FIELD, label: 'Error', previousValue: null, newValue: raw },
          { field: CLAIM_SUBMISSION_ERROR_FIELD, label: 'Error', previousValue: null, newValue: 'Duplicate code' },
          { field: 'memberId', label: 'Member ID', previousValue: null, newValue: '"Claim.x" is undefined' },
        ]),
      ],
    };
    // The claim as submitted: its focal (primary) coverage carries sequence 2.
    const submittedClaim = {
      resourceType: 'Claim',
      id: 'c1',
      insurance: [
        { sequence: 1, focal: false, coverage: { reference: 'Coverage/secondary' } },
        { sequence: 2, focal: true, coverage: { reference: 'Coverage/primary' } },
      ],
    };

    it('describes a stored error against the claim version it was recorded on and keeps the raw text', async () => {
      const history = vi.fn().mockResolvedValue(submittedClaim);
      const oystehr = makeOystehr({ Provenance: () => pagedBundle([errorProvenance], []) }, history);

      const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

      expect(history).toHaveBeenCalledWith({ resourceType: 'Claim', id: 'c1', versionId: '3' });
      expect(entries[0].changes).toEqual([
        {
          field: CLAIM_SUBMISSION_ERROR_FIELD,
          label: 'Error',
          previousValue: null,
          newValue: 'Primary Insurance: Plan Type is missing',
          detail: raw,
        },
        // Text the mapping doesn't recognize, and non-error fields, pass through untouched.
        { field: CLAIM_SUBMISSION_ERROR_FIELD, label: 'Error', previousValue: null, newValue: 'Duplicate code' },
        { field: 'memberId', label: 'Member ID', previousValue: null, newValue: '"Claim.x" is undefined' },
      ]);
    });

    it('falls back to the raw sequence and reports it when the claim version cannot be read', async () => {
      const oystehr = makeOystehr({ Provenance: () => pagedBundle([errorProvenance], []) });

      const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

      expect(entries[0].changes[0]).toMatchObject({
        newValue: 'Insurance with sequence 2: Plan Type is missing',
        detail: raw,
      });
      expect(captureExceptionMock).toHaveBeenCalledTimes(1);
    });

    it('reads no claim version when the history has no submission errors', async () => {
      const history = vi.fn();
      const provenance: Provenance = {
        ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
        entity: [{ role: 'revision', what: { reference: 'Claim/c1/_history/3' } }],
        extension: [diffExtension([{ field: 'memberId', label: 'Member ID', previousValue: 'A', newValue: 'B' }])],
      };
      const oystehr = makeOystehr({ Provenance: () => pagedBundle([provenance], []) }, history);

      await performEffect(oystehr, { claimId: 'c1', secrets: {} });

      expect(history).not.toHaveBeenCalled();
    });

    // A submission-error provenance recorded on claim version `version`.
    const errorAt = (version: number, message: string): Provenance => ({
      ...provenanceBase(`prov${version}`, '2026-06-01T10:00:00Z'),
      activity: { coding: [CLAIM_PROVENANCE_ACTIVITY.submit] },
      entity: [{ role: 'revision', what: { reference: `Claim/c1/_history/${version}` } }],
      extension: [
        diffExtension([
          { field: CLAIM_SUBMISSION_ERROR_FIELD, label: 'Error', previousValue: null, newValue: message },
        ]),
      ],
    });

    it('leaves a malformed (non-string) stored error as stored instead of failing the history', async () => {
      const history = vi.fn();
      const provenances = [errorAt(1, 42 as unknown as string), errorAt(2, raw)];
      const oystehr = makeOystehr({ Provenance: () => pagedBundle(provenances, []) }, history);

      const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

      expect(entries.find((entry) => entry.id === 'prov1')?.changes[0]).toEqual({
        field: CLAIM_SUBMISSION_ERROR_FIELD,
        label: 'Error',
        previousValue: null,
        newValue: 42,
      });
      expect(entries.find((entry) => entry.id === 'prov2')?.changes[0]).toMatchObject({
        newValue: 'Insurance with sequence 2: Plan Type is missing',
        detail: raw,
      });
    });

    it('reads no claim version for errors whose description does not depend on the claim', async () => {
      const history = vi.fn();
      const provenances = [
        errorAt(1, 'Duplicate diagnosis code'),
        errorAt(2, 'Rule "Submit" failed: payer is on hold'),
        errorAt(3, '"Claim.patient.birthDate" is undefined'),
      ];
      const oystehr = makeOystehr({ Provenance: () => pagedBundle(provenances, []) }, history);

      const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

      expect(history).not.toHaveBeenCalled();
      expect(entries.find((entry) => entry.id === 'prov3')?.changes[0].newValue).toBe(
        'Patient: Date of Birth is missing'
      );
    });

    it('reads only a few claim versions at a time', async () => {
      let inFlight = 0;
      let maxInFlight = 0;
      const history = vi.fn(async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 1));
        inFlight--;
        return submittedClaim;
      });
      const provenances = Array.from({ length: 20 }, (_, i) => errorAt(i + 1, raw));
      const oystehr = makeOystehr({ Provenance: () => pagedBundle(provenances, []) }, history);

      await performEffect(oystehr, { claimId: 'c1', secrets: {} });

      expect(history).toHaveBeenCalledTimes(20);
      expect(maxInFlight).toBeLessThanOrEqual(5);
    });
  });

  it('passes a stored rule attribution through to the entry verbatim', async () => {
    const rule: ClaimHistoryRuleRef = { id: 'rule-1', name: 'Normalize member IDs', engine: 'claim-submission' };
    const provenance: Provenance = {
      ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
      agent: [{ type: { coding: [CLAIM_PROVENANCE_AGENT_TYPE.system] }, who: { reference: 'Device/d1' } }],
      extension: [
        diffExtension([
          { field: 'memberId', label: 'Member ID', previousValue: 'A', newValue: 'B', rule },
          { field: 'status', label: 'Status', previousValue: 'draft', newValue: 'active' },
        ]),
      ],
    };
    const oystehr = makeOystehr({ Provenance: () => pagedBundle([provenance], []) });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

    expect(entries[0].changes).toEqual([
      { field: 'memberId', label: 'Member ID', previousValue: 'A', newValue: 'B', rule },
      { field: 'status', label: 'Status', previousValue: 'draft', newValue: 'active' },
    ]);
  });

  it('attributes a Device agent as a system actor and sorts newest first', async () => {
    const older: Provenance = {
      ...provenanceBase('old', '2026-05-01T10:00:00Z'),
      activity: { coding: [CLAIM_PROVENANCE_ACTIVITY.create] },
      extension: [diffExtension([])],
    };
    const newer: Provenance = {
      ...provenanceBase('new', '2026-06-15T10:00:00Z'),
      activity: { coding: [CLAIM_PROVENANCE_ACTIVITY.statusChange] },
      agent: [{ type: { coding: [CLAIM_PROVENANCE_AGENT_TYPE.system] }, who: { reference: 'Device/d1' } }],
      extension: [
        diffExtension([{ field: 'status.arStage', label: 'AR Stage', previousValue: null, newValue: 'Patient AR' }]),
      ],
    };
    const oystehr = makeOystehr({ Provenance: () => pagedBundle([older, newer], [practitionerU1]) });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

    expect(entries.map((e) => e.id)).toEqual(['new', 'old']);
    expect(entries[0].activity).toBe('Status change');
    expect(entries[0].actor).toMatchObject({ type: 'system', display: CLAIM_RULES_ENGINE_DEVICE_NAME });
    expect(entries[1].activity).toBe('Create Claim');
  });

  it.each([
    ['PaymentNotice/pn1', CLAIM_PROVENANCE_ACTIVITY.create, 'Create Payment'],
    ['DocumentReference/d1', CLAIM_PROVENANCE_ACTIVITY.delete, 'Delete Attachment'],
  ])('labels a change to %s', async (targetReference, activity, expected) => {
    const provenance: Provenance = {
      ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
      activity: {
        coding: [activity],
      },
      target: [
        {
          reference: targetReference,
        },
        {
          reference: 'Claim/c1',
        },
      ],
      extension: [diffExtension([])],
    };
    const oystehr = makeOystehr({
      Provenance: () => pagedBundle([provenance], [practitionerU1]),
    });

    const { entries } = await performEffect(oystehr, {
      claimId: 'c1',
      secrets: {},
    });

    expect(entries[0].activity).toBe(expected);
  });

  it('links provider references to their master screens and keeps write-time display values', async () => {
    const providerWorkingCopy: Practitioner = {
      resourceType: 'Practitioner',
      id: 'wc1',
      name: [{ given: ['John'], family: 'Smith' }],
      extension: [{ url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: 'Practitioner/master1' } }],
    } as Practitioner;
    const provenance: Provenance = {
      ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
      extension: [
        diffExtension([
          {
            field: 'billingProvider',
            label: 'Billing Provider',
            previousValue: null,
            newValue: 'John Smith',
            newRef: 'Practitioner/wc1',
          },
        ]),
      ],
    };
    const oystehr = makeOystehr({
      Provenance: () => pagedBundle([provenance], [practitionerU1]),
      Practitioner: () => ({ unbundle: () => [providerWorkingCopy] }),
    });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

    const change = entries[0].changes[0];
    expect(change.newValue).toBe('John Smith');
    // Links to the master resource behind the working copy, on the billing-providers screen.
    expect(change.newLink).toEqual({ screen: 'billing-providers', id: 'master1' });
  });

  it('resolves a payer name as a fallback when the stored value is a raw payer URL', async () => {
    const provenance: Provenance = {
      ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
      extension: [
        diffExtension([
          { field: 'payer', label: 'Payer', previousValue: null, newValue: PAYER_URL, newRef: PAYER_URL },
        ]),
      ],
    };
    const oystehr = makeOystehr({ Provenance: () => pagedBundle([provenance], [practitionerU1]) });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

    expect(entries[0].changes[0].newValue).toBe('Acme Health');
    expect(entries[0].changes[0].newLink).toBeNull();
  });

  it('skips a malformed change set instead of failing the whole request', async () => {
    const bad: Provenance = {
      ...provenanceBase('bad', '2026-06-02T10:00:00Z'),
      extension: [{ url: CLAIM_PROVENANCE_DIFF_EXTENSION_URL, valueString: 'not json {' }],
    };
    const good: Provenance = {
      ...provenanceBase('good', '2026-06-01T10:00:00Z'),
      extension: [diffExtension([{ field: 'memberId', label: 'Member ID', previousValue: 'A', newValue: 'B' }])],
    };
    const oystehr = makeOystehr({ Provenance: () => pagedBundle([bad, good], [practitionerU1]) });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: { ENVIRONMENT: 'staging' } });

    expect(entries).toHaveLength(2);
    expect(entries.find((e) => e.id === 'bad')?.changes).toEqual([]);
    expect(entries.find((e) => e.id === 'good')?.changes).toHaveLength(1);
    // A malformed change set is skipped gracefully but reported to Sentry for observability.
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
  });

  it('reports to Sentry when a Provenance is missing expected fields but still returns an entry', async () => {
    const malformed = {
      resourceType: 'Provenance',
      id: 'prov1',
      // recorded, activity, target, and agent are all absent — a real defect in a claim-history record.
      extension: [diffExtension([{ field: 'memberId', label: 'Member ID', previousValue: 'A', newValue: 'B' }])],
    } as Provenance;
    const oystehr = makeOystehr({ Provenance: () => pagedBundle([malformed]) });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: { ENVIRONMENT: 'staging' } });

    // Graceful: the entry is still returned (with its changes) rather than crashing the view.
    expect(entries).toHaveLength(1);
    expect(entries[0].changes).toHaveLength(1);
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
    const reported = captureExceptionMock.mock.calls[0][0] as Error;
    expect(reported.message).toContain('missing');
  });

  it('human agent has higher priority', async () => {
    const provenance: Provenance = {
      ...provenanceBase('provenance', '2026-06-15T10:00:00Z'),
      activity: { coding: [CLAIM_PROVENANCE_ACTIVITY.statusChange] },
      agent: [
        { type: { coding: [CLAIM_PROVENANCE_AGENT_TYPE.system] }, who: { reference: 'Device/d1' } },
        { type: { coding: [CLAIM_PROVENANCE_AGENT_TYPE.human] }, who: { reference: 'Practitioner/u1' } },
      ],
      extension: [
        diffExtension([{ field: 'status.arStage', label: 'AR Stage', previousValue: null, newValue: 'Patient AR' }]),
      ],
    };
    const oystehr = makeOystehr({ Provenance: () => pagedBundle([provenance], [practitionerU1]) });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });
    expect(entries[0].actor.display).toContain('Doe');
  });

  it('maps an acknowledgment provenance into an entry carrying the event and no note', async () => {
    const acknowledgment = {
      source: 'claimmd',
      entityName: 'CIGNA',
      entityKind: 'payer',
      message: "Code 21 - Forwarded to entity's internal adjudication system.",
      messageId: 'ACK',
      responseId: 'id:9001',
      batchId: '20260805123456789',
      clearinghouseClaimId: '48213765',
      payerClaimControlNumber: '762839104822',
      eventTime: '2026-08-06T12:47:00.000Z',
    };
    const provenance: Provenance = {
      ...provenanceBase('prov1', acknowledgment.eventTime),
      activity: {
        coding: [CLAIM_PROVENANCE_ACTIVITY.acknowledgment],
      },
      target: [
        {
          reference: 'ClaimResponse/cr1',
        },
        {
          reference: 'Claim/c1',
        },
      ],
      extension: [
        diffExtension([
          {
            field: 'acknowledgment.account:id:9001',
            label: 'CIGNA',
            previousValue: null,
            newValue: acknowledgment.message,
          },
        ]),
        {
          url: CLAIM_PROVENANCE_ACKNOWLEDGMENT_EXTENSION_URL,
          valueString: JSON.stringify(acknowledgment),
        },
      ],
    };
    const oystehr = makeOystehr({ Provenance: () => pagedBundle([provenance], [practitionerU1]) });

    const { entries } = await performEffect(oystehr, {
      claimId: 'c1',
      secrets: {},
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      activity: 'Acknowledgment',
      recorded: acknowledgment.eventTime,
      acknowledgment,
    });
    // The notes drawer keys off `message`, so an acknowledgment must never populate it.
    expect(entries[0].message).toBeUndefined();
  });

  it.each([
    ['the wrong shape', '{"entityName":"CIGNA"}'],
    ['not json at all', 'not json'],
  ])('still renders the history row when the stored acknowledgment is %s', async (_label, stored) => {
    const provenance: Provenance = {
      ...provenanceBase('prov1', '2026-08-06T12:47:00.000Z'),
      activity: {
        coding: [CLAIM_PROVENANCE_ACTIVITY.acknowledgment],
      },
      target: [
        { reference: 'ClaimResponse/cr1' },
        {
          reference: 'Claim/c1',
        },
      ],
      extension: [
        diffExtension([
          {
            field: 'acknowledgment.account:id:9001',
            label: 'CIGNA',
            previousValue: null,
            newValue: 'Acknowledged',
          },
        ]),
        {
          url: CLAIM_PROVENANCE_ACKNOWLEDGMENT_EXTENSION_URL,
          valueString: stored,
        },
      ],
    };
    const oystehr = makeOystehr({ Provenance: () => pagedBundle([provenance], [practitionerU1]) });

    const { entries } = await performEffect(oystehr, {
      claimId: 'c1',
      secrets: {},
    });

    expect(entries[0].acknowledgment).toBeUndefined();
    expect(entries[0].changes).toHaveLength(1);
    expect(captureExceptionMock).toHaveBeenCalled();
  });
});

// Records written since the refs moved out of the diff JSON carry them as Provenance.entity entries
// tagged with the linking extension; the reader reattaches them onto the parsed changes.
describe('get-billing-claim-history entity-linked references', () => {
  const changeRefEntity = (
    reference: string,
    marker: string,
    role: 'source' | 'derivation'
  ): NonNullable<Provenance['entity']>[number] => ({
    role,
    what: { reference },
    extension: [{ url: CLAIM_PROVENANCE_CHANGE_REF_URL, valueString: marker }],
  });

  const providerWorkingCopy: Practitioner = {
    resourceType: 'Practitioner',
    id: 'wc1',
    name: [{ given: ['John'], family: 'Smith' }],
    extension: [{ url: SOURCE_IDENTIFIER_SYSTEM, valueReference: { reference: 'Practitioner/master1' } }],
  } as Practitioner;

  it('reconstructs previousRef/newRef from linked entities, keeping write-time values and building links', async () => {
    const provenance: Provenance = {
      ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
      // The prior-version entry carries no linking extension and is ignored by reconstruction.
      entity: [
        { role: 'revision', what: { reference: 'Claim/c1/_history/2' } },
        changeRefEntity('Practitioner/old1', 'billingProvider|previous|0', 'source'),
        changeRefEntity('Practitioner/wc1', 'billingProvider|new|0', 'derivation'),
      ],
      extension: [
        diffExtension([
          {
            field: 'billingProvider',
            label: 'Billing Provider',
            previousValue: 'Old Provider',
            newValue: 'John Smith',
          },
        ]),
      ],
    };
    const oystehr = makeOystehr({
      Provenance: () => pagedBundle([provenance], [practitionerU1]),
      Practitioner: () => ({ unbundle: () => [providerWorkingCopy] }),
    });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

    const change = entries[0].changes[0];
    expect(change.previousRef).toBe('Practitioner/old1');
    expect(change.newRef).toBe('Practitioner/wc1');
    // Display values captured at write time are kept — reconstruction only restores the refs.
    expect(change.previousValue).toBe('Old Provider');
    expect(change.newValue).toBe('John Smith');
    expect(change.newLink).toEqual({ screen: 'billing-providers', id: 'master1' });
  });

  it('re-joins a multi-reference field in index order regardless of entity order', async () => {
    const provenance: Provenance = {
      ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
      entity: [
        changeRefEntity('Coverage/b', 'coverage|new|1', 'derivation'),
        changeRefEntity('Coverage/a', 'coverage|new|0', 'derivation'),
      ],
      extension: [
        diffExtension([{ field: 'coverage', label: 'Coverage', previousValue: null, newValue: 'Cov A, Cov B' }]),
      ],
    };
    const oystehr = makeOystehr({ Provenance: () => pagedBundle([provenance], [practitionerU1]) });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

    expect(entries[0].changes[0].newRef).toBe('Coverage/a, Coverage/b');
    expect(entries[0].changes[0].previousRef).toBeUndefined();
  });

  it('resolves display names for null values whose refs came from entities', async () => {
    // A display-less reference is stored as a null value (never the raw ref, which could have been
    // a urn); the reader resolves the friendly name from the — by then rewritten — entity ref.
    const provenance: Provenance = {
      ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
      entity: [
        changeRefEntity('Practitioner/wc1', 'billingProvider|new|0', 'derivation'),
        changeRefEntity(PAYER_URL, 'payer|new|0', 'derivation'),
      ],
      extension: [
        diffExtension([
          { field: 'billingProvider', label: 'Billing Provider', previousValue: null, newValue: null },
          { field: 'payer', label: 'Payer', previousValue: null, newValue: null },
        ]),
      ],
    };
    const oystehr = makeOystehr({
      Provenance: () => pagedBundle([provenance], [practitionerU1]),
      Practitioner: () => ({ unbundle: () => [providerWorkingCopy] }),
    });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

    const providerChange = entries[0].changes.find((c) => c.field === 'billingProvider');
    expect(providerChange?.newValue).toBe('Smith, John');
    expect(providerChange?.newLink).toEqual({ screen: 'billing-providers', id: 'master1' });
    const payerChange = entries[0].changes.find((c) => c.field === 'payer');
    expect(payerChange?.newValue).toBe('Acme Health');
    expect(payerChange?.newLink).toBeNull();
  });

  it('leaves inline refs from records written before entity linking untouched', async () => {
    const provenance: Provenance = {
      ...provenanceBase('prov1', '2026-06-01T10:00:00Z'),
      entity: [changeRefEntity('Practitioner/other', 'billingProvider|new|0', 'derivation')],
      extension: [
        diffExtension([
          {
            field: 'billingProvider',
            label: 'Billing Provider',
            previousValue: null,
            newValue: 'John Smith',
            newRef: 'Practitioner/wc1',
          },
        ]),
      ],
    };
    const oystehr = makeOystehr({
      Provenance: () => pagedBundle([provenance], [practitionerU1]),
      Practitioner: () => ({ unbundle: () => [providerWorkingCopy] }),
    });

    const { entries } = await performEffect(oystehr, { claimId: 'c1', secrets: {} });

    expect(entries[0].changes[0].newRef).toBe('Practitioner/wc1');
    expect(entries[0].changes[0].newValue).toBe('John Smith');
  });
});
