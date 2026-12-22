import { resourceHasTag } from 'utils/lib/fhir/helpers';
import { CLAIM_TAG_SYSTEM } from 'utils/lib/types/data/billing/billing.constants';
import { RulesEngineInsurance, RulesEngineSubmissionType } from 'utils/lib/types/data/billing/rules-engine.constants';
import {
  FieldCatalogType,
  getFieldDef,
  getServiceLinePropertyDef,
} from 'utils/lib/types/data/billing/rules-engine.field-catalog';
import {
  BillingRule,
  DiagnosisPointerMode,
  effectiveDiagnosisMode,
  RULE_ACTION_TYPE,
  RULE_CONDITION_TYPE,
  RULE_OUTCOME_TYPE,
  RuleAction,
  RuleCondition,
  RuleConditional,
  RuleConditionValue,
  RuleOperator,
  RuleOutcome,
  SERVICE_LINE_MATCH_TYPE,
  ServiceLineMatch,
} from 'utils/lib/types/data/billing/rules-engine.schemas';
import { HOLD_TAG_NAME } from 'utils/lib/types/data/billing/system-tags';
import { getChargeMasterPrice, selectBestChargeMaster } from '../charge-master.helpers';
import {
  getChargeItemDefinitionDefault,
  pruneUnreferencedOrderingProviders,
  pruneUnreferencedPriorAuthorizationNumbers,
} from '../shared';
import {
  ClaimServiceLine,
  copyMemberIdToGroupNumber,
  getCatalogModel,
  readField,
  readServiceLineProperty,
  recomputeClaimTotal,
  resolveDateValue,
  resolveFacilityPlaceOfService,
  RulesEngineClaimModel,
  ValidCatalogSubModel,
  writeField,
  writeServiceLineProperty,
} from './claim-model';

// ---------------------------------------------------------------------------
// Pure evaluator
//
// Everything here is a pure function over a RulesEngineClaimModel (no IO). The engine zambda assembles
// the model, calls executeRule for each rule in order, and halts the run when one reports `held`.
// ---------------------------------------------------------------------------

