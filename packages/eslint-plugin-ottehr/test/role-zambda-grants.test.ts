import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
// The generation-time check this rule mirrors; relative because `spec` builds no entry module.
import { ROLE_ZAMBDA_ACCESS_LEVELS, roleZambdaAccessProblems } from '../../spec/src/zambda-access';
import rule from '../rules/role-zambda-grants';

// ESLint 8 ships no types, and its RuleTester is the one that runs the repo's lint.
const require = createRequire(import.meta.url);
const { Linter, RuleTester } = require('eslint');

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const ruleTester = new RuleTester({ parser: require.resolve('../json-parser') });

type Role = { zambdaAccess?: unknown; accessPolicy?: unknown };
const spec = (roles: Record<string, Role>): string =>
  JSON.stringify(
    {
      'schema-version': '2025-09-25',
      roles: Object.fromEntries(Object.entries(roles).map(([key, role]) => [key, { name: key, ...role }])),
    },
    null,
    2
  );
const invoke = (resource: string | string[], effect = 'Allow'): object => ({
  resource,
  action: ['Zambda:InvokeFunction'],
  effect,
});
const readPatients = { resource: ['FHIR:Patient'], action: ['FHIR:Read'], effect: 'Allow' };

ruleTester.run('role-zambda-grants', rule, {
  valid: [
    {
      name: 'a role whose zambdas are generated',
      code: spec({ STAFF: { zambdaAccess: 'staff', accessPolicy: [readPatients] } }),
    },
    {
      name: 'every level',
      code: spec(
        Object.fromEntries(ROLE_ZAMBDA_ACCESS_LEVELS.map((level) => [level, { zambdaAccess: level, accessPolicy: [] }]))
      ),
    },
    {
      name: 'a role that invokes no zambdas',
      code: spec({ INACTIVE: { accessPolicy: [{ resource: ['*'], action: ['*'], effect: 'Deny' }] } }),
    },
    {
      name: "a deployment's own narrow role naming its zambdas",
      code: spec({
        KIOSK: { accessPolicy: [invoke(['Zambda:Function:check-in', 'Zambda:Function:get-wait-status'])] },
      }),
    },
    {
      name: 'a wildcard that denies',
      code: spec({ LOCKED: { accessPolicy: [invoke(['Zambda:Function:*'], 'Deny')] } }),
    },
    {
      name: 'a spec file that declares no roles',
      code: JSON.stringify({ zambdas: { A: { name: 'a', type: 'http_auth', access: { patient: true } } } }),
    },
    {
      name: "a deployment's own levels",
      code: spec({ NURSE: { zambdaAccess: 'nurse', accessPolicy: [] } }),
      options: [{ levels: ['nurse'] }],
    },
  ],
  invalid: [
    {
      name: 'every zambda, as the EHR roles had it',
      code: spec({ STAFF: { zambdaAccess: 'staff', accessPolicy: [readPatients, invoke(['Zambda:Function:*'])] } }),
      errors: [{ messageId: 'wildcard', data: { role: 'STAFF', resource: 'Zambda:Function:*' }, line: 19 }],
    },
    {
      name: 'every zambda, in a role that declares no zambdaAccess',
      code: spec({ CUSTOM: { accessPolicy: [invoke('Zambda:Function:*')] } }),
      errors: [{ messageId: 'wildcard', data: { role: 'CUSTOM', resource: 'Zambda:Function:*' } }],
    },
    {
      name: 'a wildcard over part of the names',
      code: spec({ CUSTOM: { accessPolicy: [invoke(['Zambda:Function:billing-*'])] } }),
      errors: [{ messageId: 'wildcard', data: { role: 'CUSTOM', resource: 'Zambda:Function:billing-*' } }],
    },
    {
      name: 'a wildcard in a statement that leaves the effect out',
      code: spec({
        CUSTOM: { accessPolicy: [{ resource: ['Zambda:Function:*'], action: ['Zambda:InvokeFunction'] }] },
      }),
      errors: [{ messageId: 'wildcard' }],
    },
    {
      name: 'a hand-kept list next to zambdaAccess, each name reported',
      code: spec({
        PATIENT: {
          zambdaAccess: 'patient',
          accessPolicy: [invoke(['Zambda:Function:check-in', 'Zambda:Function:get-paperwork'])],
        },
      }),
      errors: [
        { messageId: 'handWritten', data: { role: 'PATIENT', resource: 'Zambda:Function:check-in' }, line: 10 },
        { messageId: 'handWritten', data: { role: 'PATIENT', resource: 'Zambda:Function:get-paperwork' }, line: 11 },
      ],
    },
    {
      name: 'a level that does not exist',
      code: spec({ MANAGER: { zambdaAccess: 'manager', accessPolicy: [] } }),
      errors: [
        { messageId: 'invalidLevel', data: { role: 'MANAGER', levels: ROLE_ZAMBDA_ACCESS_LEVELS.join(', ') }, line: 6 },
      ],
    },
    {
      name: 'a list of levels',
      code: spec({ MANAGER: { zambdaAccess: ['staff', 'billingAdmin'], accessPolicy: [] } }),
      errors: [{ messageId: 'invalidLevel' }],
    },
  ],
});

// Generation refuses the same roles (packages/spec/src/zambda-access.ts). The rule is stricter in one
// place: it also refuses a wildcard in a role without zambdaAccess, which generation would deploy as written.
describe('agrees with the check generation runs', () => {
  const cases: Record<string, Role> = {
    GENERATED: { zambdaAccess: 'staff', accessPolicy: [readPatients] },
    'NO-POLICY': { zambdaAccess: 'provider' },
    'NO-ZAMBDAS': { accessPolicy: [readPatients] },
    'OWN-LIST': { accessPolicy: [invoke(['Zambda:Function:check-in'])] },
    'BAD-LEVEL': { zambdaAccess: 'manager', accessPolicy: [] },
    'LEVEL-AND-WILDCARD': { zambdaAccess: 'administrator', accessPolicy: [invoke(['Zambda:Function:*'])] },
    'LEVEL-AND-LIST': { zambdaAccess: 'patient', accessPolicy: [invoke('Zambda:Function:check-in')] },
  };

  const linter = new Linter();
  linter.defineParser('json', require('../json-parser'));
  linter.defineRule('role-zambda-grants', rule);

  it.each(Object.entries(cases))('%s', (key, role) => {
    const messages = linter.verify(spec({ [key]: role }), { parser: 'json', rules: { 'role-zambda-grants': 'error' } });
    expect(messages.filter((message: { fatal?: boolean }) => message.fatal)).toEqual([]);
    expect(messages.length > 0).toBe(roleZambdaAccessProblems(role).length > 0);
  });

  it('knows the same levels', () => {
    expect(rule.defaultOptions?.[0].levels).toEqual([...ROLE_ZAMBDA_ACCESS_LEVELS]);
  });
});
