import { describe, expect, it } from 'vitest';
import { ADMINISTRATOR_RULES } from '../../src/shared/accessPolicies';

// Administrators manage the in-house medication catalog. Its add / edit pages look drugs up in Medispan
// straight from the browser with the signed-in user's token, so an Administrator without a clinical role
// needs the read-only drug-database lookups — and nothing else from eRx.

type Rule = { resource: string | string[]; action: string | string[] };

const grantsResource = (policy: { rule: Rule[] }, resource: string): boolean =>
  policy.rule.some((rule) => [rule.resource].flat().includes(resource));

const grantsAction = (policy: { rule: Rule[] }, resource: string, action: string): boolean =>
  policy.rule.some(
    (rule) => [rule.resource].flat().includes(resource) && [rule.action].flat().some((a) => a === action || a === '*')
  );

describe('ADMINISTRATOR_RULES', () => {
  it('grants the read-only Medispan medication lookups', () => {
    expect(grantsAction(ADMINISTRATOR_RULES, 'eRx:Medication', 'eRx:SearchMedication')).toBe(true);
    expect(grantsAction(ADMINISTRATOR_RULES, 'eRx:Medication', 'eRx:GetMedication')).toBe(true);
  });

  it('does not grant blanket eRx access', () => {
    expect(grantsResource(ADMINISTRATOR_RULES, 'eRx:*')).toBe(false);
  });

  it('does not grant prescribing, patient, practitioner, interaction or pharmacy eRx access', () => {
    expect(grantsResource(ADMINISTRATOR_RULES, 'eRx:Prescription')).toBe(false);
    expect(grantsResource(ADMINISTRATOR_RULES, 'eRx:Patient')).toBe(false);
    expect(grantsResource(ADMINISTRATOR_RULES, 'eRx:Practitioner')).toBe(false);
    expect(grantsResource(ADMINISTRATOR_RULES, 'eRx:Interaction')).toBe(false);
    expect(grantsResource(ADMINISTRATOR_RULES, 'eRx:Pharmacy')).toBe(false);
  });
});
