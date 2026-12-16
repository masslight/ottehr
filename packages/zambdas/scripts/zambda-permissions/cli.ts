/**
 * Prints the permissions the analyzer derives for zambdas (see analyzer.ts).
 *
 *   npm run zambda-permissions -- GET-APPOINTMENTS            the permissions of one or more zambdas, by spec key
 *   npm run zambda-permissions -- GET-APPOINTMENTS --explain  …and the code each permission comes from
 *   npm run zambda-permissions -- GET-APPOINTMENTS --role     …as the access policy of a role that grants them
 *   npm run zambda-permissions -- GET-APPOINTMENTS --json     …as JSON, findings and unresolved sites included
 *   npm run zambda-permissions -- --check                     what CI holds every zambda to (see below)
 *   npm run zambda-permissions -- --write-roles               writes every zambda's execution role (see below)
 *   npm run zambda-permissions -- --all                       how far the analysis gets across every zambda
 *   npm run zambda-permissions -- --all --json                …with every zambda's result, for other tools
 *
 * `--check` exits 1, saying what to do about it, when:
 *   - a zambda whose code needs a permission has no execution role, or one that needs none has a role;
 *   - a zambda without a role asks for a token of its own, which fails when deployed: there the role's token is
 *     the only one there is, and nothing falls back to the shared M2M client;
 *   - a zambda that has an execution role needs a permission its role does not allow;
 *   - a role allows a permission that no zambda running under it needs;
 *   - a zambda role file holds a role no zambda runs under, or a zambda runs under a role of another config set;
 *   - any zambda, with a role or without, makes a request the analyzer could not resolve: one whose resource type
 *     or method is only known at runtime, or a raw `fetch` that sends a token to an Oystehr API.
 * It runs with the zambda unit tests (test/unit/zambda-permissions-check.test.ts), which is how CI runs it.
 *
 * `--write-roles` is what puts that right. For each config set (the clinical zambdas, the billing zambdas, and each
 * environment's own under config/oystehr/env/) it rewrites the zambda role file with one role per
 * zambda that needs permissions, allowing exactly what the code needs, and points each zambda's `executionRoleId`
 * at its role in zambdas.json (removing it from a zambda that needs none). The role files are generated: a change
 * made to one by hand is overwritten. It writes nothing while any request is unresolved.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  accessPolicyOf,
  AccessPolicyRule,
  ANY_RESOURCE_TYPE,
  createProgram,
  FetchNote,
  permissionSetOf,
  UnresolvedKind,
  UnresolvedSite,
  ZambdaPermissionAnalyzer,
  ZambdaPermissions,
} from './analyzer';

const ZAMBDAS_DIR = path.resolve(__dirname, '../..');
const REPO_ROOT = path.resolve(ZAMBDAS_DIR, '../..');
/**
 * A zambda runs under a role of its own config set. The clinical and the billing set are each deployed as their
 * own Terraform module. A deployment's own zambdas (config/oystehr/zambdas.json, where there is one) and an
 * environment's (config/oystehr/env/<env>/zambdas.json) are deployed with the clinical set, the latter in that
 * environment only, so their roles are kept beside them and exist only where the zambdas do.
 */
interface ConfigSet {
  zambdas: string;
  roles: string;
}
const configSetIn = (dir: string): ConfigSet => ({ zambdas: `${dir}/zambdas.json`, roles: `${dir}/zambda-roles.json` });
const DEPLOYMENT_CONFIG_DIR = 'config/oystehr';
const ENV_CONFIG_DIR = `${DEPLOYMENT_CONFIG_DIR}/env`;
const CONFIG_SETS: ConfigSet[] = [
  configSetIn('config/oystehr-core'),
  configSetIn('config/billing-app-core'),
  ...[
    DEPLOYMENT_CONFIG_DIR,
    ...fs
      .readdirSync(path.join(REPO_ROOT, ENV_CONFIG_DIR))
      .sort()
      .map((env) => `${ENV_CONFIG_DIR}/${env}`),
  ]
    .map(configSetIn)
    .filter((set) => fs.existsSync(path.join(REPO_ROOT, set.zambdas))),
];
const ZAMBDA_SPECS = CONFIG_SETS.map((set) => set.zambdas);
const WRITE_ROLES = 'npm run zambda-permissions -- --write-roles';

