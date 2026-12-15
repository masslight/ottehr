import { describe, expect, it } from 'vitest';
import { UnresolvedSite, ZambdaPermissions } from '../../scripts/zambda-permissions/analyzer';
import {
  allows,
  generatedRoleOf,
  permissionsAllowedBy,
  problemsIn,
  roleKeyOf,
  RoleSpec,
  ZambdaSpec,
} from '../../scripts/zambda-permissions/cli';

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

  const role = (...resourceTypes: string[]): RoleSpec => ({
    accessPolicy: [{ resource: resourceTypes.map((type) => `FHIR:${type}`), action: ['FHIR:Read'], effect: 'Allow' }],
  });
  const roles: Record<string, RoleSpec> = { READS_PATIENT: role('Patient') };

  it('passes a zambda whose role allows what its code needs and no more', () => {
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

    const problems = problemsIn([zambda('WITH-ROLE', 'READS_PATIENT')], results, denied);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('does not allow');
  });

  it('fails a zambda whose role is not in the role spec', () => {
    const results = new Map([['WITH-ROLE', reads('Patient')]]);

    const problems = problemsIn([zambda('WITH-ROLE', 'NO_SUCH_ROLE')], results, {});

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('NO_SUCH_ROLE, which is not in');
  });

  describe('every zambda that needs permissions runs under a role', () => {
    it('fails a zambda whose code needs permissions and has no role, and says what writes one', () => {
      const results = new Map([
        ['NO-ROLE', reads('Patient', 'Encounter')],
        ['WITH-ROLE', reads('Patient')],
      ]);

      const problems = problemsIn([zambda('NO-ROLE'), zambda('WITH-ROLE', 'READS_PATIENT')], results, roles);

      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('have no execution role');
      expect(problems[0]).toContain('NO-ROLE  (2 permissions)');
      expect(problems[0]).not.toContain('WITH-ROLE');
      expect(problems[0]).toContain('npm run zambda-permissions -- --write-roles');
    });

    it('asks no role of a zambda whose code needs no permission', () => {
      expect(problemsIn([zambda('NEEDS-NOTHING')], new Map([['NEEDS-NOTHING', reads()]]), {})).toEqual([]);
    });

    it('fails a zambda without a role that asks for a token of its own, which deployed there is none of', () => {
      const asks: ZambdaPermissions = {
        ...reads(),
        ownToken: ['index', 'checkOrCreateM2MClientToken', 'getAuth0Token'],
      };

      const problems = problemsIn([zambda('ASKS-FOR-A-TOKEN')], new Map([['ASKS-FOR-A-TOKEN', asks]]), {});

      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('ask for a token of their own and whose code needs no permission');
      expect(problems[0]).toContain('ASKS-FOR-A-TOKEN  (index > checkOrCreateM2MClientToken > getAuth0Token)');
    });

    it('lets a zambda under a role ask for its token', () => {
      const asks: ZambdaPermissions = { ...reads('Patient'), ownToken: ['index', 'getAuth0Token'] };

      expect(problemsIn([zambda('WITH-ROLE', 'READS_PATIENT')], new Map([['WITH-ROLE', asks]]), roles)).toEqual([]);
    });

    it('fails a role on a zambda whose code needs no permission', () => {
      const results = new Map([['NEEDS-NOTHING', reads()]]);

      const problems = problemsIn([zambda('NEEDS-NOTHING', 'EMPTY')], results, { EMPTY: { accessPolicy: [] } });

      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('whose code needs no permission');
      expect(problems[0]).toContain('NEEDS-NOTHING  (EMPTY)');
    });

    it('fails a zambda that runs under a role of another config set', () => {
      const results = new Map([['BILLING', reads('Patient')]]);
      const billing: ZambdaSpec = { ...zambda('BILLING', 'READS_PATIENT'), rolesFile: 'config/billing/roles.json' };

      const problems = problemsIn(
        [billing],
        results,
        {},
        { READS_PATIENT: { ...role('Patient'), definedIn: 'config/core/roles.json' } }
      );

      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(
        'BILLING runs under the role READS_PATIENT, which is defined in config/core/roles.json'
      );
      expect(problems[0]).toContain('config/billing/roles.json');
    });
  });

  describe('the role --write-roles gives a zambda', () => {
    const spec: ZambdaSpec = { ...zambda('GET-PATIENT-2'), name: 'get-patient-2' };

    it('is named after the zambda and allows exactly what its code needs', () => {
      expect(roleKeyOf('GET-PATIENT-2')).toBe('ZAMBDA_GET_PATIENT_2');

      const generated = generatedRoleOf(spec, reads('Patient', 'Encounter'));

      expect(generated?.name).toBe('Zambda Get Patient 2');
      expect(generated?.description).toContain('get-patient-2 zambda');
      expect(permissionsAllowedBy(generated!.accessPolicy)).toEqual(
        new Set(['FHIR:Read FHIR:Patient', 'FHIR:Read FHIR:Encounter'])
      );
    });

    it('passes the check it is written for', () => {
      const result = reads('Patient', 'Encounter');
      const generated = generatedRoleOf(spec, result)!;

      const problems = problemsIn([{ ...spec, executionRole: roleKeyOf(spec.key) }], new Map([[spec.key, result]]), {
        [roleKeyOf(spec.key)]: generated,
      });

      expect(problems).toEqual([]);
    });

    it('is no role at all for a zambda whose code needs no permission', () => {
      expect(generatedRoleOf(spec, reads())).toBeUndefined();
    });
  });

  describe('a role that allows more than the code needs', () => {
    it('names each permission no zambda under the role needs', () => {
      const results = new Map([['WITH-ROLE', reads('Patient')]]);

      const problems = problemsIn([zambda('WITH-ROLE', 'READS_MORE')], results, {
        READS_MORE: role('Patient', 'Encounter'),
      });

      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('The role READS_MORE allows permissions that WITH-ROLE does not need');
      expect(problems[0]).toContain('FHIR:Read FHIR:Encounter');
      expect(problems[0]).not.toContain('FHIR:Read FHIR:Patient');
    });

    it('counts every type as more than the types the code names', () => {
      const results = new Map([['WITH-ROLE', reads('Patient')]]);

      const problems = problemsIn([zambda('WITH-ROLE', 'READS_ANY')], results, { READS_ANY: role('*') });

      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('FHIR:Read FHIR:*');
    });

    it('holds a role several zambdas run under to what they need between them', () => {
      const results = new Map([
        ['ONE', reads('Patient')],
        ['OTHER', reads('Encounter')],
      ]);
      const shared = [zambda('ONE', 'SHARED'), zambda('OTHER', 'SHARED')];

      expect(problemsIn(shared, results, { SHARED: role('Patient', 'Encounter') })).toEqual([]);

      const problems = problemsIn(shared, results, { SHARED: role('Patient', 'Encounter', 'Coverage') });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('The role SHARED allows permissions that ONE, OTHER does not need');
      expect(problems[0]).toContain('FHIR:Read FHIR:Coverage');
    });

    it('fails a role no zambda runs under', () => {
      const results = new Map([['WITH-ROLE', reads('Patient')]]);

      const problems = problemsIn([zambda('WITH-ROLE', 'READS_PATIENT')], results, {
        ...roles,
        UNUSED: role('Patient', 'Encounter'),
      });

      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('that no zambda runs under');
      expect(problems[0]).toContain('UNUSED');
      expect(problems[0]).not.toContain('READS_PATIENT');
    });
  });

  describe('a request the analyzer could not resolve', () => {
    it('fails a zambda without a role as it fails one with a role', () => {
      const site = unresolved('type', 'src/handler.ts:9');
      const results = new Map([
        ['NO-ROLE', { ...reads(), unresolved: [site] }],
        ['WITH-ROLE', { ...reads('Patient'), unresolved: [site] }],
        ['UNTOUCHED', reads()],
      ]);

      const problems = problemsIn(
        [zambda('NO-ROLE'), zambda('WITH-ROLE', 'READS_PATIENT'), zambda('UNTOUCHED')],
        results,
        roles
      );

      // One site, however many zambdas reach it.
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('src/handler.ts:9');
      expect(problems[0]).toContain('reached by NO-ROLE, WITH-ROLE');
      expect(problems[0]).not.toContain('UNTOUCHED');
    });

    it('says how to write a request whose type is only known at runtime', () => {
      const result = { ...reads(), unresolved: [unresolved('type', 'src/handler.ts:9')] };

      const [problem] = problemsIn([zambda('NO-ROLE')], new Map([['NO-ROLE', result]]), {});

      expect(problem).toContain('zambda-permissions: any-type --');
      expect(problem).not.toContain('through the SDK');
    });

    it('says to use the SDK for a raw fetch that sends a token', () => {
      const result = { ...reads(), unresolved: [unresolved('raw-request', 'src/shared/helper.ts:20')] };

      const [problem] = problemsIn([zambda('NO-ROLE')], new Map([['NO-ROLE', result]]), {});

      expect(problem).toContain('src/shared/helper.ts:20');
      expect(problem).toContain('through the SDK');
      expect(problem).toContain('zambda-permissions: covered --');
      expect(problem).not.toContain('zambda-permissions: any-type --');
    });
  });
});
