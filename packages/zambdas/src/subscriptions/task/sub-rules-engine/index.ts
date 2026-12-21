import Oystehr, { BatchInputRequest } from '@oystehr/sdk';
import {
  ChargeItemDefinition,
  Claim,
  Coverage,
  FhirResource,
  Location,
  Organization,
  Patient,
  Practitioner,
  ProvenanceAgent,
  RelatedPerson,
  Task,
  TaskInput,
} from 'fhir/r4b';
import {
  getResourcesFromBatchInlineRequests,
  makeOptimisticLockIfMatchHeader,
  resourceHasTag,
} from 'utils/lib/fhir/helpers';
import { getSecret, SecretsKeys } from 'utils/lib/secrets';
import { CLAIM_TAG_SYSTEM } from 'utils/lib/types/data/billing/billing.constants';
import { claimAccidentProblems } from 'utils/lib/types/data/billing/billing.schemas';
import { CLAIM_PROVENANCE_AGENT_TYPE } from 'utils/lib/types/data/billing/claim-history';
import { ClaimHistoryRuleRef } from 'utils/lib/types/data/billing/claim-history';
import {
  RULES_ENGINES,
  RulesEngineInsurance,
  RulesEngineSubmissionType,
  RulesEngineType,
} from 'utils/lib/types/data/billing/rules-engine.constants';
import {
  collectSetNioIds,
  collectSetPayerIds,
  collectSetResourceRefs,
  ruleReferencesPatientCoverage,
  ruleUsesChargeMasterPrices,
} from 'utils/lib/types/data/billing/rules-engine.field-catalog';
import { BillingRule, RULE_ACTION_TYPE } from 'utils/lib/types/data/billing/rules-engine.schemas';
import { HOLD_TAG_NAME } from 'utils/lib/types/data/billing/system-tags';
import { isValidUUID } from 'utils/lib/validation/helper';
import { activeDefaultChargeMasterSearchParams } from '../../../billing/charge-master.helpers';
import { isCustomInsuranceOrganization } from '../../../billing/custom-insurance-org.helpers';
import { isNonInsuranceOrganization } from '../../../billing/non-insurance-org.helpers';
import {
  addErrorProvenanceForClaimSubmission,
  claimProvenanceRequest,
  claimResourceChangeRequests,
  commitClaimMetaTagsWithProvenance,
  diffResources,
  recordedNow,
  resolveClaimActor,
} from '../../../billing/provenance';
import { readAccidentInfo, RulesEngineClaimModel } from '../../../billing/rules-engine/claim-model';
import { RULES_ENGINE_TASK_SYSTEM, rulesEngineForTaskCode } from '../../../billing/rules-engine/constants';
import { applyAction, executeRule } from '../../../billing/rules-engine/evaluator';
import {
  RULES_ENGINE_INPUT_PAYER_CLAIM_CONTROL_NUMBER_CODE,
  RULES_ENGINE_INPUT_SKIP_RULES_CODE,
  RULES_ENGINE_INPUT_SUBMISSION_INSURANCE_CODE,
  RULES_ENGINE_INPUT_SUBMISSION_TYPE_CODE,
  RULES_ENGINE_INPUT_SYSTEM,
} from '../../../billing/rules-engine/serialization';
import {
  BILLING_WORKING_COPY_TAG,
  CLAIM_CARE_TEAM_ROLE_CODE,
  ClaimCareTeamRole,
  copySourceId,
  createBillingClient,
  fetchById,
  fetchClaimGraph,
  fetchErasForClaim,
  fetchPatientCoverages,
  findRulesEngineList,
  getClaimCareTeamRoleMember,
  hasTag,
  listToRulesReportingMalformed,
} from '../../../billing/shared';
import { checkOrCreateM2MClientToken } from '../../../shared/auth';
import { wrapTaskHandler } from '../helpers';
import { finalizeEngineRun } from './finalize';
import { ClaimSubmissionRejectedError } from './submit-claim';

// ---------------------------------------------------------------------------
// Billing rules engines.
//
// One zambda serves every rules engine (Claim Submission, Non-Insurance Payer Pre-Invoice, Patient
// AR Pre-Invoice). It is triggered by a Subscription when an engine's kickoff Task is created
// (status `requested`); the Task's code identifies the engine and Task.focus references the claim.
// The engine loads its ordered rules List, runs each rule against the claim's resources in order,
// persists the mutations, and — unless a rule applied the Hold tag — performs the engine's success
// effect: Claim Submission submits the claim; the pre-invoice engines move their AR stage's status
// to Ready to invoice.
// ---------------------------------------------------------------------------