export interface ZambdaSpec {
  key: string;
  entryFile: string;
  executionRole?: string;
  /** The zambda's `name` in its spec, and the role file of its config set. */
  name?: string;
  rolesFile?: string;
}

export interface RoleSpec {
  accessPolicy: { resource: string[]; action: string[]; effect: string }[];
  /** The role file the role is defined in. */
  definedIn?: string;
}

interface GeneratedRole {
  name: string;
  description: string;
  accessPolicy: AccessPolicyRule[];
}

const readJson = (relativePath: string): any => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8'));

type ZambdaEntry = { name?: string; src: string; executionRoleId?: string };

export function readZambdaSpecs(): ZambdaSpec[] {
  return CONFIG_SETS.flatMap((set) =>
    Object.entries<ZambdaEntry>(readJson(set.zambdas).zambdas).map(([key, zambda]) => ({
      key,
      entryFile: path.join(ZAMBDAS_DIR, `${zambda.src}.ts`),
      executionRole: /^#\{ref\/roles\/([^/]+)\/id\}$/.exec(zambda.executionRoleId ?? '')?.[1],
      name: zambda.name,
      rolesFile: set.roles,
    }))
  );
}

/** The roles of each role file, by file. A config set whose zambdas need no role has no file. */
export function readRoles(): Record<string, Record<string, RoleSpec>> {
  const roles: Record<string, Record<string, RoleSpec>> = {};
  for (const { roles: specPath } of CONFIG_SETS) {
    roles[specPath] = {};
    if (!fs.existsSync(path.join(REPO_ROOT, specPath))) continue;
    for (const [name, role] of Object.entries<RoleSpec>(readJson(specPath).roles ?? {})) {
      roles[specPath][name] = { ...role, definedIn: specPath };
    }
  }
  return roles;
}

/** The role a zambda runs under: `GET-APPOINTMENTS` runs under `ZAMBDA_GET_APPOINTMENTS`. */
export const roleKeyOf = (zambdaKey: string): string =>
  `ZAMBDA_${zambdaKey.replace(/[^A-Za-z0-9]+/g, '_').toUpperCase()}`;

/** The role `--write-roles` gives a zambda, or none when its code needs no permission. */
export function generatedRoleOf(zambda: ZambdaSpec, result: ZambdaPermissions): GeneratedRole | undefined {
  const accessPolicy = policyOf(result);
  if (accessPolicy.length === 0) return undefined;
  const words = zambda.key.split(/[^A-Za-z0-9]+/).filter(Boolean);
  return {
    name: `Zambda ${words.map((word) => word[0].toUpperCase() + word.slice(1).toLowerCase()).join(' ')}`,
    description:
      `Execution role of the ${zambda.name ?? zambda.key} zambda: what its code needs and no more. ` +
      `Generated by \`${WRITE_ROLES}\`; a change made here by hand is overwritten.`,
    accessPolicy,
  };
}

/** Analyzes the given zambdas over one program, which is what takes the time. */
export function analyzeZambdas(zambdas: ZambdaSpec[]): Map<string, ZambdaPermissions> {
  const program = createProgram(
    zambdas.map((zambda) => zambda.entryFile),
    path.join(ZAMBDAS_DIR, 'tsconfig.json')
  );
  const analyzer = new ZambdaPermissionAnalyzer(program, { rootDir: ZAMBDAS_DIR });
  return new Map(zambdas.map((zambda) => [zambda.key, analyzer.analyze(zambda.entryFile)]));
}

/**
 * Whether a set of `permissionsAllowedBy` allows one permission, directly or through a resource ending in `*`
 * (`FHIR:*`, `Zambda:Function:*`).
 */
export function allows(allowed: Set<string>, permission: string): boolean {
  if (allowed.has(permission)) return true;
  const [action, resource] = permission.split(' ');
  return [...allowed].some((entry) => {
    const [allowedAction, allowedResource] = entry.split(' ');
    return (
      allowedAction === action && allowedResource.endsWith('*') && resource.startsWith(allowedResource.slice(0, -1))
    );
  });
}

/** `FHIR:Search FHIR:Patient`-style permissions a policy allows. */
export function permissionsAllowedBy(accessPolicy: RoleSpec['accessPolicy'] | AccessPolicyRule[]): Set<string> {
  const allowed = new Set<string>();
  for (const rule of accessPolicy) {
    if (rule.effect !== 'Allow') continue;
    for (const action of rule.action) {
      for (const resource of rule.resource) allowed.add(`${action} ${resource}`);
    }
  }
  return allowed;
}

