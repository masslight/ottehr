import { Address, Task } from 'fhir/r4b';
import type { BillingInvoiceKind } from '../../../fhir/billing-invoice';
import { SubscriberRelationship } from '../../../fhir/constants';
import { CLAIM_ACCIDENT_TYPE, CODE_SYSTEM_CLAIM_TYPE_CODES } from '../../../helpers/rcm/constants';
import type { PatientPaymentDTO } from '../../api/patient-payment-types';
import type { PatientPaymentVisit } from '../../api/patient-payment-visits.types';
import type { ListOutreachTasksResponse, OutreachTaskSummary } from '../../api/scheduled-outreach.types';
import type {
  BillingInvoiceListStatus,
  ClaimOtherProviderRole,
  EraClaimStatusCode,
  EraSource,
  EraStatus,
  X12AdjustmentGroupCode,
} from './billing.constants';
import type { BillingInsuranceType, ManualEraClaim, ManualEraHeader } from './billing.schemas';
import { ClaimStatusValues } from './claim-status';
import type { RulesEngineType } from './rules-engine.constants';

export type ClaimCoverageType = 'primary' | 'secondary' | 'tertiary' | 'quaternary';

// Insurance types in display order, with the labels shown across the billing app.
export const BILLING_INSURANCE_TYPE_OPTIONS: { value: BillingInsuranceType; label: string }[] = [
  { value: 'primary', label: 'Primary' },
  { value: 'secondary', label: 'Secondary' },
  { value: 'tertiary', label: 'Tertiary' },
  { value: 'quaternary', label: 'Quaternary' },
  { value: 'workersComp', label: 'Workers Comp' },
];

// Section/card headings.
export const BILLING_INSURANCE_TYPE_TITLES: Record<BillingInsuranceType, string> = {
  primary: 'Primary Insurance',
  secondary: 'Secondary Insurance',
  tertiary: 'Tertiary Insurance',
  quaternary: 'Quaternary Insurance',
  workersComp: 'Workers Comp',
};

// Lowercase labels for inline messages (e.g. "patient already has a primary coverage").
export const BILLING_INSURANCE_TYPE_LABELS: Record<BillingInsuranceType, string> = {
  primary: 'primary',
  secondary: 'secondary',
  tertiary: 'tertiary',
  quaternary: 'quaternary',
  workersComp: 'workers comp',
};

export interface BillingTag {
  // Empty for a system-managed tag whose Basic definition hasn't been created yet.
  id: string;
  name: string;
  description: string;
  usage: number;
  updatedAt: string;
  // System-managed tags (see ./system-tags.ts) are always returned by search-billing-tags and
  // cannot be edited or deleted.
  isSystemTag: boolean;
}

// Search/autocomplete option shapes — shared by the search-billing-* zambdas and the billing UI.
export interface BillingPatientOption {
  id: string | undefined;
  name: string;
  firstName: string;
  lastName: string;
  dob: string;
  gender: string;
  address: string;
  clinicalId: string;
  clinicalFriendlyId: string;
}

export interface BillingPolicyHolderSummary {
  firstName: string;
  middleName: string;
  lastName: string;
  dob: string;
  gender: string;
  addressParts: {
    line1: string;
    line2: string;
    city: string;
    state: string;
    postalCode: string;
  };
}

export interface BillingCoverageOption {
  id: string | undefined;
  status: string;
  subscriberId: string;
  payorName: string;
  payorId: string;
  payorFhirId: string;
  insuranceType?: BillingInsuranceType;
  planType?: string;
  relationship?: SubscriberRelationship;
  memberId?: string;
  groupNumber?: string;
  policyHolder?: BillingPolicyHolderSummary | null;
}

export interface BillingLocationOption {
  id: string | undefined;
  name: string;
  npi: string;
  address: string;
  posCode: string;
}

// Service facility (FHIR Location) managed by the billing app's Service Facilities screens.
export interface ServiceFacilityItem {
  id: string;
  name: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  zip: string;
  npi: string;
  clia: string;
  posCode: string;
  status: 'active' | 'inactive';
  workingCopyReferenceResourceId?: string;
}

export interface SearchServiceFacilitiesResponse {
  facilities: ServiceFacilityItem[];
  total: number;
  offset: number;
  pageSize: number;
}

// A rendering provider's professional license; type is a PractitionerQualificationCode, state a state code.
export interface BillingProviderLicense {
  type: string;
  number: string;
  state: string;
}

// Unified provider option (Practitioner or Organization)
export interface BillingProviderOption {
  id: string;
  kind: 'individual' | 'organization';
  name: string;
  firstName?: string;
  lastName?: string;
  npi: string;
  taxonomyCode?: string;
  license?: BillingProviderLicense;
  taxId?: string;
  stripeAccountId?: string;
  address?: string;
  addressParts?: {
    line1: string;
    line2?: string;
    city: string;
    state: string;
    postalCode: string;
  };
  renders: boolean;
  bills: boolean;
  isWorkingCopy: boolean;
  workingCopyReferenceResourceId?: string;
}

// Payer option from the Oystehr RCM service. id is the RCM payer id (used in payer URLs);
// payerId is the clearinghouse payer id shown to users.
// Whether an RCM payer accepts claim attachments: 'enrollment' means only after the provider enrolls.
export const PAYER_ATTACHMENTS_SUPPORT_VALUES = ['yes', 'enrollment', 'no'] as const;
export type PayerAttachmentsSupport = (typeof PAYER_ATTACHMENTS_SUPPORT_VALUES)[number];

