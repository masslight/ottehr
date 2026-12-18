import { z } from 'zod';
import { claimFilterDay, isClaimFilterDate, normalizeDiagnosisCode, normalizeNdc } from './claim-filter-values';

// Claim filter conditions sent by the claims list and work queue filter bars. All conditions AND
// together; a field may repeat (e.g. Billed > $100 and Billed < $500).

export const CLAIM_SELECTION_FILTER_FIELDS = [
  // Claim
  'payer',
  'tag',
  'arStage',
  'status',
  'claimType',
  'insuranceType',
  'service',
  'patient',
  'nonInsuranceOrg',
  'renderingProvider',
  'billingProvider',
  'facility',
  'responsibleParty',
  // Service line
  'cptCode',
  'diagnosisCode',
  'modifier',
  'orderingProvider',
  'ndcCode',
  // Not in the filter catalog; V1 filters by it.
  'placeOfService',
] as const;

// Amounts are in dollars; drug quantity in its own units.
export const CLAIM_AMOUNT_FILTER_FIELDS = [
  'billed',
  'allowed',
  'insurancePaid',
  'patientPaid',
  'patientResponsibility',
  'claimBalance',
] as const;
export const CLAIM_QUANTITY_FILTER_FIELDS = ['drugQuantity'] as const;
export const CLAIM_COMPARISON_FILTER_FIELDS = [...CLAIM_AMOUNT_FILTER_FIELDS, ...CLAIM_QUANTITY_FILTER_FIELDS] as const;

export const CLAIM_DATE_FILTER_FIELDS = ['serviceDate', 'createdDate'] as const;

export const CLAIM_SELECTION_FILTER_OPS = ['anyOf', 'allOf', 'noneOf'] as const;
export const CLAIM_COMPARISON_FILTER_OPS = ['eq', 'ne', 'lt', 'lte', 'gt', 'gte'] as const;
export const CLAIM_DATE_FILTER_OPS = ['on', 'before', 'after', 'between'] as const;

export type ClaimSelectionFilterField = (typeof CLAIM_SELECTION_FILTER_FIELDS)[number];
export type ClaimAmountFilterField = (typeof CLAIM_AMOUNT_FILTER_FIELDS)[number];
export type ClaimComparisonFilterField = (typeof CLAIM_COMPARISON_FILTER_FIELDS)[number];
export type ClaimDateFilterField = (typeof CLAIM_DATE_FILTER_FIELDS)[number];
export type ClaimSelectionFilterOp = (typeof CLAIM_SELECTION_FILTER_OPS)[number];
export type ClaimComparisonFilterOp = (typeof CLAIM_COMPARISON_FILTER_OPS)[number];
export type ClaimDateFilterOp = (typeof CLAIM_DATE_FILTER_OPS)[number];

const nonEmptyString = z.string().trim().min(1);

// `id` is the option picked from a list; a typed value has only its `label`, which is also what the
// chip shows. Providers, facilities and responsible parties match on `label` only.
export const ClaimFilterValueSchema = z.object({
  id: nonEmptyString.optional(),
  label: nonEmptyString,
});

// One value per claim, so "allOf" with two or more values could never match.
export const CLAIM_SINGLE_VALUED_FILTER_FIELDS = [
  'payer',
  'arStage',
  'claimType',
  'insuranceType',
  'service',
  'patient',
  'nonInsuranceOrg',
  'renderingProvider',
  'billingProvider',
  'facility',
  'responsibleParty',
] as const satisfies readonly ClaimSelectionFilterField[];

// Matched by id, so values must be picked from the list, not typed.
export const CLAIM_PICK_ONLY_FILTER_FIELDS = [
  'payer',
  'nonInsuranceOrg',
] as const satisfies readonly ClaimSelectionFilterField[];

// Codes that are normalized before matching; a value that normalizes to nothing is refused.
const CODE_NORMALIZERS: Partial<Record<ClaimSelectionFilterField, (code: string) => string>> = {
  diagnosisCode: normalizeDiagnosisCode,
  ndcCode: normalizeNdc,
};

const SINGLE_VALUED_FIELDS: ReadonlySet<string> = new Set(CLAIM_SINGLE_VALUED_FILTER_FIELDS);
const PICK_ONLY_FIELDS: ReadonlySet<string> = new Set(CLAIM_PICK_ONLY_FILTER_FIELDS);