/** The access policy that grants everything the analyzer found for a zambda. */
export function policyOf(result: ZambdaPermissions): AccessPolicyRule[] {
  return accessPolicyOf(permissionSetOf(result.findings), { services: result.services });
}

const distinct = <T>(items: T[]): T[] => [...new Set(items)];

function printZambda(zambda: ZambdaSpec, result: ZambdaPermissions, explain: boolean): void {
  const permissions = permissionSetOf(result.findings);
  console.log(
    `\n${zambda.key}  ${path.relative(ZAMBDAS_DIR, zambda.entryFile)}  (${
      result.declarationsReached
    } declarations reached)`
  );
  for (const [action, resourceTypes] of Object.entries(permissions)) {
    const named = resourceTypes.map((type) => (type === ANY_RESOURCE_TYPE ? '* (every resource type)' : type));
    console.log(`  ${action.padEnd(12)} ${named.join(', ')}`);
    if (!explain) continue;
    for (const resourceType of resourceTypes) {
      console.log(`    ${resourceType}`);
      const findings = result.findings.filter((f) => f.action === action && f.resourceType === resourceType);
      for (const finding of findings) {
        const from = finding.origin ? `  (request at ${finding.origin})` : '';
        console.log(`      ${finding.site}  ${finding.how}${from}   via ${finding.reachedThrough.join(' > ')}`);
      }
    }
  }
  const services = distinct(result.services.map((s) => `${s.action} on ${s.resource}`)).sort();
  const sections: [string, string[]][] = [
    [
      'other services',
      explain ? result.services.map((s) => `${s.action} on ${s.resource}   ${s.how} at ${s.site}`) : services,
    ],
    ['unresolved', result.unresolved.map((u) => `${u.site}  ${u.reason}   via ${u.reachedThrough.join(' > ')}`)],
    ['acknowledged as covered', result.acknowledged.map((a) => `${a.site}  ${a.note}`)],
    ['requests that came to nothing (check them)', result.untraced.map((u) => `${u.site}  ${u.note}`)],
    ['raw fetch calls (not analyzed)', result.fetches.map(describeFetch)],
    ['looks like a request, not read', result.suspicious.map((s) => `${s.site}  ${s.note}`)],
    ['search parameters named at runtime', result.dynamicSearchParams.map((s) => `${s.site}  ${s.note}`)],
  ];
  for (const [title, lines] of sections) {
    if (lines.length === 0) continue;
    console.log(`  ${title}:`);
    distinct(lines).forEach((line) => console.log(`    ${line}`));
  }
}

/** As many names as fit on a line, and how many more there are. */
const some = (names: string[], limit = 6): string =>
  names.length <= limit ? names.join(', ') : `${names.slice(0, limit).join(', ')} and ${names.length - limit} more`;

/**
 * What `--check` fails on, each as text that says what to do about it. An empty list passes.
 *
 * A role is held to exactly what the code under it needs. Deployed, a zambda is refused whatever its role does
 * not allow, and nothing says so before then; and a permission no zambda under the role needs is one it should not
 * have. Neither can be told while a request is unresolved, so an unresolved request fails in every zambda, with a
 * role or without: a zambda that has one cannot be given a role that is known to be enough and no more.
 *
 * `zambdas` and `roles` are those of one config set; `otherRoles` are the roles of the other sets, which a zambda
 * here cannot run under.
 */