export interface BillingPayerOption {
  id: string;
  name: string;
  payerId: string;
  alternateNames?: string[];
  alternatePayerIds?: string[];
  addresses?: Address[];
  attachments?: PayerAttachmentsSupport;
}

// A diagnosis (ICD-10) or procedure (CPT/HCPCS) code option from terminology search.
export interface BillingCodeOption {
  code: string;
  display: string;
}

export interface EraListItem {
  id: string;
  checkNumber: string;
  payerName: string;
  // the payee the check pays: a manual remit's billing provider, else the N1*PE payee the converter
  // replicated onto the unmatched remits; '' when the ERA carries neither
  billingProviderName: string;
  source: EraSource;
  paymentDate: string;
  paymentAmount: number;
  claimCount: number;
  matchedCount: number;
  unmatchedCount: number;
  tags: string[];
}

// One adjudicated ERA service line (835 SVC loop), joined back to the submitted claim's line via
// ClaimResponse.item.itemSequence -> Claim.item.sequence when possible.
export interface EraRemitServiceLine {
  // null for addItem rows, which carry no itemSequence
  itemSequence: number | null;
  // Claim.item.sequence of the submitted line this row was assigned to, null when we couldn't
  // identify one. Payers that don't echo our line control numbers number their own lines
  // positionally, so this and itemSequence disagree on those remits.
  claimItemSequence: number | null;
  // the addItem bucket the process-era converter uses for claim-level CAS adjustments
  isClaimLevel: boolean;
  // '' when the line couldn't be joined to a claim line (e.g. unmatched claim without contained
  // items, or a manually matched claim whose line sequences don't correspond)
  cptCode: string;
  modifiers: string[];
  units: number | null;
  serviceDate: string;
  // the payer-reported 'charge' adjudication, else the submitted line's net amount
  billed: number | null;
  // 'allowed' (Claim.MD converter) or X12 AMT B6 (process-era converter); null when not reported
  allowed: number | null;
  paid: number;
  // PR-group CAS buckets: CARC 1 / 2 / 3
  deductible: number;
  coinsurance: number;
  copay: number;
  // every CAS adjustment on the line, the PR buckets above included
  adjustments: ClaimRemitAdjustment[];
  // LQ remark codes (RARC) the payer attached to the line
  remarkCodes: string[];
}

// One ClaimResponse (835 CLP loop) of an ERA in full detail. An ERA can carry several per claim
// (e.g. reversal + correction).
export interface EraClaimRemit {
  claimResponseId: string;
  created: string;
  disposition: string;
  // CLP02 claim status code
  eraStatusCode: EraClaimStatusCode | '';
  // CLP07/ICN when the converter stamps ClaimResponse.identifier; '' otherwise
  payerClaimControlNumber: string;
  allowed: number | null;
  paid: number;
  patientResp: number | null;
  // PR-group adjustments aggregated across the whole remit, amounts summed per CARC reason code
  patientRespAdjustments: ClaimRemitAdjustment[];
  serviceLines: EraRemitServiceLine[];
  // ClaimResponse.processNote texts (RARC remarks) when present
  notes: string[];
}

// N1*PE payee (the billing provider paid by the check) when the converter preserves it.
export interface EraPayee {
  name: string;
  npi: string;
  taxId: string;
}

export interface EraClaimListItem {
  claimId: string;
  patientName: string;
  patientDob: string;
  dos: string;
  billed: number;
  allowed: number;
  paid: number;
  posted: number;
  patientResp: number | null;
  // CLP01 patient control number: the patient account number echoed back from the submitted claim
  patientAccountNumber: string;
  // the focal coverage's subscriber id (the same field the claim detail screen shows); '' when the
  // claim is unmatched or self-pay
  memberId: string;
  matched: boolean;
  claimResponseIds: string[];
  // ordered oldest -> newest
  remits: EraClaimRemit[];
}

// A remit scan (or other file) attached to an ERA.
export interface EraAttachment {
  id: string;
  fileName: string;
  contentType: string;
  dateAdded: string;
}

// One claim of a manually keyed ERA, as its editor loads it back.
export type ManualEraEntryClaim = Omit<ManualEraClaim, 'clientKey' | 'claimResponseId' | 'matchedClaimId'> & {
  claimResponseId: string;
  // the Claim the remit claim is matched to (Claim/<id> request), null while unmatched
  matchedClaimId: string | null;
};

// A manually keyed ERA in the shape its editor saves (see SaveManualEraInputSchema).
export interface ManualEraEntry {
  header: ManualEraHeader;
  claims: ManualEraEntryClaim[];
  // who keyed the remit in, and when
  enteredBy: string;
  enteredAt: string;
}

export interface SaveManualEraResponse {
  eraId: string;
  versionId: string;
  claims: { clientKey?: string; claimResponseId: string }[];
}

