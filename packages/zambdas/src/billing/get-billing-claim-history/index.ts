import Oystehr from '@oystehr/sdk';
import { APIGatewayProxyResult } from 'aws-lambda';
import { Claim, Device, Location, Organization, PaymentNotice, Practitioner, Provenance } from 'fhir/r4b';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getCoding } from 'utils/lib/fhir/helpers';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { isPayerUrl } from 'utils/lib/helpers/helpers';
import {
  claimSubmissionErrorNeedsClaim,
  describeClaimSubmissionError,
} from 'utils/lib/helpers/rcm/claim-submission-error';
import { paymentStatusLabel } from 'utils/lib/helpers/rcm/payment-status';
import { getOptionalSecret, SecretsKeys } from 'utils/lib/secrets';
import { GetClaimHistoryInputSchema } from 'utils/lib/types/data/billing/billing.schemas';
import {
  CLAIM_HISTORY_RESOURCE_LABELS,
  CLAIM_PROVENANCE_ACTIVITY_CODES,
  CLAIM_PROVENANCE_AGENT_TYPE,
  CLAIM_PROVENANCE_AGENT_TYPE_SYSTEM,
  CLAIM_PROVENANCE_CHANGE_REF_URL,
  CLAIM_PROVENANCE_DIFF_EXTENSION_URL,
  CLAIM_PROVENANCE_NOTE_EXTENSION_URL,
  CLAIM_RULES_ENGINE_DEVICE_NAME,
  CLAIM_SUBMISSION_ERROR_FIELD,
  ClaimAcknowledgmentEvent,
  ClaimFieldChange,
  ClaimHistoryEntry,
  ClaimHistoryLink,
  GetClaimHistoryResponse,
} from 'utils/lib/types/data/billing/claim-history';
import { mapWithConcurrency } from 'utils/lib/utils/concurrency';
import { checkOrCreateM2MClientToken } from '../../shared/auth';
import { sendErrors, sendWarning } from '../../shared/errors';
import { wrapHandler } from '../../shared/sentry';
import { ZambdaInput } from '../../shared/types/common';
import { ValidatedZambdaInput, validateWithSchema } from '../../shared/validation';
import { parseStoredAcknowledgment } from '../claim-acknowledgments';
import {
  copySourceId,
  createBillingClient,
  fhirName,
  payerDisplay,
  resolvePayersByRef,
  resourceDisplayName,
} from '../shared';

type GetClaimHistoryParams = ValidatedZambdaInput<typeof GetClaimHistoryInputSchema>;

let m2mToken: string;
const ZAMBDA_NAME = 'get-billing-claim-history';
// Claim versions read at once to describe submission errors; a claim can fail submission many times.
const CLAIM_REVISION_READ_CONCURRENCY = 5;

// Reference-typed fields that deep-link to a billing-app screen.
const FIELD_SCREEN: Record<string, ClaimHistoryLink['screen']> = {
  billingProvider: 'billing-providers',
  renderingProvider: 'rendering-providers',
  facility: 'service-facilities',
  nonInsurancePayer: 'non-insurance-organizations',
};

export const index = wrapHandler(ZAMBDA_NAME, async (input: ZambdaInput): Promise<APIGatewayProxyResult> => {
  const params = validateWithSchema(GetClaimHistoryInputSchema, input);
  m2mToken = await checkOrCreateM2MClientToken(m2mToken, params.secrets);
  const oystehr = createBillingClient(m2mToken, params.secrets);

  const response = await performEffect(oystehr, params);
  return { statusCode: 200, body: JSON.stringify(response) };
});