export const ClaimSelectionConditionSchema = z
  .object({
    field: z.enum(CLAIM_SELECTION_FILTER_FIELDS),
    op: z.enum(CLAIM_SELECTION_FILTER_OPS),
    values: z.array(ClaimFilterValueSchema).min(1),
  })
  .superRefine((condition, ctx) => {
    if (condition.op === 'allOf' && SINGLE_VALUED_FIELDS.has(condition.field)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `"${condition.field}" holds one value per claim, so it takes "anyOf" or "noneOf", not "allOf"`,
        path: ['op'],
      });
    }
    if (PICK_ONLY_FIELDS.has(condition.field)) {
      condition.values.forEach((value, index) => {
        if (!value.id) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `"${condition.field}" values must be chosen from the list (an id), not typed`,
            path: ['values', index, 'id'],
          });
        }
      });
    }
    const normalize = CODE_NORMALIZERS[condition.field];
    if (normalize) {
      condition.values.forEach((value, index) => {
        const typed = value.id ?? value.label;
        if (!normalize(typed)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `"${typed}" is not a valid ${condition.field}`,
            path: ['values', index],
          });
        }
      });
    }
    if (condition.field === 'patient') {
      const typedName = condition.values.find((value) => !value.id);
      if (typedName && condition.op === 'noneOf') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Excluding patients by a typed name ("${typedName.label}") is not supported; choose one from the list`,
          path: ['values'],
        });
      }
      if (typedName && condition.op === 'anyOf' && condition.values.some((value) => value.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Patient "anyOf" cannot mix patients chosen from the list with typed names',
          path: ['values'],
        });
      }
    }
  });

export const ClaimComparisonConditionSchema = z.object({
  field: z.enum(CLAIM_COMPARISON_FILTER_FIELDS),
  op: z.enum(CLAIM_COMPARISON_FILTER_OPS),
  value: z.number().finite(),
});

const filterDate = nonEmptyString.refine(isClaimFilterDate, {
  message: 'Expected an ISO date (YYYY-MM-DD) or timestamp',
});

// `between` takes `from` and/or `to` (inclusive); the other ops take `date`.
export const ClaimDateConditionSchema = z
  .object({
    field: z.enum(CLAIM_DATE_FILTER_FIELDS),
    op: z.enum(CLAIM_DATE_FILTER_OPS),
    date: filterDate.optional(),
    from: filterDate.optional(),
    to: filterDate.optional(),
  })
  .superRefine((condition, ctx) => {
    if (condition.op === 'between') {
      if (!condition.from && !condition.to) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '"between" needs a from or a to date', path: ['from'] });
      }
      if (condition.date) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '"between" takes from/to, not date', path: ['date'] });
      }
      const fromDay = claimFilterDay(condition.from);
      const toDay = claimFilterDay(condition.to);
      if (fromDay && toDay && fromDay > toDay) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '"from" is after "to"', path: ['from'] });
      }
    } else {
      if (!condition.date) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `"${condition.op}" needs a date`, path: ['date'] });
      }
      if (condition.from || condition.to) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `"${condition.op}" takes date, not from/to`,
          path: ['from'],
        });
      }
    }
  });

export const ClaimFilterConditionSchema = z.union([
  ClaimSelectionConditionSchema,
  ClaimComparisonConditionSchema,
  ClaimDateConditionSchema,
]);

export type ClaimFilterValue = z.output<typeof ClaimFilterValueSchema>;
export type ClaimSelectionCondition = z.output<typeof ClaimSelectionConditionSchema>;
export type ClaimComparisonCondition = z.output<typeof ClaimComparisonConditionSchema>;
export type ClaimDateCondition = z.output<typeof ClaimDateConditionSchema>;
export type ClaimFilterCondition = z.output<typeof ClaimFilterConditionSchema>;

const SELECTION_FIELDS: ReadonlySet<string> = new Set(CLAIM_SELECTION_FILTER_FIELDS);
const COMPARISON_FIELDS: ReadonlySet<string> = new Set(CLAIM_COMPARISON_FILTER_FIELDS);
const DATE_FIELDS: ReadonlySet<string> = new Set(CLAIM_DATE_FILTER_FIELDS);

export const isClaimSelectionCondition = (condition: ClaimFilterCondition): condition is ClaimSelectionCondition =>
  SELECTION_FIELDS.has(condition.field);
export const isClaimComparisonCondition = (condition: ClaimFilterCondition): condition is ClaimComparisonCondition =>
  COMPARISON_FIELDS.has(condition.field);
export const isClaimDateCondition = (condition: ClaimFilterCondition): condition is ClaimDateCondition =>
  DATE_FIELDS.has(condition.field);

// How the claim search applies a condition:
//   - 'search': by the FHIR search, so it never makes a result partial;
//   - 'narrowed': the FHIR search narrows, then it's checked in memory;
//   - 'memory': checked in memory over at most CLAIM_SCAN_MATCH_LIMIT claims, else flagged incomplete.
export const CLAIM_FILTER_APPLICATIONS = ['search', 'narrowed', 'memory'] as const;
export type ClaimFilterApplication = (typeof CLAIM_FILTER_APPLICATIONS)[number];

// Searched whatever the condition.
const ALWAYS_SEARCHED_FIELDS: ReadonlySet<string> = new Set<ClaimFilterCondition['field']>([
  'tag',
  'status',
  'arStage',
  'claimType',
  'service',
  'nonInsuranceOrg',
  'createdDate',
]);
// Searched for "anyOf"; FHIR has no :not for references, so excluding is in memory.
const SEARCHED_WHEN_INCLUDED_FIELDS: ReadonlySet<string> = new Set<ClaimFilterCondition['field']>([
  'payer',
  'patient',
  'facility',
]);
// Searched by name for "anyOf" over several searches, then checked in memory.
const NARROWED_WHEN_INCLUDED_FIELDS: ReadonlySet<string> = new Set<ClaimFilterCondition['field']>([
  'billingProvider',
  'renderingProvider',
]);

export function claimFilterApplication(condition: Pick<ClaimFilterCondition, 'field' | 'op'>): ClaimFilterApplication {
  if (ALWAYS_SEARCHED_FIELDS.has(condition.field)) return 'search';
  if (condition.op === 'anyOf' && SEARCHED_WHEN_INCLUDED_FIELDS.has(condition.field)) return 'search';
  if (condition.op === 'anyOf' && NARROWED_WHEN_INCLUDED_FIELDS.has(condition.field)) return 'narrowed';
  return 'memory';
}
