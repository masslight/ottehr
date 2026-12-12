// PROTOTYPE (UI only): eligibility-check support for the rules engine builder.
//
// This module lives in the billing app on purpose — the shared field catalog
// (utils/.../rules-engine.field-catalog.ts) is guarded by backend tests requiring a claim-model
// reader for every field and regenerated docs, so these prototype fields and the prototype action
// are grafted into the rule builder UI only. The engine does not evaluate the fields or execute the
// action yet, and the backend rejects rules that reference them at save time.
import { Box, FormControl, FormHelperText, InputLabel, MenuItem, Select, TextField, Typography } from '@mui/material';
import { ReactElement, ReactNode, Ref } from 'react';
import { Controller, useFormContext } from 'react-hook-form';
import { VALUE_SETS } from 'utils/lib/ottehr-config/value-sets';
import { RULES_ENGINE_INSURANCES, RulesEngineInsurance } from 'utils/lib/types/data/billing/rules-engine.constants';
import {
  FieldCatalogType,
  getFieldDef,
  regexPatternProblem,
  ruleConditionValueProblem,
  RuleFieldDef,
  RuleFieldOption,
} from 'utils/lib/types/data/billing/rules-engine.field-catalog';
import { RuleCondition, RuleOperator } from 'utils/lib/types/data/billing/rules-engine.schemas';
import { PayerSelect } from '../PayerSelect';
import { ProcedureCodeAutocomplete } from '../ProcedureCodeAutocomplete';

// ---------------------------------------------------------------------------
// (1) Eligibility condition fields
// ---------------------------------------------------------------------------

export const ELIGIBILITY_FIELD_GROUP = 'eligibility';
export const ELIGIBILITY_FIELD_GROUP_LABEL = 'Eligibility check';

const SCALAR_OPS: RuleOperator[] = [
  'eq',
  'neq',
  'in',
  'notIn',
  'contains',
  'notContains',
  'startsWith',
  'notStartsWith',
  'matches',
  'notMatches',
  'exists',
  'notExists',
];
const ENUM_OPS: RuleOperator[] = ['eq', 'neq', 'in', 'notIn', 'matches', 'notMatches', 'exists', 'notExists'];
const DATE_OPS: RuleOperator[] = ['eq', 'neq', 'in', 'notIn', 'gt', 'gte', 'lt', 'lte', 'exists', 'notExists'];
const NUMBER_OPS: RuleOperator[] = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'exists', 'notExists'];
const LIST_OPS: RuleOperator[] = ['contains', 'notContains', 'matches', 'notMatches', 'exists', 'notExists'];

const ELIGIBILITY_STATUS_OPTIONS: RuleFieldOption[] = [
  { value: 'eligible', label: 'Eligible' },
  { value: 'not-eligible', label: 'Not eligible' },
  { value: 'unknown', label: 'Unknown' },
];

const PLAN_TYPE_OPTIONS: RuleFieldOption[] = VALUE_SETS.insuranceTypeOptions.map((option) => ({
  value: option.candidCode,
  label: `${option.candidCode} - ${option.label}`,
}));

const eligibilityGroup = ELIGIBILITY_FIELD_GROUP as RuleFieldDef['group'];

