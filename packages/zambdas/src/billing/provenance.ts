import Oystehr, { BatchInputPatchRequest, BatchInputPostRequest, BatchInputRequest } from '@oystehr/sdk';
import { Operation } from 'fast-json-patch';
import {
  Claim,
  ClaimResponse,
  Coding,
  Coverage,
  Device,
  DocumentReference,
  Extension,
  FhirResource,
  Location,
  Organization,
  Patient,
  PaymentNotice,
  Practitioner,
  Provenance,
  ProvenanceAgent,
  ProvenanceEntity,
  Reference,
  RelatedPerson,
  Resource,
} from 'fhir/r4b';
import { DateTime } from 'luxon';
import { userMe } from 'utils/lib/auth/user-me.helper';
import { formatBillingProviderLicense, getClaimNonInsurancePayer } from 'utils/lib/fhir/billing';
import { convertFhirNameToDisplayName } from 'utils/lib/fhir/convertFhirNameToDisplayName';
import { getAllFhirSearchPages } from 'utils/lib/fhir/getAllFhirSearchPages';
import { getExtensionValue, getNPI, getTaxID, makeOptimisticLockIfMatchHeader } from 'utils/lib/fhir/helpers';
import {
  parsePaymentRefundsFromNotice,
  parsePaymentVoidFromNotice,
  settledRefundTotalInCents,
} from 'utils/lib/fhir/paymentRefunds';
import { getCandidPlanTypeCodeFromCoverage } from 'utils/lib/helpers/helpers';
import {
  CLAIM_ACCIDENT_STATE_EXTENSION_URL,
  CLAIM_ACCIDENT_TYPE_DISPLAY_VALUES,
  CLAIM_ACCIDENT_TYPE_EXTENSION_URLS,
  CLAIM_ACCIDENT_TYPES,
  CODE_SYSTEM_CLAIM_ACCIDENT_DATE,
  CODE_SYSTEM_CLAIM_ACCIDENT_DATE_CODE,
  CODE_SYSTEM_CLAIM_INFORMATION_CATEGORY,
} from 'utils/lib/helpers/rcm/constants';
import { paymentStatusLabel } from 'utils/lib/helpers/rcm/payment-status';
import { Secrets } from 'utils/lib/secrets';
import { CLAIM_TAG_SYSTEM, MEDICARE_SECONDARY_REASON_OPTIONS } from 'utils/lib/types/data/billing/billing.constants';
import {
  CLAIM_PROVENANCE_ACKNOWLEDGMENT_EXTENSION_URL,
  CLAIM_PROVENANCE_ACTIVITY,
  CLAIM_PROVENANCE_AGENT_TYPE,
  CLAIM_PROVENANCE_CHANGE_REF_URL,
  CLAIM_PROVENANCE_DIFF_EXTENSION_URL,
  CLAIM_PROVENANCE_NOTE_EXTENSION_URL,
  CLAIM_PROVENANCE_TRANSMIT_EXTENSION_URL,
  CLAIM_RULES_ENGINE_DEVICE_IDENTIFIER,
  CLAIM_RULES_ENGINE_DEVICE_NAME,
  CLAIM_SUBMISSION_ERROR_FIELD,
  CLAIM_SYSTEM_DEVICE_IDENTIFIER,
  CLAIM_SYSTEM_DEVICE_NAME,
  ClaimAcknowledgmentEvent,
  ClaimFieldChange,
  ClaimHistoryRuleRef,
  ClaimProvenanceActivityKey,
  ClaimTransmitEvent,
} from 'utils/lib/types/data/billing/claim-history';
import {
  buildClaimStatusDateExtensions,
  CLAIM_STATUS_FIELDS,
  ClaimStatusFieldKey,
  formatAntCaseString,
  formatClaimStatusValue,
  getClaimStatusValues,
} from 'utils/lib/types/data/billing/claim-status';
import { RULES_ENGINE_INSURANCES } from 'utils/lib/types/data/billing/rules-engine.constants';
import { HOLD_TAG_NAME } from 'utils/lib/types/data/billing/system-tags';
import { formatCurrency, formatCurrencyFromCents } from 'utils/lib/utils/convert';
import {
  extractClaimResponseAmounts,
  extractLineAmounts,
  extractReportedCharge,
  matchedClaimId,
  toClaimPatientPayment,
} from './claim-amounts';
import { transmitEventFromClaimResponse } from './claim-status-responses';
import { eraContainedMemberId, keyedLineDate, resolveEraPayee } from './era-remits';
import { patientNameText } from './manual-era';
import { getCLIA, getPlaceOfServiceCode } from './service-facility.helpers';
import {
  buildUpdatedClaimStatusTags,
  ClaimCareTeamRole,
  coverageGroupNumber,
  ERA_ICN_EXTENSION,
  ERA_ITEM_PROCEDURE_CODE_EXTENSION,
  ERA_ITEM_REMARK_CODE_EXTENSION,
  ERA_PCN_EXTENSION,
  ERA_STATUS_CODE_EXTENSION,
  EXTENSION_CLAIM_ADMISSION_TYPE_CODE,
  EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER,
  EXTENSION_CLAIM_MEDICARE_SECONDARY_CODE,
  EXTENSION_CLAIM_PATIENT_DISCHARGE_STATUS,
  EXTENSION_CLAIM_POINT_OF_ORIGIN_CODE,
  fhirName,
  formatAddress,
  getClaimBillType,
  getClaimCareTeamRoleMember,
  getClaimRenderingCareTeamMember,
  getClaimService,
  getClaimSupportingInfo,
  getClaimType,
  getEraExtensionString,
  getPayerClaimControlNumber,
  getProviderLicense,
  getTaxonomy,
  isInstitutionalClaim,
  readClaimItemDrug,
  readClaimItemOrderingProvider,
  readClaimItemPriorAuthorizationNumber,
  readClaimPriorAuthorizationNumber,
  sortClaimInsurance,
} from './shared';

// ---------------------------------------------------------------------------
// Claim history (Provenance) — design overview
//
// Every create/mutation of a Claim or one of its working-copy resources writes a Provenance in the
// same FHIR transaction as the change. Each Provenance targets BOTH the changed resource and the
// claim, so `Provenance?target=Claim/{id}` returns the claim's complete history even for working
// copies that were later replaced or removed. The field-level before/after diff is stored inline as
// an extension, with display names captured at write time; FHIR _history remains the source of truth.
// The raw references behind reference-typed fields are stored as Provenance.entity entries (not in
// the diff JSON) so a transaction that creates the referenced resource under a urn:uuid fullUrl gets
// them rewritten to the real ids by the server; get-billing-claim-history reattaches them.
// ---------------------------------------------------------------------------

