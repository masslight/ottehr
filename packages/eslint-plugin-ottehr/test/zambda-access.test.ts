import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
// The generation-time check this rule mirrors; relative because `spec` builds no entry module.
import { EHR_ROLE_LEVELS, zambdaAccessProblems } from '../../spec/src/zambda-access';
import rule from '../rules/zambda-access';

// ESLint 8 ships no types, and its RuleTester is the one that runs the repo's lint.
const require = createRequire(import.meta.url);
const { Linter, RuleTester } = require('eslint');

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const parser = require.resolve('../json-parser');
const ruleTester = new RuleTester({ parser });

type Zambda = { type: string; access?: unknown };
const spec = (zambdas: Record<string, Zambda>): string =>
  JSON.stringify(
    {
      'schema-version': '2025-09-25',
      zambdas: Object.fromEntries(
        Object.entries(zambdas).map(([key, zambda]) => [key, { name: key.toLowerCase(), ...zambda }])
      ),
    },
    null,
    2
  );
const one = (zambda: Zambda): string => spec({ 'GET-THING': zambda });

ruleTester.run('zambda-access', rule, {
  valid: [
    { name: 'a minimum EHR role', code: one({ type: 'http_auth', access: { minimumEhrRole: 'staff' } }) },
    { name: 'the highest EHR role', code: one({ type: 'http_auth', access: { minimumEhrRole: 'administrator' } }) },
    { name: 'patients only', code: one({ type: 'http_auth', access: { patient: true } }) },
    { name: 'billing admins only', code: one({ type: 'http_auth', access: { billingAdmin: true } }) },
    {
      name: 'every audience at once',
      code: one({ type: 'http_auth', access: { minimumEhrRole: 'clinician', patient: true, billingAdmin: true } }),
    },
    { name: 'no user at all', code: one({ type: 'http_auth', access: { m2mOnly: true } }) },
    { name: 'a public zambda that declares nothing', code: one({ type: 'http_open' }) },
    {
      name: 'a public zambda an app also calls with the user token',
      code: one({ type: 'http_open', access: { patient: true } }),
    },
    { name: 'a cron', code: one({ type: 'cron' }) },
    { name: 'a subscription', code: one({ type: 'subscription' }) },
    {
      name: 'a spec file that declares no zambdas',
      code: JSON.stringify({ 'schema-version': '2025-09-25', roles: { STAFF: { name: 'Staff', accessPolicy: [] } } }),
    },
    { name: 'a JSON file that is not a spec', code: '[1, -2, "three", null, { "zambdas": true }]' },
    {
      name: 'a deployment with its own role names',
      code: one({ type: 'http_auth', access: { minimumEhrRole: 'nurse' } }),
      options: [{ ehrRoles: ['nurse', 'doctor'] }],
    },
  ],
  invalid: [
    {
      name: 'an http_auth zambda that says nothing, reported on its key',
      code: one({ type: 'http_auth' }),
      errors: [
        { messageId: 'missing', data: { zambda: 'GET-THING', roles: EHR_ROLE_LEVELS.join(', ') }, line: 4, column: 5 },
      ],
    },
    {
      name: 'each forgotten zambda on its own line',
      code: spec({
        FIRST: { type: 'http_auth' },
        FINE: { type: 'http_auth', access: { patient: true } },
        SECOND: { type: 'http_auth' },
      }),
      errors: [
        { messageId: 'missing', line: 4 },
        { messageId: 'missing', line: 15 },
      ],
    },
    {
      name: 'an empty access',
      code: one({ type: 'http_auth', access: {} }),
      errors: [{ messageId: 'empty', line: 7 }],
    },
    {
      name: 'an access that is not an object',
      code: one({ type: 'http_auth', access: 'staff' }),
      errors: [{ messageId: 'invalid', line: 7 }],
    },
    {
      name: 'an access that is a list',
      code: one({ type: 'http_auth', access: ['staff'] }),
      errors: [{ messageId: 'invalid' }],
    },
    {
      name: 'a role outside the hierarchy',
      code: one({ type: 'http_auth', access: { minimumEhrRole: 'manager' } }),
      errors: [{ messageId: 'invalidRole', line: 8 }],
    },
    {
      name: 'the role name rather than the level',
      code: one({ type: 'http_auth', access: { minimumEhrRole: 'Staff' } }),
      errors: [{ messageId: 'invalidRole' }],
    },
    {
      name: 'a list of roles',
      code: one({ type: 'http_auth', access: { minimumEhrRole: ['staff', 'provider'] } }),
      errors: [{ messageId: 'invalidRole' }],
    },
    {
      name: 'a flag switched off rather than left out',
      code: one({ type: 'http_auth', access: { minimumEhrRole: 'staff', patient: false } }),
      errors: [{ messageId: 'invalidFlag', data: { key: 'patient' }, line: 9 }],
    },
    {
      name: 'a false flag alone, reported once',
      code: one({ type: 'http_auth', access: { billingAdmin: false } }),
      errors: [{ messageId: 'invalidFlag', data: { key: 'billingAdmin' } }],
    },
    {
      name: 'a key that is not part of access',
      code: one({ type: 'http_auth', access: { minimumEhrRole: 'staff', minimumEHRRole: 'staff' } }),
      errors: [{ messageId: 'unknownKey', data: { key: 'minimumEHRRole' }, line: 9 }],
    },
    {
      name: 'm2mOnly together with a grant',
      code: one({ type: 'http_auth', access: { m2mOnly: true, minimumEhrRole: 'staff', patient: true } }),
      errors: [{ messageId: 'm2mOnlyWithGrants', data: { zambda: 'GET-THING', grants: 'minimumEhrRole, patient' } }],
    },
    {
      name: 'm2mOnly on a public zambda',
      code: one({ type: 'http_open', access: { m2mOnly: true } }),
      errors: [{ messageId: 'm2mOnlyOpen' }],
    },
    {
      name: 'access on a cron',
      code: one({ type: 'cron', access: { minimumEhrRole: 'staff' } }),
      errors: [{ messageId: 'notUserInvokable', data: { zambda: 'GET-THING', type: 'cron' }, line: 7 }],
    },
    {
      name: 'access on a subscription',
      code: one({ type: 'subscription', access: { m2mOnly: true } }),
      errors: [{ messageId: 'notUserInvokable', data: { zambda: 'GET-THING', type: 'subscription' } }],
    },
    {
      name: 'a role the configured hierarchy does not have',
      code: one({ type: 'http_auth', access: { minimumEhrRole: 'staff' } }),
      options: [{ ehrRoles: ['nurse', 'doctor'] }],
      errors: [{ messageId: 'invalidRole', data: { roles: 'nurse, doctor' } }],
    },
  ],
});