// Condition-only fields over the latest eligibility check response for the claim's primary (checked)
// coverage. None are settable — rules can read the response, not rewrite it.
export const ELIGIBILITY_FIELD_CATALOG: RuleFieldDef[] = [
  {
    id: 'eligibility.status',
    label: 'Eligibility status',
    group: eligibilityGroup,
    valueType: 'select',
    operators: ENUM_OPS,
    settable: false,
    description: 'The outcome of the latest eligibility check (eligible / not eligible / unknown).',
    options: ELIGIBILITY_STATUS_OPTIONS,
  },
  {
    id: 'eligibility.payerName',
    label: 'Response payer name',
    group: eligibilityGroup,
    valueType: 'string',
    operators: SCALAR_OPS,
    settable: false,
    description: 'The payer name returned on the eligibility response (may differ from the coverage payer).',
  },
  {
    id: 'eligibility.payerId',
    label: 'Response payer ID',
    group: eligibilityGroup,
    valueType: 'string',
    operators: SCALAR_OPS,
    settable: false,
    description: 'The payer ID returned on the eligibility response.',
  },
  {
    id: 'eligibility.planType',
    label: 'Response plan type',
    group: eligibilityGroup,
    valueType: 'select',
    operators: ENUM_OPS,
    settable: false,
    description: 'The plan / insurance type reported by the eligibility response.',
    options: PLAN_TYPE_OPTIONS,
  },
  {
    id: 'eligibility.mcoNames',
    label: 'Plan / MCO names',
    group: eligibilityGroup,
    valueType: 'list',
    operators: LIST_OPS,
    settable: false,
    description: 'Plan and MCO entity names reported on the eligibility response (e.g. a Medicaid MCO).',
  },
  {
    id: 'eligibility.organizationNames',
    label: 'Additional organization names',
    group: eligibilityGroup,
    valueType: 'list',
    operators: LIST_OPS,
    settable: false,
    description: 'Names of additional plan, MCO, or network organizations included in the response.',
  },
  {
    id: 'eligibility.organizationPayerIds',
    label: 'Additional organization payer IDs',
    group: eligibilityGroup,
    valueType: 'list',
    operators: LIST_OPS,
    settable: false,
    description: 'Payer IDs of the additional organizations included in the response.',
  },
  {
    id: 'eligibility.copayAmount',
    label: 'Copay amount',
    group: eligibilityGroup,
    valueType: 'number',
    operators: NUMBER_OPS,
    settable: false,
    description: 'The copay amount in USD returned for the checked service type.',
  },
  {
    id: 'eligibility.copayServiceTypes',
    label: 'Copay service types',
    group: eligibilityGroup,
    valueType: 'list',
    operators: LIST_OPS,
    settable: false,
    description: 'Service type codes the response reports a copay benefit for (e.g. 30, UC, 98).',
  },
  {
    id: 'eligibility.coinsurancePercent',
    label: 'Coinsurance percent',
    group: eligibilityGroup,
    valueType: 'number',
    operators: NUMBER_OPS,
    settable: false,
    description: 'The coinsurance percentage returned for the checked service type.',
  },
  {
    id: 'eligibility.deductibleTotal',
    label: 'Deductible total',
    group: eligibilityGroup,
    valueType: 'number',
    operators: NUMBER_OPS,
    settable: false,
    description: 'The individual in-network deductible total in USD.',
  },
  {
    id: 'eligibility.deductibleRemaining',
    label: 'Deductible remaining',
    group: eligibilityGroup,
    valueType: 'number',
    operators: NUMBER_OPS,
    settable: false,
    description: 'The individual in-network deductible remaining in USD.',
  },
  {
    id: 'eligibility.outOfPocketRemaining',
    label: 'Out-of-pocket remaining',
    group: eligibilityGroup,
    valueType: 'number',
    operators: NUMBER_OPS,
    settable: false,
    description: 'The individual in-network out-of-pocket maximum remaining in USD.',
  },
  {
    id: 'eligibility.checkedDate',
    label: 'Check performed date',
    group: eligibilityGroup,
    valueType: 'date',
    operators: DATE_OPS,
    settable: false,
    description: 'The date the eligibility check was performed (YYYY-MM-DD).',
  },
  {
    id: 'eligibility.serviceDate',
    label: 'Check service date',
    group: eligibilityGroup,
    valueType: 'date',
    operators: DATE_OPS,
    settable: false,
    description: 'The date of service the eligibility check was run for (YYYY-MM-DD).',
  },
];

const ELIGIBILITY_FIELDS_BY_ID = new Map(ELIGIBILITY_FIELD_CATALOG.map((f) => [f.id, f]));

export const isEligibilityFieldId = (id: string): boolean => ELIGIBILITY_FIELDS_BY_ID.has(id);

// getFieldDef, extended with the prototype eligibility fields for claim-level conditions.
export function getFieldDefWithEligibility(id: string, catalog: FieldCatalogType): RuleFieldDef | undefined {
  return (
    (getFieldDef(id, catalog) as RuleFieldDef | undefined) ??
    (catalog === 'claim' ? ELIGIBILITY_FIELDS_BY_ID.get(id) : undefined)
  );
}