let m2mToken: string;

const MAX_RUN_ATTEMPTS = 3;

export const index = wrapTaskHandler(
  'sub-rules-engine',
  async (input, _oystehr) => {
    const { task, secrets } = input;
    const claimId = extractClaimId(task);
    const engine = extractEngine(task);
    const skipRules = extractInput<boolean>(
      task,
      RULES_ENGINE_INPUT_SYSTEM,
      RULES_ENGINE_INPUT_SKIP_RULES_CODE,
      'valueBoolean'
    );
    const submissionType = extractInput<string>(
      task,
      RULES_ENGINE_INPUT_SYSTEM,
      RULES_ENGINE_INPUT_SUBMISSION_TYPE_CODE,
      'valueString'
    );
    const submissionInsurance = extractInput<string>(
      task,
      RULES_ENGINE_INPUT_SYSTEM,
      RULES_ENGINE_INPUT_SUBMISSION_INSURANCE_CODE,
      'valueString'
    );
    const payerClaimControlNumber = extractInput<string>(
      task,
      RULES_ENGINE_INPUT_SYSTEM,
      RULES_ENGINE_INPUT_PAYER_CLAIM_CONTROL_NUMBER_CODE,
      'valueString'
    );

    // Use the billing client (same as every other billing zambda) so reads/writes are scoped to the
    // billing workspace where the claim, its working copies, and the rules Lists live.
    m2mToken = await checkOrCreateM2MClientToken(m2mToken, secrets);
    const oystehr = createBillingClient(m2mToken, secrets);
    // No auth header on a subscription invocation, so this resolves to the rules-engine Device — every
    // change the engine writes lands in the claim history attributed to it.
    const agent = [await resolveClaimActor('rules', oystehr, undefined, secrets)];
    if (task.requester?.reference) {
      const requesterType = task.requester.reference.startsWith('Practitioner/')
        ? CLAIM_PROVENANCE_AGENT_TYPE.human
        : CLAIM_PROVENANCE_AGENT_TYPE.system;
      agent.push({
        type: { coding: [requesterType] },
        who: task.requester,
      });
    }
    const env = getSecret(SecretsKeys.ENVIRONMENT, secrets);

    try {
      // Something else may write the claim while the engine runs (seen in production ~1s after
      // creation). Only a ClaimChangedDuringRunError is retried: it is thrown by the atomic write-back
      // that precedes any submission, so re-running from a fresh load can never submit twice.
      for (let attempt = 1; ; attempt++) {
        try {
          const validated = await complexValidation(
            oystehr,
            engine,
            claimId,
            env,
            skipRules,
            submissionType,
            submissionInsurance,
            payerClaimControlNumber
          );
          return await performEffect(oystehr, validated, agent);
        } catch (error) {
          if (!(error instanceof ClaimChangedDuringRunError) || attempt >= MAX_RUN_ATTEMPTS) throw error;
          console.warn(`[rules-engine] ${error.message}; re-running (attempt ${attempt + 1}/${MAX_RUN_ATTEMPTS})`);
        }
      }
    } catch (error) {
      try {
        // wrapTaskHandler marks the Task failed and reports to Sentry; log here so the failure carries
        // the claim context, and make sure the claim ends up held — a failed run must never leave the
        // claim looking ready to proceed.
        console.error(`[rules-engine] ${engine} failed for Claim/${claimId}:`, error);
        const claim = await fetchById<Claim>(oystehr, 'Claim', claimId);
        const failedRule = error instanceof RuleFailureError ? error.rule : undefined;
        await addErrorProvenanceForClaimSubmission(oystehr, claim, error as Error, agent, failedRule);
        await ensureClaimHeld(oystehr, claim, agent);
      } catch (handleErrorError) {
        console.error(
          `[rules-engine] could not add error or apply Hold tag to Claim/${claimId} after failure:`,
          handleErrorError
        );
      }
      if (error instanceof ClaimSubmissionRejectedError) {
        // Oystehr rejected the submission for a request-level reason (e.g. a duplicate diagnosis
        // code) — an expected business outcome, not an engine bug. Complete the Task as "failed"
        // instead of rethrowing, so wrapTaskHandler doesn't report it to Sentry as a crash; the
        // rejection is already recorded on the claim history above.
        return { taskStatus: 'failed', statusReason: error.message };
      }
      throw error;
    }
  },
  { createClient: createBillingClient }
);