export interface EraDetailResponse {
  id: string;
  source: EraSource;
  status: EraStatus;
  // PaymentReconciliation version, sent back when saving a manual ERA so stale edits are refused
  versionId: string;
  checkNumber: string;
  checkDate: string;
  // when the ERA itself was produced/imported (PaymentReconciliation.created)
  createdDate: string;
  checkAmount: number;
  payerName: string;
  payerFhirId: string;
  payee: EraPayee | null;
  paymentMethod: string;
  totalClaims: number;
  matchedClaims: number;
  unmatchedClaims: number;
  // the raw 835 as received, from the PaymentReconciliation's rcm-raw-x12 extension
  x12: string;
  claims: EraClaimListItem[];
  attachments: EraAttachment[];
  tags: string[];
  // manual remits only: the remit as keyed in, and who keyed it
  manualEntry?: ManualEraEntry;
}

export interface BillingClaimItem {
  id: string;
  type: keyof typeof CODE_SYSTEM_CLAIM_TYPE_CODES;
  // Legacy `current-status` value, retained for the patient-detail screen. The billing claims
  // list/detail now surface the `statuses` indicators below instead.
  status: string;
  statuses: ClaimStatusValues;
  // The rules engine the claim's AR stage maps to (undefined when none applies) — the claims list
  // only lets rows with an engine be selected for a bulk run.
  rulesEngine?: RulesEngineType;
  patientName: string;
  patientDob: string;
  payerName: string;
  payerId: string;
  nonInsurancePayerName: string;
  memberId: string;
  service: string | undefined;
  serviceDate: string;
  facility: string;
  renderingProvider: string;
  billed: number;
  allowed: number;
  insurancePaid: number;
  patientResp: number | null;
  patientPaid: number;
  writeOffsTotal: number;
  claimBalance: number;
  adjudicated: boolean;
  responsibleParty: string;
  tags: string[];
}

export interface PatientDetailResponse {
  id: string;
  firstName: string;
  lastName: string;
  dob: string;
  gender: string;
  phone: string;
  email: string;
  address: string;
  addressParts: {
    line1: string;
    line2: string;
    city: string;
    state: string;
    postalCode: string;
  };
  clinicalId: string;
  clinicalFriendlyId: string;
  workingCopyReferenceResourceId?: string;
  active: boolean;
  balance: {
    claimsWithPatientBalance: number;
    pendingPayments: number;
    currentBalance: number;
  };
  claims: Pick<
    BillingClaimItem,
    | 'id'
    | 'status'
    | 'serviceDate'
    | 'payerName'
    | 'billed'
    | 'allowed'
    | 'insurancePaid'
    | 'patientResp'
    | 'patientPaid'
    | 'writeOffsTotal'
    | 'claimBalance'
  >[];
}

// how a patient payment was made; 'invoice' is any payment against an emailed/portal Stripe invoice
export type BillingPatientPaymentMethod = PatientPaymentDTO['paymentMethod'] | 'invoice';

export type BillingPatientAccountPayment = PatientPaymentDTO & {
  method: BillingPatientPaymentMethod;
  // when the payment was taken or recorded; dateISO is the (possibly backdated, date-only) payment date
  recordedDateISO: string;
  encounterId: string;
  // the visit's appointment, which the EHR visit page is keyed by
  appointmentId?: string;
  visitDateISO?: string;
  // absent when the payment's visit has no claim
  claimId?: string;
  claimServiceDate?: string;
};

// a clinical visit of the patient a payment can be recorded against
export type BillingPatientVisit = Pick<
  PatientPaymentVisit,
  'encounterId' | 'appointmentId' | 'visitDateISO' | 'serviceMode' | 'followUp' | 'locationName' | 'visitReason'
>;

export interface ListBillingPatientAccountPaymentsResponse {
  // newest first
  payments: BillingPatientAccountPayment[];
  // every visit of the patient, newest first; payments are recorded against one of them
  visits: BillingPatientVisit[];
}

// a saved card on a patient's or non-insurance payer's Stripe customer
export interface BillingCard {
  // Stripe PaymentMethod id
  id: string;
  brand: string;
  lastFour: string;
  expMonth: number;
  expYear: number;
  // the customer's default payment method
  default: boolean;
}

export interface ListBillingPatientPaymentMethodsResponse {
  // unexpired cards, the default first
  cards: BillingCard[];
}

export interface GetBillingPatientAccountPaymentResponse {
  payment: BillingPatientAccountPayment;
}

// One X12 CAS adjustment carried on a remit: group code (X12_ADJUSTMENT_GROUP_CODE) + CARC reason
// code (e.g. 1 = deductible, 2 = coinsurance, 3 = copay, 45 = exceeds fee schedule).
export interface ClaimRemitAdjustment {
  groupCode: X12AdjustmentGroupCode;
  reasonCode: string;
  amount: number;
}

export interface ClaimPatientPayment {
  paymentNoticeId: string;
  paymentDate: string;
  amount: number;
  method: string;
  description: string;
  checkNumber?: string;
  status: string;
  outcome?: string;
}

export interface ClaimNioPayment {
  paymentNoticeId: string;
  invoiceId: string;
  paymentDate: string;
  amount: number;
  method: string;
  reference?: string;
  status: string;
}

export interface ClaimWriteOff {
  id: string;
  date: string;
  amount: number;
  party: string;
  payer?: string;
  reason: string;
  note: string;
  status: string;
  voidDate?: string;
  voidReason?: string;
  voidNote?: string;
  voidActor?: string;
}