export async function performEffect(oystehr: Oystehr, params: GetClaimHistoryParams): Promise<GetClaimHistoryResponse> {
  const { claimId } = params;
  const environment = getOptionalSecret(SecretsKeys.ENVIRONMENT, params.secrets) ?? '';

  // Every claim-history Provenance targets the claim (in addition to the changed resource), so one
  // paginated search returns the complete history — including changes to working copies that were
  // later replaced or removed from the claim.
  const searchResults = await getAllFhirSearchPages<Provenance | Practitioner | Device>(
    {
      resourceType: 'Provenance',
      params: [
        { name: 'target', value: `Claim/${claimId}` },
        { name: '_include', value: 'Provenance:agent' },
      ],
    },
    oystehr
  );

  const provenances = searchResults.filter((r): r is Provenance => r.resourceType === 'Provenance');
  const agentsByRef = new Map<string, Practitioner | Device>();
  searchResults.forEach((r) => {
    if (r.resourceType === 'Practitioner' || r.resourceType === 'Device')
      agentsByRef.set(`${r.resourceType}/${r.id}`, r);
  });

  const paymentAmountsById = await fetchPaymentAmountsById(oystehr, provenances, environment);
  const entries: ClaimHistoryEntry[] = provenances
    .map((provenance) => toHistoryEntry(provenance, agentsByRef, paymentAmountsById, environment))
    // Newest first. Sort here rather than relying on a server-side _sort on `recorded`.
    .sort((a, b) => (a.recorded < b.recorded ? 1 : a.recorded > b.recorded ? -1 : 0));

  await Promise.all([
    attachLinksAndFallbackNames(oystehr, entries),
    describeSubmissionErrors(oystehr, provenances, entries, environment),
  ]);

  return { entries };
}

// Report a claim-history data anomaly to Sentry via the shared, env-guarded reporter. We degrade
// gracefully (never crash the view) but want observability that a Provenance we wrote isn't shaped
// as intended.
function reportAnomaly(message: string, environment: string, cause?: unknown): void {
  const error = cause instanceof Error ? new Error(message, { cause }) : new Error(message);
  void sendErrors(error, environment);
}

function parseChanges(provenance: Provenance, environment: string): ClaimFieldChange[] {
  const diffString = provenance.extension?.find((e) => e.url === CLAIM_PROVENANCE_DIFF_EXTENSION_URL)?.valueString;
  if (!diffString) return [];
  try {
    const parsed = JSON.parse(diffString);
    if (!Array.isArray(parsed)) {
      reportAnomaly(`Claim-history change set is not an array on Provenance/${provenance.id}`, environment);
      return [];
    }
    const changes = parsed as ClaimFieldChange[];
    attachEntityRefs(provenance, changes, environment);
    return changes;
  } catch (err) {
    // One malformed record shouldn't blank the whole history view, but we want to know it happened.
    reportAnomaly(`Malformed change set on Provenance/${provenance.id}`, environment, err);
    return [];
  }
}

// A malformed stored value (not a string) is left as stored rather than failing the whole history.
const isSubmissionError = (change: ClaimFieldChange): boolean =>
  change.field === CLAIM_SUBMISSION_ERROR_FIELD && typeof change.newValue === 'string' && change.newValue !== '';

// Claim-submission errors are stored as the claim service returned them (FHIR paths); rewrite them
// for billers here, on read, so records written before this mapping existed read well too. The
// stored text is kept as detail for support.
//
// The paths pick insurances, service lines and diagnoses by FHIR sequence or array index, which is
// not how the billing app labels them (the focal coverage is primary whatever its sequence; lines show
// their own sequence). Resolve them against the claim version the error was recorded on — the
// Provenance's revision entity, captured right after the failed submission — and fall back to labels
// that name the raw sequence/position when that version can't be read.
async function describeSubmissionErrors(
  oystehr: Oystehr,
  provenances: Provenance[],
  entries: ClaimHistoryEntry[],
  environment: string
): Promise<void> {
  const errorEntries = entries.filter((entry) => entry.changes.some(isSubmissionError));
  if (errorEntries.length === 0) return;

  const provenanceById = new Map(provenances.map((provenance) => [provenance.id, provenance]));
  const revisionOf = (entry: ClaimHistoryEntry): string | undefined =>
    provenanceById.get(entry.id)?.entity?.find((entity) => entity.role === 'revision')?.what?.reference;

  // Only errors that name a claim entry need the claim version they were recorded on; a long history
  // of other failures (duplicate codes, rule failures) reads nothing.
  const revisions = new Set(
    errorEntries
      .filter((entry) =>
        entry.changes.some(
          (change) => isSubmissionError(change) && !!change.newValue && claimSubmissionErrorNeedsClaim(change.newValue)
        )
      )
      .map(revisionOf)
      .filter((ref): ref is string => !!ref)
  );
  const claimsByRevision = new Map<string, Claim>();
  await mapWithConcurrency([...revisions], CLAIM_REVISION_READ_CONCURRENCY, async (revision) => {
    const [resourceType, id, history, versionId] = revision.split('/');
    if (resourceType !== 'Claim' || !id || history !== '_history' || !versionId) return;
    try {
      claimsByRevision.set(revision, await oystehr.fhir.history<Claim>({ resourceType: 'Claim', id, versionId }));
    } catch (err) {
      reportAnomaly(`Could not read ${revision} to describe a claim-submission error`, environment, err);
    }
  });

  for (const entry of errorEntries) {
    const revision = revisionOf(entry);
    const claim = revision ? claimsByRevision.get(revision) : undefined;
    for (const change of entry.changes) {
      if (!isSubmissionError(change) || !change.newValue) continue;
      const described = describeClaimSubmissionError(change.newValue, claim);
      if (described === change.newValue) continue;
      change.detail = change.newValue;
      change.newValue = described;
    }
  }
}

