import { CLAIM_STATUS_FIELDS, ClaimStatusFieldKey } from './claim-status';

// The columns of the claims list: what the grid can show, the column dialog lets a biller pick
// from, and the claims export writes. The list order is the default column order, and each column
// says whether a list shows it before anyone chooses otherwise.

export const CLAIMS_LIST_COLUMN_GROUPS = [
  { id: 'claim', label: 'Claim' },
  { id: 'patient', label: 'Patient' },
  { id: 'payer', label: 'Payer' },
  { id: 'status', label: 'Status' },
  { id: 'amounts', label: 'Amounts' },
  { id: 'care', label: 'Provider & Facility' },
] as const;

export type ClaimsListColumnGroupId = (typeof CLAIMS_LIST_COLUMN_GROUPS)[number]['id'];

interface ColumnDef<Id extends string = string> {
  id: Id;
  label: string;
  group: ClaimsListColumnGroupId;
  defaultVisible: boolean;
  // Shown whatever a layout says.
  alwaysVisible?: boolean;
}

const statusColumns = CLAIM_STATUS_FIELDS.map(
  (field): ColumnDef<ClaimStatusFieldKey> => ({
    id: field.key,
    label: field.label,
    group: 'status',
    defaultVisible: true,
  })
);

const COLUMNS = [
  { id: 'claimId', label: 'Claim ID', group: 'claim', defaultVisible: false },
  // The patient name is how a biller recognizes a row, so a list never drops it.
  { id: 'patientName', label: 'Patient Name', group: 'patient', defaultVisible: true, alwaysVisible: true },
  { id: 'patientDob', label: 'Patient DOB', group: 'patient', defaultVisible: false },
  { id: 'serviceDate', label: 'Service Date', group: 'claim', defaultVisible: true },
  { id: 'payerName', label: 'Payer Name', group: 'payer', defaultVisible: true },
  { id: 'payerId', label: 'Payer ID', group: 'payer', defaultVisible: true },
  { id: 'nonInsurancePayerName', label: 'Non-insurance Organization', group: 'payer', defaultVisible: true },
  { id: 'memberId', label: 'Member ID', group: 'payer', defaultVisible: false },
  ...statusColumns,
  { id: 'type', label: 'Claim Type', group: 'claim', defaultVisible: true },
  { id: 'service', label: 'Service', group: 'claim', defaultVisible: true },
  { id: 'billed', label: 'Billed', group: 'amounts', defaultVisible: true },
  { id: 'allowed', label: 'Allowed', group: 'amounts', defaultVisible: true },
  { id: 'insurancePaid', label: 'Insurance Paid', group: 'amounts', defaultVisible: true },
  { id: 'patientResp', label: 'Patient Resp', group: 'amounts', defaultVisible: true },
  { id: 'patientPaid', label: 'Patient Paid', group: 'amounts', defaultVisible: true },
  { id: 'writeOffsTotal', label: 'Write-offs', group: 'amounts', defaultVisible: false },
  { id: 'claimBalance', label: 'Claim Balance', group: 'amounts', defaultVisible: true },
  { id: 'adjudicated', label: 'Adjudicated', group: 'status', defaultVisible: false },
  { id: 'facility', label: 'Facility', group: 'care', defaultVisible: true },
  { id: 'renderingProvider', label: 'Provider', group: 'care', defaultVisible: true },
  { id: 'responsibleParty', label: 'Responsible Party', group: 'patient', defaultVisible: true },
  { id: 'tags', label: 'Tags', group: 'claim', defaultVisible: false },
] as const satisfies readonly ColumnDef[];

export type ClaimsListColumnId = (typeof COLUMNS)[number]['id'];
export type ClaimsListColumn = ColumnDef<ClaimsListColumnId>;

export const CLAIMS_LIST_COLUMNS: readonly ClaimsListColumn[] = COLUMNS;

export const CLAIMS_LIST_COLUMN_IDS = CLAIMS_LIST_COLUMNS.map((column) => column.id) as [
  ClaimsListColumnId,
  ...ClaimsListColumnId[],
];

export const CLAIMS_LIST_COLUMNS_BY_ID = Object.fromEntries(
  CLAIMS_LIST_COLUMNS.map((column) => [column.id, column])
) as Record<ClaimsListColumnId, ClaimsListColumn>;

export const isClaimsListColumnId = (id: string): id is ClaimsListColumnId => id in CLAIMS_LIST_COLUMNS_BY_ID;

// Which columns a layout shows, by column id, for the columns whose choice differs from their
// default. A column it doesn't name keeps its default.
export type ClaimsListColumnVisibility = Record<string, boolean>;

export function isClaimsListColumnVisible(
  column: ClaimsListColumn,
  visibility: ClaimsListColumnVisibility | undefined
): boolean {
  if (column.alwaysVisible) return true;
  return visibility?.[column.id] ?? column.defaultVisible;
}

// Only the choices that differ from their column's default, keys in column order, so two equivalent
// choices serialize identically. Ids that name no column (e.g. one since removed) are dropped.
export function normalizeClaimsListColumnVisibility(
  visibility: ClaimsListColumnVisibility | undefined
): ClaimsListColumnVisibility {
  const normalized: ClaimsListColumnVisibility = {};
  for (const column of CLAIMS_LIST_COLUMNS) {
    const visible: unknown = visibility?.[column.id];
    if (column.alwaysVisible || typeof visible !== 'boolean' || visible === column.defaultVisible) continue;
    normalized[column.id] = visible;
  }
  return normalized;
}

export function isSortFieldShown(field: string, visibility: ClaimsListColumnVisibility | undefined): boolean {
  return isClaimsListColumnId(field) && isClaimsListColumnVisible(CLAIMS_LIST_COLUMNS_BY_ID[field], visibility);
}

// Every column, in a layout's column order. Columns the order doesn't name (e.g. added since it was
// kept) keep their default place after the ordered ones.
export function orderClaimsListColumns(order: string[] | undefined): ClaimsListColumn[] {
  if (!order?.length) return [...CLAIMS_LIST_COLUMNS];
  const rank = new Map(order.map((id, index) => [id, index]));
  const rankOf = (column: ClaimsListColumn): number => rank.get(column.id) ?? order.length;
  return [...CLAIMS_LIST_COLUMNS].sort((a, b) => rankOf(a) - rankOf(b));
}