// One ERA payment (PaymentReconciliation) behind a claim's remits.
export interface ClaimInsurancePayment {
  paymentReconciliationId: string;
  checkNumber: string;
  // when the ERA was produced/imported (PaymentReconciliation.created)
  remitDate: string;
  // the check/EFT date (PaymentReconciliation.paymentDate); '' when the ERA carries none
  checkDate: string;
  // the whole check's amount, not this claim's share (that's the remit's paid)
  paymentAmount: number;
  payerName: string;
  // CLP07/ICN from this claim's remit on the ERA; '' when the converter stamps none
  payerClaimControlNumber: string;
}

// One ERA adjudication (ClaimResponse) posted against a claim.
export interface ClaimRemit {
  claimResponseId: string;
  // ClaimResponse.created, when the remit was posted
  date: string;
  payerName: string;
  // CLP02 claim status code from the ERA (ERA_CLAIM_STATUS_CODE)
  eraStatusCode: EraClaimStatusCode | '';
  allowed: number | null;
  paid: number;
  patientResp: number | null;
  adjustments: ClaimRemitAdjustment[];
  // the ERA (PaymentReconciliation) that carried this remit, via its era-processing Provenance; ''
  // when that link or the ERA itself couldn't be read, and then checkNumber/checkDate are '' too
  paymentReconciliationId: string;
  checkNumber: string;
  checkDate: string;
  // the adjudicated lines, each joined to the Claim.item it describes when possible
  serviceLines: EraRemitServiceLine[];
}

export interface ClaimAttachment {
  sequence: number;
  id: string;
  fileName: string;
  reportTypeCode?: string;
  dateAdded: string;
}

export interface ClaimDetailResponse {
  id: string;
  // Clinical Encounter this claim was generated from (from the claim's claim-encounter-id identifier).
  encounterId: string;
  // Clinical Appointment this claim was generated from (the EHR /visit/<id> route key).
  appointmentId: string;
  type: keyof typeof CODE_SYSTEM_CLAIM_TYPE_CODES;
  // Legacy `current-status` value (kept for compatibility); `statuses` carries the indicators shown in the UI.
  status: string;
  statuses: ClaimStatusValues;
  created: string;
  dos: string;
  service?: string;
  patientName: string;
  patientDob: string;
  patientGender: string;
  patientId: string;
  // Billing Patient the claim's working copy was made from (its source reference) — used to list coverages.
  patientOriginalId: string;
  patientClinicalId: string;
  patientFriendlyId: string;
  patientAddress: string;
  patientAddressParts: {
    line1: string;
    line2: string;
    city: string;
    state: string;
    postalCode: string;
  };
  coverageFhirId: string;
  payorFhirId: string;
  payerName: string;
  payerId: string;
  payerClaimControlNumber?: string;
  memberId: string;
  groupNumber?: string;
  subscriberId: string;
  planType: string;
  relationship: SubscriberRelationship;
  policyHolder: BillingPolicyHolderSummary | null;
  responsibleParty: string;
  secondaryCoverageFhirId: string;
  secondaryPayerName: string;
  secondaryPayerId: string;
  secondaryMemberId: string;
  secondaryGroupNumber?: string;
  secondaryPayerClaimControlNumber?: string;
  tertiaryCoverageFhirId: string;
  tertiaryPayerName: string;
  tertiaryPayerId: string;
  tertiaryMemberId: string;
  tertiaryGroupNumber?: string;
  tertiaryPayerClaimControlNumber?: string;
  quaternaryCoverageFhirId: string;
  quaternaryPayerName: string;
  quaternaryPayerId: string;
  quaternaryMemberId: string;
  quaternaryGroupNumber?: string;
  quaternaryPayerClaimControlNumber?: string;
  medicareSecondaryReasonCode?: string;
  nonInsurancePayerFhirId: string;
  nonInsurancePayerName: string;
  renderingProviderId: string;
  renderingProviderType: string;
  renderingProvider: string;
  renderingNpi: string;
  renderingTaxonomy: string;
  // Claim-level "other" care team provider (CMS-1500 item 17): ordering, referring or supervising.
  otherProviderId: string;
  otherProviderType: string;
  otherProviderRole: ClaimOtherProviderRole | '';
  otherProviderName: string;
  otherProviderNpi: string;
  billingProviderFhirId: string;
  billingProviderType: string;
  billingProvider: string;
  billingNpi: string;
  billingTin: string;
  billingTaxonomy: string;
  facilityFhirId: string;
  serviceFacility: string;
  serviceFacilityId: string;
  serviceFacilityAddress: string;
  serviceFacilityAddressParts: {
    line1: string;
    line2: string;
    city: string;
    state: string;
    postalCode: string;
  };
  serviceFacilityNpi: string;
  serviceFacilityClia?: string;
  diagnoses: { sequence: number; code: string; display: string }[];
  serviceLines: {
    sequence: number;
    cptCode: string;
    description: string;
    modifiers: string[];
    units: number;
    charges: number;
    serviceDate: string;
    placeOfService: string;
    diagnosisPointers: number[];
    revenueCode: string;
    drug?: { ndc: string; quantity: number; units: string };
    orderingProvider?: { firstName: string; lastName: string; npi?: string; providerId?: string };
  }[];
  billed: number;
  allowed: number;
  insurancePaid: number;
  patientResp: number | null;
  patientPaid: number;
  nioPaid: number;
  writeOffsTotal: number;
  balance: number;
  adjudicated: boolean;
  // when Oystehr first sent the claim to the payer; '' when it was never submitted from Ottehr
  firstSubmittedDate: string;
  remits: ClaimRemit[];
  insurancePayments: ClaimInsurancePayment[];
  patientPayments: ClaimPatientPayment[];
  nioPayments: ClaimNioPayment[];
  otherClaims: {
    id: string;
    status: string;
    arStage: string;
    serviceDate: string;
    payerName: string;
    billed: number;
    cptCodes: string[];
  }[];
  tags: string[];
  pcn?: string;
  billType: string;
  patientDischargeStatusCode: string;
  admissionType: string;
  admissionSource: string;
  admissionDate: string;
  dischargeDate: string;
  accidentType: CLAIM_ACCIDENT_TYPE[];
  accidentState: string;
  accidentDate: string;
  attachments: ClaimAttachment[];
  writeOffs: ClaimWriteOff[];
  invoices: ClaimInvoiceSummary[];
}