function parseAcknowledgment(provenance: Provenance, environment: string): ClaimAcknowledgmentEvent | undefined {
  const stored = parseStoredAcknowledgment(provenance);
  if (stored.kind === 'invalid') {
    reportAnomaly(`Malformed acknowledgment on Provenance/${provenance.id}`, environment, stored.error);
  }
  return stored.kind === 'parsed' ? stored.event : undefined;
}

// The raw references behind reference-typed changes are stored as Provenance.entity entries tagged
// with the linking extension ('<field>|<previous|new>|<index>' — see provenance.ts), so a creating
// transaction gets them rewritten from urn:uuid to the real ids. Reattach them onto the parsed
// changes, re-joining multi-ref fields with ', ' in index order (the same comma-joined form the
// diff JSON used to carry). Records written before this format keep their inline refs and carry no
// linked entities — an inline ref always wins.
function attachEntityRefs(provenance: Provenance, changes: ClaimFieldChange[], environment: string): void {
  const refsByFieldSide = new Map<string, string[]>();
  for (const entity of provenance.entity ?? []) {
    const marker = entity.extension?.find((e) => e.url === CLAIM_PROVENANCE_CHANGE_REF_URL)?.valueString;
    if (!marker) continue;
    const [field, side, indexString] = marker.split('|');
    const index = Number(indexString);
    const reference = entity.what?.reference;
    if (!reference || !field || (side !== 'previous' && side !== 'new') || !Number.isInteger(index) || index < 0) {
      reportAnomaly(`Malformed change-ref entity '${marker}' on Provenance/${provenance.id}`, environment);
      continue;
    }
    const key = `${field}|${side}`;
    const refs = refsByFieldSide.get(key) ?? [];
    refs[index] = reference;
    refsByFieldSide.set(key, refs);
  }
  if (refsByFieldSide.size === 0) return;

  const joinedRefs = (field: string, side: 'previous' | 'new'): string | undefined => {
    const refs = refsByFieldSide.get(`${field}|${side}`);
    return refs ? refs.filter(Boolean).join(', ') : undefined;
  };
  for (const change of changes) {
    if (!change.previousRef) {
      const previousRef = joinedRefs(change.field, 'previous');
      if (previousRef) change.previousRef = previousRef;
    }
    if (!change.newRef) {
      const newRef = joinedRefs(change.field, 'new');
      if (newRef) change.newRef = newRef;
    }
  }
}