// `ref` is set for reference-typed fields: it drives change detection (display-only differences are
// not changes) and lets the read API attach screen links / resolve names for values written without
// a display.
type FieldProjection = { field: string; label: string; value: string; ref?: string };

function refValue(ref?: { reference?: string; display?: string }): string {
  if (!ref) return '';
  return ref.display ?? ref.reference ?? '';
}

function joinDiagnoses(claim: Claim): string {
  return (claim.diagnosis ?? [])
    .map((dx) => dx.diagnosisCodeableConcept?.coding?.[0])
    .map((c) => [c?.code, c?.display].filter(Boolean).join(' '))
    .filter(Boolean)
    .join('; ');
}

function joinServiceLines(claim: Claim): string {
  return (claim.item ?? [])
    .map((item) => {
      const cpt = item.productOrService?.coding?.[0]?.code ?? '';
      const serviceDate = item.servicedPeriod?.start ?? item.servicedDate;
      const placeOfService = item.locationCodeableConcept?.coding?.[0]?.code;
      const modifiers = (item.modifier ?? []).map((modifier) => modifier.coding?.[0]?.code).filter(Boolean);
      const revenueCode = item.revenue?.coding?.[0]?.code;
      const units = item.quantity?.value;
      const charge = item.net?.value;
      const drug = readClaimItemDrug(item);
      return [
        cpt,
        serviceDate,
        placeOfService ? `POS ${placeOfService}` : '',
        modifiers.length ? `mod ${modifiers.join(',')}` : '',
        item.diagnosisSequence?.length ? `dx ${item.diagnosisSequence.join(',')}` : '',
        revenueCode ? `rev ${revenueCode}` : '',
        units != null ? `x${units}` : '',
        charge != null ? `$${charge}` : '',
        drug ? `NDC ${drug.ndc} ${drug.quantity} ${drug.units}` : '',
      ]
        .filter(Boolean)
        .join(' ');
    })
    .filter(Boolean)
    .join('; ');
}

function joinOrderingProviders(claim: Claim): string {
  const lines = (claim.item ?? []).map((item) => {
    const display = getExtensionValue(item, EXTENSION_CLAIM_ITEM_ORDERING_PROVIDER, 'valueReference')?.display;
    const npi = readClaimItemOrderingProvider(claim, item, [])?.npi;
    return [display, npi ? `NPI ${npi}` : ''].filter(Boolean).join(' ');
  });
  return lines.some(Boolean) ? lines.join('; ') : '';
}

function joinLinePriorAuthorizationNumbers(claim: Claim): string {
  return (claim.item ?? [])
    .map((item) => ({ item, number: readClaimItemPriorAuthorizationNumber(claim, item) }))
    .filter(({ number }) => number)
    .map(({ item, number }) => `Line ${item.sequence}: ${number}`)
    .join('; ');
}

const CARE_TEAM_ROLE_FIELDS: { role: ClaimCareTeamRole; field: string; label: string }[] = [
  { role: 'referring', field: 'referringProvider', label: 'Referring Provider' },
  { role: 'ordering', field: 'orderingProvider', label: 'Ordering Provider (claim-level)' },
  { role: 'supervising', field: 'supervisingProvider', label: 'Supervising Provider' },
];

