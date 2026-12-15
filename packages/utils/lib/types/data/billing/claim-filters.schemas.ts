import { z } from 'zod';

// Claim filter conditions: what the claims list and work queue filter bars send. Each condition is
// one chip — a field, a condition (selector) and its value(s). A request's conditions all AND
// together, and the same field may appear in several conditions (e.g. Billed > $100 and Billed < $500).

// Fields filtered by choosing values: the claim's values for the field are matched against the chosen
// ones with anyOf / allOf / noneOf.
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
  // Not in the filter catalog; kept so the existing place-of-service filter still translates.
  'placeOfService',
] as const;

// Fields compared with a number: amounts are in dollars, drug quantity in its own units.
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

// includes any of / includes all of / does not include
export const CLAIM_SELECTION_FILTER_OPS = ['anyOf', 'allOf', 'noneOf'] as const;
// = ≠ < ≤ > ≥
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

// One chosen value. `id` is the option picked from a list (a payer id, a patient id, a tag or a code);
// a free-typed value has only its `label`. `label` is what the chip shows, kept so a saved filter can
// be shown again without a lookup. Providers, facilities and responsible parties are matched by name
// only: their `label` is the name searched, and an `id` is ignored.
export const ClaimFilterValueSchema = z.object({
  id: nonEmptyString.optional(),
  label: nonEmptyString,
});

// Fields a claim has at most one value for, so "includes all of" isn't offered: with two or more
// values it could never match.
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

// Fields whose values must be chosen from the list (they match by id); the rest also take typed text.
// Among the entities, a typed patient name is matched (for the claim match search in the ERA
// dialogs), and the providers, facility and responsible party take a name only: claims hold working copies of them (or
// manually entered ones), which may be edited away from the resource they came from, so the name on
// the claim is what's matched.
export const CLAIM_PICK_ONLY_FILTER_FIELDS = [
  'payer',
  'nonInsuranceOrg',
] as const satisfies readonly ClaimSelectionFilterField[];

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
  });

export const ClaimComparisonConditionSchema = z.object({
  field: z.enum(CLAIM_COMPARISON_FILTER_FIELDS),
  op: z.enum(CLAIM_COMPARISON_FILTER_OPS),
  value: z.number().finite(),
});

// `on`, `before` and `after` take `date`; `between` takes `from` and/or `to` (inclusive), so an
// open-ended range is a `between` with one side. Dates are ISO dates (YYYY-MM-DD); a timestamp is
// accepted too and compared as given.
export const ClaimDateConditionSchema = z
  .object({
    field: z.enum(CLAIM_DATE_FILTER_FIELDS),
    op: z.enum(CLAIM_DATE_FILTER_OPS),
    date: nonEmptyString.optional(),
    from: nonEmptyString.optional(),
    to: nonEmptyString.optional(),
  })
  .superRefine((condition, ctx) => {
    if (condition.op === 'between') {
      if (!condition.from && !condition.to) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '"between" needs a from or a to date', path: ['from'] });
      }
      if (condition.date) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '"between" takes from/to, not date', path: ['date'] });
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

// How the claim search applies a condition, for telling users which filters can be trusted at any
// claim volume:
//   - 'search': the FHIR search applies it, so it never makes a result partial;
//   - 'narrowed': the FHIR search narrows to likely matches, or runs as several searches whose matches
//     are merged, then it's checked in memory (so like 'memory', it's read up to the scan limit);
//   - 'memory': checked in memory over the claims the searched conditions leave, of which the search
//     reads at most CLAIM_SCAN_MATCH_LIMIT: when more match, the result is flagged incomplete.
// The more searched conditions a filter set has, the fewer claims the in-memory ones run over.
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
// Searched when matching ("includes any of"); FHIR has no :not for references, so excluding is in memory.
const SEARCHED_WHEN_INCLUDED_FIELDS: ReadonlySet<string> = new Set<ClaimFilterCondition['field']>([
  'payer',
  'patient',
  'facility',
]);
// Searched by name when including, but not in one search: a billing provider is searched as a
// Practitioner and as an Organization, the matches merged; a rendering provider likewise, through the
// care team, then checked in memory to be the rendering member. Excluding is in memory.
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

// The flat claim search params the filter conditions replace. Every one translates to conditions
// (see legacyClaimSearchParamsToConditions), so callers still sending them get the same claims.
export interface LegacyClaimFilterParams {
  type?: string[];
  arStage?: string[];
  status?: string[];
  tag?: string[];
  tagMatch?: 'any' | 'all';
  excludeTag?: string[];
  planType?: string[];
  createdFrom?: string;
  createdTo?: string;
  serviceDateFrom?: string;
  serviceDateTo?: string;
  payerId?: string[];
  nonInsurancePayerId?: string[];
  service?: string[];
  patientId?: string[];
  cptCode?: string[];
  modifier?: string[];
  placeOfService?: string[];
}

export function legacyClaimSearchParamsToConditions(params: LegacyClaimFilterParams): ClaimFilterCondition[] {
  const conditions: ClaimFilterCondition[] = [];
  const select = (
    field: ClaimSelectionFilterField,
    ids: string[] | undefined,
    op: ClaimSelectionFilterOp = 'anyOf'
  ): void => {
    if (!ids?.length) return;
    conditions.push({ field, op, values: ids.map((id) => ({ id, label: id })) });
  };
  const between = (field: ClaimDateFilterField, from: string | undefined, to: string | undefined): void => {
    if (!from && !to) return;
    conditions.push({ field, op: 'between', ...(from ? { from } : {}), ...(to ? { to } : {}) });
  };

  select('claimType', params.type);
  select('arStage', params.arStage);
  select('status', params.status);
  select('tag', params.tag, params.tagMatch === 'all' ? 'allOf' : 'anyOf');
  select('tag', params.excludeTag, 'noneOf');
  select('insuranceType', params.planType);
  between('createdDate', params.createdFrom, params.createdTo);
  between('serviceDate', params.serviceDateFrom, params.serviceDateTo);
  select('payer', params.payerId);
  select('nonInsuranceOrg', params.nonInsurancePayerId);
  select('service', params.service);
  select('patient', params.patientId);
  select('cptCode', params.cptCode);
  select('modifier', params.modifier);
  select('placeOfService', params.placeOfService);
  return conditions;
}