async function fetchPaymentAmountsById(
  oystehr: Oystehr,
  provenances: Provenance[],
  environment: string
): Promise<Map<string, number>> {
  const paymentNoticeIds = [
    ...new Set(
      provenances
        .map((provenance) => getIdFromReference(provenance.target?.[0]?.reference, 'PaymentNotice'))
        .filter((id): id is string => !!id)
    ),
  ];
  if (paymentNoticeIds.length === 0) return new Map();
  const notices = await getAllFhirSearchPages<PaymentNotice>(
    {
      resourceType: 'PaymentNotice',
      params: [
        {
          name: '_id',
          value: paymentNoticeIds.join(','),
        },
      ],
    },
    oystehr
  );
  const amountsById = new Map(notices.map((notice) => [notice.id ?? '', notice.amount?.value ?? 0]));
  const missingIds = paymentNoticeIds.filter((id) => !amountsById.has(id));
  if (missingIds.length > 0) {
    sendWarning('Claim history references PaymentNotices that were not found', environment, {
      paymentNoticeIds: missingIds,
    });
  }
  return amountsById;
}

function toHistoryEntry(
  provenance: Provenance,
  agentsByRef: Map<string, Practitioner | Device>,
  paymentAmountsById: Map<string, number>,
  environment: string
): ClaimHistoryEntry {
  const activityCode = provenance.activity?.coding?.[0]?.code;
  // target[0] is the changed resource (the claim itself is appended as a second target).
  const targetRef = provenance.target?.[0]?.reference;
  // Take a human agent if it's present
  const agent =
    provenance.agent?.find(
      (agent) =>
        getCoding(agent.type, CLAIM_PROVENANCE_AGENT_TYPE_SYSTEM)?.code === CLAIM_PROVENANCE_AGENT_TYPE.human.code
    ) ?? provenance.agent?.[0];
  const agentRef = agent?.who?.reference;
  const agentTypeCode = agent?.type?.coding?.[0]?.code;

  // Our writer always sets these; a claim-history Provenance missing them is a real defect, not a
  // routine optional-field case — surface it rather than silently rendering blanks.
  const missing = [
    !provenance.recorded && 'recorded',
    !activityCode && 'activity.coding',
    !targetRef && 'target.reference',
    !agentRef && 'agent.who.reference',
  ].filter((f): f is string => !!f);
  if (missing.length > 0) {
    reportAnomaly(`Claim-history Provenance/${provenance.id} is missing: ${missing.join(', ')}`, environment);
  }

  const resourceType = targetRef?.split('/')[0] ?? '';
  const message = provenance.extension?.find((e) => e.url === CLAIM_PROVENANCE_NOTE_EXTENSION_URL)?.valueString;
  const acknowledgment = parseAcknowledgment(provenance, environment);
  const changes = parseChanges(provenance, environment);
  const paymentAmount = paymentAmountsById.get(getIdFromReference(targetRef, 'PaymentNotice') ?? '');
  return {
    id: provenance.id ?? '',
    recorded: provenance.recorded ?? '',
    activity: activityDisplay(activityCode ?? '', resourceType),
    actor: {
      display: actorDisplay(agentsByRef.get(agentRef ?? ''), agentRef ?? ''),
      type: agentTypeCode === 'system' ? 'system' : 'user',
    },
    changes: paymentAmount === undefined ? changes : labelPaymentStatuses(changes, paymentAmount),
    ...(message ? { message } : {}),
    ...(acknowledgment ? { acknowledgment } : {}),
  };
}

// Older entries store the raw status, which can't tell whether a refund had settled.
function labelPaymentStatuses(changes: ClaimFieldChange[], amount: number): ClaimFieldChange[] {
  const label = (status: string | null): string | null =>
    status
      ? paymentStatusLabel({
          status,
          amount,
        })
      : status;
  return changes.map((change) =>
    change.field === 'status'
      ? {
          ...change,
          previousValue: label(change.previousValue),
          newValue: label(change.newValue),
        }
      : change
  );
}