function projectClaim(claim: Claim): FieldProjection[] {
  const institutional = claim.type != null && isInstitutionalClaim(claim);
  const out: FieldProjection[] = [
    { field: 'claimType', label: 'Claim Type', value: claim.type ? getClaimType(claim) : '' },
  ];
  const values = getClaimStatusValues(claim);
  for (const field of CLAIM_STATUS_FIELDS) {
    out.push({
      field: `status.${field.key}`,
      label: field.label,
      value: formatClaimStatusValue(field, values[field.key]),
    });
  }
  const rendering = getClaimRenderingCareTeamMember(claim)?.provider;
  const sortedInsurance = sortClaimInsurance(claim);
  out.push(
    { field: 'diagnoses', label: 'Diagnoses', value: joinDiagnoses(claim) },
    { field: 'serviceLines', label: 'Service Lines', value: joinServiceLines(claim) },
    { field: 'totalCharges', label: 'Total Charges', value: claim.total?.value != null ? `$${claim.total.value}` : '' },
    {
      field: 'billingProvider',
      label: 'Billing Provider',
      value: refValue(claim.provider),
      ref: claim.provider?.reference,
    },
    { field: 'renderingProvider', label: 'Rendering Provider', value: refValue(rendering), ref: rendering?.reference },
    ...CARE_TEAM_ROLE_FIELDS.map(({ role, field, label }) => {
      const provider = getClaimCareTeamRoleMember(claim, role)?.provider;
      return { field, label, value: refValue(provider), ref: provider?.reference };
    }),
    { field: 'facility', label: 'Service Facility', value: refValue(claim.facility), ref: claim.facility?.reference },
    { field: 'payer', label: 'Payer', value: refValue(claim.insurer), ref: claim.insurer?.reference },
    {
      field: 'nonInsurancePayer',
      label: 'Non-insurance Payer',
      value: refValue(getClaimNonInsurancePayer(claim)),
      ref: getClaimNonInsurancePayer(claim)?.reference,
    },
    {
      field: 'coverage',
      label: 'Coverage',
      value: sortedInsurance
        .map((i) => refValue(i.coverage))
        .filter(Boolean)
        .join(', '),
      ref: sortedInsurance
        .map((i) => i.coverage?.reference)
        .filter(Boolean)
        .join(', '),
    },
    {
      field: 'tags',
      label: 'Tags',
      value: (claim.meta?.tag ?? [])
        .filter((t) => t.system === CLAIM_TAG_SYSTEM)
        .map((t) => t.code)
        .filter(Boolean)
        .join(', '),
    },
    ...RULES_ENGINE_INSURANCES.map((insurance) => ({
      field: insurance === 'primary' ? 'payerClaimControlNumber' : `${insurance}PayerClaimControlNumber`,
      label:
        insurance === 'primary'
          ? 'Payer Claim Control Number'
          : `${insurance[0].toUpperCase()}${insurance.slice(1)} Payer Claim Control Number`,
      value: getPayerClaimControlNumber(claim, insurance) ?? '',
    })),
    {
      field: 'service',
      label: 'Service',
      value: formatAntCaseString(getClaimService(claim)),
    },
    {
      field: 'billType',
      label: 'Bill Type',
      value: getClaimBillType(claim),
    },
    {
      field: 'dischargeStatus',
      label: 'Patient Discharge Status',
      value: getExtensionValue(claim, EXTENSION_CLAIM_PATIENT_DISCHARGE_STATUS, 'valueString') ?? '',
    },
    {
      field: 'admissionType',
      label: 'Admission Type',
      value: getExtensionValue(claim, EXTENSION_CLAIM_ADMISSION_TYPE_CODE, 'valueString') ?? '',
    },
    {
      field: 'admissionSource',
      label: 'Admission Source',
      value: getExtensionValue(claim, EXTENSION_CLAIM_POINT_OF_ORIGIN_CODE, 'valueString') ?? '',
    },
    {
      field: 'admissionDate',
      label: 'Admission Date',
      value: institutional ? claim.billablePeriod?.start ?? '' : '',
    },
    {
      field: 'dischargeDate',
      label: 'Discharge Date',
      value: institutional ? claim.billablePeriod?.end ?? '' : '',
    },
    {
      field: 'accidentType',
      label: 'Accident Type',
      value: CLAIM_ACCIDENT_TYPES.filter((type) =>
        getExtensionValue(claim, CLAIM_ACCIDENT_TYPE_EXTENSION_URLS[type], 'valueBoolean')
      )
        .map((type) => CLAIM_ACCIDENT_TYPE_DISPLAY_VALUES[type])
        .join(', '),
    },
    {
      field: 'accidentState',
      label: 'Accident State',
      value: getExtensionValue(claim, CLAIM_ACCIDENT_STATE_EXTENSION_URL, 'valueString') ?? '',
    },
    {
      field: 'accidentDate',
      label: 'Accident Date',
      value:
        getClaimSupportingInfo(
          claim,
          CODE_SYSTEM_CLAIM_INFORMATION_CATEGORY,
          'info',
          CODE_SYSTEM_CLAIM_ACCIDENT_DATE,
          CODE_SYSTEM_CLAIM_ACCIDENT_DATE_CODE
        )?.timingDate ?? '',
    },
    {
      field: 'orderingProviders',
      label: 'Ordering Providers',
      value: joinOrderingProviders(claim),
    },
    {
      field: 'priorAuthorizationNumber',
      label: 'Prior Authorization Number',
      value: readClaimPriorAuthorizationNumber(claim) ?? '',
    },
    {
      field: 'linePriorAuthorizationNumbers',
      label: 'Service Line Prior Authorization Numbers',
      value: joinLinePriorAuthorizationNumbers(claim),
    },
    {
      field: 'medicareSecondaryReason',
      label: 'Medicare as Non-Primary Insurance Reason',
      value:
        MEDICARE_SECONDARY_REASON_OPTIONS[
          getExtensionValue(claim, EXTENSION_CLAIM_MEDICARE_SECONDARY_CODE, 'valueString') ?? ''
        ] ?? '',
    }
  );
  return out;
}

function projectCoverage(c: Coverage): FieldProjection[] {
  return [
    { field: 'memberId', label: 'Member ID', value: c.subscriberId ?? '' },
    { field: 'groupNumber', label: 'Group Number', value: coverageGroupNumber(c) ?? '' },
    { field: 'payer', label: 'Payer', value: refValue(c.payor?.[0]), ref: c.payor?.[0]?.reference },
    {
      field: 'relationship',
      label: 'Relationship',
      value: c.relationship?.coding?.[0]?.display ?? c.relationship?.coding?.[0]?.code ?? '',
    },
    { field: 'planType', label: 'Plan Type', value: getCandidPlanTypeCodeFromCoverage(c) ?? '' },
    { field: 'status', label: 'Status', value: c.status ?? '' },
  ];
}

function projectPatient(p: Patient): FieldProjection[] {
  return [
    { field: 'name', label: 'Name', value: fhirName(p) },
    { field: 'dob', label: 'Date of Birth', value: p.birthDate ?? '' },
    { field: 'gender', label: 'Gender', value: p.gender ?? '' },
    { field: 'address', label: 'Address', value: formatAddress(p.address?.[0]) },
    { field: 'phone', label: 'Phone', value: p.telecom?.find((t) => t.system === 'phone')?.value ?? '' },
    { field: 'email', label: 'Email', value: p.telecom?.find((t) => t.system === 'email')?.value ?? '' },
  ];
}

function projectPractitioner(p: Practitioner): FieldProjection[] {
  return [
    { field: 'name', label: 'Name', value: fhirName(p) },
    { field: 'npi', label: 'NPI', value: getNPI(p) ?? '' },
    { field: 'taxId', label: 'Tax ID', value: getTaxID(p) ?? '' },
    { field: 'taxonomy', label: 'Taxonomy', value: getTaxonomy(p) },
    { field: 'license', label: 'License', value: formatBillingProviderLicense(getProviderLicense(p)) },
    { field: 'address', label: 'Address', value: formatAddress(p.address?.[0]) },
  ];
}

function projectOrganization(o: Organization): FieldProjection[] {
  return [
    { field: 'name', label: 'Name', value: o.name ?? '' },
    { field: 'npi', label: 'NPI', value: getNPI(o) ?? '' },
    { field: 'taxId', label: 'Tax ID', value: getTaxID(o) ?? '' },
    { field: 'taxonomy', label: 'Taxonomy', value: getTaxonomy(o) },
    { field: 'address', label: 'Address', value: formatAddress(o.address?.[0]) },
  ];
}

function projectLocation(l: Location): FieldProjection[] {
  return [
    { field: 'name', label: 'Name', value: l.name ?? '' },
    { field: 'npi', label: 'NPI', value: getNPI(l) ?? '' },
    { field: 'clia', label: 'CLIA', value: getCLIA(l) ?? '' },
    { field: 'posCode', label: 'Place of Service', value: getPlaceOfServiceCode(l) ?? '' },
    { field: 'address', label: 'Address', value: formatAddress(l.address) },
  ];
}

function projectRelatedPerson(r: RelatedPerson): FieldProjection[] {
  return [
    { field: 'name', label: 'Name', value: r.name?.[0] ? convertFhirNameToDisplayName(r.name[0]) : '' },
    { field: 'dob', label: 'Date of Birth', value: r.birthDate ?? '' },
    { field: 'gender', label: 'Gender', value: r.gender ?? '' },
    { field: 'address', label: 'Address', value: formatAddress(r.address?.[0]) },
  ];
}

