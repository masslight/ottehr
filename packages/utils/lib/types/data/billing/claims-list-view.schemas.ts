import { z } from 'zod';
import { CODE_SYSTEM_CLAIM_TYPE_CODE_NAMES } from '../../../helpers/rcm/constants';
import {
  ClaimSortSchema,
  ClaimTagMatchSchema,
  ExportBillingClaimsInput,
  ExportBillingClaimsInputV2,
  ExportBillingClaimsRequest,
} from './billing.schemas';
import {
  ClaimFilterCondition,
  ClaimFilterConditionSchema,
  ClaimFilterValue,
  ClaimSelectionFilterField,
  ClaimSelectionFilterOp,
  isClaimComparisonCondition,
  isClaimSelectionCondition,
} from './claim-filters.schemas';
import {
  ClaimsListColumnId,
  isClaimsListColumnVisible,
  normalizeClaimsListColumnVisibility,
  orderClaimsListColumns,
} from './claims-list-columns';

// A view of the claims list: the filters that pick its claims and the grid layout (which columns,
// in what order, sorted how) they're shown in — what the claims list screen edits, and what can be
// kept to open it again.

const nonEmptyString = z.string().trim().min(1);
const stringList = z.array(nonEmptyString);

// A chosen option, kept with its display name so the filter can be shown again without a lookup.
const NamedOptionSchema = z.object({ id: nonEmptyString, name: z.string() });

// A view's filters are kept in one of two shapes, told apart by `filters` (see
// isClaimsListFiltersV2):
//   - V1 (ClaimsListFiltersSchema): one field per filter, which work queues saved before V2 still have.
//     It searches with the V1 claim search.
//   - V2 (ClaimsListFiltersV2Schema): the search text and a list of filter conditions, each value kept
//     with its label. It searches with the V2 claim search, and is what the claims list edits and saves.
// The claims list opens a V1 view through toClaimsListFiltersV2, so V1 can go once the kept views are
// migrated.

// V1 view filters. Every list matches a claim with any one of its values (unless tagMatch says
// otherwise for tag); an empty or missing list doesn't filter.
export const ClaimsListFiltersSchema = z.object({
  searchText: z.string().trim().optional(),
  arStage: stringList.optional(),
  status: stringList.optional(),
  tag: stringList.optional(),
  // How `tag` matches (see SearchBillingClaimsInputSchema); missing means 'any'.
  tagMatch: ClaimTagMatchSchema.optional(),
  // Claims with any of these tags are left out.
  excludeTag: stringList.optional(),
  planType: stringList.optional(),
  type: z.array(z.enum(CODE_SYSTEM_CLAIM_TYPE_CODE_NAMES)).optional(),
  service: stringList.optional(),
  cptCode: stringList.optional(),
  modifier: stringList.optional(),
  placeOfService: stringList.optional(),
  createdFrom: z.string().optional(),
  createdTo: z.string().optional(),
  serviceDateFrom: z.string().optional(),
  serviceDateTo: z.string().optional(),
  payers: z.array(NamedOptionSchema.extend({ payerId: nonEmptyString })).optional(),
  nonInsuranceOrgs: z.array(NamedOptionSchema).optional(),
  patients: z.array(NamedOptionSchema).optional(),
});

// V2 view filters: the V2 claim search's own filters (see SearchBillingClaimsInputV2Schema). Strict,
// so V1 fields can't ride along and be dropped.
export const ClaimsListFiltersV2Schema = z
  .object({
    searchText: z.string().trim().optional(),
    filters: z.array(ClaimFilterConditionSchema),
  })
  .strict();

// A view's filters as kept (e.g. on a work queue): V1 or V2. V1 refuses `filters`, so a V2 view
// carrying V1 fields fails both shapes rather than parsing as V1 with its conditions dropped.
export const SavedClaimsListFiltersSchema = z.union([
  ClaimsListFiltersV2Schema,
  ClaimsListFiltersSchema.extend({ filters: z.undefined() }),
]);

