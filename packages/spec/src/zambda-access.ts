/**
 * Who may invoke a zambda.
 *
 * Each zambda in a `zambdas` spec declares its `access`, and each role in a `roles` spec declares the
 * `zambdaAccess` it holds. Generation joins the two: a role's `Zambda:InvokeFunction` statement lists
 * exactly the zambdas its `zambdaAccess` admits, so nobody maintains that list by hand and a role can
 * never invoke a zambda nobody decided it should.
 *
 * This is the layer in front of a zambda, not a replacement for the checks inside one. A zambda that
 * narrows further (to Customer Support, to the visit's own provider, to the caller's own patients)
 * keeps doing so.
 */

/**
 * The EHR roles, least access first. A role holds everything the roles before it hold, so a zambda
 * names only the first role that may invoke it.
 */
export const EHR_ROLE_LEVELS = ['staff', 'clinician', 'provider', 'administrator'] as const;
export type EhrRoleLevel = (typeof EHR_ROLE_LEVELS)[number];

/** What a role's `zambdaAccess` may be: an EHR level, or one of the audiences outside the EHR. */
export const ROLE_ZAMBDA_ACCESS_LEVELS = [...EHR_ROLE_LEVELS, 'patient', 'billingAdmin'] as const;
export type RoleZambdaAccess = (typeof ROLE_ZAMBDA_ACCESS_LEVELS)[number];

export type ZambdaAccess = {
  /** The least-privileged EHR role that may invoke the zambda; every role after it may too. */
  minimumEhrRole?: EhrRoleLevel;
  /** Patients may invoke it from the patient portal. */
  patient?: true;
  /** Billing Admins may invoke it from the billing app. */
  billingAdmin?: true;
  /** No user may invoke it: only M2M clients do (other zambdas, crons, scripts). Excludes the other keys. */
  m2mOnly?: true;
};

const ACCESS_KEYS = ['minimumEhrRole', 'patient', 'billingAdmin', 'm2mOnly'] as const;

/** Trigger types a user can never invoke, so `access` on them would be a lie. */
const NOT_USER_INVOKABLE_TYPES = ['cron', 'subscription'];

export type ZambdaAccessSpec = { name?: unknown; type?: unknown; access?: unknown };

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const isEhrRoleLevel = (value: unknown): value is EhrRoleLevel =>
  (EHR_ROLE_LEVELS as readonly unknown[]).includes(value);

export const isRoleZambdaAccess = (value: unknown): value is RoleZambdaAccess =>
  (ROLE_ZAMBDA_ACCESS_LEVELS as readonly unknown[]).includes(value);

const HOW_TO_DECLARE =
  `declare who may invoke it, e.g. "access": { "minimumEhrRole": "staff" } (one of ${EHR_ROLE_LEVELS.join(', ')}), ` +
  `{ "patient": true }, { "billingAdmin": true }, a combination of those, or { "m2mOnly": true } if no user may`;

/**
 * What is wrong with a zambda's `access`, as one sentence per problem; empty when it is fine.
 *
 * `http_auth` zambdas must declare it: without a grant no user can invoke one, and a zambda nobody can
 * invoke only shows up once it is deployed. `http_open` zambdas are public, so they declare it only when
 * an app also calls them with the user's token. Crons and subscriptions are never invoked by a user.
 */
export function zambdaAccessProblems(zambda: ZambdaAccessSpec): string[] {
  const { type, access } = zambda;

  if (typeof type === 'string' && NOT_USER_INVOKABLE_TYPES.includes(type)) {
    return access === undefined ? [] : [`is a ${type} zambda, which no user invokes: remove "access"`];
  }
  if (access === undefined) {
    return type === 'http_auth' ? [`has no "access": ${HOW_TO_DECLARE}`] : [];
  }
  if (!isObject(access)) {
    return [`has an invalid "access": ${HOW_TO_DECLARE}`];
  }

  const problems: string[] = [];
  for (const key of Object.keys(access)) {
    if (!(ACCESS_KEYS as readonly string[]).includes(key)) {
      problems.push(`has an unknown "access" key "${key}": the keys are ${ACCESS_KEYS.join(', ')}`);
    }
  }
  if ('minimumEhrRole' in access && !isEhrRoleLevel(access.minimumEhrRole)) {
    problems.push(
      `has an invalid "access.minimumEhrRole" ${JSON.stringify(
        access.minimumEhrRole
      )}: it is one of ${EHR_ROLE_LEVELS.join(', ')}`
    );
  }
  for (const flag of ['patient', 'billingAdmin', 'm2mOnly'] as const) {
    if (flag in access && access[flag] !== true) {
      problems.push(`has an invalid "access.${flag}": it is true, or left out`);
    }
  }
  const grants = ACCESS_KEYS.filter((key) => key !== 'm2mOnly' && key in access);
  if (access.m2mOnly === true) {
    if (grants.length) {
      problems.push(`sets "access.m2mOnly" together with ${grants.join(', ')}: m2mOnly means no user may invoke it`);
    }
    if (type === 'http_open') {
      problems.push(`is an http_open zambda, which anyone may invoke: remove "access.m2mOnly"`);
    }
  } else if (!grants.length && !problems.length) {
    problems.push(`has an empty "access": ${HOW_TO_DECLARE}`);
  }
  return problems;
}