function projectPaymentNotice(notice: PaymentNotice): FieldProjection[] {
  const payment = toClaimPatientPayment(notice);
  const refundedCents = settledRefundTotalInCents(parsePaymentRefundsFromNotice(notice));
  return [
    {
      field: 'amount',
      label: 'Amount',
      value: formatCurrency(payment.amount),
    },
    {
      field: 'method',
      label: 'Payment Method',
      value: payment.method,
    },
    {
      field: 'paymentDate',
      label: 'Payment Date',
      value: payment.paymentDate,
    },
    {
      field: 'checkNumber',
      label: 'Check Number',
      value: payment.checkNumber ?? '',
    },
    {
      field: 'description',
      label: 'Description',
      value: payment.description,
    },
    {
      field: 'status',
      label: 'Status',
      value: paymentStatusLabel(payment),
    },
    {
      // filters out refund reservations
      field: 'refunded',
      label: 'Refunded',
      value: refundedCents > 0 ? formatCurrencyFromCents(refundedCents) : '',
    },
    {
      field: 'voidReason',
      label: 'Void Reason',
      value: parsePaymentVoidFromNotice(notice)?.reason ?? '',
    },
  ];
}

function projectDocumentReference(documentReference: DocumentReference): FieldProjection[] {
  return [
    {
      field: 'name',
      label: 'Name',
      value: documentReference.content[0]?.attachment.title ?? '',
    },
  ];
}

function formatOptionalCurrency(dollars: number | undefined): string {
  return dollars === undefined ? '' : formatCurrency(dollars);
}

function joinRemitLines(claimResponse: ClaimResponse, containedClaim: Claim | undefined): string {
  return (claimResponse.item ?? [])
    .map((item) => {
      const { billed, allowed, paid, adjustments } = extractLineAmounts(item.adjudication);
      const remarkCodes = (item.extension ?? [])
        .filter((extension) => extension.url === ERA_ITEM_REMARK_CODE_EXTENSION)
        .map((extension) => extension.valueString);
      return [
        getEraExtensionString(item, ERA_ITEM_PROCEDURE_CODE_EXTENSION),
        keyedLineDate(containedClaim, item),
        billed === undefined ? '' : `billed ${formatCurrency(billed)}`,
        allowed === undefined ? '' : `allowed ${formatCurrency(allowed)}`,
        `paid ${formatCurrency(paid)}`,
        ...adjustments.map(
          (adjustment) => `${adjustment.groupCode}-${adjustment.reasonCode} ${formatCurrency(adjustment.amount)}`
        ),
        ...remarkCodes,
      ]
        .filter(Boolean)
        .join(' ');
    })
    .join('; ');
}

function projectClaimResponse(claimResponse: ClaimResponse): FieldProjection[] {
  const { paid, allowed, patientResp } = extractClaimResponseAmounts(claimResponse);
  const contained = claimResponse.contained ?? [];
  const containedClaim = contained.find((resource): resource is Claim => resource.resourceType === 'Claim');
  const containedPatient = contained.find((resource): resource is Patient => resource.resourceType === 'Patient');
  const billingProvider = resolveEraPayee([claimResponse]);
  return [
    {
      field: 'matchedClaim',
      label: 'Matched Claim',
      value: matchedClaimId(claimResponse) ?? '',
    },
    {
      field: 'payer',
      label: 'Payer',
      value: refValue(claimResponse.insurer),
      ref: claimResponse.insurer?.reference,
    },
    {
      field: 'billingProvider',
      label: 'Billing Provider',
      value: billingProvider?.name ?? '',
    },
    {
      field: 'billingProviderNpi',
      label: 'Billing Provider NPI',
      value: billingProvider?.npi ?? '',
    },
    {
      field: 'billingProviderTaxId',
      label: 'Billing Provider Tax ID',
      value: billingProvider?.taxId ?? '',
    },
    {
      field: 'remitDate',
      label: 'Remit Date',
      value: claimResponse.created ?? '',
    },
    {
      field: 'patient',
      label: 'Patient',
      value: patientNameText(containedPatient) ?? '',
    },
    {
      field: 'memberId',
      label: 'Member ID',
      value: eraContainedMemberId(claimResponse),
    },
    {
      field: 'patientAccountNumber',
      label: 'Patient Account Number',
      value: getEraExtensionString(claimResponse, ERA_PCN_EXTENSION) ?? '',
    },
    {
      field: 'statusCode',
      label: 'Claim Status Code',
      value: getEraExtensionString(claimResponse, ERA_STATUS_CODE_EXTENSION) ?? '',
    },
    {
      field: 'payerClaimControlNumber',
      label: 'Payer Claim Control Number',
      value: getEraExtensionString(claimResponse, ERA_ICN_EXTENSION) ?? '',
    },
    {
      field: 'serviceDate',
      label: 'Service Date',
      value: containedClaim?.created ?? '',
    },
    {
      field: 'charge',
      label: 'Charge',
      value: formatOptionalCurrency(extractReportedCharge(claimResponse)),
    },
    {
      field: 'allowed',
      label: 'Allowed',
      value: formatOptionalCurrency(allowed),
    },
    {
      field: 'paid',
      label: 'Paid',
      value: formatCurrency(paid),
    },
    {
      field: 'patientResponsibility',
      label: 'Patient Responsibility',
      value: formatOptionalCurrency(patientResp),
    },
    {
      field: 'serviceLines',
      label: 'Service Lines',
      value: joinRemitLines(claimResponse, containedClaim),
    },
  ];
}

function projectResource(resource: Resource): FieldProjection[] {
  switch (resource.resourceType) {
    case 'Claim':
      return projectClaim(resource as Claim);
    case 'Coverage':
      return projectCoverage(resource as Coverage);
    case 'Patient':
      return projectPatient(resource as Patient);
    case 'Practitioner':
      return projectPractitioner(resource as Practitioner);
    case 'Organization':
      return projectOrganization(resource as Organization);
    case 'Location':
      return projectLocation(resource as Location);
    case 'RelatedPerson':
      return projectRelatedPerson(resource as RelatedPerson);
    case 'PaymentNotice':
      return projectPaymentNotice(resource as PaymentNotice);
    case 'DocumentReference':
      return projectDocumentReference(resource as DocumentReference);
    case 'ClaimResponse':
      return projectClaimResponse(resource as ClaimResponse);
    default:
      return [];
  }
}