interface Paginated {
  total: number;
  offset: number;
  pageSize: number;
}

export interface SearchBillingPatientsResponse extends Paginated {
  patients: BillingPatientOption[];
}

export interface SearchBillingClaimsResponse extends Paginated {
  claims: BillingClaimItem[];
  incomplete?: boolean;
}

export interface BillingClaimTaskItem {
  id: string;
  status: Task['status'];
  encounterId?: string;
  encounterDate?: string;
  appointmentId?: string;
  patientId?: string;
  patientName?: string;
  payerNames: string[];
  createdAt?: string;
  updatedAt?: string;
  error?: string;
}

export interface SearchBillingClaimTasksResponse extends Paginated {
  tasks: BillingClaimTaskItem[];
  incomplete?: boolean;
}

export interface BillingClaimsExportKickOffResponse {
  taskId: string;
}

export interface BillingClaimsExportStatusResponse {
  status: 'requested' | 'in-progress' | 'completed' | 'failed';
  downloadUrl?: string;
  error?: string;
  incomplete?: boolean;
}

export type BillingClaimsExportResponse = BillingClaimsExportKickOffResponse | BillingClaimsExportStatusResponse;

// amounts in dollars
export interface PatientArClaimItem {
  claimId: string;
  patientId: string;
  patientName: string;
  patientDob: string;
  encounterId: string | null;
  appointmentId: string | null;
  serviceDate: string;
  finalizationDate: string;
  billed: number;
  allowed: number;
  insurancePaid: number;
  patientResp: number | null;
  patientPaid: number;
  balance: number;
  adjudicated: boolean;
}

export interface SearchBillingPatientARClaimsResponse extends Paginated {
  claims: PatientArClaimItem[];
}

export interface PatientBalanceSummary {
  currentBalance: number;
  claimsWithPatientBalance: number;
}

export interface GetBillingPatientBalanceResponse {
  claims: PatientArClaimItem[];
  balance: PatientBalanceSummary;
}

export interface SearchBillingProvidersResponse extends Paginated {
  providers: BillingProviderOption[];
}

export interface SearchBillingErasResponse extends Paginated {
  eras: EraListItem[];
}

export interface SearchBillingLocationsResponse {
  locations: BillingLocationOption[];
}

export interface SearchBillingServicesResponse {
  services: BillingService[];
}

export interface SearchBillingPayersResponse {
  payers: BillingPayerOption[];
  // Pass back as `cursor` with the same search query to fetch the next page.
  nextCursor?: string | null;
}

export interface SearchCodeResponse {
  codes: BillingCodeOption[];
}

export interface SearchBillingTagsResponse {
  tags: BillingTag[];
}

export interface PaymentsReportPayerRow {
  payerId: string;
  payerName: string;
  eraCount: number;
  claimCount: number;
  billed: number;
  allowed: number;
  insurancePaid: number;
  patientResp: number;
  checkTotal: number;
}

export interface PaymentsReportWaterfallCell {
  // 'YYYY-MM'; 'unknown' when the claim or its service date can't be resolved
  serviceMonth: string;
  // 'YYYY-MM' of the ERA check date
  checkMonth: string;
  paid: number;
}

// One cached run of a report kind; params re-request that run (dateFrom/dateTo for windowed kinds)
export interface BillingReportHistoryEntry {
  params: Record<string, unknown>;
  generatedAt: string;
  sizeBytes: number;
}

export interface GetBillingReportHistoryResponse {
  entries: BillingReportHistoryEntry[];
}

// collected vs. what was collectible; the rate is derived client-side (collected / expected)
export interface NetCollectionsBucket {
  collected: number;
  expected: number;
}

export interface NetCollectionsPayerRow {
  payerId: string;
  payerName: string;
  // stable drilldown identity: the ERA-carried payer id + name the rollup grouped by
  payerKey: string;
  claimCount: number;
  allowed: number;
  patientResp: number;
  // allowed − patient responsibility: the insurance-collectible amount
  expected: number;
  paid: number;
}

// 'YYYY-MM' cash-basis buckets: insurance by ERA check month, patient by payment month
export interface NetCollectionsMonthlyPoint {
  month: string;
  insurance: NetCollectionsBucket;
  patient: NetCollectionsBucket;
}