export interface ValidatedRulesRun {
  engine: RulesEngineType;
  claimId: string;
  rules: BillingRule[];
  model: RulesEngineClaimModel;
  skipRules: boolean;
  submissionType: RulesEngineSubmissionType | null;
  submissionInsurance: RulesEngineInsurance | null;
  payerClaimControlNumber: string | null;
}

export async function complexValidation(
  oystehr: Oystehr,
  engine: RulesEngineType,
  claimId: string,
  env: string,
  skipRules: boolean | null,
  submissionType: string | null,
  submissionInsurance: string | null,
  payerClaimControlNumber: string | null
): Promise<ValidatedRulesRun> {
  if (engine === 'claim-submission' && !submissionType) {
    console.error(`[rules-engine] "submissionType" is required`);
    throw new Error('"submissionType" is required');
  }
  if (engine === 'claim-submission' && !submissionInsurance) {
    console.error(`[rules-engine] "submissionInsurance" is required`);
    throw new Error('"submissionInsurance" is required');
  }
  console.log(`[rules-engine] ${engine} starting for Claim/${claimId}`);
  const [rules, model] = await Promise.all([loadRules(oystehr, engine, env), loadClaimModel(oystehr, claimId)]);
  const [
    referenceResources,
    chargeMasters,
    patientCoverageContext,
    nioOrganizations,
    customInsuranceOrganizations,
    { claimResponses },
  ] = await Promise.all([
    loadReferenceResources(oystehr, rules),
    loadChargeMasters(oystehr, rules),
    loadPatientCoverageContext(oystehr, rules, model.patient),
    loadNioOrganizations(oystehr, rules),
    loadCustomInsuranceOrganizations(oystehr, rules),
    fetchErasForClaim(oystehr, claimId),
  ]);
  model.referenceResources = referenceResources;
  model.chargeMasters = chargeMasters;
  model.patientCoverageContext = patientCoverageContext;
  model.nioOrganizations = nioOrganizations;
  model.customInsuranceOrganizations = customInsuranceOrganizations;
  model.claimResponses = claimResponses;
  console.log(
    `[rules-engine] loaded ${rules.length} rule(s); patient=${model.patient?.id ?? 'none'}, ` +
      `coverages=${model.coverages.length}, renderingProvider=${model.renderingProvider?.id ?? 'none'}, ` +
      `billingProvider=${model.billingProvider?.id ?? 'none'}, ` +
      `serviceFacility=${model.serviceFacility?.id ?? 'none'}, subscribers=${model.subscribers.length}` +
      (model.referenceResources ? `, referenceResources=${model.referenceResources.size}` : '') +
      (model.chargeMasters ? `, chargeMasters=${model.chargeMasters.length}` : '') +
      (model.patientCoverageContext
        ? `, patientCoverages=${model.patientCoverageContext.typeByCoverageRef.size}`
        : '') +
      (model.nioOrganizations ? `, nioOrganizations=${model.nioOrganizations.size}` : '') +
      (model.customInsuranceOrganizations
        ? `, customInsuranceOrganizations=${model.customInsuranceOrganizations.size}`
        : '') +
      (model.claimResponses ? `, claimResponses=${model.claimResponses.length}` : '')
  );
  return {
    engine,
    claimId,
    rules,
    model,
    skipRules: skipRules ?? false,
    submissionType: submissionType as RulesEngineSubmissionType | null,
    submissionInsurance: submissionInsurance as RulesEngineInsurance | null,
    payerClaimControlNumber,
  };
}

// The reference resources (provider/facility page originals) named by the rule set's "set
// provider/facility from list" actions, prefetched so the synchronous writers can copy them. A
// rule referencing a resource that is missing — deleted, mistyped, or itself a working copy —
// finds no entry and fails at apply time, holding the claim rather than mis-pointing it.
async function loadReferenceResources(
  oystehr: Oystehr,
  rules: BillingRule[]
): Promise<RulesEngineClaimModel['referenceResources']> {
  const refs = new Set(
    rules.filter((rule) => rule.enabled).flatMap((rule) => collectSetResourceRefs(rule).map((r) => r.ref))
  );
  const queries: string[] = [];
  for (const ref of refs) {
    const [type, id] = ref.split('/');
    if ((type === 'Practitioner' || type === 'Organization' || type === 'Location') && id) {
      queries.push(`/${type}?_id=${id}`);
    }
  }
  if (!queries.length) return undefined;
  const resources = await getResourcesFromBatchInlineRequests(oystehr, queries);
  const map: NonNullable<RulesEngineClaimModel['referenceResources']> = new Map();
  for (const resource of resources) {
    const { resourceType } = resource;
    if (resourceType !== 'Practitioner' && resourceType !== 'Organization' && resourceType !== 'Location') continue;
    const typed = resource as Practitioner | Organization | Location;
    if (!typed.id || hasTag(typed, BILLING_WORKING_COPY_TAG.system, BILLING_WORKING_COPY_TAG.code)) continue;
    map.set(`${resourceType}/${typed.id}`, typed);
  }
  return map;
}