export function problemsIn(
  zambdas: ZambdaSpec[],
  results: Map<string, ZambdaPermissions>,
  roles: Record<string, RoleSpec>,
  otherRoles: Record<string, RoleSpec> = {}
): string[] {
  const roleFile = zambdas.find((zambda) => zambda.rolesFile)?.rolesFile ?? 'the zambda role file';
  const problems: string[] = [];
  const list = (lines: string[]): string => lines.map((line) => `    ${line}`).join('\n');
  const analyzed = zambdas.filter((zambda) => results.has(zambda.key));
  const neededBy = (zambda: ZambdaSpec): Set<string> => permissionsAllowedBy(policyOf(results.get(zambda.key)!));

  const withoutRole = analyzed.filter((zambda) => !zambda.executionRole && neededBy(zambda).size > 0);
  if (withoutRole.length > 0) {
    problems.push(
      `Zambdas whose code needs permissions and that have no execution role:\n` +
        `${list(withoutRole.map((zambda) => `${zambda.key}  (${neededBy(zambda).size} permissions)`))}\n` +
        `  Deployed, a zambda acts under its execution role only: without one these fail when they ask for a token.\n` +
        `  \`${WRITE_ROLES}\` writes the role of every zambda and points each zambda at its own.`
    );
  }
  const needlessRole = analyzed.filter((zambda) => zambda.executionRole && neededBy(zambda).size === 0);
  if (needlessRole.length > 0) {
    problems.push(
      `Zambdas that run under an execution role and whose code needs no permission:\n` +
        `${list(needlessRole.map((zambda) => `${zambda.key}  (${zambda.executionRole})`))}\n` +
        `  \`${WRITE_ROLES}\` removes the role.`
    );
  }
  const tokenWithoutRole = analyzed.filter(
    (zambda) => !zambda.executionRole && neededBy(zambda).size === 0 && results.get(zambda.key)!.ownToken
  );
  if (tokenWithoutRole.length > 0) {
    problems.push(
      `Zambdas that ask for a token of their own and whose code needs no permission:\n` +
        `${list(
          tokenWithoutRole.map((zambda) => `${zambda.key}  (${results.get(zambda.key)!.ownToken!.join(' > ')})`)
        )}\n` +
        `  A zambda that needs no permission has no execution role, and deployed there is no other token: the ` +
        `request fails.\n  Remove the request for a token, or the client made with it, if nothing uses it.`
    );
  }

  const underRole = new Map<string, ZambdaSpec[]>();
  for (const zambda of analyzed) {
    if (!zambda.executionRole) continue;
    underRole.set(zambda.executionRole, [...(underRole.get(zambda.executionRole) ?? []), zambda]);
  }
  const unused = Object.keys(roles).filter((roleName) => !zambdas.some((zambda) => zambda.executionRole === roleName));
  if (unused.length > 0) {
    problems.push(
      `Roles in ${roleFile} that no zambda runs under:\n${list(unused.sort())}\n` +
        `  A role that is deployed and unused is access nobody is accounting for. \`${WRITE_ROLES}\` removes them.`
    );
  }
  for (const [roleName, running] of underRole) {
    const keys = running.map((zambda) => zambda.key);
    const role = roles[roleName];
    if (!role) {
      const elsewhere = otherRoles[roleName]?.definedIn;
      problems.push(
        elsewhere
          ? `${some(keys)} runs under the role ${roleName}, which is defined in ${elsewhere}.\n` +
              `  A zambda can only run under a role of its own config set (${roleFile}). ` +
              `\`${WRITE_ROLES}\` gives each zambda its own role there.`
          : `${some(keys)} runs under the role ${roleName}, which is not in ${roleFile}. \`${WRITE_ROLES}\` writes it.`
      );
      continue;
    }
    const allowed = permissionsAllowedBy(role.accessPolicy);
    for (const zambda of running) {
      const missing = [...neededBy(zambda)].filter((permission) => !allows(allowed, permission));
      if (missing.length === 0) continue;
      problems.push(
        `${zambda.key} needs permissions its role ${roleName} does not allow:\n${list(missing.sort())}\n` +
          `  Deployed, those requests are refused. \`${WRITE_ROLES}\` updates the role to what the code needs now; ` +
          `or change the code so it does not need them.\n` +
          `  \`npm run zambda-permissions -- ${zambda.key} --role\` prints the policy the code needs, and ` +
          `\`--explain\` the code each permission comes from.`
      );
    }
    const needed = new Set(running.flatMap((zambda) => [...neededBy(zambda)]));
    const unneeded = [...allowed].filter((permission) => !allows(needed, permission));
    if (unneeded.length > 0) {
      problems.push(
        `The role ${roleName} allows permissions that ${some(keys)} does not need:\n${list(unneeded.sort())}\n` +
          `  A role allows what the code under it needs and no more. \`${WRITE_ROLES}\` removes them.\n` +
          `  \`npm run zambda-permissions -- ${keys.join(' ')} --role\` prints the policy the code needs.`
      );
    }
  }

  const unresolved = new Map<string, { site: UnresolvedSite; zambdas: string[] }>();
  for (const zambda of analyzed) {
    for (const site of results.get(zambda.key)!.unresolved) {
      const found = unresolved.get(site.site) ?? { site, zambdas: [] };
      if (!found.zambdas.includes(zambda.key)) found.zambdas.push(zambda.key);
      unresolved.set(site.site, found);
    }
  }
  if (unresolved.size > 0) {
    const sites = [...unresolved.values()].sort((a, b) => a.site.site.localeCompare(b.site.site));
    const lines = sites.map(
      ({ site, zambdas: reached }) => `${site.site}  ${site.reason}\n      reached by ${some(reached)}`
    );
    const advice: string[] = [];
    if (sites.some(({ site }) => site.kind !== 'raw-request')) {
      advice.push(
        `  Write a request so that its resource type and method can be read from the code: a literal, or a value ` +
          `typed as the literals it can be.\n` +
          `  A search or read whose type really is chosen at runtime says so on the line above it, and is given ` +
          `every type: \`// zambda-permissions: any-type -- <why>\`.`
      );
    }
    if (sites.some(({ site }) => site.kind === 'raw-request')) {
      advice.push(
        `  Make a call to an Oystehr API through the SDK, which is what says which permission it needs.\n` +
          `  A request to another service, sent with that service's own credentials, is acknowledged on the line ` +
          `above it: \`// zambda-permissions: covered -- <where it goes and with whose credentials>\`.`
      );
    }
    problems.push(`Requests whose permissions cannot be derived from the code:\n${list(lines)}\n${advice.join('\n')}`);
  }
  return problems;
}