export interface GetBillingNetCollectionsReportResponse {
  // collected = insurance paid + patient net; expected = allowed
  overall: NetCollectionsBucket;
  // collected = insurance paid; expected = allowed − patient responsibility
  insurance: NetCollectionsBucket;
  // collected = patient payments net of refunds; expected = patient responsibility
  patient: NetCollectionsBucket;
  payerRows: NetCollectionsPayerRow[];
  monthly: NetCollectionsMonthlyPoint[];
  generatedAt: string;
  fromCache: boolean;
  status?: ReportRefreshStatus;
}

// net-collections drilldown dataset: the window's ERAs with their matched claims only
export interface NetCollectionsDetailClaim {
  patientName: string;
  pcn: string;
  dos: string;
  allowed: number;
  patientResp: number;
  paid: number;
}

export interface NetCollectionsDetailEra {
  id: string;
  checkNumber: string;
  checkDate: string;
  // the payer row's payerKey
  payerKey: string;
  payerName: string;
  checkAmount: number;
  // matched-claim rollups — the same amounts the payer row aggregates
  allowed: number;
  patientResp: number;
  paid: number;
  claims: NetCollectionsDetailClaim[];
}

export interface NetCollectionsReportDetail {
  eras: NetCollectionsDetailEra[];
}

export interface GetBillingNetCollectionsDrilldownResponse {
  eras: NetCollectionsDetailEra[];
  // when the drilldown detail snapshot was computed
  generatedAt?: string;
  status?: ReportRefreshStatus;
}

// Refresh state of a cached billing report.
export interface ReportRefreshStatus {
  state: 'idle' | 'running' | 'error';
  // when the served cache was generated
  lastCompletedAt?: string;
  // worker phase text while running
  progress?: string;
  // most recent failure's reason
  error?: string;
  // stored (gzip) size of the served cache object
  cacheSizeBytes?: number;
}

export interface GetBillingPaymentsReportResponse {
  rows: PaymentsReportPayerRow[];
  totals: Omit<PaymentsReportPayerRow, 'payerId' | 'payerName'>;
  // DOS-month × check-month matrix over all ERAs, independent of the report's date window
  waterfall: PaymentsReportWaterfallCell[];
  generatedAt: string;
  fromCache: boolean;
  status?: ReportRefreshStatus;
}

export interface PaymentsReportDrilldownClaim {
  patientName: string;
  pcn: string;
  dos: string;
  billed: number;
  allowed: number;
  paid: number;
  patientResp: number;
}

export interface PaymentsReportDrilldownEra {
  id: string;
  checkNumber: string;
  checkDate: string;
  payerName: string;
  checkAmount: number;
  claims: PaymentsReportDrilldownClaim[];
}

export interface GetBillingPaymentsReportDrilldownResponse {
  eras: PaymentsReportDrilldownEra[];
  // when the drilldown detail snapshot was computed
  generatedAt?: string;
  status?: ReportRefreshStatus;
}

// payments drilldown dataset: every ERA with its claims and filter dimensions
export interface PaymentsReportDetailClaim extends PaymentsReportDrilldownClaim {
  // 'YYYY-MM' or 'unknown'
  serviceMonth: string;
}

export interface PaymentsReportDetailEra extends Omit<PaymentsReportDrilldownEra, 'claims'> {
  // payer reference id ('' when the ERA has no payer reference)
  payerId: string;
  // 'YYYY-MM' or 'unknown'
  checkMonth: string;
  claims: PaymentsReportDetailClaim[];
}

export interface PaymentsReportDetail {
  eras: PaymentsReportDetailEra[];
}

export interface PatientPaymentsReportRow {
  // FHIR Location id resolved via encounter → appointment → participant ('' when unresolved)
  locationId: string;
  locationName: string;
  paymentMethod: string;
  paymentCount: number;
  collected: number;
  refunded: number;
  net: number;
}

export interface PatientPaymentItem {
  date: string;
  patientName: string;
  locationName: string;
  paymentMethod: string;
  amount: number;
  // live Stripe-derived status ('Paid', 'Invoice paid', 'Invoice past due', 'Refunded', ...); '' for manual payments
  stripeStatus: string;
  description: string;
  // FHIR Appointment id of the visit the payment belongs to ('' when unresolved)
  appointmentId: string;
  encounterDate: string;
}

export interface GetBillingPatientPaymentsReportResponse {
  rows: PatientPaymentsReportRow[];
  totals: Omit<PatientPaymentsReportRow, 'locationId' | 'locationName' | 'paymentMethod'>;
  generatedAt: string;
  fromCache?: boolean;
  status?: ReportRefreshStatus;
}

// patient-payments drilldown dataset: every payment in the window
export interface PatientPaymentsDetailItem extends PatientPaymentItem {
  // '' when unresolved; the drilldown 'none' filter selects these
  locationId: string;
}

export interface PatientPaymentsReportDetail {
  payments: PatientPaymentsDetailItem[];
}

export interface GetBillingPatientPaymentsDrilldownResponse {
  payments: PatientPaymentItem[];
  // when the drilldown detail snapshot was computed
  generatedAt?: string;
  status?: ReportRefreshStatus;
}