const asArray = (v?: RuleConditionValue): string[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

const valueExists = (actual: string | string[] | undefined): boolean => {
  if (actual == null) return false;
  if (Array.isArray(actual)) return actual.length > 0;
  return actual !== '';
};

const asScalar = (v: string | string[] | undefined): string | undefined =>
  Array.isArray(v) ? undefined : v ?? undefined;

const asFiniteNumber = (value: string): number | undefined => {
  if (value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

export const evaluateOperator = (
  operator: RuleOperator,
  actual: string | string[] | undefined,
  expected?: RuleConditionValue,
  // numeric: eq/neq/in/notIn compare numerically when both sides parse ('100' matches '100.00' —
  // readers normalize amounts but rule values keep the author's formatting). Only number-typed
  // properties opt in: ids like member IDs must stay distinct strings ('00123' ≠ '123').
  opts?: { numeric?: boolean }
): boolean => {
  const expectedScalar = Array.isArray(expected) ? expected[0] : expected;

  const scalarsEqual = (a: string, e: string): boolean => {
    if (a === e) return true;
    if (!opts?.numeric) return false;
    const aNum = asFiniteNumber(a);
    const eNum = asFiniteNumber(e);
    return aNum != null && eNum != null && aNum === eNum;
  };
  const equals = (): boolean => {
    const a = asScalar(actual);
    return a != null && expectedScalar != null && scalarsEqual(a, expectedScalar);
  };
  const includedIn = (): boolean => {
    const a = asScalar(actual);
    return a != null && asArray(expected).some((e) => scalarsEqual(a, e));
  };
  const contains = (): boolean => {
    if (expectedScalar == null) return false;
    if (Array.isArray(actual)) return actual.includes(expectedScalar);
    return typeof actual === 'string' && actual.includes(expectedScalar);
  };
  const startsWith = (): boolean => {
    if (expectedScalar == null) return false;
    return typeof actual === 'string' && actual.startsWith(expectedScalar);
  };
  // Standard (unanchored) regex semantics: the pattern can match anywhere in the value; authors
  // anchor with ^/$ for a whole-value match. A list actual matches when any entry does. Save-time
  // validation keeps uncompilable patterns out; if one slips through it evaluates as no-match
  // rather than throwing mid-run.
  const matchesPattern = (): boolean => {
    if (expectedScalar == null) return false;
    let pattern: RegExp;
    try {
      pattern = new RegExp(expectedScalar);
    } catch {
      return false;
    }
    if (Array.isArray(actual)) return actual.some((entry) => pattern.test(entry));
    return typeof actual === 'string' && pattern.test(actual);
  };
  // Ordering for gt/gte/lt/lte: numeric when both sides parse as numbers (amounts), otherwise
  // lexicographic — which is chronological for ISO dates (YYYY-MM-DD). Returns undefined (condition
  // false either way) when either side is missing/empty.
  const compared = (): number | undefined => {
    const a = asScalar(actual);
    if (a == null || a === '' || expectedScalar == null || expectedScalar === '') return undefined;
    const aNum = Number(a);
    const eNum = Number(expectedScalar);
    if (Number.isFinite(aNum) && Number.isFinite(eNum)) return aNum < eNum ? -1 : aNum > eNum ? 1 : 0;
    return a < expectedScalar ? -1 : a > expectedScalar ? 1 : 0;
  };

  switch (operator) {
    case 'exists':
      return valueExists(actual);
    case 'notExists':
      return !valueExists(actual);
    case 'eq':
      return equals();
    case 'neq':
      return !equals();
    case 'in':
      return includedIn();
    case 'notIn':
      return !includedIn();
    case 'gt': {
      const order = compared();
      return order != null && order > 0;
    }
    case 'gte': {
      const order = compared();
      return order != null && order >= 0;
    }
    case 'lt': {
      const order = compared();
      return order != null && order < 0;
    }
    case 'lte': {
      const order = compared();
      return order != null && order <= 0;
    }
    case 'contains':
      return contains();
    case 'notContains':
      return !contains();
    case 'startsWith':
      return startsWith();
    case 'notStartsWith':
      return !startsWith();
    case 'matches':
      return matchesPattern();
    case 'notMatches':
      return !matchesPattern();
    case 'itemMatches':
      throw new Error('Internal error: evaluating itemMatches as a scalar operator');
    default:
      throw operator satisfies never;
  }
};

export function evaluateCondition(
  condition: RuleCondition,
  catalog: FieldCatalogType,
  topLevelModel: RulesEngineClaimModel,
  subModel?: ValidCatalogSubModel
): boolean {
  switch (condition.type) {
    case RULE_CONDITION_TYPE.all:
      return true;
    case RULE_CONDITION_TYPE.group: {
      const results = condition.conditions.map((c) => evaluateCondition(c, catalog, topLevelModel, subModel));
      return condition.logic === 'and' ? results.every(Boolean) : results.some(Boolean);
    }
    case RULE_CONDITION_TYPE.field: {
      const fieldDef = getFieldDef(condition.field, catalog);
      // nested conditions
      if (condition.operator === 'itemMatches') {
        if (!condition.itemCondition) {
          throw new Error('Internal error: itemMatches missing conditions for items');
        }
        if (!fieldDef || !('itemCatalog' in fieldDef) || !fieldDef.itemCatalog) {
          throw new Error('Internal error: itemMatches missing catalog for items');
        }
        const subCatalogModel = getCatalogModel(fieldDef.itemCatalog, subModel ?? topLevelModel);
        for (const subModelItem of subCatalogModel) {
          if (evaluateCondition(condition.itemCondition, fieldDef.itemCatalog, topLevelModel, subModelItem)) {
            return true;
          }
        }
        return false;
      }
      // scalar comparison
      if (
        evaluateOperator(
          condition.operator,
          readField(subModel ?? topLevelModel, condition.field, catalog),
          condition.value,
          {
            numeric: fieldDef?.valueType === 'number',
          }
        )
      ) {
        console.log('item matched', JSON.stringify(subModel));
        return true;
      }
      console.log('no item matched');
      return false;
    }
    default:
      return false;
  }
}

// Walk a conditional top-to-bottom; the first branch whose condition matches wins. Its outcome is
// resolved to a terminal list of actions (recursing through nested conditionals). Falls back to
// `otherwise` when no branch matches, or to [] (do nothing) when there is no else.
export function resolveConditionalActions(conditional: RuleConditional, model: RulesEngineClaimModel): RuleAction[] {
  for (const branch of conditional.branches) {
    // This is the top-level entrypoint so it uses the `claim` field catalog
    if (evaluateCondition(branch.condition, 'claim', model)) {
      return resolveOutcomeActions(branch.outcome, model);
    }
  }
  if (conditional.otherwise) return resolveOutcomeActions(conditional.otherwise, model);
  return [];
}

export function resolveOutcomeActions(outcome: RuleOutcome, model: RulesEngineClaimModel): RuleAction[] {
  switch (outcome.type) {
    case RULE_OUTCOME_TYPE.actions:
      return outcome.actions;
    case RULE_OUTCOME_TYPE.conditional:
      return resolveConditionalActions(outcome.conditional, model);
    case RULE_OUTCOME_TYPE.noop:
      return [];
    default:
      return [];
  }
}

export const isHoldAction = (action: RuleAction): boolean =>
  action.type === RULE_ACTION_TYPE.applyTag && action.tag === HOLD_TAG_NAME;

// Whether a service line satisfies an action's line predicate. Reuses evaluateOperator so operators
// mean the same thing in line matches as in rule conditions.
export const serviceLineMatches = (line: ClaimServiceLine, match: ServiceLineMatch): boolean => {
  if (match.type === SERVICE_LINE_MATCH_TYPE.all) return true;
  return evaluateOperator(match.operator, readServiceLineProperty(line, match.property), match.value, {
    numeric: getServiceLinePropertyDef(match.property)?.valueType === 'number',
  });
};

// Resolve the diagnosis pointers for a new line, per the action's diagnosisMode:
// - primary: the claim's first diagnosis.
// - all: every diagnosis on the claim.
// - specific: explicit pointers, required (a blank list is a mistake, not "use the default") and
//   validated strictly against the claim's diagnosis list (a rule must never silently re-point a
//   line).
// primary/all resolve to no pointers when the claim has no diagnoses.
const resolveDiagnosisPointers = (
  mode: DiagnosisPointerMode,
  raw: string | undefined,
  diagnosisCount: number
): { pointers?: number[]; error?: string } => {
  if (mode === 'all') {
    return { pointers: diagnosisCount > 0 ? Array.from({ length: diagnosisCount }, (_, i) => i + 1) : undefined };
  }
  if (mode === 'primary') {
    return { pointers: diagnosisCount > 0 ? [1] : undefined };
  }
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return { error: 'diagnosis pointers are required when Diagnoses is set to Specific diagnoses' };
  const pointers = trimmed.split(',').map((part) => Number(part.trim()));
  if (pointers.length === 0 || pointers.some((pointer) => !Number.isInteger(pointer) || pointer < 1)) {
    return { error: `invalid diagnosis pointers "${raw}"` };
  }
  const outOfRange = pointers.find((pointer) => pointer > diagnosisCount);
  if (outOfRange != null) {
    return { error: `diagnosis pointer ${outOfRange} is beyond the claim's ${diagnosisCount} diagnosis(es)` };
  }
  return { pointers: [...new Set(pointers)] };
};

// Append a new service line built from the action's fields, using the same per-line writers as
// updateServiceLines and the claim editor's defaults for blank optional fields (units 1, service
// date inherited from the first line, pointing at the first diagnosis, tied to the rendering
// provider when the claim has one). Recomputes the billed total.
const applyAddServiceLine = (
  action: Extract<RuleAction, { type: 'addServiceLine' }>,
  model: RulesEngineClaimModel
): string | undefined => {
  const { claim } = model;
  const input = action.line;
  const existing = claim.item ?? [];

  const dateResolution = resolveDateValue(input.serviceDate, model);
  if ('error' in dateResolution) return `could not add service line — ${dateResolution.error}`;
  const serviceDate = dateResolution.value;

  const resolved = resolveDiagnosisPointers(
    effectiveDiagnosisMode(input),
    input.diagnosisPointers,
    claim.diagnosis?.length ?? 0
  );
  if (resolved.error) return `could not add service line — ${resolved.error}`;

  const line: ClaimServiceLine = {
    sequence: existing.reduce((max, item) => Math.max(max, item.sequence), 0) + 1,
    productOrService: { coding: [] },
  };
  const set = (property: string, value: string): boolean => writeServiceLineProperty(line, property, value, 'set');
  if (!set('cptCode', input.cptCode.trim())) return `could not add service line — invalid CPT code "${input.cptCode}"`;
  if (!set('charges', input.charges.trim())) return `could not add service line — invalid charges "${input.charges}"`;
  const units = input.units?.trim() || '1';
  if (!set('units', units)) return `could not add service line — invalid units "${input.units}"`;
  if (input.modifiers?.trim() && !set('modifiers', input.modifiers)) {
    return `could not add service line — invalid modifiers "${input.modifiers}"`;
  }
  if (input.placeOfService?.trim() && !set('placeOfService', input.placeOfService.trim())) {
    return `could not add service line — invalid place of service "${input.placeOfService}"`;
  }
  if (!set('serviceDate', serviceDate)) {
    return `could not add service line — invalid service date "${serviceDate}"`;
  }
  line.diagnosisSequence = resolved.pointers;
  // Mirror the claim editor: tie the line to the rendering provider (careTeam sequence 1) when set.
  if ((claim.careTeam ?? []).some((member) => member.sequence === 1)) line.careTeamSequence = [1];

  if (input.revenueCode?.trim() && !set('revenueCode', input.revenueCode?.trim())) {
    return `could not add service line — invalid revenue code "${input.revenueCode}"`;
  }

  claim.item = [...existing, line];
  recomputeClaimTotal(claim);
  return undefined;
};

// Apply one change to every line matching the predicate. Zero matching lines is a legitimate no-op
// (like an UPDATE matching no rows) — pair the action with a condition (e.g. cptCodes contains X)
// when a match must exist. A line the value cannot be applied to fails the rule.
const applyServiceLineUpdate = (
  action: Extract<RuleAction, { type: 'updateServiceLines' }>,
  model: RulesEngineClaimModel
): string | undefined => {
  const def = getServiceLinePropertyDef(action.set.property);
  let literalValue: string;
  if (def?.valueType === 'date') {
    if (typeof action.set.value === 'string') {
      const trimmed = action.set.value.trim();
      if (!trimmed) {
        return `could not update service line property "${action.set.property}" — value is required`;
      }
      literalValue = trimmed;
    } else {
      // Resolve once, before mutating any line: a derived source reads claim-level state (billable
      // period) or the first line's original date, which must not reflect a mutation this same action
      // is about to make (e.g. when the first line is itself among the lines being updated).
      const resolution = resolveDateValue(action.set.value, model);
      if ('error' in resolution) {
        return `could not update service line property "${action.set.property}" — ${resolution.error}`;
      }
      literalValue = resolution.value;
    }
  } else if (def?.id === 'placeOfService' && action.set.value != null && typeof action.set.value === 'object') {
    if (action.set.value.source !== 'facilityPlaceOfService') {
      return `could not update service line property "${action.set.property}" — unknown place of service source "${action.set.value.source}"`;
    }
    // Resolve once, before mutating any line, mirroring resolveDateValue above.
    const resolution = resolveFacilityPlaceOfService(model);
    if ('error' in resolution) {
      return `could not update service line property "${action.set.property}" — ${resolution.error}`;
    }
    literalValue = resolution.value;
  } else if (typeof action.set.value === 'string') {
    literalValue = action.set.value;
  } else {
    // Save-time validation rejects a derived-source value on any other property; fail safe rather
    // than crash if one reaches here anyway (e.g. a rule created directly through the API).
    return `could not update service line property "${action.set.property}" — this property does not accept a derived value`;
  }

  const matching = (model.claim.item ?? []).filter((line) => serviceLineMatches(line, action.match));
  const operation = action.set.operation ?? 'set';
  let changed = false;
  for (const line of matching) {
    if (!writeServiceLineProperty(line, action.set.property, literalValue, operation)) {
      // Keep the billed total consistent with any lines already updated before failing the rule.
      if (changed && action.set.property === 'charges') recomputeClaimTotal(model.claim);
      return (
        `could not update service line property "${action.set.property}" — the property is unknown or ` +
        `read-only, the operation does not apply to it, or the value is invalid`
      );
    }
    changed = true;
  }
  if (changed && action.set.property === 'charges') recomputeClaimTotal(model.claim);
  return undefined;
};

// Re-price every line matching the predicate from the best applicable charge master. The charge
// master is selected at apply time so it reflects whatever earlier rules did to the claim: the
// billing type comes from whether the claim carries a real coverage, the date of service from the
// claim's (first line's) service date. Best-effort by design — this action never fails the rule or
// holds the claim. A line the charge master has no valid price for (no CPT code, or no entry for
// the code/modifier combination) keeps its existing charges, and when no charge master can be
// selected at all (no date of service, or none active/designated/effective) no lines change. Rules
// later in the run are the place to hold claims whose lines still lack a price.
const applyChargeMasterPricing = (
  action: Extract<RuleAction, { type: 'applyChargeMasterPrices' }>,
  model: RulesEngineClaimModel
): undefined => {
  const { claim } = model;
  const matching = (claim.item ?? []).filter((line) => serviceLineMatches(line, action.match));
  if (!matching.length) return undefined;

  const dateOfService = asScalar(readField(model, 'serviceDate', 'claim'));
  if (!dateOfService) return undefined;
  const kind = getChargeItemDefinitionDefault(claim);
  const chargeMaster = selectBestChargeMaster(model.chargeMasters ?? [], kind, dateOfService);
  if (!chargeMaster) return undefined;

  let changed = false;
  for (const line of matching) {
    const cptCode = asScalar(readServiceLineProperty(line, 'cptCode'));
    if (!cptCode) continue;
    const modifiers = readServiceLineProperty(line, 'modifiers');
    const modifierList = Array.isArray(modifiers) ? modifiers : [];
    let price = getChargeMasterPrice(chargeMaster, cptCode, modifierList);
    if (price == null || !Number.isFinite(price) || price < 0) {
      if (modifierList.length) {
        // Retry without modifiers; see OTR-3547 for details
        price = getChargeMasterPrice(chargeMaster, cptCode, []);
      }
      if (price == null || !Number.isFinite(price) || price < 0) {
        // Still no price or we didn't retry without modifiers
        continue;
      }
    }
    // The charges writer cannot fail for a validated non-negative finite price.
    writeServiceLineProperty(line, 'charges', String(price), 'set');
    changed = true;
  }
  if (changed) recomputeClaimTotal(claim);
  return undefined;
};

// Remove every line matching the predicate (all lines when the match is "all"). Survivors are
// re-sequenced 1..n, the billed total is recomputed, and contained ordering providers and prior
// authorization numbers only the removed lines referenced are dropped. Zero matching lines is a no-op.
const applyServiceLineRemoval = (
  action: Extract<RuleAction, { type: 'removeServiceLines' }>,
  model: RulesEngineClaimModel
): string | undefined => {
  const lines = model.claim.item ?? [];
  const remaining = lines.filter((line) => !serviceLineMatches(line, action.match));
  if (remaining.length === lines.length) return undefined;
  model.claim.item = remaining.length ? remaining.map((line, index) => ({ ...line, sequence: index + 1 })) : undefined;
  pruneUnreferencedOrderingProviders(model.claim);
  pruneUnreferencedPriorAuthorizationNumbers(model.claim);
  recomputeClaimTotal(model.claim);
  return undefined;
};

// Mutate the model by applying a single action. setField delegates to the claim-model writer; the
// service-line actions match and mutate Claim.item entries; applyTag adds the tag to Claim.meta.tag
// (deduped); noop does nothing. Returns an error message when the action could not be applied — the
// engine holds the claim rather than submit it with a silently skipped change.
export const applyAction = (action: RuleAction, model: RulesEngineClaimModel): string | undefined => {
  const comparator = action.type;
  switch (comparator) {
    case RULE_ACTION_TYPE.noop:
      return undefined;
    case RULE_ACTION_TYPE.setField:
      return writeField(model, action.field, action.value)
        ? undefined
        : `could not set "${action.field}" — the field is unknown or read-only, the value is invalid, or the target is missing from this claim`;
    case RULE_ACTION_TYPE.addServiceLine:
      return applyAddServiceLine(action, model);
    case RULE_ACTION_TYPE.updateServiceLines:
      return applyServiceLineUpdate(action, model);
    case RULE_ACTION_TYPE.removeServiceLines:
      return applyServiceLineRemoval(action, model);
    case RULE_ACTION_TYPE.applyChargeMasterPrices:
      return applyChargeMasterPricing(action, model);
    case RULE_ACTION_TYPE.copyMemberIdToGroupNumber: {
      const error = copyMemberIdToGroupNumber(model, action.insurance);
      return error ? `could not copy member ID to group number — ${error}` : undefined;
    }
    case RULE_ACTION_TYPE.applyTag: {
      const { claim } = model;
      if (resourceHasTag(claim, { system: CLAIM_TAG_SYSTEM, code: action.tag })) return undefined;
      claim.meta = claim.meta ?? {};
      claim.meta.tag = [...(claim.meta.tag ?? []), { system: CLAIM_TAG_SYSTEM, code: action.tag }];
      return undefined;
    }
    case RULE_ACTION_TYPE.submitClaim:
      return undefined;
    default:
      // exhaustive switch check
      throw comparator satisfies never;
  }
};

export interface RuleExecutionResult {
  // Actions that were applied (in order). Stops at the Hold action when held, or at a failed action.
  appliedActions: RuleAction[];
  held: boolean;
  // Set when claim should be submitted at end of rule execution
  submit?: boolean;
  submissionParams?: {
    submissionType: RulesEngineSubmissionType | null;
    submissionInsurance: RulesEngineInsurance | null;
    payerClaimControlNumber: string | null;
  };
  // Set when an action could not be applied; the run stops at that action.
  error?: string;
}

// Evaluate one rule against the (mutable) model and apply the matched branch's actions in order.
// Returns `held: true` as soon as an action applies the Hold tag — the engine then halts the whole
// run — and stops with `error` when an action cannot be applied. Disabled rules are skipped.
export const executeRule = (rule: BillingRule, model: RulesEngineClaimModel): RuleExecutionResult => {
  if (!rule.enabled) return { appliedActions: [], held: false };
  const actions = resolveConditionalActions(rule.conditional, model);
  const appliedActions: RuleAction[] = [];
  for (const action of actions) {
    const error = applyAction(action, model);
    if (error) return { appliedActions, held: false, error };
    appliedActions.push(action);
    if (action.type === RULE_ACTION_TYPE.submitClaim) {
      return {
        appliedActions,
        held: true,
        submit: true,
        submissionParams: {
          submissionType: action.submissionType,
          submissionInsurance: action.submissionInsurance,
          payerClaimControlNumber:
            asScalar(
              readField(
                model,
                action.submissionInsurance === 'primary'
                  ? 'insurance.pccn'
                  : `${action.submissionInsurance}Insurance.pccn`,
                'claim'
              )
            ) ?? null,
        },
      };
    }
    if (isHoldAction(action)) {
      return { appliedActions, held: true };
    }
  }
  return { appliedActions, held: false };
};