// The eligibility fields render as their own condition kind in the builder ("Eligibility check"
// alongside "Claim property"), so the Condition dropdown needs a sentinel value and a factory for a
// fresh eligibility condition. The stored condition is still a plain field condition — the kind is
// derived from the field id (isEligibilityFieldId).
export const ELIGIBILITY_CONDITION_KIND = 'eligibilityCheck' as const;

export const newEligibilityFieldCondition = (): RuleCondition => ({
  type: 'field',
  field: ELIGIBILITY_FIELD_CATALOG[0].id,
  operator: 'eq',
  value: '',
});

// ---------------------------------------------------------------------------
// Amount comparisons: literal or derived from the claim
//
// The USD amount fields can compare against an exact amount, a claim amount property (e.g. the
// claim balance), or the balance of the service lines with a given CPT code. Follows the
// DateOrSourceInput pattern: a plain string is the literal, a tagged object is a derived source.
// ---------------------------------------------------------------------------

export const ELIGIBILITY_AMOUNT_FIELD_IDS = new Set([
  'eligibility.copayAmount',
  'eligibility.deductibleTotal',
  'eligibility.deductibleRemaining',
  'eligibility.outOfPocketRemaining',
]);

export const isEligibilityAmountFieldId = (id: string): boolean => ELIGIBILITY_AMOUNT_FIELD_IDS.has(id);

export type CptMatchMode = 'exact' | 'oneOf' | 'startsWith' | 'pattern';

const CPT_MATCH_MODE_OPTIONS: { value: CptMatchMode; label: string }[] = [
  { value: 'exact', label: 'Exact code' },
  { value: 'oneOf', label: 'One of' },
  { value: 'startsWith', label: 'Starts with' },
  { value: 'pattern', label: 'Matches pattern' },
];

export type EligibilityAmountSource =
  | { source: 'claimProperty'; property: string }
  | { source: 'serviceLineBalance'; cptMatch: CptMatchMode; cptCode: string };
export type EligibilityAmountValue = string | EligibilityAmountSource;

export const CLAIM_AMOUNT_PROPERTY_OPTIONS: RuleFieldOption[] = [
  { value: 'balance', label: 'Claim balance' },
  { value: 'billed', label: 'Billed amount' },
  { value: 'allowed', label: 'Allowed amount' },
  { value: 'insurancePaid', label: 'Insurance paid' },
  { value: 'patientPaid', label: 'Patient paid' },
  { value: 'patientResponsibility', label: 'Patient responsibility' },
];

const EXACT_AMOUNT_SOURCE = 'exact' as const;
type AmountSourceSelectValue = typeof EXACT_AMOUNT_SOURCE | EligibilityAmountSource['source'];

const AMOUNT_SOURCE_OPTIONS: { value: AmountSourceSelectValue; label: string }[] = [
  { value: EXACT_AMOUNT_SOURCE, label: 'Exact amount' },
  { value: 'claimProperty', label: 'Claim property' },
  { value: 'serviceLineBalance', label: 'Service line balance (CPT)' },
];

// Save-time / submit-time validation for an amount comparison value.
export function eligibilityAmountValueProblem(
  def: RuleFieldDef,
  operator: RuleOperator,
  value: unknown
): string | undefined {
  if (value && typeof value === 'object' && 'source' in value) {
    const derived = value as EligibilityAmountSource;
    if (derived.source === 'claimProperty') {
      return derived.property ? undefined : 'Pick a claim property';
    }
    if (!derived.cptCode) return derived.cptMatch === 'pattern' ? 'Enter a pattern' : 'Enter a CPT code';
    if (derived.cptMatch === 'pattern') return regexPatternProblem(derived.cptCode);
    return undefined;
  }
  return ruleConditionValueProblem(def, operator, (value as string | string[] | undefined) ?? undefined);
}