// The non-insurance organizations named by the rule set's "set non-insurance organization" actions,
// prefetched so the synchronous writer can stamp the claim with the payer's name. An id that is
// missing — deleted, or not a non-insurance organization — finds no entry and fails at apply time,
// holding the claim rather than stamping a bad payer.
async function loadNioOrganizations(
  oystehr: Oystehr,
  rules: BillingRule[]
): Promise<RulesEngineClaimModel['nioOrganizations']> {
  const ids = new Set(rules.filter((rule) => rule.enabled).flatMap((rule) => collectSetNioIds(rule)));
  if (!ids.size) return undefined;
  const resources = await getResourcesFromBatchInlineRequests(
    oystehr,
    [...ids].map((id) => `/Organization?_id=${id}`)
  );
  const map: NonNullable<RulesEngineClaimModel['nioOrganizations']> = new Map();
  for (const resource of resources) {
    if (resource.resourceType !== 'Organization') continue;
    const org = resource as Organization;
    if (org.id && isNonInsuranceOrganization(org)) map.set(org.id, org);
  }
  return map;
}

// The billing-app custom insurance organizations named as a literal value by the rule set's payer-field
// setField actions, prefetched so the synchronous payerId writer can tell a custom org id apart from an
// RCM payer id and reference it directly (see payerReferenceForId in claim-model.ts). A collected id
// that isn't a custom insurance organization (most commonly an ordinary RCM payer id) simply finds no
// entry, and the writer falls back to the existing RCM payer URL behavior. Inactive (soft-deleted)
// organizations stay in the map so the writer fails the action and holds the claim, rather than
// writing the id as an RCM payer URL.
export async function loadCustomInsuranceOrganizations(
  oystehr: Oystehr,
  rules: BillingRule[]
): Promise<RulesEngineClaimModel['customInsuranceOrganizations']> {
  const ids = new Set(
    rules
      .filter((rule) => rule.enabled)
      .flatMap((rule) => collectSetPayerIds(rule))
      .filter((payerId) => isValidUUID(payerId))
  );
  if (!ids.size) return undefined;
  const resources = await getResourcesFromBatchInlineRequests(
    oystehr,
    [...ids].map((id) => `/Organization?_id=${id}`)
  );
  const map: NonNullable<RulesEngineClaimModel['customInsuranceOrganizations']> = new Map();
  for (const resource of resources) {
    if (resource.resourceType !== 'Organization') continue;
    const org = resource as Organization;
    if (org.id && isCustomInsuranceOrganization(org)) map.set(org.id, org);
  }
  return map;
}

// The candidate charge masters for the applyChargeMasterPrices action: every active billing
// ChargeItemDefinition designated as the insurance, self-pay, or non-insurance default, via the same
// shared search definition the charge master screen's list is built on. All kinds are fetched because
// the action picks between them at apply time — earlier rules in the same run can change the claim's
// coverage (and therefore its billing type). Skipped entirely when no enabled rule applies charge
// master prices.
async function loadChargeMasters(
  oystehr: Oystehr,
  rules: BillingRule[]
): Promise<RulesEngineClaimModel['chargeMasters']> {
  if (!rules.some((rule) => rule.enabled && ruleUsesChargeMasterPrices(rule))) return undefined;
  const result = await oystehr.fhir.search<ChargeItemDefinition>({
    resourceType: 'ChargeItemDefinition',
    params: activeDefaultChargeMasterSearchParams(['insurance', 'self-pay', 'non-insurance']),
  });
  return result.unbundle();
}