/**
 * Field-level diff between two snapshots of the same resource, using business-field projections.
 * `before`/`after` undefined model creation/deletion respectively. Empty values are normalized to
 * null. Reference-typed fields compare by reference, so a display-only difference is not a change.
 */
export function diffResources(before: Resource | undefined, after: Resource | undefined): ClaimFieldChange[] {
  type Merged = { label: string; previous: string | null; next: string | null; previousRef?: string; newRef?: string };
  const merged = new Map<string, Merged>();
  for (const p of before ? projectResource(before) : []) {
    merged.set(p.field, { label: p.label, previous: p.value, next: null, previousRef: p.ref });
  }
  for (const p of after ? projectResource(after) : []) {
    const existing = merged.get(p.field);
    if (existing) {
      existing.next = p.value;
      existing.newRef = p.ref;
    } else {
      merged.set(p.field, { label: p.label, previous: null, next: p.value, newRef: p.ref });
    }
  }

  const changes: ClaimFieldChange[] = [];
  for (const [field, { label, previous, next, previousRef, newRef }] of merged) {
    const unchanged =
      previousRef || newRef ? (previousRef ?? '') === (newRef ?? '') : (previous ?? '') === (next ?? '');
    if (unchanged) continue;
    changes.push({
      field,
      label,
      previousValue: previous && previous !== '' ? previous : null,
      newValue: next && next !== '' ? next : null,
      ...(previousRef ? { previousRef } : {}),
      ...(newRef ? { newRef } : {}),
    });
  }
  return changes;
}

// --- Actor resolution -------------------------------------------------------

// Cached across warm invocations (per module scope), like the M2M token.
let rulesEngineDeviceId: string | undefined;
let systemDeviceId: string | undefined;

/**
 * Resolve (and lazily provision) the singleton Device representing the automated billing rules engine.
 * Uses a FHIR conditional create so concurrent cold starts cannot create duplicates.
 */
export async function ensureRulesEngineDevice(oystehr: Oystehr): Promise<string> {
  if (rulesEngineDeviceId) return rulesEngineDeviceId;

  const identifierToken = `${CLAIM_RULES_ENGINE_DEVICE_IDENTIFIER.system}|${CLAIM_RULES_ENGINE_DEVICE_IDENTIFIER.value}`;
  const tx = await oystehr.fhir.transaction<Device>({
    requests: [
      {
        method: 'POST',
        url: '/Device',
        resource: {
          resourceType: 'Device',
          identifier: [CLAIM_RULES_ENGINE_DEVICE_IDENTIFIER],
          deviceName: [{ name: CLAIM_RULES_ENGINE_DEVICE_NAME, type: 'user-friendly-name' }],
          status: 'active',
        },
        ifNoneExist: [{ name: 'identifier', value: identifierToken }],
      },
    ],
  });
  let device = tx.entry?.[0]?.resource;
  if (!device?.id) {
    // Some servers return no body when the conditional create matched an existing resource.
    device = (
      await oystehr.fhir.search<Device>({
        resourceType: 'Device',
        params: [{ name: 'identifier', value: identifierToken }],
      })
    ).unbundle()[0];
  }
  if (!device?.id) throw new Error('Failed to resolve the rules-engine Device');
  rulesEngineDeviceId = device.id;
  return rulesEngineDeviceId;
}

/**
 * Resolve (and lazily provision) the singleton Device representing general system automation
 * that is not specifically attributable to the rules engine.
 */
export async function ensureSystemDevice(oystehr: Oystehr): Promise<string> {
  if (systemDeviceId) return systemDeviceId;

  const identifierToken = `${CLAIM_SYSTEM_DEVICE_IDENTIFIER.system}|${CLAIM_SYSTEM_DEVICE_IDENTIFIER.value}`;
  const tx = await oystehr.fhir.transaction<Device>({
    requests: [
      {
        method: 'POST',
        url: '/Device',
        resource: {
          resourceType: 'Device',
          identifier: [CLAIM_SYSTEM_DEVICE_IDENTIFIER],
          deviceName: [{ name: CLAIM_SYSTEM_DEVICE_NAME, type: 'user-friendly-name' }],
          status: 'active',
        },
        ifNoneExist: [{ name: 'identifier', value: identifierToken }],
      },
    ],
  });
  let device = tx.entry?.[0]?.resource;
  if (!device?.id) {
    device = (
      await oystehr.fhir.search<Device>({
        resourceType: 'Device',
        params: [{ name: 'identifier', value: identifierToken }],
      })
    ).unbundle()[0];
  }
  if (!device?.id) throw new Error('Failed to resolve the system Device');
  systemDeviceId = device.id;
  return systemDeviceId;
}

type ClaimProvenanceActorWho = 'caller' | 'system' | 'rules';

/**
 * Resolve the acting agent for a billing mutation. FHIR operations run on the M2M client — the
 * Authorization header is identity-only. A caller with a Practitioner profile is the human actor;
 * an authenticated caller without one (M2M automation) is the rules-engine Device. A failure to
 * resolve the caller's identity throws: an audit record with a guessed actor is worse than a
 * retryable error.
 */
export async function resolveClaimActor(
  who: ClaimProvenanceActorWho,
  oystehr: Oystehr,
  authorizationHeader: string | undefined,
  secrets: Secrets | null
): Promise<ProvenanceAgent> {
  switch (who) {
    case 'caller': {
      if (!authorizationHeader) throw new Error('Missing Authorization header for caller actor');
      const token = authorizationHeader?.replace('Bearer ', '');
      if (!token) throw new Error('Missing token for caller actor');
      const user = await userMe(token, secrets);
      if (!user.profile?.includes('Practitioner/')) throw new Error('Caller is not a Practitioner for caller actor');
      return humanClaimActor({
        reference: user.profile,
      });
    }
    case 'system': {
      const deviceId = await ensureSystemDevice(oystehr);
      return {
        type: { coding: [CLAIM_PROVENANCE_AGENT_TYPE.system] },
        who: { reference: `Device/${deviceId}` },
      };
    }
    case 'rules': {
      const deviceId = await ensureRulesEngineDevice(oystehr);
      return {
        type: { coding: [CLAIM_PROVENANCE_AGENT_TYPE.system] },
        who: { reference: `Device/${deviceId}` },
      };
    }
  }
}