// Value input for the amount fields: a source selector plus the matching input.
export function EligibilityAmountValueInput({
  value,
  onChange,
  required,
  error,
  helperText,
  inputRef,
}: {
  value: EligibilityAmountValue | null | undefined;
  onChange: (value: EligibilityAmountValue) => void;
  required?: boolean;
  error?: boolean;
  helperText?: ReactNode;
  inputRef?: Ref<HTMLInputElement>;
}): ReactElement {
  const source: AmountSourceSelectValue = value && typeof value === 'object' ? value.source : EXACT_AMOUNT_SOURCE;
  return (
    <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'flex-start' }}>
      <FormControl size="small" sx={{ minWidth: 220 }}>
        <InputLabel>Compare against</InputLabel>
        <Select
          label="Compare against"
          value={source}
          onChange={(e) => {
            const next = e.target.value as AmountSourceSelectValue;
            if (next === EXACT_AMOUNT_SOURCE) onChange('');
            else if (next === 'claimProperty') onChange({ source: 'claimProperty', property: '' });
            else onChange({ source: 'serviceLineBalance', cptMatch: 'exact', cptCode: '' });
          }}
        >
          {AMOUNT_SOURCE_OPTIONS.map((option) => (
            <MenuItem key={option.value} value={option.value}>
              {option.label}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
      {source === EXACT_AMOUNT_SOURCE && (
        <TextField
          size="small"
          type="number"
          label="Value"
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          InputLabelProps={{ shrink: true }}
          required={required}
          error={error}
          helperText={helperText}
          inputRef={inputRef}
          sx={{ minWidth: 200 }}
        />
      )}
      {source === 'claimProperty' && (
        <FormControl size="small" sx={{ minWidth: 220 }} required={required} error={error}>
          <InputLabel>Claim property</InputLabel>
          <Select
            label="Claim property"
            value={value && typeof value === 'object' && value.source === 'claimProperty' ? value.property : ''}
            onChange={(e) => onChange({ source: 'claimProperty', property: e.target.value })}
            inputRef={inputRef}
          >
            {CLAIM_AMOUNT_PROPERTY_OPTIONS.map((option) => (
              <MenuItem key={option.value} value={option.value}>
                {option.label}
              </MenuItem>
            ))}
          </Select>
          {helperText != null && <FormHelperText>{helperText}</FormHelperText>}
        </FormControl>
      )}
      {source === 'serviceLineBalance' &&
        value &&
        typeof value === 'object' &&
        value.source === 'serviceLineBalance' && (
          <>
            <FormControl size="small" sx={{ minWidth: 150 }}>
              <InputLabel>CPT match</InputLabel>
              <Select
                label="CPT match"
                value={value.cptMatch}
                onChange={(e) => {
                  // Reset the code on a mode switch: a literal is not a pattern, and vice versa.
                  onChange({ source: 'serviceLineBalance', cptMatch: e.target.value as CptMatchMode, cptCode: '' });
                }}
              >
                {CPT_MATCH_MODE_OPTIONS.map((option) => (
                  <MenuItem key={option.value} value={option.value}>
                    {option.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            {value.cptMatch === 'exact' ? (
              <ProcedureCodeAutocomplete
                value={value.cptCode}
                onChange={(cptCode) => onChange({ ...value, cptCode })}
                label="CPT code"
                width={200}
                required={required}
                error={error}
                helperText={helperText ?? 'Compares against the balance of the service lines with this CPT code'}
                inputRef={inputRef}
              />
            ) : (
              <TextField
                size="small"
                label={
                  value.cptMatch === 'oneOf'
                    ? 'CPT codes (comma-separated)'
                    : value.cptMatch === 'startsWith'
                    ? 'CPT code prefix'
                    : 'Pattern'
                }
                value={value.cptCode}
                onChange={(e) => onChange({ ...value, cptCode: e.target.value })}
                required={required}
                error={error}
                helperText={
                  helperText ??
                  (value.cptMatch === 'pattern'
                    ? 'Regular expression; anchor with ^ and $ to match the whole code, e.g. ^9938[1-7]$'
                    : 'Compares against the balance of the matching service lines')
                }
                inputRef={inputRef}
                inputProps={value.cptMatch === 'pattern' ? { style: { fontFamily: 'monospace' } } : undefined}
                sx={{ minWidth: 240 }}
              />
            )}
          </>
        )}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// (2) Run-eligibility-check action
// ---------------------------------------------------------------------------

export const RUN_ELIGIBILITY_CHECK_ACTION_TYPE = 'runEligibilityCheck' as const;

// Blank serviceTypeCode / payerOverride mean "use the coverage as-is", so a fresh action is
// "just run a check for the existing primary coverage". payerOverride stores the payer
// Organization's id picked through the payer search (the same token coverage.payor uses).
export interface RunEligibilityCheckAction {
  type: typeof RUN_ELIGIBILITY_CHECK_ACTION_TYPE;
  insurance: RulesEngineInsurance;
  serviceTypeCode: string;
  payerOverride: string;
}

export const newRunEligibilityCheckAction = (): RunEligibilityCheckAction => ({
  type: RUN_ELIGIBILITY_CHECK_ACTION_TYPE,
  insurance: 'primary',
  serviceTypeCode: '',
  payerOverride: '',
});

// Common X12 270/271 service type codes offered as overrides; blank keeps the default (30).
export const ELIGIBILITY_SERVICE_TYPE_OPTIONS: RuleFieldOption[] = [
  { value: '30', label: '30 — Health Benefit Plan Coverage' },
  { value: 'UC', label: 'UC — Urgent Care' },
  { value: '98', label: '98 — Professional (Physician) Visit - Office' },
  { value: '86', label: '86 — Emergency Services' },
  { value: 'MH', label: 'MH — Mental Health' },
  { value: '33', label: '33 — Chiropractic' },
  { value: '35', label: '35 — Dental Care' },
  { value: '47', label: '47 — Hospital' },
  { value: '50', label: '50 — Hospital - Outpatient' },
  { value: '88', label: '88 — Pharmacy' },
  { value: 'AL', label: 'AL — Vision (Optometry)' },
];

const insuranceLabel = (insurance: RulesEngineInsurance): string =>
  insurance.charAt(0).toUpperCase() + insurance.slice(1);

// Editor for the prototype action: pick the coverage slot and optionally override the service type
// code and/or payer. Everything blank = run the check for the coverage exactly as it stands.
export function RunEligibilityCheckEditor({ name }: { name: string }): ReactElement {
  const { control } = useFormContext();
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <Controller
          name={`${name}.insurance`}
          control={control}
          render={({ field }) => (
            <FormControl size="small" sx={{ minWidth: 160 }}>
              <InputLabel id={`${name}-eligibility-insurance-label`}>Insurance</InputLabel>
              <Select
                labelId={`${name}-eligibility-insurance-label`}
                label="Insurance"
                value={field.value ?? 'primary'}
                onChange={(e) => field.onChange(e.target.value as RulesEngineInsurance)}
              >
                {RULES_ENGINE_INSURANCES.map((insurance) => (
                  <MenuItem key={insurance} value={insurance}>
                    {insuranceLabel(insurance)}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          )}
        />
        <Controller
          name={`${name}.serviceTypeCode`}
          control={control}
          render={({ field }) => (
            <FormControl size="small" sx={{ minWidth: 280 }}>
              <InputLabel id={`${name}-eligibility-service-type-label`}>Service type</InputLabel>
              <Select
                labelId={`${name}-eligibility-service-type-label`}
                label="Service type"
                value={field.value ?? ''}
                onChange={(e) => field.onChange(e.target.value)}
              >
                <MenuItem value="">
                  <em>Default (30 — Health Benefit Plan Coverage)</em>
                </MenuItem>
                {ELIGIBILITY_SERVICE_TYPE_OPTIONS.map((option) => (
                  <MenuItem key={option.value} value={option.value}>
                    {option.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          )}
        />
        <Controller
          name={`${name}.payerOverride`}
          control={control}
          render={({ field }) => (
            <Box sx={{ minWidth: 280 }}>
              <PayerSelect
                multiple={false}
                value={field.value ?? ''}
                onChange={(v) => field.onChange(typeof v === 'string' ? v : v[0] ?? '')}
                label="Payer override (optional)"
                helperText="Blank: the coverage's payer. E.g. BMC to check against a payer not on the coverage."
              />
            </Box>
          )}
        />
      </Box>
      <FormHelperText>
        <Typography component="span" variant="caption">
          Runs an eligibility check for the selected coverage when the rule fires — as-is, or with a different service
          type (e.g. UC instead of 30) and/or payer (e.g. BMC instead of Medicaid).
        </Typography>
      </FormHelperText>
    </Box>
  );
}
