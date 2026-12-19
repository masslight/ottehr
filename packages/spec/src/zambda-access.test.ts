import { describe, expect, it } from 'vitest';
import {
  assertRoleZambdaAccess,
  assertZambdaAccess,
  roleMayInvoke,
  roleZambdaAccessProblems,
  zambdaAccessProblems,
  zambdaInvokeStatement,
  zambdaNamesForRole,
} from './zambda-access';

describe('zambdaAccessProblems', () => {
  it.each([
    ['an EHR role', { type: 'http_auth', access: { minimumEhrRole: 'staff' } }],
    ['patients', { type: 'http_auth', access: { patient: true } }],
    ['billing admins', { type: 'http_auth', access: { billingAdmin: true } }],
    [
      'several audiences',
      { type: 'http_auth', access: { minimumEhrRole: 'provider', patient: true, billingAdmin: true } },
    ],
    ['no user at all', { type: 'http_auth', access: { m2mOnly: true } }],
    ['a public zambda that declares nothing', { type: 'http_open' }],
    ['a public zambda an app also calls with the user token', { type: 'http_open', access: { patient: true } }],
    ['a cron', { type: 'cron' }],
    ['a subscription', { type: 'subscription' }],
  ])('accepts %s', (_name, zambda) => {
    expect(zambdaAccessProblems(zambda)).toEqual([]);
  });

  it.each([
    ['an http_auth zambda without access', { type: 'http_auth' }, 'has no "access"'],
    ['an empty access', { type: 'http_auth', access: {} }, 'has an empty "access"'],
    ['an access that is not an object', { type: 'http_auth', access: 'staff' }, 'has an invalid "access"'],
    ['a role outside the hierarchy', { type: 'http_auth', access: { minimumEhrRole: 'manager' } }, 'minimumEhrRole'],
    ['a role spelled as the role name', { type: 'http_auth', access: { minimumEhrRole: 'Staff' } }, 'minimumEhrRole'],
    ['a false flag', { type: 'http_auth', access: { patient: false } }, '"access.patient"'],
    ['an unknown key', { type: 'http_auth', access: { patient: true, staff: true } }, 'unknown "access" key "staff"'],
    ['m2mOnly with a grant', { type: 'http_auth', access: { m2mOnly: true, patient: true } }, 'm2mOnly'],
    ['m2mOnly on a public zambda', { type: 'http_open', access: { m2mOnly: true } }, 'http_open'],
    ['access on a cron', { type: 'cron', access: { minimumEhrRole: 'staff' } }, 'no user invokes'],
    ['access on a subscription', { type: 'subscription', access: { m2mOnly: true } }, 'no user invokes'],
  ])('rejects %s', (_name, zambda, expected) => {
    const problems = zambdaAccessProblems(zambda);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join('\n')).toContain(expected);
  });
});

describe('assertZambdaAccess', () => {
  it('names every offending zambda in one error', () => {
    expect(() =>
      assertZambdaAccess({
        FINE: { type: 'http_auth', access: { patient: true } },
        'FORGOT-ONE': { type: 'http_auth' },
        'FORGOT-TWO': { type: 'http_auth' },
      })
    ).toThrow(/zambda "FORGOT-ONE" has no "access"[\s\S]*zambda "FORGOT-TWO" has no "access"/);
  });
});

describe('roleMayInvoke', () => {
  it('admits an EHR role at or above the minimum', () => {
    const access = { minimumEhrRole: 'clinician' };
    expect(roleMayInvoke('staff', access)).toBe(false);
    expect(roleMayInvoke('clinician', access)).toBe(true);
    expect(roleMayInvoke('provider', access)).toBe(true);
    expect(roleMayInvoke('administrator', access)).toBe(true);
  });

  it('keeps patients and billing admins out of the EHR hierarchy', () => {
    expect(roleMayInvoke('patient', { minimumEhrRole: 'staff' })).toBe(false);
    expect(roleMayInvoke('billingAdmin', { minimumEhrRole: 'staff' })).toBe(false);
    expect(roleMayInvoke('administrator', { patient: true })).toBe(false);
    expect(roleMayInvoke('administrator', { billingAdmin: true })).toBe(false);
    expect(roleMayInvoke('patient', { patient: true })).toBe(true);
    expect(roleMayInvoke('billingAdmin', { billingAdmin: true })).toBe(true);
  });

  it('admits nobody to an m2mOnly zambda or one without access', () => {
    for (const role of ['staff', 'administrator', 'patient', 'billingAdmin'] as const) {
      expect(roleMayInvoke(role, { m2mOnly: true })).toBe(false);
      expect(roleMayInvoke(role, undefined)).toBe(false);
    }
  });
});