function check(zambdas: ZambdaSpec[]): boolean {
  const present = zambdas.filter((zambda) => fs.existsSync(zambda.entryFile));
  const roles = readRoles();
  const results = analyzeZambdas(present);
  const problems = distinct(
    CONFIG_SETS.flatMap((set) => {
      const others = Object.entries(roles).filter(([file]) => file !== set.roles);
      return problemsIn(
        present.filter((zambda) => zambda.rolesFile === set.roles),
        results,
        roles[set.roles],
        Object.assign({}, ...others.map(([, ofFile]) => ofFile))
      );
    })
  );
  const underRole = present.filter((zambda) => zambda.executionRole).length;
  console.log(
    `${present.length} zambdas checked in ${CONFIG_SETS.length} config sets, ${underRole} of them under an ` +
      `execution role.`
  );
  if (problems.length === 0) {
    console.log('Nothing to fix.');
    return true;
  }
  console.log(`\n${problems.join('\n\n')}`);
  return false;
}

/** JSON as the config files are written: two spaces, and the end of file the file already had. */
function writeJson(relativePath: string, value: unknown, endOfFile = '\n'): boolean {
  const file = path.join(REPO_ROOT, relativePath);
  const text = JSON.stringify(value, null, 2) + endOfFile;
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return false;
  fs.writeFileSync(file, text);
  return true;
}

/**
 * Rewrites each config set's role file with one role per zambda that needs permissions, and its zambdas.json so
 * that each zambda runs under its own. Returns false, having written nothing, while a request is unresolved: the
 * role of a zambda that makes one would be a guess.
 */
function writeRoles(zambdas: ZambdaSpec[]): boolean {
  const present = zambdas.filter((zambda) => fs.existsSync(zambda.entryFile));
  const results = analyzeZambdas(present);
  const incomplete = present.filter((zambda) => results.get(zambda.key)!.unresolved.length > 0);
  if (incomplete.length > 0) {
    console.log(
      `${some(incomplete.map((zambda) => zambda.key))} makes requests whose permissions cannot be derived from ` +
        `the code, so no role was written.\n\`npm run zambda-permissions -- --check\` says where they are.`
    );
    return false;
  }

  for (const set of CONFIG_SETS) {
    const zambdaFile = path.join(REPO_ROOT, set.zambdas);
    const zambdaText = fs.readFileSync(zambdaFile, 'utf8');
    const spec = JSON.parse(zambdaText) as { 'schema-version': string; zambdas: Record<string, ZambdaEntry> };
    const roles: Record<string, GeneratedRole> = {};
    for (const [key, entry] of Object.entries(spec.zambdas)) {
      const zambda = present.find((candidate) => candidate.key === key && candidate.rolesFile === set.roles);
      // A zambda whose code is not in this checkout is left as it is, its role included.
      if (!zambda) continue;
      const role = generatedRoleOf(zambda, results.get(key)!);
      if (role) {
        roles[roleKeyOf(key)] = role;
        entry.executionRoleId = `#{ref/roles/${roleKeyOf(key)}/id}`;
      } else {
        delete entry.executionRoleId;
      }
    }
    // A set none of whose zambdas needs a role has no role file, unless it already had one to empty.
    const noFile = Object.keys(roles).length === 0 && !fs.existsSync(path.join(REPO_ROOT, set.roles));
    const rolesChanged = !noFile && writeJson(set.roles, { 'schema-version': spec['schema-version'], roles });
    const zambdasChanged = writeJson(set.zambdas, spec, zambdaText.endsWith('\n') ? '\n' : '');
    const total = Object.keys(spec.zambdas).length;
    console.log(
      `${set.roles}: ${Object.keys(roles).length} roles for ${total} zambdas` +
        `${rolesChanged || zambdasChanged ? '' : ' (already up to date)'}`
    );
  }
  return true;
}