/** Throws one error naming every zambda whose `access` is missing or invalid. */
export function assertZambdaAccess(zambdas: { [key: string]: ZambdaAccessSpec }): void {
  const problems = Object.entries(zambdas).flatMap(([key, zambda]) =>
    zambdaAccessProblems(zambda).map((problem) => `  zambda "${key}" ${problem}`)
  );
  if (problems.length) {
    throw new Error(`Invalid zambda access:\n${problems.join('\n')}`);
  }
}

/** Whether a role holding `roleAccess` may invoke a zambda that declares `access`. */
export function roleMayInvoke(roleAccess: RoleZambdaAccess, access: unknown): boolean {
  if (!isObject(access) || access.m2mOnly === true) {
    return false;
  }
  if (roleAccess === 'patient' || roleAccess === 'billingAdmin') {
    return access[roleAccess] === true;
  }
  return (
    isEhrRoleLevel(access.minimumEhrRole) &&
    EHR_ROLE_LEVELS.indexOf(access.minimumEhrRole) <= EHR_ROLE_LEVELS.indexOf(roleAccess)
  );
}

/** The names of the zambdas a role holding `roleAccess` may invoke, sorted so generated output is stable. */
export function zambdaNamesForRole(roleAccess: RoleZambdaAccess, zambdas: ZambdaAccessSpec[]): string[] {
  const names = zambdas
    .filter((zambda) => roleMayInvoke(roleAccess, zambda.access))
    .map((zambda) => String(zambda.name));
  return [...new Set(names)].sort();
}

export type ZambdaInvokeStatement = {
  resource: string[];
  action: ['Zambda:InvokeFunction'];
  effect: 'Allow';
};

/** The access policy statement that lets a role invoke its zambdas, or null when it may invoke none. */
export function zambdaInvokeStatement(
  roleAccess: RoleZambdaAccess,
  zambdas: ZambdaAccessSpec[]
): ZambdaInvokeStatement | null {
  const names = zambdaNamesForRole(roleAccess, zambdas);
  if (!names.length) {
    return null;
  }
  return {
    resource: names.map((name) => `Zambda:Function:${name}`),
    action: ['Zambda:InvokeFunction'],
    effect: 'Allow',
  };
}

const statementResources = (statement: unknown): string[] =>
  isObject(statement) ? [statement.resource].flat().filter((resource) => typeof resource === 'string') : [];

/**
 * What is wrong with how a role grants zambdas; empty when it is fine.
 *
 * A role that declares `zambdaAccess` gets its zambdas from generation, so it lists none itself: a
 * hand-written list drifts, and a `Zambda:Function:*` wildcard defeats the per-zambda `access` entirely.
 */
export function roleZambdaAccessProblems(role: { zambdaAccess?: unknown; accessPolicy?: unknown }): string[] {
  if (role.zambdaAccess === undefined) {
    return [];
  }
  if (!isRoleZambdaAccess(role.zambdaAccess)) {
    return [
      `has an invalid "zambdaAccess" ${JSON.stringify(
        role.zambdaAccess
      )}: it is one of ${ROLE_ZAMBDA_ACCESS_LEVELS.join(', ')}`,
    ];
  }
  const handWritten = (Array.isArray(role.accessPolicy) ? role.accessPolicy : [])
    .flatMap(statementResources)
    .filter((resource) => resource.startsWith('Zambda:Function'));
  return handWritten.length
    ? [
        `declares "zambdaAccess" and also lists ${handWritten[0]}${
          handWritten.length > 1 ? ` and ${handWritten.length - 1} more` : ''
        } in its accessPolicy: its zambdas are generated from each zambda's "access", so remove them`,
      ]
    : [];
}

/** Throws one error naming every role whose zambda grants are invalid. */
export function assertRoleZambdaAccess(roles: {
  [key: string]: { zambdaAccess?: unknown; accessPolicy?: unknown };
}): void {
  const problems = Object.entries(roles).flatMap(([key, role]) =>
    roleZambdaAccessProblems(role).map((problem) => `  role "${key}" ${problem}`)
  );
  if (problems.length) {
    throw new Error(`Invalid role zambda access:\n${problems.join('\n')}`);
  }
}
