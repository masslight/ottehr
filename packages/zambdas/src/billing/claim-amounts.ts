import Oystehr, { SearchParam } from '@oystehr/sdk';
import {
  Claim,
  ClaimResponse,
  ClaimResponseItemAdjudication,
  FhirResource,
  Invoice,
  PaymentNotice,
  PaymentReconciliation,
  Provenance,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import {
  getBillingInvoiceClaims,
  getPaymentNoticeInvoiceId,
  NIO_INVOICE_PAYMENT_ID_SYSTEM,
  PAYMENT_REFERENCE_IDENTIFIER_SYSTEM,
} from 'utils/lib/fhir/billing-invoice';
import { chunkThings } from 'utils/lib/fhir/chat';
import { CLAIM_STATUS_RESPONSE_EVENT_SYSTEM, PAYMENT_METHOD_EXTENSION_URL } from 'utils/lib/fhir/constants';
import { getContainedReconciliation } from 'utils/lib/fhir/payments';
import { getIdFromReference } from 'utils/lib/fhir/reference';
import { ottehrIdentifierSystem } from 'utils/lib/fhir/systemUrls';
import { extractPayerIdFromUrl } from 'utils/lib/helpers/helpers';
import {
  ERA_VOID_STATUS,
  X12_ADJUSTMENT_GROUP_CODE,
  X12AdjustmentGroupCode,
} from 'utils/lib/types/data/billing/billing.constants';
import { ClaimNioPayment, ClaimPatientPayment, ClaimRemitAdjustment } from 'utils/lib/types/data/billing/billing.types';
import { mapWithConcurrency } from 'utils/lib/utils/concurrency';
import { roundNumberToDecimalPlaces } from 'utils/lib/utils/convert';
import { fetchAllPages } from '../shared/fhir';
import { PATIENT_PAYMENT_IDENTIFIER_FILTER, paymentNoticeClaimId } from './payments';
import { ERA_STATUS_CODE_EXTENSION, isEraProcessingProvenance } from './shared';

export const OYSTEHR_INPATIENT_REMARK_CODE_EXTENSION_PREFIX =
  'https://extensions.fhir.oystehr.com/era-inpatient-remark-code-';
export const OYSTEHR_OUTPATIENT_REMARK_CODE_EXTENSION_PREFIX =
  'https://extensions.fhir.oystehr.com/era-outpatient-remark-code-';
export const OYSTEHR_ADJUDICATION_SYSTEM = 'https://terminology.fhir.oystehr.com/CodeSystem/adjudication';
export const X12_ADJUSTMENT_GROUP_SYSTEM = 'https://x12.org/codes/claim-adjustment-group-codes';
export const ADJUDICATION_CODES = {
  PAID: 'paid',
  ALLOWED: 'allowed',
  ALLOWED_X12: 'B6',
  CHARGE: 'charge',
} as const;
export const ADJUSTMENT_GROUP_PATIENT_RESPONSIBILITY = X12_ADJUSTMENT_GROUP_CODE.patientResponsibility;

export interface ClaimResponseAmounts {
  payerId: string;
  paid: number;
  // undefined = the ClaimResponse carries no allowed data (distinct from an explicit 0)
  allowed: number | undefined;
  // undefined = the ClaimResponse carries no PR adjustments, so what the patient owes can't be read off it
  patientResp: number | undefined;
}

export interface ClaimPaymentSummary {
  allowed: number;
  insurancePaid: number;
  patientResp: number | null;
  patientPaid: number;
  nioPaid: number;
  writeOffsTotal: number;
  balance: number;
  adjudicated: boolean;
}

export function claimResponseRemarkCodes(claimResponse: ClaimResponse): string[] {
  return (claimResponse.extension ?? [])
    .filter(
      (ext) =>
        ext.url.startsWith(OYSTEHR_INPATIENT_REMARK_CODE_EXTENSION_PREFIX) ||
        ext.url.startsWith(OYSTEHR_OUTPATIENT_REMARK_CODE_EXTENSION_PREFIX)
    )
    .map((ext) => ext.valueString)
    .filter((val): val is string => !!val);
}

export function claimResponseItemAdjudications(claimResponse: ClaimResponse): ClaimResponseItemAdjudication[] {
  return (claimResponse.item ?? []).flatMap((item) => item.adjudication ?? []);
}

export function claimResponseClaimLevelAdjudications(claimResponse: ClaimResponse): ClaimResponseItemAdjudication[] {
  return (claimResponse.addItem ?? []).flatMap((item) => item.adjudication ?? []);
}

export function allAdjudications(claimResponse: ClaimResponse): ClaimResponseItemAdjudication[] {
  return [...claimResponseItemAdjudications(claimResponse), ...claimResponseClaimLevelAdjudications(claimResponse)];
}

function adjudicationCode(adj: ClaimResponseItemAdjudication): string | undefined {
  return adj.category?.coding?.[0]?.code;
}

function sumAmounts(adjudications: ClaimResponseItemAdjudication[]): number {
  return adjudications.reduce((sum, adj) => sum + (adj.amount?.value ?? 0), 0);
}

export function extractClaimResponseAmounts(claimResponse: ClaimResponse): ClaimResponseAmounts {
  const adjudications = allAdjudications(claimResponse);

  const totalPaid = claimResponse.total?.find((t) => t.category?.coding?.[0]?.code === ADJUDICATION_CODES.PAID)?.amount
    ?.value;
  const paid =
    totalPaid ?? sumAmounts(adjudications.filter((adj) => adjudicationCode(adj) === ADJUDICATION_CODES.PAID));

  const allowedCodes: string[] = [ADJUDICATION_CODES.ALLOWED, ADJUDICATION_CODES.ALLOWED_X12];
  // Allowed is only reported per service line (SVC-level AMT*B6). ClaimResponse.total is filled
  // from the CLP segment, which has no allowed amount, so it is never looked up there.
  const allowedAdjudications = adjudications.filter((adj) => allowedCodes.includes(adjudicationCode(adj) ?? ''));
  const allowed = allowedAdjudications.length > 0 ? sumAmounts(allowedAdjudications) : undefined;
  // Only PR adjustments say what the patient owes; a remit without any (even one with other
  // adjustments) leaves it undetermined rather than 0.
  const patientRespAdjudications = adjudications.filter(
    (adj) => adjudicationCode(adj) === ADJUSTMENT_GROUP_PATIENT_RESPONSIBILITY
  );
  const patientResp = patientRespAdjudications.length > 0 ? sumAmounts(patientRespAdjudications) : undefined;

  const payerId = extractPayerIdFromUrl(claimResponse.insurer.reference) ?? '';

  return {
    payerId,
    paid,
    allowed,
    patientResp,
  };
}

// CAS adjustments as written by both ERA converters: category = group code (system
// X12_ADJUSTMENT_GROUP_SYSTEM), reason = CARC reason code, amount = the adjusted amount.
export function extractAdjustments(adjudications: ClaimResponseItemAdjudication[]): ClaimRemitAdjustment[] {
  return adjudications
    .filter((adj) => adj.category?.coding?.[0]?.system === X12_ADJUSTMENT_GROUP_SYSTEM && adjudicationCode(adj) != null)
    .map((adj) => ({
      groupCode: adjudicationCode(adj) as X12AdjustmentGroupCode,
      reasonCode: adj.reason?.coding?.[0]?.code ?? '',
      amount: adj.amount?.value ?? 0,
    }));
}

export function extractRemitAdjustments(claimResponse: ClaimResponse): ClaimRemitAdjustment[] {
  return extractAdjustments(allAdjudications(claimResponse));
}

// CLP03 total claim charge as the payer reported it: the ClaimResponse.total 'charge' entry, else
// the sum of the line-level 'charge' adjudications. Undefined when the remit reports no charge.
export function extractReportedCharge(claimResponse: ClaimResponse): number | undefined {
  const totalCharge = claimResponse.total?.find(
    (total) => total.category?.coding?.[0]?.code === ADJUDICATION_CODES.CHARGE
  )?.amount?.value;
  if (totalCharge !== undefined) return totalCharge;
  const chargeAdjudications = allAdjudications(claimResponse).filter(
    (adj) => adjudicationCode(adj) === ADJUDICATION_CODES.CHARGE
  );
  return chargeAdjudications.length > 0 ? sumAmounts(chargeAdjudications) : undefined;
}

export interface RemitLineAmounts {
  // undefined = not reported on this line (distinct from an explicit 0)
  billed: number | undefined;
  allowed: number | undefined;
  paid: number;
  adjustments: ClaimRemitAdjustment[];
}

// Per-line variant of extractClaimResponseAmounts: reads a single item/addItem adjudication array.
export function extractLineAmounts(adjudications: ClaimResponseItemAdjudication[] | undefined): RemitLineAmounts {
  const all = adjudications ?? [];
  const amountOf = (code: string): number | undefined => {
    const matches = all.filter((adj) => adjudicationCode(adj) === code);
    return matches.length > 0 ? sumAmounts(matches) : undefined;
  };
  const allowedCodes: string[] = [ADJUDICATION_CODES.ALLOWED, ADJUDICATION_CODES.ALLOWED_X12];
  const allowedMatches = all.filter((adj) => allowedCodes.includes(adjudicationCode(adj) ?? ''));
  return {
    billed: amountOf(ADJUDICATION_CODES.CHARGE),
    allowed: allowedMatches.length > 0 ? sumAmounts(allowedMatches) : undefined,
    paid: amountOf(ADJUDICATION_CODES.PAID) ?? 0,
    adjustments: extractAdjustments(all),
  };
}

export function sortClaimResponsesByOldestFirst(claimResponses: ClaimResponse[]): ClaimResponse[] {
  return [...claimResponses].sort(
    (a, b) =>
      (a.created ?? '').localeCompare(b.created ?? '') ||
      (a.meta?.lastUpdated ?? '').localeCompare(b.meta?.lastUpdated ?? '')
  );
}

// A claim's balances are computed as a fold over its remits: readRemitAmounts reads what one remit
// says, applyRemit folds it into the running ClaimBalances, and each step's balances can be
// inspected on their own (see claimBalanceSteps).

// CARC 23: "payment adjusted because charges have been paid by another payer" — a secondary
// restating what prior payers paid or adjusted, not a write-off of its own.
const PRIOR_PAYER_IMPACT_REASON_CODE = '23';

// What one remit says, read once: everything applyRemit needs from it.
export interface RemitAmounts {
  paid: number;
  // undefined = not reported on this remit
  allowed: number | undefined;
  // the PR adjustments' sum; undefined = the remit carries none, so it doesn't say what the patient owes
  patientResp: number | undefined;
  // non-PR adjustments (CO/OA/PI/CR), excluding prior-payer impact
  writeOffs: number;
  // the part of writeOffs that is this remit's billed-to-allowed reduction; 0 without an allowed amount
  reductionToAllowed: number;
  // the rest of writeOffs, e.g. CO-253 sequestration taken after allowed; all of them without an
  // allowed amount
  writeOffsBeyondAllowed: number;
}

// `billed` stands in for a remit that reports no charge.
//
// The reduction to allowed (charge - allowed) is only taken to the extent the remit's adjustments
// actually carry it: an 835 balances (charge = paid + every adjustment), so whatever a manually
// keyed remit leaves unbalanced is taken to be the unreported part of that reduction. Clamped
// toward zero in the direction of the reduction, so a reversal (every amount negated) still
// cancels its original.
export function readRemitAmounts(claimResponse: ClaimResponse, billed?: number): RemitAmounts {
  const { paid, allowed, patientResp } = extractClaimResponseAmounts(claimResponse);
  const adjustments = extractRemitAdjustments(claimResponse);
  const writeOffs = adjustments
    .filter(
      (adjustment) =>
        adjustment.groupCode !== ADJUSTMENT_GROUP_PATIENT_RESPONSIBILITY &&
        adjustment.reasonCode !== PRIOR_PAYER_IMPACT_REASON_CODE
    )
    .reduce((sum, adjustment) => sum + adjustment.amount, 0);
  const withReduction = (reductionToAllowed: number): RemitAmounts => ({
    paid,
    allowed,
    patientResp,
    writeOffs,
    reductionToAllowed,
    writeOffsBeyondAllowed: writeOffs - reductionToAllowed,
  });

  if (allowed === undefined) return withReduction(0);
  const charge = extractReportedCharge(claimResponse) ?? billed;
  // without a charge the reduction is unknowable; take the write-offs to be exactly it
  if (charge === undefined) return withReduction(writeOffs);

  const reduction = charge - allowed;
  // nothing for the write-offs to be absorbed into, whichever direction they run (a reversal's are
  // negative); the clamping below would otherwise floor those to 0
  if (reduction === 0) return withReduction(0);
  const sign = reduction < 0 ? -1 : 1;
  const allAdjustments = adjustments.reduce((sum, adjustment) => sum + adjustment.amount, 0);
  const unreported = charge - paid - allAdjustments;
  const reportedReduction = Math.min(Math.max(sign * (reduction - unreported), 0), sign * reduction);
  return withReduction(sign * Math.min(reportedReduction, Math.max(sign * writeOffs, 0)));
}

// What a remit wrote off beyond the reduction already reflected in its own allowed amount. A remit
// without an allowed amount has no such reduction, so all its write-offs count.
export function remitWriteOffsBeyondAllowed(claimResponse: ClaimResponse, billed?: number): number {
  return readRemitAmounts(claimResponse, billed).writeOffsBeyondAllowed;
}

// A claim's insurance-side balances after applying its remits in order (see applyRemit).
export interface ClaimBalances {
  // the latest allowed amount reported; undefined until a remit reports one
  allowed: number | undefined;
  // every remit's paid, summed: reversals net out with their negative amounts
  insurancePaid: number;
  // what the patient owes per the latest non-denial remit (see applyRemit); null until there is one
  patientResp: number | null;
}

export function initialClaimBalances(): ClaimBalances {
  return {
    allowed: undefined,
    insurancePaid: 0,
    patientResp: null,
  };
}

// A remit that paid nothing and reported no PR is a denial, e.g. CO-B16 "doesn't qualify as a
// new-patient visit": the claim awaits a correction, appeal or write-off, and the denial says nothing
// about what the patient owes. A payment with no PR is not a denial: the payer assigned the patient
// nothing, and its CO/OA/PI adjustments are settled.
function isDenial(remit: RemitAmounts): boolean {
  return remit.paid === 0 && remit.patientResp === undefined;
}

// Remits must be applied oldest first (sortClaimResponsesByRecency).
//
// Patient responsibility as X12 defines it: CLP05 is the sum of the PR adjustments (RFI 2548), and
// only PR amounts may be billed to the patient. It's the latest non-denial remit's: after COB the
// last payer's PR already accounts for what prior payers paid, and a secondary that paid the prior
// PR reports none, so summing PR across payers would double-count. No PR on a non-denial remit means
// the payer assigned the patient nothing; a denial leaves it as it was. Ceilinged to 0: a reversal
// reports what it took back as negative PR, and the patient owes nothing rather than less than
// nothing — otherwise a payment they made counts twice as credit.
export function applyRemit(balances: ClaimBalances, remit: RemitAmounts): ClaimBalances {
  return {
    allowed: remit.allowed ?? balances.allowed,
    insurancePaid: balances.insurancePaid + remit.paid,
    patientResp: isDenial(remit) ? balances.patientResp : Math.max(remit.patientResp ?? 0, 0),
  };
}

export interface ClaimBalanceStep {
  claimResponseId: string | undefined;
  remit: RemitAmounts;
  // the balances after applying this remit
  balances: ClaimBalances;
}

// Every step of the fold, oldest remit first: what each remit said and the balances it left, for
// logging and investigating a claim's balance.
export function claimBalanceSteps(claimResponses: ClaimResponse[], billed: number): ClaimBalanceStep[] {
  const steps: ClaimBalanceStep[] = [];
  let balances = initialClaimBalances();
  for (const claimResponse of sortClaimResponsesByOldestFirst(claimResponses)) {
    const remit = readRemitAmounts(claimResponse, billed);
    balances = applyRemit(balances, remit);
    steps.push({ claimResponseId: claimResponse.id, remit, balances });
  }
  return steps;
}

// The remit patient responsibility comes from (see applyRemit): the latest one that isn't a denial,
// undefined while every remit is. Its lines say which procedures the patient owes for.
export function patientRespRemit(claimResponses: ClaimResponse[]): ClaimResponse | undefined {
  return sortClaimResponsesByOldestFirst(claimResponses).findLast(
    (claimResponse) => !isDenial(readRemitAmounts(claimResponse))
  );
}

// The claim's payment summary: the balances after its last remit, plus what the patient and the
// claim's non-insurance payer paid and the write-offs recorded on the claim.
//
// While every remit is a denial (see isDenial), nobody has said what the patient owes: the claim's
// balance is whatever is still open (billed less what was paid and written off on the claim),
// provisional, and not yet the patient's. A denial's adjustments don't close it.
export function summarizeClaimPayments(
  claimResponses: ClaimResponse[],
  billed: number,
  patientPaid = 0,
  writeOffsTotal = 0,
  nioPaid = 0
): ClaimPaymentSummary {
  const steps = claimBalanceSteps(claimResponses, billed);
  const balances = steps.at(-1)?.balances;
  if (!balances) {
    return {
      allowed: 0,
      insurancePaid: 0,
      patientResp: null,
      patientPaid,
      nioPaid,
      writeOffsTotal,
      balance: billed - patientPaid - writeOffsTotal - nioPaid,
      adjudicated: false,
    };
  }

  const { patientResp } = balances;
  return {
    allowed: balances.allowed ?? 0,
    insurancePaid: balances.insurancePaid,
    patientResp,
    patientPaid,
    nioPaid,
    writeOffsTotal,
    balance:
      patientResp === null
        ? billed - balances.insurancePaid - patientPaid - writeOffsTotal - nioPaid
        : patientResp - patientPaid - writeOffsTotal - nioPaid,
    adjudicated: true,
  };
}

// claims count toward the patient's balance once a remit reports what the patient owes (PR) or the
// claim reaches patient AR. Until then the open amount may still be a payer's, not patient-owed
export function summarizePatientBalance(
  entries: {
    payments: ClaimPaymentSummary;
    reachedPatientAr: boolean;
  }[]
): {
  claimsWithPatientBalance: number;
  pendingPayments: number;
  currentBalance: number;
} {
  const claimBalances = entries.map(({ payments, reachedPatientAr }) =>
    roundNumberToDecimalPlaces(
      payments.patientResp !== null || reachedPatientAr ? payments.balance : -payments.patientPaid,
      2
    )
  );
  return {
    claimsWithPatientBalance: claimBalances.filter((balance) => balance > 0).length,
    pendingPayments: 0,
    currentBalance: roundNumberToDecimalPlaces(
      claimBalances.reduce((sum, balance) => sum + balance, 0),
      2
    ),
  };
}

/**
 * Sums the amounts from patient payments. There are 4 possible resource layouts here:
 *  - normal patient payment -- positive value
 *  - voided patient payment -- positive value, status is 'cancelled'
 *  - refunded patient payment -- positive value
 *  - refund -- negative value
 * Voided are filtered out, normal and refunded payment notices add positive amounts,
 * "refund notice" adds negative amount.
 *
 * @param notices PaymentNotice resources that are expected to be for patient payments
 * @returns total
 */
export function sumPatientPayments(notices: PaymentNotice[]): number {
  return notices.filter((n) => n.status === 'active').reduce((sum, notice) => sum + (notice.amount?.value ?? 0), 0);
}

// Notices for other invoices are ignored, so callers can pass a claim's whole list.
export function getInvoiceBalanceInCents(invoice: Invoice, notices: PaymentNotice[]): number {
  const invoiceId = savedInvoiceId(invoice);
  const invoicePayments = notices.filter((notice) => getPaymentNoticeInvoiceId(notice) === invoiceId);
  return Math.round(((invoice.totalGross?.value ?? 0) - sumPatientPayments(invoicePayments)) * 100);
}

const savedInvoiceId = (invoice: Invoice): string => {
  if (!invoice.id) throw new Error('An invoice balance needs a saved invoice');
  return invoice.id;
};

export function getInvoiceClaimBalanceInCents({
  invoice,
  claimId,
  notices,
}: {
  invoice: Invoice;
  claimId: string;
  notices: PaymentNotice[];
}): number {
  const invoiceId = savedInvoiceId(invoice);
  const lineCents = getBillingInvoiceClaims(invoice).find((line) => line.claimId === claimId)?.amountCents ?? 0;
  const claimPayments = notices.filter(
    (notice) => getPaymentNoticeInvoiceId(notice) === invoiceId && paymentNoticeClaimId(notice) === claimId
  );
  return Math.max(lineCents - Math.round(sumPatientPayments(claimPayments) * 100), 0);
}

export function invoiceHasPayment(invoice: Invoice, notices: PaymentNotice[]): boolean {
  const totalInCents = getBillingInvoiceClaims(invoice).reduce((sum, line) => sum + line.amountCents, 0);
  return getInvoiceBalanceInCents(invoice, notices) !== totalInCents;
}

export function toClaimPatientPayment(notice: PaymentNotice): ClaimPatientPayment {
  const reconciliation = getContainedReconciliation(notice);
  return {
    paymentNoticeId: notice.id ?? '',
    paymentDate: notice.paymentDate ?? reconciliation?.paymentDate ?? notice.created ?? '',
    amount: notice.amount?.value ?? 0,
    method: notice.extension?.find((extension) => extension.url === PAYMENT_METHOD_EXTENSION_URL)?.valueString ?? '',
    description: reconciliation?.disposition ?? '',
    checkNumber: reconciliation?.paymentIdentifier?.value,
    status: notice.status,
    outcome: reconciliation?.outcome,
  };
}

export const getInvoicePaymentReference = (notice: PaymentNotice): string | undefined =>
  getContainedReconciliation(notice)?.identifier?.find(
    (identifier) => identifier.system === PAYMENT_REFERENCE_IDENTIFIER_SYSTEM
  )?.value;

export function claimNioPaymentFromNotice(notice: PaymentNotice): ClaimNioPayment {
  const { paymentNoticeId, paymentDate, amount, method, status } = toClaimPatientPayment(notice);
  return {
    paymentNoticeId,
    invoiceId: getPaymentNoticeInvoiceId(notice) ?? '',
    paymentDate,
    amount,
    method,
    reference: getInvoicePaymentReference(notice),
    status,
  };
}

// Oystehr leaves unmatched ERA ClaimResponses pointing at a contained '#request' claim instead of a
// real Claim/{id} reference.
export function isMatchedToClaim(claimResponse: ClaimResponse): boolean {
  return claimResponse.request?.reference?.startsWith('Claim/') ?? false;
}

export function matchedClaimId(claimResponse: ClaimResponse): string | undefined {
  return getIdFromReference(claimResponse.request?.reference, 'Claim');
}

export interface EraClaimCounts {
  total: number;
  matched: number;
  unmatched: number;
}

export function countEraClaims(claimResponses: ClaimResponse[]): EraClaimCounts {
  const matched = new Set(
    claimResponses.filter(isMatchedToClaim).map((claimResponse) => claimResponse.request?.reference)
  ).size;
  const unmatched = claimResponses.filter((claimResponse) => !isMatchedToClaim(claimResponse)).length;
  return {
    total: matched + unmatched,
    matched,
    unmatched,
  };
}

const BATCH = 100;
const BATCH_CONCURRENCY = 5;
const PAGE_SIZE = 200;
const PATIENT_PAYMENT_ENCOUNTER_BATCH = 50;

export async function fetchResourcesGrouped<T extends FhirResource>({
  oystehr,
  resourceType,
  ids,
  buildParam,
  groupKeyOf,
  keep,
  batchSize = BATCH,
}: {
  oystehr: Oystehr;
  resourceType: T['resourceType'];
  ids: string[];
  buildParam: (batch: string[]) => SearchParam[];
  groupKeyOf: (resource: T) => string | undefined;
  keep?: (resource: T) => boolean;
  batchSize?: number;
}): Promise<Map<string, T[]>> {
  const grouped = new Map<string, T[]>();
  const uniqueIds = [...new Set(ids)];
  const batchResults = await mapWithConcurrency(chunkThings(uniqueIds, batchSize), BATCH_CONCURRENCY, async (batch) => {
    const resources: T[] = [];
    await fetchAllPages(async (offset, count) => {
      const bundle = await oystehr.fhir.search<T>({
        resourceType,
        params: [
          ...buildParam(batch),
          {
            name: '_count',
            value: String(count),
          },
          {
            name: '_offset',
            value: String(offset),
          },
        ],
      });
      resources.push(...bundle.unbundle());
      return bundle;
    }, PAGE_SIZE);
    return resources;
  });
  for (const resource of batchResults.flat()) {
    if (keep && !keep(resource)) continue;
    const key = groupKeyOf(resource);
    if (!key) continue;
    const list = grouped.get(key) ?? [];
    list.push(resource);
    grouped.set(key, list);
  }
  return grouped;
}

const OYSTEHR_CLAIM_RESPONSE_TYPE_TAG_SYSTEM = 'https://tags.fhir.oystehr.com/rcm-claim-response-type';

function claimResponseHasTypeTag(claimResponse: ClaimResponse): boolean {
  return claimResponse.meta?.tag?.some((tag) => tag.system === OYSTEHR_CLAIM_RESPONSE_TYPE_TAG_SYSTEM) ?? false;
}

function isClaimResponseOfType(
  claimResponse: ClaimResponse,
  type: 'submission-response' | 'status-update' | 'era'
): boolean {
  return (
    claimResponse.meta?.tag?.some(
      (tag) => tag.system === OYSTEHR_CLAIM_RESPONSE_TYPE_TAG_SYSTEM && tag.code === type
    ) ?? false
  );
}

// The CLP02 claim status Oystehr stamps on each ERA remit, which matching leaves in place
function hasEraStatusCode(claimResponse: ClaimResponse): boolean {
  return !!claimResponse.extension?.some((extension) => extension.url === ERA_STATUS_CODE_EXTENSION);
}

// Fetch every matched ClaimResponse for the given claims, grouped by claim id. Unmatched ERA
// ClaimResponses never carry a Claim/{id} request reference, so this returns matched ones only.
// Filters out non-ERA ClaimResponses created by claim submission, and the ones of voided ERAs.
export async function fetchClaimResponsesByClaimIds(
  oystehr: Oystehr,
  claimIds: string[]
): Promise<Map<string, ClaimResponse[]>> {
  return fetchResourcesGrouped<ClaimResponse>({
    oystehr,
    resourceType: 'ClaimResponse',
    ids: claimIds,
    buildParam: (batch) => [
      {
        name: 'request',
        value: batch.map((id) => `Claim/${id}`).join(','),
      },
      {
        name: 'status:not',
        value: ERA_VOID_STATUS,
      },
    ],
    groupKeyOf: (claimResponse) => claimResponse.request?.reference?.replace('Claim/', ''),
    keep: (claimResponse) => {
      // Respect type tag if present
      if (claimResponseHasTypeTag(claimResponse)) {
        return isClaimResponseOfType(claimResponse, 'era');
      }
      // Check for untagged response with ERA-only status code
      if (hasEraStatusCode(claimResponse)) {
        return true;
      }
      // Filter out untagged submission-responses
      if (claimResponse.outcome === 'error' || claimResponse.outcome === 'queued') {
        return false;
      }
      return true;
    },
  });
}

export async function fetchPatientPaymentsByEncounterIds(
  oystehr: Oystehr,
  encounterIds: string[]
): Promise<Map<string, PaymentNotice[]>> {
  const system = ottehrIdentifierSystem('claim-encounter-id');
  return fetchResourcesGrouped<PaymentNotice>({
    oystehr,
    resourceType: 'PaymentNotice',
    ids: encounterIds,
    buildParam: (batch) => [
      {
        name: 'request:identifier',
        value: batch.map((id) => `${system}|${id}`).join(','),
      },
      {
        name: 'identifier',
        value: PATIENT_PAYMENT_IDENTIFIER_FILTER,
      },
    ],
    groupKeyOf: (notice) => notice.request?.identifier?.value,
    batchSize: PATIENT_PAYMENT_ENCOUNTER_BATCH,
  });
}

export async function fetchPatientPaymentsByClaimId({
  oystehr,
  claims,
}: {
  oystehr: Oystehr;
  claims: Claim[];
}): Promise<Map<string, PaymentNotice[]>> {
  const system = ottehrIdentifierSystem('claim-encounter-id');
  const encounterIdByClaimId = new Map<string, string>();
  for (const claim of claims) {
    const encounterId = claim.identifier?.find((identifier) => identifier.system === system)?.value;
    if (claim.id && encounterId) encounterIdByClaimId.set(claim.id, encounterId);
  }

  const paymentsByEncounter = await fetchPatientPaymentsByEncounterIds(oystehr, [...encounterIdByClaimId.values()]);

  const paymentsByClaimId = new Map<string, PaymentNotice[]>();
  for (const [claimId, encounterId] of encounterIdByClaimId) {
    paymentsByClaimId.set(claimId, paymentsByEncounter.get(encounterId) ?? []);
  }
  return paymentsByClaimId;
}

export async function fetchNioPaymentsByClaimIds(
  oystehr: Oystehr,
  claimIds: string[]
): Promise<Map<string, PaymentNotice[]>> {
  return fetchResourcesGrouped<PaymentNotice>({
    oystehr,
    resourceType: 'PaymentNotice',
    ids: claimIds,
    buildParam: (batch) => [
      {
        name: 'request',
        value: batch.map((id) => `Claim/${id}`).join(','),
      },
      {
        name: 'identifier',
        value: `${NIO_INVOICE_PAYMENT_ID_SYSTEM}|`,
      },
    ],
    groupKeyOf: (notice) => getIdFromReference(notice.request?.reference, 'Claim'),
  });
}

export async function fetchNioPaidByClaimId(oystehr: Oystehr, claimIds: string[]): Promise<Map<string, number>> {
  return sumPatientPaymentsByClaimId(await fetchNioPaymentsByClaimIds(oystehr, claimIds));
}

export const sumPatientPaymentsByClaimId = (paymentsByClaimId: Map<string, PaymentNotice[]>): Map<string, number> =>
  new Map([...paymentsByClaimId].map(([claimId, notices]) => [claimId, sumPatientPayments(notices)]));

export async function fetchPatientPaidByClaimId({
  oystehr,
  claims,
}: {
  oystehr: Oystehr;
  claims: Claim[];
}): Promise<Map<string, number>> {
  return sumPatientPaymentsByClaimId(await fetchPatientPaymentsByClaimId({ oystehr, claims }));
}

// Fetch the era-processing Provenances (one per ERA, targeting its PaymentReconciliation +
// ClaimResponses) that point at any of the given resource references, deduped by id.
export async function fetchEraProcessingProvenances(oystehr: Oystehr, targetRefs: string[]): Promise<Provenance[]> {
  const byId = new Map<string, Provenance>();
  const uniqueRefs = [...new Set(targetRefs)];

  const batchResults = await mapWithConcurrency(chunkThings(uniqueRefs, BATCH), BATCH_CONCURRENCY, async (batch) => {
    const provenances: Provenance[] = [];
    await fetchAllPages(async (offset, count) => {
      const bundle = await oystehr.fhir.search<Provenance>({
        resourceType: 'Provenance',
        params: [
          {
            name: 'target',
            value: batch.join(','),
          },
          {
            name: '_count',
            value: String(count),
          },
          {
            name: '_offset',
            value: String(offset),
          },
        ],
      });

      provenances.push(...bundle.unbundle());

      return bundle;
    }, PAGE_SIZE);
    return provenances;
  });
  for (const provenance of batchResults.flat()) {
    if (provenance.id && isEraProcessingProvenance(provenance)) byId.set(provenance.id, provenance);
  }
  return [...byId.values()];
}

export function eraProvenanceTargetIds(provenance: Provenance, resourceType: string): string[] {
  const prefix = `${resourceType}/`;

  return (provenance.target ?? [])
    .map((target) => target.reference ?? '')
    .filter((reference) => reference.startsWith(prefix))
    .map((reference) => reference.slice(prefix.length));
}

async function fetchPaymentReconciliationsByIds(oystehr: Oystehr, ids: string[]): Promise<PaymentReconciliation[]> {
  const uniqueIds = [...new Set(ids)];

  const batchResults = await mapWithConcurrency(chunkThings(uniqueIds, BATCH), BATCH_CONCURRENCY, async (batch) => {
    const results: PaymentReconciliation[] = [];
    await fetchAllPages(async (offset, count) => {
      const bundle = await oystehr.fhir.search<PaymentReconciliation>({
        resourceType: 'PaymentReconciliation',
        params: [
          {
            name: '_id',
            value: batch.join(','),
          },
          {
            name: '_count',
            value: String(count),
          },
          {
            name: '_offset',
            value: String(offset),
          },
        ],
      });

      results.push(...bundle.unbundle());

      return bundle;
    }, PAGE_SIZE);
    return results;
  });
  return batchResults.flat();
}

export async function fetchClaimResponsesByPaymentReconciliations(
  oystehr: Oystehr,
  paymentReconciliations: PaymentReconciliation[]
): Promise<Map<string, ClaimResponse[]>> {
  const paymentReconciliationIds = paymentReconciliations
    .map((paymentReconciliation) => paymentReconciliation.id)
    .filter((id): id is string => !!id);

  const provenances = await fetchEraProcessingProvenances(
    oystehr,
    paymentReconciliationIds.map((id) => `PaymentReconciliation/${id}`)
  );

  return fetchClaimResponsesFromEraProvenances(oystehr, provenances);
}

export async function fetchClaimResponsesFromEraProvenances(
  oystehr: Oystehr,
  provenances: Provenance[]
): Promise<Map<string, ClaimResponse[]>> {
  const claimResponseIdsByPaymentReconciliationId = new Map<string, string[]>();

  for (const provenance of provenances) {
    const claimResponseIds = eraProvenanceTargetIds(provenance, 'ClaimResponse');

    for (const paymentReconciliationId of eraProvenanceTargetIds(provenance, 'PaymentReconciliation')) {
      claimResponseIdsByPaymentReconciliationId.set(paymentReconciliationId, [
        ...(claimResponseIdsByPaymentReconciliationId.get(paymentReconciliationId) ?? []),
        ...claimResponseIds,
      ]);
    }
  }

  const claimResponsesById = await fetchResourcesGrouped<ClaimResponse>({
    oystehr,
    resourceType: 'ClaimResponse',
    ids: [...new Set([...claimResponseIdsByPaymentReconciliationId.values()].flat())],
    buildParam: (batch) => [
      {
        name: '_id',
        value: batch.join(','),
      },
    ],
    groupKeyOf: (claimResponse) => claimResponse.id,
  });

  const grouped = new Map<string, ClaimResponse[]>();

  for (const [paymentReconciliationId, claimResponseIds] of claimResponseIdsByPaymentReconciliationId) {
    grouped.set(
      paymentReconciliationId,
      claimResponseIds.flatMap((id) => claimResponsesById.get(id) ?? [])
    );
  }

  return grouped;
}

export interface ClaimEraLinks {
  paymentReconciliations: PaymentReconciliation[];
  // the ERA each of the given ClaimResponses arrived on; one ERA can carry several of them (e.g. a
  // reversal and its correction)
  paymentReconciliationIdByClaimResponseId: Map<string, string>;
  // Who the ERA's era-processing Provenance names (for a manual ERA, the biller who keyed it in); optional
  // so callers that build ClaimEraLinks themselves need not supply it.
  agentRefByPaymentReconciliationId?: Map<string, string>;
}

export async function fetchClaimEraLinks(oystehr: Oystehr, claimResponses: ClaimResponse[]): Promise<ClaimEraLinks> {
  const claimResponseIds = new Set(claimResponses.map((cr) => cr.id).filter((id): id is string => !!id));

  const provenances = await fetchEraProcessingProvenances(
    oystehr,
    [...claimResponseIds].map((id) => `ClaimResponse/${id}`)
  );

  const paymentReconciliationIds = new Set<string>();
  const paymentReconciliationIdByClaimResponseId = new Map<string, string>();
  const agentRefByPaymentReconciliationId = new Map<string, string>();

  for (const provenance of provenances) {
    const eraPaymentReconciliationIds = eraProvenanceTargetIds(provenance, 'PaymentReconciliation');
    eraPaymentReconciliationIds.forEach((id) => paymentReconciliationIds.add(id));
    const agentRef = provenance.agent?.[0]?.who?.reference;
    if (agentRef) eraPaymentReconciliationIds.forEach((id) => agentRefByPaymentReconciliationId.set(id, agentRef));

    if (eraPaymentReconciliationIds.length === 0) continue;

    for (const claimResponseId of eraProvenanceTargetIds(provenance, 'ClaimResponse')) {
      if (claimResponseIds.has(claimResponseId) && !paymentReconciliationIdByClaimResponseId.has(claimResponseId)) {
        paymentReconciliationIdByClaimResponseId.set(claimResponseId, eraPaymentReconciliationIds[0]);
      }
    }
  }

  const paymentReconciliations =
    paymentReconciliationIds.size > 0
      ? await fetchPaymentReconciliationsByIds(oystehr, [...paymentReconciliationIds])
      : [];

  return {
    paymentReconciliations,
    paymentReconciliationIdByClaimResponseId,
    agentRefByPaymentReconciliationId,
  };
}

// Oystehr records each submission of a claim to the payer as a ClaimResponse with outcome 'queued'.
// 277 claim-status responses (their event identifier) and ERA remits (the CLP02 stamp, adjudicated
// lines) are not submissions even when they share that outcome.
function isClaimSubmissionResponse(claimResponse: ClaimResponse): boolean {
  // Filter out responses tagged with other types
  if (claimResponseHasTypeTag(claimResponse) && !isClaimResponseOfType(claimResponse, 'submission-response')) {
    return false;
  }

  // Filter out untagged status-update responses
  if (claimResponse.identifier?.some((identifier) => identifier.system === CLAIM_STATUS_RESPONSE_EVENT_SYSTEM)) {
    return false;
  }

  // Filter out untagged era responses
  if (hasEraStatusCode(claimResponse)) return false;

  // Filter out submissions that failed
  if (claimResponse.outcome !== 'queued') return false;

  // Filter out claim responses with adjudications
  if (allAdjudications(claimResponse).length > 0) return false;

  return true;
}

// When the claim was first sent to the payer: the earliest submission response, '' when none.
export function firstSubmittedDate(claimResponses: ClaimResponse[]): string {
  const submissions = claimResponses
    .filter(isClaimSubmissionResponse)
    .map((claimResponse) => ({
      created: claimResponse.created,
      millis: DateTime.fromISO(claimResponse.created ?? '').toMillis(),
    }))
    .filter((submission) => Number.isFinite(submission.millis))
    .sort((a, b) => a.millis - b.millis);

  return submissions[0]?.created ?? '';
}

// Submission responses are untagged, so this needs the ERA read client.
export async function fetchClaimFirstSubmittedDate(oystehr: Oystehr, claimId: string): Promise<string> {
  const claimResponsesByClaimId = await fetchResourcesGrouped<ClaimResponse>({
    oystehr,
    resourceType: 'ClaimResponse',
    ids: [claimId],
    buildParam: (batch) => [
      {
        name: 'request',
        value: batch.map((id) => `Claim/${id}`).join(','),
      },
      {
        name: 'outcome',
        value: 'queued',
      },
    ],
    groupKeyOf: (claimResponse) => claimResponse.request?.reference?.replace('Claim/', ''),
  });

  return firstSubmittedDate(claimResponsesByClaimId.get(claimId) ?? []);
}