const UNRESOLVED_KINDS: Record<UnresolvedKind, string> = {
  type: 'a request on a resource type only known at runtime',
  entry: 'a bundle entry with a url or method only known at runtime',
  'include-value': 'an _include whose value is only known at runtime',
  'include-target': 'an _include on a reference FHIR does not define',
  indirect: 'a helper making a request on a type it is given, handed on as a value',
  undocumented: 'an SDK call with no documented access policy action',
  'raw-request': 'a raw fetch that sends a token to an Oystehr API or an unknown URL',
};

function describeFetch(fetch: FetchNote): string {
  if (fetch.forwards)
    return `${fetch.site}  ${fetch.note}  [sends on a request it is handed, read where that is built]`;
  const header = fetch.authorized ? 'Authorization header' : 'no Authorization header';
  const destination = { oystehr: 'Oystehr API', other: 'another API', unknown: 'URL only known at runtime' };
  return `${fetch.site}  ${fetch.note}  [${header}, ${destination[fetch.destination]}]`;
}

function summarize(zambdas: ZambdaSpec[], results: Map<string, ZambdaPermissions>): void {
  const all = [...results.values()];
  const complete = all.filter((result) => result.unresolved.length === 0);
  const count = <T>(items: T[]): Map<T, number> =>
    items.reduce((counts, item) => counts.set(item, (counts.get(item) ?? 0) + 1), new Map<T, number>());
  const top = (counts: Map<string, number>, n: number): string[] =>
    [...counts]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, n)
      .map(([key, value]) => `${String(value).padStart(5)}  ${key}`);
  const setOf = (result: ZambdaPermissions): string => JSON.stringify(policyOf(result));
  const sizes = all.map((result) => permissionsAllowedBy(policyOf(result)).size).sort((a, b) => a - b);
  const readOnly = all.filter((r) => r.findings.every((f) => f.action === 'FHIR:Search' || f.action === 'FHIR:Read'));
  const anyType = all.filter((r) => r.findings.some((f) => f.resourceType === ANY_RESOURCE_TYPE));
  const otherServices = all.filter((r) => r.services.length > 0);
  const anyFunction = all.filter((r) => r.services.some((s) => s.resource === 'Zambda:Function:*'));

  console.log(`zambdas analyzed                          ${all.length} (of ${zambdas.length} in the specs)`);
  console.log(`  every request resolved                  ${complete.length}`);
  console.log(`  at least one unresolved                 ${all.length - complete.length}`);
  console.log(`  FHIR search and read only               ${readOnly.length}`);
  console.log(`  FHIR search and read on every type      ${anyType.length}`);
  console.log(`  permissions on other services           ${otherServices.length}`);
  console.log(`  may invoke any function                 ${anyFunction.length}`);
  console.log(`distinct access policies                  ${new Set(all.map(setOf)).size}`);
  console.log(`  among the fully resolved                ${new Set(complete.map(setOf)).size}`);
  console.log(
    `permissions per zambda, min/median/max    ${sizes[0]} / ${sizes[sizes.length >> 1]} / ${sizes[sizes.length - 1]}`
  );

  const sites = new Map(all.flatMap((result) => result.unresolved.map((u) => [u.site, u] as const)));
  console.log(`\nunresolved sites, ${sites.size} distinct, by what stops the analyzer:`);
  console.log(`  sites  zambdas  only this   kind`);
  for (const [kind, description] of Object.entries(UNRESOLVED_KINDS)) {
    const affected = all.filter((result) => result.unresolved.some((u) => u.kind === kind));
    const onlyThis = affected.filter((result) => result.unresolved.every((u) => u.kind === kind));
    const ofKind = [...sites.values()].filter((u) => u.kind === kind).length;
    console.log(
      `  ${String(ofKind).padStart(5)}  ${String(affected.length).padStart(7)}  ${String(onlyThis.length).padStart(
        9
      )}   ${description}`
    );
  }

  console.log(`\nunresolved sites that reach the most zambdas:`);
  const reach = count(all.flatMap((result) => distinct(result.unresolved.map((u) => u.site))));
  top(new Map([...reach].map(([site, n]) => [`${site}  ${sites.get(site)?.reason}`, n])), 25).forEach((line) =>
    console.log(line)
  );

  console.log(`\npermissions on other services, by zambdas needing them:`);
  top(count(all.flatMap((result) => distinct(result.services.map((s) => `${s.action} on ${s.resource}`)))), 60).forEach(
    (line) => console.log(line)
  );

  const section = (title: string, pick: (result: ZambdaPermissions) => string[], n: number): void => {
    const counts = count(all.flatMap((result) => distinct(pick(result))));
    console.log(`\n${title} (${counts.size} sites), by zambdas reaching them:`);
    top(counts, n).forEach((line) => console.log(line));
  };
  const fetches = (keep: (fetch: FetchNote) => boolean) => (result: ZambdaPermissions) =>
    result.fetches.filter(keep).map((fetch) => `${fetch.site}  ${fetch.note}`);
  section(
    'raw fetch with an Authorization header to another API (taken as not Oystehr by its name)',
    fetches((f) => f.authorized && f.destination === 'other'),
    60
  );
  section(
    'raw fetch without an Authorization header (uses no permission)',
    fetches((f) => !f.authorized && !f.forwards),
    60
  );
  section(
    'fetch sending on a request it is handed (read where the request is built)',
    fetches((f) => f.forwards === true),
    60
  );
  section('requests that came to nothing', (r) => r.untraced.map((u) => `${u.site}  ${u.note}`), 60);
  section('looks like a request, not read', (r) => r.suspicious.map((s) => `${s.site}  ${s.note}`), 30);
  section('search parameters named at runtime', (r) => r.dynamicSearchParams.map((s) => `${s.site}  ${s.note}`), 30);
}