// How the claims grid is laid out. Columns missing from columnOrder (e.g. added after the layout was
// kept) keep their default place after the ordered ones. columnVisibility holds only the columns
// shown or hidden against their default (see ./claims-list-columns.ts); it takes any column id, so a
// kept layout naming a column since removed still loads, and that id is ignored.
export const ClaimsListLayoutSchema = z.object({
  columnOrder: stringList.optional(),
  columnVisibility: z.record(z.string(), z.boolean()).optional(),
  sort: ClaimSortSchema.optional(),
});

export type ClaimsListFilters = z.output<typeof ClaimsListFiltersSchema>;
export type ClaimsListFiltersV2 = z.output<typeof ClaimsListFiltersV2Schema>;
export type SavedClaimsListFilters = ClaimsListFilters | ClaimsListFiltersV2;
export type ClaimsListLayout = z.output<typeof ClaimsListLayoutSchema>;

// A view as the claims list edits it.
export interface ClaimsListViewConfig {
  filters: ClaimsListFiltersV2;
  layout: ClaimsListLayout;
}

// A view as kept (e.g. a work queue), its filters V1 or V2.
export interface SavedClaimsListViewConfig {
  filters: SavedClaimsListFilters;
  layout: ClaimsListLayout;
}

export const isClaimsListFiltersV2 = (filters: SavedClaimsListFilters): filters is ClaimsListFiltersV2 =>
  Array.isArray((filters as Partial<ClaimsListFiltersV2>).filters);

// A view's filters as V2: V2 ones as they are, V1 ones as the conditions they stand for. Picked options
// keep the names the view kept for them as labels; codes are their own labels.
export function toClaimsListFiltersV2(filters: SavedClaimsListFilters): ClaimsListFiltersV2 {
  const searchText = filters.searchText?.trim();
  if (isClaimsListFiltersV2(filters)) return { ...(searchText ? { searchText } : {}), filters: filters.filters };

  const conditions: ClaimFilterCondition[] = [];
  const select = (
    field: ClaimSelectionFilterField,
    values: ClaimFilterValue[] | undefined,
    op: ClaimSelectionFilterOp = 'anyOf'
  ): void => {
    if (values?.length) conditions.push({ field, op, values });
  };
  const codes = (list: string[] | undefined): ClaimFilterValue[] | undefined =>
    list?.map((code) => ({ id: code, label: code }));
  const between = (field: 'createdDate' | 'serviceDate', from?: string, to?: string): void => {
    if (from || to) conditions.push({ field, op: 'between', ...(from ? { from } : {}), ...(to ? { to } : {}) });
  };

  select('arStage', codes(filters.arStage));
  select('status', codes(filters.status));
  select('tag', codes(filters.tag), filters.tagMatch === 'all' ? 'allOf' : 'anyOf');
  select('tag', codes(filters.excludeTag), 'noneOf');
  select('claimType', codes(filters.type));
  select('insuranceType', codes(filters.planType));
  select('service', codes(filters.service));
  select('cptCode', codes(filters.cptCode));
  select('modifier', codes(filters.modifier));
  select('placeOfService', codes(filters.placeOfService));
  between('createdDate', filters.createdFrom, filters.createdTo);
  between('serviceDate', filters.serviceDateFrom, filters.serviceDateTo);
  select('payer', filters.payers?.map((payer) => ({ id: payer.payerId, label: payer.name || payer.payerId })));
  select('nonInsuranceOrg', filters.nonInsuranceOrgs?.map((org) => ({ id: org.id, label: org.name || org.id })));
  select('patient', filters.patients?.map((patient) => ({ id: patient.id, label: patient.name || patient.id })));

  return { ...(searchText ? { searchText } : {}), filters: conditions };
}

