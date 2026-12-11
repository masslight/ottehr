import { describe, expect, it } from 'vitest';
import { UnresolvedSite, ZambdaPermissions } from '../../scripts/zambda-permissions/analyzer';
import { allows, problemsIn, RoleSpec, ZambdaSpec } from '../../scripts/zambda-permissions/cli';

describe('allows', () => {
  const allowed = new Set(['FHIR:Search FHIR:*', 'FHIR:Read FHIR:Patient', 'Zambda:InvokeFunction Zambda:Function:*']);

  it('reads a resource ending in * as every resource it starts', () => {
    expect(allows(allowed, 'FHIR:Search FHIR:Encounter')).toBe(true);
    expect(allows(allowed, 'FHIR:Search FHIR:*')).toBe(true);
    expect(allows(allowed, 'Zambda:InvokeFunction Zambda:Function:send-fax')).toBe(true);
  });

  it('allows an action only where it is given', () => {
    expect(allows(allowed, 'FHIR:Read FHIR:Patient')).toBe(true);
    expect(allows(allowed, 'FHIR:Read FHIR:Encounter')).toBe(false);
    expect(allows(allowed, 'FHIR:Update FHIR:Patient')).toBe(false);
  });
});

describe('problemsIn, what --check fails on', () => {
  const zambda = (key: string, executionRole?: string): ZambdaSpec => ({ key, entryFile: `${key}.ts`, executionRole });

  const reads = (...resourceTypes: string[]): ZambdaPermissions => ({
    findings: resourceTypes.map((resourceType) => ({
      action: 'FHIR:Read',
      resourceType,
      site: 'src/handler.ts:1',
      how: 'fhir.get',
      reachedThrough: ['index'],
    })),
    services: [],
    unresolved: [],
    acknowledged: [],
    untraced: [],
    fetches: [],
    suspicious: [],
    dynamicSearchParams: [],
    declarationsReached: 1,
  });

  const unresolved = (kind: UnresolvedSite['kind'], site: string): UnresolvedSite => ({
    site,
    kind,
    reason: `${kind} at ${site}`,
    reachedThrough: ['index'],
  });

  const roles: Record<string, RoleSpec> = {
    READS_PATIENT: { accessPolicy: [{ resource: ['FHIR:Patient'], action: ['FHIR:Read'], effect: 'Allow' }] },
  };

  it('passes a zambda whose role allows everything its code needs', () => {
    const results = new Map([['WITH-ROLE', reads('Patient')]]);

    expect(problemsIn([zambda('WITH-ROLE', 'READS_PATIENT')], results, roles)).toEqual([]);
  });

  it('names each permission the role is missing, and how to see the policy the code needs', () => {
    const results = new Map([['WITH-ROLE', reads('Patient', 'Encounter')]]);

    const problems = problemsIn([zambda('WITH-ROLE', 'READS_PATIENT')], results, roles);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('WITH-ROLE needs permissions its role READS_PATIENT does not allow');
    expect(problems[0]).toContain('FHIR:Read FHIR:Encounter');
    expect(problems[0]).not.toContain('FHIR:Read FHIR:Patient');
    expect(problems[0]).toContain('npm run zambda-permissions -- WITH-ROLE --role');
  });

  it('does not read a Deny rule as allowing what it names', () => {
    const denied: Record<string, RoleSpec> = {
      READS_PATIENT: { accessPolicy: [{ resource: ['FHIR:Patient'], action: ['FHIR:Read'], effect: 'Deny' }] },
    };
    const results = new Map([['WITH-ROLE', reads('Patient')]]);

    expect(problemsIn([zambda('WITH-ROLE', 'READS_PATIENT')], results, denied)).toHaveLength(1);
  });

  it('fails a zambda whose role is not in the role spec', () => {
    const results = new Map([['WITH-ROLE', reads('Patient')]]);

    const problems = problemsIn([zambda('WITH-ROLE', 'NO_SUCH_ROLE')], results, roles);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('NO_SUCH_ROLE, which is not in');
  });

  it('fails a zambda with a role on a request the analyzer could not resolve', () => {
    const result = { ...reads('Patient'), unresolved: [unresolved('type', 'src/handler.ts:9')] };

    const problems = problemsIn([zambda('WITH-ROLE', 'READS_PATIENT')], new Map([['WITH-ROLE', result]]), roles);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('what the role has to allow is not known');
    expect(problems[0]).toContain('src/handler.ts:9');
  });

  it('leaves a zambda without a role alone when all it has is an unresolved FHIR request', () => {
    const result = { ...reads('Patient', 'Encounter'), unresolved: [unresolved('type', 'src/handler.ts:9')] };

    expect(problemsIn([zambda('NO-ROLE')], new Map([['NO-ROLE', result]]), roles)).toEqual([]);
  });

  it('fails any zambda, with a role or without, on a raw fetch that sends a token', () => {
    const raw = unresolved('raw-request', 'src/shared/helper.ts:20');
    const results = new Map([
      ['NO-ROLE', { ...reads(), unresolved: [raw] }],
      ['WITH-ROLE', { ...reads('Patient'), unresolved: [raw] }],
      ['UNTOUCHED', reads()],
    ]);

    const problems = problemsIn(
      [zambda('NO-ROLE'), zambda('WITH-ROLE', 'READS_PATIENT'), zambda('UNTOUCHED')],
      results,
      roles
    );

    // One site, however many zambdas reach it.
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('src/shared/helper.ts:20');
    expect(problems[0]).toContain('reached by NO-ROLE, WITH-ROLE');
    expect(problems[0]).not.toContain('UNTOUCHED');
    expect(problems[0]).toContain('zambda-permissions: covered --');
  });
});