// The reference patient's coverages resolved to their insurance-type slots (primary / secondary /
// workers comp), for the "Coverage (from patient)" field: the reader maps the claim's current
// primary coverage back to its slot, and the writer copies the chosen slot's coverage onto the
// claim. Fetched only when an enabled rule references the field. The reference patient is the
// source the claim's working-copy Patient was copied from; when there is none (no working-copy
// patient, or a copy made before the source extension existed) the context stays absent — a
// setField then fails the rule and holds the claim, and a condition reads as empty.
async function loadPatientCoverageContext(
  oystehr: Oystehr,
  rules: BillingRule[],
  patient: Patient | undefined
): Promise<RulesEngineClaimModel['patientCoverageContext']> {
  if (!rules.some((rule) => rule.enabled && ruleReferencesPatientCoverage(rule))) return undefined;
  const sourcePatientId = copySourceId(patient);
  if (!sourcePatientId) return undefined;

  const records = await fetchPatientCoverages(oystehr, sourcePatientId);

  const context: NonNullable<RulesEngineClaimModel['patientCoverageContext']> = {
    byType: {},
    typeByCoverageRef: new Map(),
  };
  for (const { coverage, insuranceType, subscriber } of records) {
    // The engine must never attach a cancelled coverage (mirrors findCoverageOfType). The first
    // active occupant of a slot wins, so a coverage that lost its slot to another reads as absent
    // rather than as that slot.
    if (!coverage.id || coverage.status === 'cancelled') continue;
    if (!insuranceType || context.byType[insuranceType]) continue;
    context.byType[insuranceType] = { coverage, subscriber };
    context.typeByCoverageRef.set(`Coverage/${coverage.id}`, insuranceType);
  }
  return context;
}

// Resource url (as persistModel keys them) → change field → the last rule that changed it.
export type RuleAttributionMap = Map<string, Map<string, ClaimHistoryRuleRef>>;

function toRuleRef(engine: RulesEngineType, rule: BillingRule): ClaimHistoryRuleRef {
  return { id: rule.id, name: rule.name, engine };
}

// Record which fields the just-executed rule changed, diffing the model against the pre-rule
// snapshot. Later rules overwrite earlier entries, so each field names its last writer.
function recordRuleAttribution(
  attribution: RuleAttributionMap,
  before: Map<string, ModelResource>,
  model: RulesEngineClaimModel,
  rule: ClaimHistoryRuleRef
): void {
  for (const resource of modelResources(model)) {
    const url = `${resource.resourceType}/${resource.id}`;
    const prior = before.get(url);
    if (prior && JSON.stringify(prior) === JSON.stringify(resource)) continue;
    for (const change of diffResources(prior, resource)) {
      const fields = attribution.get(url) ?? new Map<string, ClaimHistoryRuleRef>();
      fields.set(change.field, rule);
      attribution.set(url, fields);
    }
  }
}

export class RuleFailureError extends Error {
  constructor(
    message: string,
    readonly rule: ClaimHistoryRuleRef
  ) {
    super(message);
    this.name = 'RuleFailureError';
  }
}