// The claim search a view's filters stand for: V1 for V1 filters, V2 for V2.
export function claimsListFiltersToSearchInput(filters: ClaimsListFiltersV2): ExportBillingClaimsInputV2;
export function claimsListFiltersToSearchInput(filters: SavedClaimsListFilters): ExportBillingClaimsRequest;
export function claimsListFiltersToSearchInput(filters: SavedClaimsListFilters): ExportBillingClaimsRequest {
  if (!isClaimsListFiltersV2(filters)) return claimsListFlatFiltersToSearchInput(filters);
  return toClaimsListFiltersV2(filters);
}

function claimsListFlatFiltersToSearchInput(filters: ClaimsListFilters): ExportBillingClaimsInput {
  const params: ExportBillingClaimsInput = {};
  const list = <T>(values: T[] | undefined): T[] | undefined => (values?.length ? values : undefined);

  if (filters.searchText) params.searchText = filters.searchText;
  params.arStage = list(filters.arStage);
  params.status = list(filters.status);
  params.tag = list(filters.tag);
  if (filters.tagMatch === 'all' && params.tag) params.tagMatch = 'all';
  params.excludeTag = list(filters.excludeTag);
  params.planType = list(filters.planType);
  params.type = list(filters.type);
  params.service = list(filters.service);
  params.cptCode = list(filters.cptCode);
  params.modifier = list(filters.modifier);
  params.placeOfService = list(filters.placeOfService);
  if (filters.createdFrom) params.createdFrom = filters.createdFrom;
  if (filters.createdTo) params.createdTo = filters.createdTo;
  if (filters.serviceDateFrom) params.serviceDateFrom = filters.serviceDateFrom;
  if (filters.serviceDateTo) params.serviceDateTo = filters.serviceDateTo;
  params.payerId = list(filters.payers?.map((p) => p.payerId));
  params.nonInsurancePayerId = list(filters.nonInsuranceOrgs?.map((o) => o.id));
  params.patientId = list(filters.patients?.map((p) => p.id));

  return Object.fromEntries(
    Object.entries(params).filter(([, value]) => value !== undefined)
  ) as ExportBillingClaimsInput;
}

export function normalizeClaimsListLayout(layout: ClaimsListLayout): ClaimsListLayout {
  const columnVisibility = normalizeClaimsListColumnVisibility(layout.columnVisibility);
  return {
    ...(layout.columnOrder?.length ? { columnOrder: layout.columnOrder } : {}),
    ...(Object.keys(columnVisibility).length ? { columnVisibility } : {}),
    ...(layout.sort ? { sort: { field: layout.sort.field, direction: layout.sort.direction } } : {}),
  };
}

// The columns the layout shows, in the order it shows them: what the claims export writes.
export function shownClaimsListColumnIds(layout: ClaimsListLayout): ClaimsListColumnId[] {
  return orderClaimsListColumns(layout.columnOrder)
    .filter((column) => isClaimsListColumnVisible(column, layout.columnVisibility))
    .map((column) => column.id);
}

// What a condition picks, for comparing: the conditions all AND together and a condition's values are
// a set, so neither order matters, nor does the label an option was kept with.
function conditionKey(condition: ClaimFilterCondition): string {
  if (isClaimSelectionCondition(condition)) {
    const values = [...new Set(condition.values.map((value) => value.id ?? value.label))].sort();
    return JSON.stringify([condition.field, condition.op, values]);
  }
  if (isClaimComparisonCondition(condition)) return JSON.stringify([condition.field, condition.op, condition.value]);
  return JSON.stringify([condition.field, condition.op, condition.date, condition.from, condition.to]);
}

// Whether two views show the same claims the same way (e.g. to tell a kept view has unsaved changes).
// A V1 view is the same as the V2 view it turns into.
export function isSameClaimsListView(a: SavedClaimsListViewConfig, b: SavedClaimsListViewConfig): boolean {
  const serialize = (view: SavedClaimsListViewConfig): string => {
    const { searchText, filters } = toClaimsListFiltersV2(view.filters);
    return JSON.stringify([
      searchText ?? '',
      [...new Set(filters.map(conditionKey))].sort(),
      normalizeClaimsListLayout(view.layout),
    ]);
  };
  return serialize(a) === serialize(b);
}