export interface CardOnFileReportRow {
  stripeCustomerId: string;
  customerName: string;
  // connected account the customer lives on ('' = platform account)
  stripeAccountId: string;
  livemode: boolean;
  patientId: string;
  patientName: string;
  // Stripe payment method id ('' = no card on file)
  cardId: string;
  cardBrand: string;
  cardLast4: string;
  lastVisitDate: string;
  lastVisitAppointmentId: string;
  // open (unpaid) Stripe invoices for this customer
  openInvoiceCount: number;
  openInvoiceAmount: number;
  hasPastDueInvoice: boolean;
}

export interface GetBillingCardsOnFileReportResponse {
  rows: CardOnFileReportRow[];
  totals: { customers: number; withCard: number; withoutCard: number; withOpenInvoices: number };
  // customers whose fallback card lookup hasn't run yet; the refresh worker drains these
  pendingCardLookups: number;
  generatedAt: string;
  fromCache: boolean;
  status?: ReportRefreshStatus;
}

export type InvoiceReportCategory = 'upcoming' | 'past-due-no-card' | 'past-due-not-attempted' | 'past-due-failed';

export interface InvoiceReportRow {
  stripeInvoiceId: string;
  invoiceNumber: string;
  // connected account the invoice lives on ('' = platform account)
  stripeAccountId: string;
  livemode: boolean;
  stripeCustomerId: string;
  customerName: string;
  patientId: string;
  patientName: string;
  // outstanding balance (Stripe amount_remaining)
  amountDue: number;
  createdDate: string;
  // '' when the invoice has no due date
  dueDate: string;
  // start of aging ('' = not yet aging): due date, else finalization once a charge was attempted
  agingAnchorDate: string;
  // visit the invoice was issued for, resolved from invoice metadata
  visitDate: string;
  appointmentId: string;
  category: InvoiceReportCategory;
  attemptCount: number;
  lastPaymentError: string;
  hostedInvoiceUrl: string;
  cardBrand: string;
  cardLast4: string;
}

export interface InvoiceAgingTrendPoint {
  snapshotDate: string;
  label: string;
  // keyed by aging bucket: 'not-yet-due', '0-30', '30-60', '60-90', '90-120', '120-150', '150+'
  buckets: Record<string, { count: number; amountDue: number }>;
}

export interface GetBillingInvoiceReportResponse {
  rows: InvoiceReportRow[];
  totals: Record<InvoiceReportCategory, { count: number; amountDue: number }>;
  // month-end snapshots reconstructed from all Stripe invoices via status_transitions
  agingTrend: InvoiceAgingTrendPoint[];
  generatedAt: string;
  fromCache: boolean;
  status?: ReportRefreshStatus;
}

// One cell of the pipeline overview: claims sharing an AR stage and active-group status.
export interface PipelineReportRow {
  // AR stage tag code ('' = no stage set)
  arStage: string;
  // active status-group primary field value for that stage ('' = no status set)
  status: string;
  claimCount: number;
  totalBilled: number;
}

// Insurance Payer AR attention buckets: adjudication problems and claims with no recent activity.
export interface PipelineInsuranceBreakout {
  denied: { claimCount: number; totalBilled: number };
  rejected: { claimCount: number; totalBilled: number };
  stale: { claimCount: number; totalBilled: number };
  // claims with no update in this many days count as stale
  staleDays: number;
  // _lastUpdated cutoff used for the stale bucket, for drilldown filtering
  staleBefore: string;
}

export interface GetBillingPipelineReportResponse {
  rows: PipelineReportRow[];
  totals: { claims: number; totalBilled: number };
  insuranceBreakout: PipelineInsuranceBreakout;
  // closest daily snapshot from ~a week ago, for week-over-week deltas (absent until history accrues)
  previous?: { snapshotDate: string; rows: PipelineReportRow[] };
  generatedAt: string;
  fromCache: boolean;
  status?: ReportRefreshStatus;
}

// One actor's claim-action tallies over the report window, from claim-history Provenances.
export interface ProductivityReportRow {
  // Practitioner/... (human) or Device/... (system) reference
  actorRef: string;
  actorName: string;
  actorType: 'human' | 'system';
  // counts keyed by CLAIM_PROVENANCE_ACTIVITY_CODES values (CREATE, UPDATE, ...)
  actionsByActivity: Record<string, number>;
  totalActions: number;
  // distinct claims acted on
  claimsTouched: number;
  lastActionAt: string;
}

export interface GetBillingProductivityReportResponse {
  rows: ProductivityReportRow[];
  totals: { actions: number; claimsTouched: number; actors: number };
  generatedAt: string;
  fromCache?: boolean;
  status?: ReportRefreshStatus;
}

export type GetBillingCoverageResponse = BillingCoverageOption;

export interface GetPatientCoveragesResponse {
  coverages: BillingCoverageOption[];
}

export interface CreatedResourceResponse {
  id: string;
}

export interface SavedResourceResponse {
  id: string | undefined;
}

export interface DeletedResponse {
  deleted: true;
}

export interface OkResponse {
  ok: true;
}

export interface ExportClaimX12Response {
  x12: string;
}

export interface CreatedClaimResponse {
  claimId: string;
}

export type ChargeItemDefinitionType = 'charge-master' | 'fee-schedule';