export async function performEffect(
  oystehr: Oystehr,
  {
    engine,
    claimId,
    rules,
    model,
    skipRules,
    submissionType,
    submissionInsurance,
    payerClaimControlNumber,
  }: ValidatedRulesRun,
  agent: ProvenanceAgent[]
): Promise<{ taskStatus: Task['status']; statusReason: string }> {
  const unchanged = snapshotModel(model);
  const attribution: RuleAttributionMap = new Map();
  let preRule = unchanged;

  let heldBy: BillingRule | undefined;
  let shouldSubmit = engine === 'claim-submission';
  let failure: { rule: BillingRule; error: string } | undefined;
  if (!skipRules) {
    for (const rule of rules) {
      const { held, appliedActions, submit, error } = executeRule(rule, model);
      console.log(
        `[rules-engine] rule "${rule.name}" (enabled=${rule.enabled}) applied ${appliedActions.length} action(s)` +
          `${held ? ' — applied Hold, stopping' : ''}${error ? ` — failed: ${error}` : ''}`
      );
      if (error) {
        // A rule whose action can't be applied must not fail quietly — the claim would proceed with
        // the wrong data. Hold it and stop the run.
        failure = { rule, error };
        applyAction({ type: RULE_ACTION_TYPE.applyTag, tag: HOLD_TAG_NAME }, model);
      }
      // A failed action can partially mutate the model with zero applied actions, so attribute on error too.
      if (error || appliedActions.length > 0) {
        recordRuleAttribution(attribution, preRule, model, toRuleRef(engine, rule));
      }
      if (error) break;
      if (submit) {
        shouldSubmit = true;
      }
      if (held) {
        heldBy = rule;
        break;
      }
      if (appliedActions.length > 0) preRule = snapshotModel(model);
    }
  }

  // A change to a resource the engine may not write (a shared resource, not a per-claim working
  // copy) can never be stored — persistModel skips it defensively. Completing the run anyway would
  // submit/advance the claim as if the change had applied, so hold it and fail instead.
  const unwritable = failure || heldBy ? [] : findUnwritableChanges(model, unchanged);
  if (unwritable.length > 0) {
    applyAction({ type: RULE_ACTION_TYPE.applyTag, tag: HOLD_TAG_NAME }, model);
    // This Hold is the engine's own, so no rule should be blamed for the combined tags change.
    attribution.get(`Claim/${model.claim.id}`)?.delete('tags');
  }

  // Accident details are checked once all rules have run, so rules may set the type, date and state
  // in any order. The check covers the claim as it stands, not just what the rules changed: a claim
  // that arrived incomplete (e.g. created from an encounter without an accident state) is held too.
  // Same invariants (claimAccidentProblems) the claim editor enforces on its own saves.
  const accidentProblems =
    failure || heldBy || unwritable.length > 0 ? [] : claimAccidentProblems(readAccidentInfo(model));
  if (accidentProblems.length > 0) {
    applyAction({ type: RULE_ACTION_TYPE.applyTag, tag: HOLD_TAG_NAME }, model);
    attribution.get(`Claim/${model.claim.id}`)?.delete('tags');
  }

  // Persist whatever the rules changed — including the Hold tag — so the claim reflects the run.
  const written = await persistModel(oystehr, model, unchanged, agent, attribution);
  console.log(`[rules-engine] persisted ${written} changed resource(s) for Claim/${claimId}`);

  if (unwritable.length > 0) {
    console.log(`[rules-engine] Claim/${claimId} held: rules changed unwritable shared resource(s)`);
    return {
      taskStatus: 'failed',
      statusReason:
        `Rules changed ${unwritable.join(', ')}, which the engine cannot write (shared resources, ` +
        `not per-claim working copies). The claim was held for review.`,
    };
  }

  if (accidentProblems.length > 0) {
    console.log(`[rules-engine] Claim/${claimId} held: incomplete accident details`);
    return {
      taskStatus: 'failed',
      statusReason: `The claim's accident details are incomplete: ${accidentProblems.join(
        '; '
      )}. The claim was held for review.`,
    };
  }

  if (failure) {
    console.log(`[rules-engine] Claim/${claimId} held after rule "${failure.rule.name}" failed`);
    throw new RuleFailureError(
      `Rule "${failure.rule.name}" failed: ${failure.error}. The claim was held for review.`,
      toRuleRef(engine, failure.rule)
    );
  }

  if (heldBy) {
    console.log(`[rules-engine] Claim/${claimId} held by rule "${heldBy.name}"`);
    return {
      taskStatus: 'failed',
      statusReason: `Held by rule "${heldBy.name}": ${RULES_ENGINES[engine].label} did not complete and the claim requires review.`,
    };
  }

  const finalized = await finalizeEngineRun(engine, {
    oystehr,
    model,
    agent,
    shouldSubmit,
    submissionType,
    submissionInsurance,
    payerClaimControlNumber,
  });
  console.log(`[rules-engine] ${engine} completed for Claim/${claimId}: ${finalized.statusReason}`);
  return { taskStatus: 'completed', statusReason: finalized.statusReason };
}

// Backstop for the catch path: whatever went wrong (load, persist, finalize), the claim must end
// up carrying the Hold tag so the failure is visible on the claim itself, not just the Task. Never
// throws — the original error is the one that matters.
export async function ensureClaimHeld(oystehr: Oystehr, claim: Claim, agent: ProvenanceAgent[]): Promise<void> {
  try {
    if (resourceHasTag(claim, { system: CLAIM_TAG_SYSTEM, code: HOLD_TAG_NAME })) return;
    const updatedTags = [...(claim.meta?.tag ?? []), { system: CLAIM_TAG_SYSTEM, code: HOLD_TAG_NAME }];
    await commitClaimMetaTagsWithProvenance(oystehr, claim, updatedTags, 'tagChange', agent);
    console.log(`[rules-engine] applied Hold tag to Claim/${claim.id} after failure`);
  } catch (holdError) {
    console.error(`[rules-engine] could not apply Hold tag to Claim/${claim.id} after failure:`, holdError);
  }
}

function extractClaimId(task: Task): string {
  const ref = task.focus?.reference;
  if (!ref || !ref.startsWith('Claim/')) {
    throw new Error(`Task ${task.id} focus is not a Claim reference: ${ref ?? 'none'}`);
  }
  return ref.replace('Claim/', '');
}

// The engine a kickoff Task belongs to, from its code (each engine's Subscription matches one code).
export function extractEngine(task: Task): RulesEngineType {
  const code = task.code?.coding?.find((c) => c.system === RULES_ENGINE_TASK_SYSTEM)?.code;
  const engine = rulesEngineForTaskCode(code);
  if (!engine) {
    throw new Error(`Task ${task.id} does not carry a known rules-engine code: ${code ?? 'none'}`);
  }
  return engine;
}

