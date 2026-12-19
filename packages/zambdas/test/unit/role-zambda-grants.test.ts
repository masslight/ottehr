import { describe, expect, it } from 'vitest';
import { allNonPatientRoles, withDeployedZambdaGrants } from '../../src/shared/rolesUtils';

// Which zambdas a role may invoke is generated at deploy time from each zambda's "access" in the zambdas
// spec. The role scripts (invite-user, update-user-roles) write these policies over the deployed roles,
// so a zambda grant here would put back what the spec took away.

const fhirRule = { action: ['FHIR:Read'], effect: 'Allow' as const, resource: ['FHIR:Patient'] };
const invoke = (...names: string[]): { action: string[]; effect: 'Allow'; resource: string[] } => ({
  action: ['Zambda:InvokeFunction'],
  effect: 'Allow',
  resource: names.map((name) => `Zambda:Function:${name}`),
});

describe('the role policies the scripts apply', () => {
  it.each(allNonPatientRoles.map((role) => [role.name, role.accessPolicy] as const))(
    '%s grants no zambdas of its own',
    (_name, accessPolicy) => {
      const zambdaResources = accessPolicy.rule
        .flatMap((rule) => [rule.resource].flat())
        .filter((resource) => resource.startsWith('Zambda:'));
      expect(zambdaResources).toEqual([]);
    }
  );
});

describe('withDeployedZambdaGrants', () => {
  it('keeps the zambdas the deployed role may invoke', () => {
    const deployed = { rule: [{ ...fhirRule, resource: ['FHIR:Stale'] }, invoke('get-appointments', 'get-patients')] };
    expect(withDeployedZambdaGrants({ rule: [fhirRule] }, deployed)).toEqual({
      rule: [fhirRule, invoke('get-appointments', 'get-patients')],
    });
  });

  it('never adds a zambda grant the deployed role does not have', () => {
    expect(withDeployedZambdaGrants({ rule: [fhirRule, invoke('*')] }, { rule: [fhirRule] })).toEqual({
      rule: [fhirRule],
    });
    expect(withDeployedZambdaGrants({ rule: [fhirRule] }, undefined)).toEqual({ rule: [fhirRule] });
  });
});