export const CHARGE_ITEM_DEFINITION_DEFAULTS = ['insurance', 'non-insurance', 'self-pay'] as const;
export type ChargeItemDefinitionDefault = (typeof CHARGE_ITEM_DEFINITION_DEFAULTS)[number];

export interface SearchChargeItemDefinitionItem {
  id: string;
  type: ChargeItemDefinitionType;
  name: string;
  status: 'active' | 'retired';
  description?: string;
  default?: ChargeItemDefinitionDefault;
  effectiveDate?: string;
}

export interface SearchChargeItemDefinitionsResponse {
  items: SearchChargeItemDefinitionItem[];
  total: number;
  offset: number;
  pageSize: number;
}

export interface BillingChargeItemDefinitionProcedureCode {
  code: string;
  description?: string;
  modifier?: string;
  amount: number;
}

export interface BillingChargeItemDefinition {
  id: string;
  type: ChargeItemDefinitionType;
  name: string;
  status: 'active' | 'retired';
  description?: string;
  default?: ChargeItemDefinitionDefault;
  effectiveDate?: string;
  procedureCodes: BillingChargeItemDefinitionProcedureCode[];
}

export interface BillingService {
  name: string;
}

export interface RecordBillingManualPaymentResponse {
  paymentNoticeId: string;
  // present when the notice is linked to an existing billing Claim
  claimId?: string;
}

export interface GetBillingInvoiceRecipientResponse {
  patient: { fullName: string; dob?: string; gender?: string; phoneNumber?: string };
  responsibleParty: { fullName?: string; email?: string; phoneNumber?: string };
  location?: string;
  visitDate?: string;
}

export interface CreateBillingInvoiceResponse {
  invoiceId: string;
  stripeInvoiceId: string;
  // True when this request's SMS was accepted, which does not confirm delivery. False when it failed.
  // Missing when this request sent no SMS, such as a retry of an invoice that was already sent or paid.
  smsSent?: boolean;
}

export type CheckBillingNioInvoiceResponse =
  | {
      invoiceable: true;
    }
  | {
      invoiceable: false;
      reason: string;
    };

export interface PreviewBillingNioInvoiceResponse {
  pdfBase64: string;
  recipient: {
    id: string;
    name: string;
  };
}

export interface CreateBillingNioInvoiceResponse {
  invoiceId: string;
  invoiceNumber: string;
  pdfUrl: string;
}

export interface BillingInvoiceSummary {
  id: string;
  status: BillingInvoiceListStatus;
  // FHIR Invoice.date as an ISO timestamp.
  issueDate: string;
  dueDate: string;
  amount: number;
  hostedInvoiceUrl?: string;
}

export interface BillingInvoiceListItem extends BillingInvoiceSummary {
  patientId?: string;
  patientName?: string;
  claimId?: string;
  serviceDate?: string;
  kind?: BillingInvoiceKind;
  number?: string;
  recipient?: {
    id: string;
    name: string;
  };
  balance?: number;
  pastDue?: boolean;
}

export interface ClaimInvoiceSummary extends BillingInvoiceSummary {
  kind: BillingInvoiceKind;
  pastDue: boolean;
}

export interface SearchBillingInvoicesResponse extends Paginated {
  invoices: BillingInvoiceListItem[];
}

export interface BillingOutreachTask extends OutreachTaskSummary {
  invoice?: BillingInvoiceSummary & { claimId?: string };
}

export interface ListBillingOutreachTasksResponse extends Omit<ListOutreachTasksResponse, 'tasks'> {
  tasks: BillingOutreachTask[];
}

export interface GetBillingInvoiceStatementResponse {
  html: string;
  // When the current statement PDF in the patient's chart was made.
  generatedAt?: string;
  // A short-lived link to that PDF.
  pdfUrl?: string;
}

export interface BillingInvoiceClaimLine {
  claimId: string;
  patientId: string;
  patientName: string;
  serviceDate: string;
  arStage: string;
  status: string;
  amount: number;
}

export interface BillingInvoicePayment {
  paymentId: string;
  paymentDate: string;
  amount: number;
  method: string;
  reference?: string;
  attachment?: {
    fileName: string;
    url: string;
  };
}

export interface RecordBillingNioInvoicePaymentResponse {
  paymentId: string;
}

export interface PresignBillingInvoicePaymentAttachmentResponse {
  uploadUrl: string;
  path: string;
}

export interface SetupBillingNioInvoiceCardResponse {
  clientSecret: string;
  // undefined for the platform account
  stripeAccount?: string;
}

export interface ListBillingNioInvoicePaymentMethodsResponse {
  cards: BillingCard[];
}

export interface BillingInvoiceDetail extends BillingInvoiceListItem {
  claims: BillingInvoiceClaimLine[];
  payments: BillingInvoicePayment[];
  pdfUrl?: string;
  voidReason?: string;
}

export interface IssueBillingInvoiceNumberResponse {
  invoiceNumber: string;
}

export interface AddClaimAttachmentResponse {
  documentReferenceId: string;
  uploadUrl: string;
}

export interface DownloadClaimAttachmentResponse {
  downloadUrl: string;
}

export interface CreateTimelyFilingReportResponse {
  fileName: string;
  pdfBase64: string;
}

export interface AddEraAttachmentResponse {
  documentReferenceId: string;
  uploadUrl: string;
}

export interface DownloadEraAttachmentResponse {
  downloadUrl: string;
}