// Values are display strings captured at write time; this pass only (a) attaches screen links for
// provider/facility references (via the master resource behind each working copy) and (b) resolves a
// friendly name for any value whose display was missing at write time — stored as the raw reference
// by older records, as null (with the ref in a linked entity) by newer ones.
async function attachLinksAndFallbackNames(oystehr: Oystehr, entries: ClaimHistoryEntry[]): Promise<void> {
  const resourceIdsByType: Record<string, Set<string>> = {
    Practitioner: new Set(),
    Organization: new Set(),
    Location: new Set(),
  };
  const payerUrls = new Set<string>();

  const collectRef = (ref: string | undefined): void => {
    if (!ref) return;
    if (isPayerUrl(ref)) {
      payerUrls.add(ref);
      return;
    }
    const [type, id] = ref.split('/');
    if (id && resourceIdsByType[type]) resourceIdsByType[type].add(id);
  };

  for (const entry of entries) {
    for (const change of entry.changes) {
      collectRef(change.previousRef);
      collectRef(change.newRef);
    }
  }

  const resourcesByRef = new Map<string, Practitioner | Organization | Location>();
  const [payersByRef] = await Promise.all([
    resolvePayersByRef(oystehr, [...payerUrls]),
    ...Object.keys(resourceIdsByType).map(async (type) => {
      const ids = [...resourceIdsByType[type]];
      if (ids.length === 0) return;
      const found = (
        await oystehr.fhir.search<Practitioner | Organization | Location>({
          resourceType: type as 'Practitioner' | 'Organization' | 'Location',
          params: [{ name: '_id', value: ids.join(',') }],
        })
      ).unbundle();
      found.forEach((r) => {
        if (r.id) resourcesByRef.set(`${r.resourceType}/${r.id}`, r);
      });
    }),
  ]);

  const enrich = (
    field: string,
    value: string | null,
    ref: string | undefined
  ): { value: string | null; link: ClaimHistoryLink | null } => {
    if (!ref) return { value, link: null };
    const displayMissing = value === ref || value == null;
    if (isPayerUrl(ref)) {
      const resolved = displayMissing ? payerDisplay(payersByRef.get(ref)) ?? value : value;
      return { value: resolved, link: null };
    }
    const resource = resourcesByRef.get(ref);
    const resolved = displayMissing && resource ? resourceDisplayName(resource) || value : value;
    const screen = FIELD_SCREEN[field];
    // The master resource behind a working copy, so links open the canonical record the provider /
    // facility screens manage rather than the per-claim copy.
    const linkId = resource ? copySourceId(resource) ?? resource.id : undefined;
    return { value: resolved, link: screen && linkId ? { screen, id: linkId } : null };
  };

  for (const entry of entries) {
    for (const change of entry.changes) {
      if (!change.previousRef && !change.newRef) continue;
      const previous = enrich(change.field, change.previousValue, change.previousRef);
      const next = enrich(change.field, change.newValue, change.newRef);
      change.previousValue = previous.value;
      change.previousLink = previous.link;
      change.newValue = next.value;
      change.newLink = next.link;
    }
  }
}

function activityDisplay(code: string, resourceType: string): string {
  const label = CLAIM_HISTORY_RESOURCE_LABELS[resourceType] ?? resourceType ?? 'Resource';
  switch (code) {
    case CLAIM_PROVENANCE_ACTIVITY_CODES.create:
      return `Create ${label}`;
    case CLAIM_PROVENANCE_ACTIVITY_CODES.update:
      return `Update ${label}`;
    case CLAIM_PROVENANCE_ACTIVITY_CODES.delete:
      return `Delete ${label}`;
    case CLAIM_PROVENANCE_ACTIVITY_CODES.statusChange:
      return 'Status change';
    case CLAIM_PROVENANCE_ACTIVITY_CODES.tagChange:
      return 'Tag change';
    case CLAIM_PROVENANCE_ACTIVITY_CODES.submit:
      return `Submit ${label}`;
    case CLAIM_PROVENANCE_ACTIVITY_CODES.note:
      return 'Note';
    case CLAIM_PROVENANCE_ACTIVITY_CODES.acknowledgment:
      return 'Acknowledgment';
    default:
      return label;
  }
}

function actorDisplay(actor: Practitioner | Device | undefined, ref: string): string {
  if (!actor) return ref.startsWith('Device/') ? CLAIM_RULES_ENGINE_DEVICE_NAME : ref || 'Unknown';
  if (actor.resourceType === 'Practitioner') return fhirName(actor) || ref;
  return actor.deviceName?.[0]?.name ?? CLAIM_RULES_ENGINE_DEVICE_NAME;
}
