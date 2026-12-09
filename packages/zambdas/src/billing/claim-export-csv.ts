import { BillingClaimItem } from 'utils/lib/types/data/billing/billing.types';
import {
  CLAIM_STATUS_FIELDS_BY_KEY,
  ClaimStatusFieldKey,
  formatAntCaseString,
  formatClaimStatusValue,
} from 'utils/lib/types/data/billing/claim-status';
import { CLAIMS_LIST_COLUMNS_BY_ID, ClaimsListColumnId } from 'utils/lib/types/data/billing/claims-list-columns';
import { roundNumberToDecimalPlaces } from 'utils/lib/utils/convert';

// How the claims export writes each claims list column. The header is the column's label, so the
// CSV reads like the list it was exported from.

type ClaimExportValue = (claim: BillingClaimItem) => string;

const money = (amount: number): string => roundNumberToDecimalPlaces(amount, 2).toFixed(2);

const status =
  (key: ClaimStatusFieldKey): ClaimExportValue =>
  (claim) =>
    formatClaimStatusValue(CLAIM_STATUS_FIELDS_BY_KEY[key], claim.statuses?.[key]);

const CLAIM_EXPORT_VALUES: Record<ClaimsListColumnId, ClaimExportValue> = {
  claimId: (claim) => claim.id,
  patientName: (claim) => claim.patientName,
  patientDob: (claim) => claim.patientDob,
  serviceDate: (claim) => claim.serviceDate,
  payerName: (claim) => claim.payerName,
  payerId: (claim) => claim.payerId,
  nonInsurancePayerName: (claim) => claim.nonInsurancePayerName,
  memberId: (claim) => claim.memberId,
  arStage: status('arStage'),
  insuranceArStatus: status('insuranceArStatus'),
  insurancePaidStatus: status('insurancePaidStatus'),
  adjudicationStatus: status('adjudicationStatus'),
  patientArStatus: status('patientArStatus'),
  patientPaidStatus: status('patientPaidStatus'),
  nonInsuranceArStatus: status('nonInsuranceArStatus'),
  nonInsurancePaidStatus: status('nonInsurancePaidStatus'),
  type: (claim) => formatAntCaseString(claim.type),
  service: (claim) => formatAntCaseString(claim.service),
  billed: (claim) => money(claim.billed),
  allowed: (claim) => money(claim.allowed),
  insurancePaid: (claim) => money(claim.insurancePaid),
  patientResp: (claim) => (claim.patientResp === null ? '' : money(claim.patientResp)),
  patientPaid: (claim) => money(claim.patientPaid),
  writeOffsTotal: (claim) => money(claim.writeOffsTotal),
  claimBalance: (claim) => money(claim.claimBalance),
  adjudicated: (claim) => (claim.adjudicated ? 'Yes' : 'No'),
  facility: (claim) => claim.facility,
  renderingProvider: (claim) => claim.renderingProvider,
  responsibleParty: (claim) => claim.responsibleParty,
  tags: (claim) => (claim.tags ?? []).join('; '),
};

export const claimExportHeaders = (columns: readonly ClaimsListColumnId[]): string[] =>
  columns.map((id) => CLAIMS_LIST_COLUMNS_BY_ID[id].label);

export const claimExportRow = (claim: BillingClaimItem, columns: readonly ClaimsListColumnId[]): string[] =>
  columns.map((id) => CLAIM_EXPORT_VALUES[id](claim));