// The engine a kickoff Task belongs to, from its code (each engine's Subscription matches one code).
export function extractInput<T>(task: Task, system: string, code: string, attr: keyof TaskInput): T | null {
  const param = task.input?.find((i) => i.type.coding?.[0].system === system && i.type.coding?.[0].code === code);
  if (!param) {
    return null;
  }
  return param[attr] as T;
}

async function loadRules(oystehr: Oystehr, engine: RulesEngineType, env: string): Promise<BillingRule[]> {
  const list = await findRulesEngineList(oystehr, engine);
  return list ? listToRulesReportingMalformed(list, env) : [];
}

// The rules' view of the claim: the shared claim graph narrowed to the resources rules can read/write.
async function loadClaimModel(oystehr: Oystehr, claimId: string): Promise<RulesEngineClaimModel> {
  const graph = await fetchClaimGraph(oystehr, claimId);
  return {
    claim: graph.claim,
    patient: graph.patient,
    coverages: graph.coverages,
    renderingProvider: graph.renderingProvider,
    billingProvider: graph.billingProvider,
    serviceFacility: graph.serviceFacility,
    subscribers: graph.subscribers,
    careTeamRoleProviders: await loadCareTeamRoleProviders(oystehr, graph.claim, graph.renderingProvider?.id),
  };
}

export async function loadCareTeamRoleProviders(
  oystehr: Oystehr,
  claim: Claim,
  renderingProviderId: string | undefined
): Promise<RulesEngineClaimModel['careTeamRoleProviders']> {
  const idsByRole = new Map<ClaimCareTeamRole, string>();
  for (const role of Object.keys(CLAIM_CARE_TEAM_ROLE_CODE) as ClaimCareTeamRole[]) {
    const reference = getClaimCareTeamRoleMember(claim, role)?.provider?.reference;
    const id = reference?.startsWith('Practitioner/') ? reference.slice('Practitioner/'.length) : undefined;
    if (id && id !== renderingProviderId) idsByRole.set(role, id);
  }
  if (!idsByRole.size) return undefined;
  const ids = [...new Set(idsByRole.values())];
  const resources = await getResourcesFromBatchInlineRequests(oystehr, [`/Practitioner?_id=${ids.join(',')}`]);
  const copies = new Map(
    resources
      .filter(
        (resource): resource is Practitioner =>
          resource.resourceType === 'Practitioner' &&
          !!resource.id &&
          hasTag(resource as Practitioner, BILLING_WORKING_COPY_TAG.system, BILLING_WORKING_COPY_TAG.code)
      )
      .map((copy) => [copy.id!, copy])
  );
  const providers: NonNullable<RulesEngineClaimModel['careTeamRoleProviders']> = {};
  for (const [role, id] of idsByRole) {
    const copy = copies.get(id);
    if (copy) providers[role] = copy;
  }
  return Object.keys(providers).length ? providers : undefined;
}

type ModelResource = Claim | Patient | Coverage | Practitioner | Organization | Location | RelatedPerson;

function modelResources(model: RulesEngineClaimModel): ModelResource[] {
  return [
    model.claim,
    model.patient,
    ...model.coverages,
    model.renderingProvider,
    model.billingProvider,
    model.serviceFacility,
    ...model.subscribers,
    ...Object.values(model.careTeamRoleProviders ?? {}),
  ].filter((r): r is ModelResource => !!r?.id);
}

// Deep-cloned state of each model resource as loaded: the dirty check compares against it, and it is
// the `before` of each change's history record.
export function snapshotModel(model: RulesEngineClaimModel): Map<string, ModelResource> {
  return new Map(modelResources(model).map((r) => [`${r.resourceType}/${r.id}`, structuredClone(r)]));
}

// Dirty model resources the engine is not allowed to write back: anything that is neither the claim
// itself, nor a per-claim working copy, nor a copy minted by this run's writers. persistModel skips
// such writes defensively; performEffect must fail the run when any exist, or the claim would
// proceed — and possibly submit — with a silently dropped change.
export function findUnwritableChanges(model: RulesEngineClaimModel, snapshot: Map<string, ModelResource>): string[] {
  return modelResources(model)
    .filter((resource) => {
      if (resource.resourceType === 'Claim') return false;
      if (resource.id && model.createdCopyIds?.has(resource.id)) return false;
      if (hasTag(resource, BILLING_WORKING_COPY_TAG.system, BILLING_WORKING_COPY_TAG.code)) return false;
      const before = snapshot.get(`${resource.resourceType}/${resource.id}`);
      return !before || JSON.stringify(before) !== JSON.stringify(resource);
    })
    .map((resource) => `${resource.resourceType}/${resource.id}`);
}