describe('zambdaNamesForRole', () => {
  const zambdas = [
    { name: 'sign', type: 'http_auth', access: { minimumEhrRole: 'provider' } },
    { name: 'book', type: 'http_auth', access: { minimumEhrRole: 'staff', patient: true } },
    { name: 'chart', type: 'http_auth', access: { minimumEhrRole: 'clinician' } },
    { name: 'config', type: 'http_auth', access: { minimumEhrRole: 'administrator', billingAdmin: true } },
    { name: 'paperwork', type: 'http_open', access: { patient: true } },
    { name: 'internal', type: 'http_auth', access: { m2mOnly: true } },
    { name: 'nightly', type: 'cron' },
  ];

  it('gives each EHR role everything the role before it has', () => {
    expect(zambdaNamesForRole('staff', zambdas)).toEqual(['book']);
    expect(zambdaNamesForRole('clinician', zambdas)).toEqual(['book', 'chart']);
    expect(zambdaNamesForRole('provider', zambdas)).toEqual(['book', 'chart', 'sign']);
    expect(zambdaNamesForRole('administrator', zambdas)).toEqual(['book', 'chart', 'config', 'sign']);
  });

  it('gives patients and billing admins only what names them', () => {
    expect(zambdaNamesForRole('patient', zambdas)).toEqual(['book', 'paperwork']);
    expect(zambdaNamesForRole('billingAdmin', zambdas)).toEqual(['config']);
  });

  it('builds the access policy statement, or none when the role may invoke nothing', () => {
    expect(zambdaInvokeStatement('staff', zambdas)).toEqual({
      resource: ['Zambda:Function:book'],
      action: ['Zambda:InvokeFunction'],
      effect: 'Allow',
    });
    expect(zambdaInvokeStatement('staff', [{ name: 'nightly', type: 'cron' }])).toBeNull();
  });
});

describe('roleZambdaAccessProblems', () => {
  const invoke = (resource: string | string[]): object => ({
    resource,
    action: ['Zambda:InvokeFunction'],
    effect: 'Allow',
  });

  it('accepts a role that declares zambdaAccess and lists no zambdas', () => {
    const accessPolicy = [{ resource: ['FHIR:Patient'], action: ['FHIR:Read'], effect: 'Allow' }];
    expect(roleZambdaAccessProblems({ zambdaAccess: 'staff', accessPolicy })).toEqual([]);
  });

  it('leaves a role without zambdaAccess alone', () => {
    expect(roleZambdaAccessProblems({ accessPolicy: [invoke(['Zambda:Function:one'])] })).toEqual([]);
  });

  it('rejects an unknown level', () => {
    expect(roleZambdaAccessProblems({ zambdaAccess: 'manager', accessPolicy: [] })[0]).toContain(
      'invalid "zambdaAccess"'
    );
  });

  it('rejects hand-written zambda grants next to zambdaAccess', () => {
    expect(
      roleZambdaAccessProblems({ zambdaAccess: 'staff', accessPolicy: [invoke('Zambda:Function:*')] })[0]
    ).toContain('Zambda:Function:*');
    expect(() =>
      assertRoleZambdaAccess({
        STAFF: { zambdaAccess: 'staff', accessPolicy: [invoke(['Zambda:Function:a', 'Zambda:Function:b'])] },
      })
    ).toThrow('role "STAFF" declares "zambdaAccess" and also lists Zambda:Function:a and 1 more');
  });
});