function main(): void {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((arg) => arg.startsWith('--')));
  const keys = args.filter((arg) => !arg.startsWith('--'));
  const zambdas = readZambdaSpecs();

  if (flags.has('--check')) {
    process.exit(check(zambdas) ? 0 : 1);
  } else if (flags.has('--write-roles')) {
    process.exit(writeRoles(zambdas) ? 0 : 1);
  } else if (flags.has('--all')) {
    const present = zambdas.filter((zambda) => fs.existsSync(zambda.entryFile));
    const results = analyzeZambdas(present);
    if (flags.has('--json')) console.log(JSON.stringify(Object.fromEntries(results)));
    else summarize(zambdas, results);
  } else {
    const selected = keys.map((key) => {
      const zambda = zambdas.find((candidate) => candidate.key === key);
      if (!zambda) throw new Error(`No zambda with the key ${key} in ${ZAMBDA_SPECS.join(', ')}.`);
      return zambda;
    });
    if (selected.length === 0) {
      throw new Error(
        'Usage: npm run zambda-permissions -- <ZAMBDA-KEY>... [--explain | --role | --json] | --check | --write-roles | --all'
      );
    }
    const results = analyzeZambdas(selected);
    if (flags.has('--json')) console.log(JSON.stringify(Object.fromEntries(results)));
    else if (flags.has('--role')) {
      for (const zambda of selected) {
        const result = results.get(zambda.key)!;
        console.log(JSON.stringify({ [zambda.key]: { accessPolicy: policyOf(result) } }, null, 2));
        if (result.unresolved.length > 0) {
          console.error(`${zambda.key}: ${result.unresolved.length} unresolved requests; this policy is incomplete.`);
        }
      }
    } else selected.forEach((zambda) => printZambda(zambda, results.get(zambda.key)!, flags.has('--explain')));
  }
}

if (require.main === module) main();