// For a zambda that has already looked up the calling Practitioner.
export function humanClaimActor(who: Reference): ProvenanceAgent {
  return {
    type: {
      coding: [CLAIM_PROVENANCE_AGENT_TYPE.human],
    },
    who,
  };
}

// --- Provenance request building --------------------------------------------

export interface ClaimProvenanceArgs {
  // Reference to the changed resource. During a creating transaction this may be a urn:uuid fullUrl,
  // which the server resolves to a literal reference.
  targetReference: string;
  // Reference to the claim this change belongs to (may equal targetReference). Absent for a payment
  // taken before its claim exists; claimHistoryLinkRequests adds it once the claim does.
  claimReference?: string;
  before?: Resource;
  after?: Resource;
  agent: ProvenanceAgent | ProvenanceAgent[];
  activity: ClaimProvenanceActivityKey;
  recorded: string;
  // Versioned reference of the prior version (e.g. Coverage/abc/_history/3), when known.
  priorVersionReference?: string;
  sourceReference?: string;
  // Additional change entries the projection diff can't see (e.g. policy-holder edits folded into
  // the owning Coverage's record).
  extraChanges?: ClaimFieldChange[];
  ruleAttribution?: ReadonlyMap<string, ClaimHistoryRuleRef>;
  note?: string;
  // An acknowledgment reported by the clearinghouse or payer, stored so the timely filing report and
  // the history view can render it without re-parsing the originating ClaimResponse.
  acknowledgment?: ClaimAcknowledgmentEvent;
  // The transmit facts captured when the claim was submitted, stored for the same reason.
  transmit?: ClaimTransmitEvent;
  // A tag no other entry carries: the entry is created only while none has it, so a retried or
  // concurrent write records its change once.
  dedupTag?: Coding;
}

// Multi-reference fields (the claim's coverage field) join their references with ', '.
const MULTI_REF_SEPARATOR = ', ';

// The reference values of a change, as Provenance.entity entries. They live here — in
// Reference-typed elements — rather than inside the diff JSON so that a transaction creating the
// referenced resource (fullUrl urn:uuid:...) gets them rewritten to the real id by the server; a
// urn inside the JSON string would dangle forever. Previous refs use role 'source', new refs
// 'derivation' ('revision' is reserved for the prior-version entry). The linking extension ties
// each entry back to its change and side, with the index preserving order for multi-ref fields.
function changeRefEntities(changes: ClaimFieldChange[]): ProvenanceEntity[] {
  const entities: ProvenanceEntity[] = [];
  for (const change of changes) {
    const sides = [
      { side: 'previous', joinedRefs: change.previousRef, role: 'source' },
      { side: 'new', joinedRefs: change.newRef, role: 'derivation' },
    ] as const;
    for (const { side, joinedRefs, role } of sides) {
      const refs = joinedRefs ? joinedRefs.split(MULTI_REF_SEPARATOR).filter(Boolean) : [];
      refs.forEach((reference, index) => {
        entities.push({
          role,
          what: { reference },
          extension: [{ url: CLAIM_PROVENANCE_CHANGE_REF_URL, valueString: `${change.field}|${side}|${index}` }],
        });
      });
    }
  }
  return entities;
}

// The shape stored in the diff JSON: the refs travel as entity entries instead (changeRefEntities).
// A value that merely repeats its raw reference (the refValue fallback when display was missing at
// write time) is stored as null — it could be a urn the server is about to rewrite — and the reader
// resolves a friendly name from the entity reference.
function storedChange(change: ClaimFieldChange): ClaimFieldChange {
  const { field, label, previousValue, newValue, previousRef, newRef, rule } = change;
  return {
    field,
    label,
    previousValue: previousRef && previousValue === previousRef ? null : previousValue,
    newValue: newRef && newValue === newRef ? null : newValue,
    ...(rule ? { rule } : {}),
  };
}

/**
 * Build the POST request for a Provenance describing a single change. Returns null for an update
 * whose diff is empty (a no-op mutation gets no history entry); creates, deletes, notes and
 * acknowledgments always produce a record. target[0] is the changed resource; the claim is appended
 * as a second target.
 */
export function claimProvenanceRequest(args: ClaimProvenanceArgs): BatchInputPostRequest<Provenance> | null {
  const annotate = (change: ClaimFieldChange): ClaimFieldChange => {
    const rule = args.ruleAttribution?.get(change.field);
    return rule ? { ...change, rule } : change;
  };
  const changes = [...diffResources(args.before, args.after).map(annotate), ...(args.extraChanges ?? [])];
  if (
    args.activity !== 'create' &&
    args.activity !== 'delete' &&
    !args.note &&
    !args.acknowledgment &&
    !args.transmit &&
    changes.length === 0
  )
    return null;

  const target = [{ reference: args.targetReference }];
  if (args.claimReference && args.claimReference !== args.targetReference) {
    target.push({
      reference: args.claimReference,
    });
  }

  const entity: ProvenanceEntity[] = [
    ...(args.sourceReference
      ? [{ role: 'source', what: { reference: args.sourceReference } } as ProvenanceEntity]
      : []),
    ...(args.priorVersionReference
      ? [{ role: 'revision', what: { reference: args.priorVersionReference } } as ProvenanceEntity]
      : []),
    ...changeRefEntities(changes),
  ];

  const extension: Extension[] = [
    {
      url: CLAIM_PROVENANCE_DIFF_EXTENSION_URL,
      valueString: JSON.stringify(changes.map(storedChange)),
    },
    ...(args.note
      ? [
          {
            url: CLAIM_PROVENANCE_NOTE_EXTENSION_URL,
            valueString: args.note,
          },
        ]
      : []),
    ...(args.acknowledgment
      ? [
          {
            url: CLAIM_PROVENANCE_ACKNOWLEDGMENT_EXTENSION_URL,
            valueString: JSON.stringify(args.acknowledgment),
          },
        ]
      : []),
    ...(args.transmit
      ? [
          {
            url: CLAIM_PROVENANCE_TRANSMIT_EXTENSION_URL,
            valueString: JSON.stringify(args.transmit),
          },
        ]
      : []),
  ];

  const provenance: Provenance = {
    resourceType: 'Provenance',
    ...(args.dedupTag
      ? {
          meta: {
            tag: [args.dedupTag],
          },
        }
      : {}),
    target,
    recorded: args.recorded,
    activity: {
      coding: [CLAIM_PROVENANCE_ACTIVITY[args.activity]],
    },
    agent: Array.isArray(args.agent) ? args.agent : [args.agent],
    ...(entity.length > 0 ? { entity } : {}),
    extension,
  };
  return {
    method: 'POST',
    url: '/Provenance',
    resource: provenance,
    ...(args.dedupTag
      ? {
          ifNoneExist: [
            {
              name: '_tag',
              value: `${args.dedupTag.system}|${args.dedupTag.code}`,
            },
          ],
        }
      : {}),
  };
}