// Write back the resources a rule actually changed — each with its claim-history Provenance — in a
// single atomic transaction. Working copies minted by this run's writers (a provider/facility swap)
// are POSTed under fullUrl urn:uuid:<placeholder id> alongside the claim's own PUT: the server
// rewrites the claim's temporary urn references — and the Provenances' Reference-typed entries — to
// the created ids, so the copies, their create-Provenances, and the claim update commit or fail
// together (a partial failure can never leave orphaned copies behind). Updates are guarded by
// ifMatch so a concurrent edit fails the run (Task marked failed) instead of being clobbered.
// Returns the number of resources written.
export async function persistModel(
  oystehr: Oystehr,
  model: RulesEngineClaimModel,
  snapshot: Map<string, ModelResource>,
  agent: ProvenanceAgent[],
  attribution?: RuleAttributionMap
): Promise<number> {
  const claimReference = `Claim/${model.claim.id}`;
  const requests: BatchInputRequest<FhirResource>[] = [];
  let written = 0;
  for (const resource of modelResources(model)) {
    const url = `${resource.resourceType}/${resource.id}`;
    const before = snapshot.get(url);
    if (before && JSON.stringify(before) === JSON.stringify(resource)) continue;
    const ruleAttribution = attribution?.get(url);
    if (resource.id && model.createdCopyIds?.has(resource.id)) {
      // A copy minted by this run's writers: POST it under its urn fullUrl so the claim's temporary
      // urn references and the create-Provenance's target resolve to the created id inside the
      // transaction. The model keeps the placeholder id afterwards — nothing downstream needs the
      // created id (finalizeEngineRun only uses the claim id).
      const urn = `urn:uuid:${resource.id}`;
      const body = structuredClone(resource) as FhirResource;
      delete body.id;
      requests.push({ method: 'POST', url: `/${resource.resourceType}`, resource: body, fullUrl: urn });
      const provenance = claimProvenanceRequest({
        targetReference: urn,
        claimReference,
        after: resource,
        agent,
        activity: 'create',
        recorded: recordedNow(),
        ruleAttribution,
      });
      if (provenance) requests.push(provenance as BatchInputRequest<FhirResource>);
      written += 1;
      continue;
    }
    // Safety guard: the engine only ever edits the claim itself and its per-claim working copies.
    // Should a claim ever reference a shared (non-working-copy) resource, skip the write rather
    // than mutate a record other claims may share.
    if (
      resource.resourceType !== 'Claim' &&
      !hasTag(resource, BILLING_WORKING_COPY_TAG.system, BILLING_WORKING_COPY_TAG.code)
    ) {
      console.warn(`[rules-engine] skipping write to shared (non-working-copy) resource ${url}`);
      continue;
    }
    requests.push(
      ...claimResourceChangeRequests({
        resource,
        before,
        agent,
        claimReference,
        ruleAttribution,
        ifMatch: makeOptimisticLockIfMatchHeader(resource),
      })
    );
    written += 1;
  }
  if (requests.length) {
    try {
      await oystehr.fhir.transaction({ requests });
    } catch (error) {
      if (isPersistConflict(error)) throw new ClaimChangedDuringRunError(model.claim.id, error);
      throw error;
    }
  }
  return written;
}

// The claim (or a working copy) changed between the engine loading it and writing its changes back,
// so the If-Match-guarded transaction was rejected. The transaction is atomic and runs before any
// submission, so nothing was written and the whole run can safely start over from a fresh load.
export class ClaimChangedDuringRunError extends Error {
  constructor(claimId: string | undefined, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : JSON.stringify(cause);
    super(`Claim/${claimId} changed while the rules engine was running: ${detail}`, { cause });
    this.name = 'ClaimChangedDuringRunError';
  }
}

// Oystehr reports a failed If-Match inside a transaction as "Pre condition Failed! - PUT <Type>/<id>".
// The SDK takes `code` from the response body when it has one, which need not be 412, so the message
// is checked as well — for the precondition phrase only, never a bare "412", which also appears in
// resource ids (e.g. "PUT Claim/ab412123-…") on unrelated failures.
function isPersistConflict(error: unknown): boolean {
  const err = error as { code?: unknown; statusCode?: unknown; message?: unknown } | null | undefined;
  if (err?.code === 412 || err?.statusCode === 412) return true;
  return typeof err?.message === 'string' && /pre\s*-?\s*condition\s+failed/i.test(err.message);
}