// Generation refuses the same specs (packages/spec/src/zambda-access.ts). If the two disagreed, a spec
// could pass lint and fail to deploy, or the other way round.
describe('agrees with the check generation runs', () => {
  const cases: Record<string, Zambda> = {
    'AUTH-MISSING': { type: 'http_auth' },
    'AUTH-EMPTY': { type: 'http_auth', access: {} },
    'AUTH-STRING': { type: 'http_auth', access: 'staff' },
    'AUTH-LIST': { type: 'http_auth', access: [] },
    'AUTH-NULL': { type: 'http_auth', access: null },
    'AUTH-STAFF': { type: 'http_auth', access: { minimumEhrRole: 'staff' } },
    'AUTH-CLINICIAN': { type: 'http_auth', access: { minimumEhrRole: 'clinician' } },
    'AUTH-PROVIDER': { type: 'http_auth', access: { minimumEhrRole: 'provider' } },
    'AUTH-ADMINISTRATOR': { type: 'http_auth', access: { minimumEhrRole: 'administrator' } },
    'AUTH-MANAGER': { type: 'http_auth', access: { minimumEhrRole: 'manager' } },
    'AUTH-ROLE-NUMBER': { type: 'http_auth', access: { minimumEhrRole: 2 } },
    'AUTH-PATIENT': { type: 'http_auth', access: { patient: true } },
    'AUTH-PATIENT-FALSE': { type: 'http_auth', access: { patient: false } },
    'AUTH-PATIENT-STRING': { type: 'http_auth', access: { patient: 'true' } },
    'AUTH-BILLING': { type: 'http_auth', access: { billingAdmin: true } },
    'AUTH-ALL': { type: 'http_auth', access: { minimumEhrRole: 'staff', patient: true, billingAdmin: true } },
    'AUTH-UNKNOWN-KEY': { type: 'http_auth', access: { staff: true } },
    'AUTH-UNKNOWN-KEY-AND-GRANT': { type: 'http_auth', access: { patient: true, staff: true } },
    'AUTH-M2M': { type: 'http_auth', access: { m2mOnly: true } },
    'AUTH-M2M-FALSE': { type: 'http_auth', access: { m2mOnly: false } },
    'AUTH-M2M-AND-GRANT': { type: 'http_auth', access: { m2mOnly: true, billingAdmin: true } },
    'OPEN-NOTHING': { type: 'http_open' },
    'OPEN-PATIENT': { type: 'http_open', access: { patient: true } },
    'OPEN-EMPTY': { type: 'http_open', access: {} },
    'OPEN-M2M': { type: 'http_open', access: { m2mOnly: true } },
    'CRON-NOTHING': { type: 'cron' },
    'CRON-ACCESS': { type: 'cron', access: { minimumEhrRole: 'staff' } },
    'SUBSCRIPTION-NOTHING': { type: 'subscription' },
    'SUBSCRIPTION-ACCESS': { type: 'subscription', access: { m2mOnly: true } },
  };

  const linter = new Linter();
  linter.defineParser('json', require('../json-parser'));
  linter.defineRule('zambda-access', rule);

  it.each(Object.entries(cases))('%s', (key, zambda) => {
    const messages = linter.verify(spec({ [key]: zambda }), { parser: 'json', rules: { 'zambda-access': 'error' } });
    expect(messages.filter((message: { fatal?: boolean }) => message.fatal)).toEqual([]);
    expect(messages.length).toBe(zambdaAccessProblems(zambda).length);
  });

  it('knows the same EHR roles, in the same order', () => {
    expect(rule.defaultOptions?.[0].ehrRoles).toEqual([...EHR_ROLE_LEVELS]);
  });
});