/**
 * Versioned reference (Resource/{id}/_history/{versionId}) for a fetched resource, or undefined when
 * the version isn't known.
 */
export function versionedReference(resource: Resource | undefined): string | undefined {
  if (!resource?.id || !resource.meta?.versionId) return undefined;
  return `${resource.resourceType}/${resource.id}/_history/${resource.meta.versionId}`;
}

// UTC timestamp for Provenance.recorded.
export function recordedNow(): string {
  return DateTime.now().setZone('UTC').toString();
}

// --- Shared write-and-record guts --------------------------------------------
//
// Every mutation of a claim-graph resource goes through one of the helpers below so the write and
// its Provenance always travel in the same transaction — a new endpoint can't forget the record.

export interface ClaimResourceChange {
  // The mutated resource to write (its current state is the Provenance's "after").
  resource: FhirResource;
  // Snapshot fetched before mutating; omit only when the write is a create.
  before?: FhirResource;
  agent: ProvenanceAgent | ProvenanceAgent[];
  claimReference: string;
  // Defaults to 'update'.
  activity?: ClaimProvenanceActivityKey;
  // Change entries the projection diff can't see (e.g. policy-holder edits folded into the Coverage).
  extraChanges?: ClaimFieldChange[];
  ruleAttribution?: ReadonlyMap<string, ClaimHistoryRuleRef>;
  // Optimistic-locking header for the PUT; a concurrent edit then fails the transaction instead of
  // being clobbered.
  ifMatch?: string;
}

/**
 * The PUT for a mutated claim-graph resource plus its Provenance, as transaction requests. Use this
 * when composing a larger transaction; use commitClaimResourceChange to commit directly.
 */
export function claimResourceChangeRequests(change: ClaimResourceChange): BatchInputRequest<FhirResource>[] {
  const { resource, before, agent, claimReference, activity, extraChanges, ruleAttribution, ifMatch } = change;
  const provenance = claimProvenanceRequest({
    targetReference: `${resource.resourceType}/${resource.id}`,
    claimReference,
    before,
    after: resource,
    agent,
    activity: activity ?? 'update',
    recorded: recordedNow(),
    priorVersionReference: versionedReference(before),
    extraChanges,
    ruleAttribution,
  });
  return [
    { method: 'PUT', url: `${resource.resourceType}/${resource.id}`, resource, ...(ifMatch ? { ifMatch } : {}) },
    ...(provenance ? [provenance as BatchInputRequest<FhirResource>] : []),
  ];
}

export function claimEventProvenanceRequest({
  claimId,
  ...args
}: Omit<ClaimProvenanceArgs, 'claimReference' | 'recorded' | 'priorVersionReference'> & {
  claimId: string | undefined;
}): BatchInputPostRequest<Provenance> | null {
  return claimProvenanceRequest({
    ...args,
    claimReference: claimId ? `Claim/${claimId}` : undefined,
    recorded: recordedNow(),
    priorVersionReference: versionedReference(args.before),
  });
}

// Adds the claim to history entries written before it existed, keyed by the target they record. A
// target without any entry, like a payment recorded before claim history did, has no key.
export async function claimHistoryLinkRequests({
  oystehr,
  claimId,
  targetReferences,
}: {
  oystehr: Oystehr;
  claimId: string;
  targetReferences: string[];
}): Promise<Map<string, BatchInputPatchRequest<Provenance>[]>> {
  const linkRequests = new Map<string, BatchInputPatchRequest<Provenance>[]>();
  if (targetReferences.length === 0) return linkRequests;
  const claimReference = `Claim/${claimId}`;
  const entries = (
    await getAllFhirSearchPages<Provenance>(
      {
        resourceType: 'Provenance',
        params: [
          {
            name: 'target',
            value: targetReferences.join(','),
          },
        ],
      },
      oystehr
    )
  ).filter(
    (provenance) => provenance.extension?.some((extension) => extension.url === CLAIM_PROVENANCE_DIFF_EXTENSION_URL)
  );
  for (const targetReference of targetReferences) {
    const recorded = entries.filter((entry) => entry.target?.some((target) => target.reference === targetReference));
    if (recorded.length === 0) continue;
    linkRequests.set(
      targetReference,
      recorded
        .filter((entry) => entry.id && !entry.target?.some((target) => target.reference === claimReference))
        .map((entry) => ({
          method: 'PATCH',
          url: `/Provenance/${entry.id}`,
          operations: [
            {
              op: 'add',
              path: '/target/-',
              value: {
                reference: claimReference,
              },
            },
          ],
        }))
    );
  }
  return linkRequests;
}

export async function claimHistoryHasEntryFor({
  oystehr,
  claimId,
  targetReference,
}: {
  oystehr: Oystehr;
  claimId: string;
  targetReference: string;
}): Promise<boolean> {
  const provenances = await getAllFhirSearchPages<Provenance>(
    {
      resourceType: 'Provenance',
      params: [
        {
          name: 'target',
          value: targetReference,
        },
      ],
    },
    oystehr
  );
  return provenances.some((provenance) => provenance.target?.some((target) => target.reference === `Claim/${claimId}`));
}

/**
 * Commit a claim-graph resource mutation and its Provenance in one atomic transaction, optionally
 * with other requests that must ride along (e.g. a subscriber create/delete).
 */
export async function commitClaimResourceChange(
  oystehr: Oystehr,
  change: ClaimResourceChange & {
    preRequests?: BatchInputRequest<FhirResource>[];
    postRequests?: BatchInputRequest<FhirResource>[];
  }
): Promise<{ id: string | undefined }> {
  const requests: BatchInputRequest<FhirResource>[] = [
    ...(change.preRequests ?? []),
    ...claimResourceChangeRequests(change),
    ...(change.postRequests ?? []),
  ];
  await oystehr.fhir.transaction<FhirResource>({ requests });
  return { id: change.resource.id };
}

/**
 * Patch a claim's full meta.tag array (with optimistic locking) and record the change as a
 * Provenance, atomically. Shared by set-billing-claim-status and tag-billing-claim.
 */
export async function commitClaimMetaTagsWithProvenance(
  oystehr: Oystehr,
  claim: Claim,
  updatedTags: Coding[],
  activity: Extract<ClaimProvenanceActivityKey, 'statusChange' | 'tagChange'>,
  agent: ProvenanceAgent | ProvenanceAgent[]
): Promise<void> {
  const requests = claimMetaTagsWithProvenanceRequests(claim, updatedTags, activity, agent);
  await oystehr.fhir.transaction<FhirResource>({ requests });
}

// Build the same patch and history requests for callers composing a larger transaction.
export function claimMetaTagsWithProvenanceRequests(
  claim: Claim,
  updatedTags: Coding[],
  activity: Extract<ClaimProvenanceActivityKey, 'statusChange' | 'tagChange'>,
  agent: ProvenanceAgent | ProvenanceAgent[],
  details: Pick<ClaimProvenanceArgs, 'extraChanges' | 'sourceReference'> = {}
): (BatchInputPatchRequest<Claim> | BatchInputPostRequest<Provenance>)[] {
  const claimReference = `Claim/${claim.id}`;
  const afterClaim: Claim = { ...claim, meta: { ...claim.meta, tag: updatedTags } };
  const recorded = recordedNow();
  const provenance = claimProvenanceRequest({
    ...details,
    targetReference: claimReference,
    claimReference,
    before: claim,
    after: afterClaim,
    agent,
    activity,
    recorded,
    priorVersionReference: versionedReference(claim),
  });
  const patchOperations: Operation[] = [
    {
      op: 'add',
      path: '/meta/tag',
      value: updatedTags,
    },
  ];
  const dateExtensions = buildClaimStatusDateExtensions(claim, getClaimStatusValues(afterClaim), recorded);
  if (dateExtensions) {
    patchOperations.push({
      op: 'add',
      path: '/extension',
      value: dateExtensions,
    });
  }
  const patch: BatchInputPatchRequest<Claim> = {
    method: 'PATCH',
    url: `/Claim/${claim.id}`,
    operations: patchOperations,
    ifMatch: makeOptimisticLockIfMatchHeader(claim),
  };
  return [patch, ...(provenance ? [provenance] : [])];
}

export async function recordClaimTransmit({
  oystehr,
  claimId,
  claimResponse,
  agent,
}: {
  oystehr: Oystehr;
  claimId: string;
  claimResponse: ClaimResponse;
  agent: ProvenanceAgent | ProvenanceAgent[];
}): Promise<void> {
  const claimReference = `Claim/${claimId}`;
  const recorded = recordedNow();
  const provenance = claimProvenanceRequest({
    targetReference: claimReference,
    claimReference,
    ...(claimResponse.id ? { sourceReference: `ClaimResponse/${claimResponse.id}` } : {}),
    agent,
    activity: 'submit',
    recorded,
    transmit: transmitEventFromClaimResponse({
      response: claimResponse,
      fallbackTime: recorded,
    }),
  });
  if (!provenance) throw new Error('Transmit provenance unexpectedly null');
  await oystehr.fhir.create<Provenance>(provenance.resource);
}

/**
 * Record a user-authored note against a claim. Notes are append-only, which is why they ride the
 * Provenance stream: get-billing-claim-history reads them from the same search as every other
 * history entry.
 */
export async function commitClaimNote(
  oystehr: Oystehr,
  claim: Claim,
  message: string,
  agent: ProvenanceAgent
): Promise<void> {
  const claimReference = `Claim/${claim.id}`;
  const provenance = claimProvenanceRequest({
    targetReference: claimReference,
    claimReference,
    note: message,
    activity: 'note',
    agent,
    recorded: recordedNow(),
    priorVersionReference: versionedReference(claim),
  });
  if (!provenance) throw new Error('Note provenance unexpectedly null');
  await oystehr.fhir.transaction<FhirResource>({ requests: [provenance] });
}

export async function addErrorProvenanceForClaimSubmission(
  oystehr: Oystehr,
  claim: Claim,
  error: Error,
  agent: ProvenanceAgent[],
  rule?: ClaimHistoryRuleRef
): Promise<void> {
  const claimReference = `Claim/${claim.id}`;
  const recorded = recordedNow();
  const provenance = claimProvenanceRequest({
    targetReference: claimReference,
    claimReference,
    extraChanges: [
      {
        field: CLAIM_SUBMISSION_ERROR_FIELD,
        label: 'Error',
        previousValue: null,
        newValue: error.message,
        ...(rule ? { rule } : {}),
      },
    ],
    activity: 'submit',
    agent,
    recorded,
    priorVersionReference: versionedReference(claim),
  });
  if (!provenance) throw new Error('Error provenance unexpectedly null');
  await oystehr.fhir.transaction<FhirResource>({ requests: [provenance] });
}

/**
 * Set (or clear) one claim-status field and record the change, atomically. The provenance-aware
 * counterpart of shared.ts#buildUpdatedClaimStatusTags, used by every endpoint that moves a claim's
 * status (set-billing-claim-status, the rules engine's claim submission, ...).
 */
export async function applyClaimStatusField(
  oystehr: Oystehr,
  claim: Claim,
  field: ClaimStatusFieldKey,
  value: string,
  agent: ProvenanceAgent
): Promise<void> {
  const updatedTags = buildUpdatedClaimStatusTags(claim, field, value);
  await commitClaimMetaTagsWithProvenance(oystehr, claim, updatedTags, 'statusChange', agent);
}

/**
 * applyClaimStatusField variant for a passing rules-engine run: moves the status field and lifts the
 * Hold tag in the same commit (one write, one history record). The rules just passed, so a hold left
 * by an earlier run or an AR stage change no longer applies.
 */
export async function applyClaimStatusFieldClearingHold(
  oystehr: Oystehr,
  claim: Claim,
  field: ClaimStatusFieldKey,
  value: string,
  agent: ProvenanceAgent | ProvenanceAgent[]
): Promise<void> {
  const updatedTags = buildUpdatedClaimStatusTags(claim, field, value).filter(
    (t) => !(t.system === CLAIM_TAG_SYSTEM && t.code === HOLD_TAG_NAME)
  );
  await commitClaimMetaTagsWithProvenance(oystehr, claim, updatedTags, 'statusChange', agent);
}
