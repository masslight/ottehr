/**
 * Prints the FHIR permissions the analyzer derives for zambdas (see analyzer.ts).
 *
 *   npm run zambda-permissions -- GET-APPOINTMENTS            the permission set of one or more zambdas, by spec key
 *   npm run zambda-permissions -- GET-APPOINTMENTS --explain  …and the code each permission comes from
 *   npm run zambda-permissions -- GET-APPOINTMENTS --json     …as JSON, findings and unresolved sites included
 *   npm run zambda-permissions -- --check                     compare every zambda that has an execution role with it
 *   npm run zambda-permissions -- --all                       how far the analysis gets across every zambda
 *
 * `--check` exits 1 when a role lacks a permission its zambda's code needs, or the code has a request the analyzer
 * could not resolve.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  accessPolicyOf,
  AccessPolicyRule,
  createProgram,
  PermissionSet,
  permissionSetOf,
  ZambdaPermissionAnalyzer,
  ZambdaPermissions,
} from './analyzer';

const ZAMBDAS_DIR = path.resolve(__dirname, '../..');
const REPO_ROOT = path.resolve(ZAMBDAS_DIR, '../..');
const ZAMBDA_SPECS = ['config/oystehr-core/zambdas.json', 'config/billing-app-core/zambdas.json'];
const ROLE_SPECS = ['config/oystehr-core/zambda-roles.json'];

interface ZambdaSpec {
  key: string;
  entryFile: string;
  executionRole?: string;
}

interface RoleSpec {
  accessPolicy: { resource: string[]; action: string[]; effect: string }[];
}

const readJson = (relativePath: string): any => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8'));

export function readZambdaSpecs(): ZambdaSpec[] {
  return ZAMBDA_SPECS.flatMap((specPath) =>
    Object.entries<{ src: string; executionRoleId?: string }>(readJson(specPath).zambdas).map(([key, zambda]) => ({
      key,
      entryFile: path.join(ZAMBDAS_DIR, `${zambda.src}.ts`),
      executionRole: /^#\{ref\/roles\/([^/]+)\/id\}$/.exec(zambda.executionRoleId ?? '')?.[1],
    }))
  );
}

export function readRoles(): Record<string, RoleSpec> {
  return Object.assign({}, ...ROLE_SPECS.map((specPath) => readJson(specPath).roles));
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

/** `FHIR:Search Patient`-style permissions a policy allows. */
export function permissionsAllowedBy(accessPolicy: RoleSpec['accessPolicy'] | AccessPolicyRule[]): Set<string> {
  const allowed = new Set<string>();
  for (const rule of accessPolicy) {
    if (rule.effect !== 'Allow') continue;
    for (const action of rule.action) {
      for (const resource of rule.resource) allowed.add(`${action} ${resource.replace(/^FHIR:/, '')}`);
    }
  }
  return allowed;
}

const flatten = (permissions: PermissionSet): string[] =>
  Object.entries(permissions).flatMap(([action, resourceTypes]) => resourceTypes.map((type) => `${action} ${type}`));

function printZambda(zambda: ZambdaSpec, result: ZambdaPermissions, explain: boolean): void {
  const permissions = permissionSetOf(result.findings);
  console.log(
    `\n${zambda.key}  ${path.relative(ZAMBDAS_DIR, zambda.entryFile)}  (${
      result.declarationsReached
    } declarations reached)`
  );
  for (const [action, resourceTypes] of Object.entries(permissions)) {
    console.log(`  ${action.padEnd(12)} ${resourceTypes.join(', ')}`);
    if (!explain) continue;
    for (const resourceType of resourceTypes) {
      console.log(`    ${resourceType}`);
      const findings = result.findings.filter((f) => f.action === action && f.resourceType === resourceType);
      for (const finding of findings) {
        console.log(`      ${finding.site}  ${finding.how}   via ${finding.reachedThrough.join(' > ')}`);
      }
    }
  }
  const sections: [string, string[]][] = [
    ['unresolved', result.unresolved.map((u) => `${u.site}  ${u.reason}   via ${u.reachedThrough.join(' > ')}`)],
    ['acknowledged as covered', result.acknowledged.map((a) => `${a.site}  ${a.note}`)],
    ['other SDK calls (not mapped to actions)', result.otherSdkCalls.map((c) => `${c.site}  ${c.note}`)],
    ['raw fetch calls (not analyzed)', result.rawFetches],
  ];
  for (const [title, lines] of sections) {
    if (lines.length === 0) continue;
    console.log(`  ${title}:`);
    [...new Set(lines)].forEach((line) => console.log(`    ${line}`));
  }
}

function check(zambdas: ZambdaSpec[]): boolean {
  const withRole = zambdas.filter((zambda) => zambda.executionRole);
  const roles = readRoles();
  const results = analyzeZambdas(withRole);
  let ok = true;
  for (const zambda of withRole) {
    const result = results.get(zambda.key)!;
    const role = roles[zambda.executionRole!];
    const allowed = permissionsAllowedBy(role?.accessPolicy ?? []);
    const needed = permissionsAllowedBy(accessPolicyOf(permissionSetOf(result.findings)));
    const missing = [...needed].filter((permission) => !allowed.has(permission)).sort();
    const unused = [...allowed].filter((permission) => !needed.has(permission)).sort();
    console.log(`\n${zambda.key} -> ${zambda.executionRole}`);
    console.log(`  the code needs ${needed.size} permissions, the role allows ${allowed.size}`);
    if (missing.length > 0) console.log(`  MISSING from the role:\n    ${missing.join('\n    ')}`);
    if (unused.length > 0) console.log(`  allowed but not found in the code:\n    ${unused.join('\n    ')}`);
    if (result.unresolved.length > 0) {
      console.log(
        `  UNRESOLVED requests:\n    ${result.unresolved.map((u) => `${u.site}  ${u.reason}`).join('\n    ')}`
      );
    }
    if (missing.length > 0 || result.unresolved.length > 0) ok = false;
  }
  return ok;
}

const UNRESOLVED_KINDS: [string, RegExp][] = [
  ['an _include whose targets are not in INCLUDE_TARGETS', /has no known target types/],
  ['a request in a generic helper (needs @fhirPermission)', /the type checker cannot narrow/],
  ['a bundle entry with a url or method built at runtime', /^bundle entry with/],
  ['an _include built at runtime', /with a value that is not a literal/],
  ['a tagged helper passed as a value', /used here as a value/],
];

const kindOf = (reason: string): string => UNRESOLVED_KINDS.find(([, pattern]) => pattern.test(reason))?.[0] ?? reason;

function summarize(zambdas: ZambdaSpec[]): void {
  const present = zambdas.filter((zambda) => fs.existsSync(zambda.entryFile));
  const results = [...analyzeZambdas(present).values()];
  const complete = results.filter((result) => result.unresolved.length === 0);
  const count = <T>(items: T[]): Map<T, number> =>
    items.reduce((counts, item) => counts.set(item, (counts.get(item) ?? 0) + 1), new Map<T, number>());
  const top = (counts: Map<string, number>, n: number): string[] =>
    [...counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([key, value]) => `${String(value).padStart(5)}  ${key}`);
  const setOf = (result: ZambdaPermissions): string => flatten(permissionSetOf(result.findings)).join('|');
  const sizes = results.map((result) => flatten(permissionSetOf(result.findings)).length).sort((a, b) => a - b);
  const readOnly = results.filter((r) =>
    r.findings.every((f) => f.action === 'FHIR:Search' || f.action === 'FHIR:Read')
  );

  console.log(`zambdas analyzed                          ${present.length} (of ${zambdas.length} in the specs)`);
  console.log(`  every request resolved                  ${complete.length}`);
  console.log(`  at least one unresolved                 ${present.length - complete.length}`);
  console.log(`  search and read only                    ${readOnly.length}`);
  console.log(`distinct permission sets                  ${new Set(results.map(setOf)).size}`);
  console.log(`  among the fully resolved                ${new Set(complete.map(setOf)).size}`);
  console.log(
    `permissions per zambda, min/median/max    ${sizes[0]} / ${sizes[sizes.length >> 1]} / ${sizes[sizes.length - 1]}`
  );

  const reasonOfSite = new Map(results.flatMap((result) => result.unresolved.map((u) => [u.site, u.reason] as const)));
  const sitesOf = (result: ZambdaPermissions): string[] => [...new Set(result.unresolved.map((u) => u.site))];
  console.log(`\nunresolved sites, ${reasonOfSite.size} distinct, by what stops the analyzer:`);
  console.log(`  sites  zambdas  only this   kind`);
  for (const [kind] of UNRESOLVED_KINDS) {
    const sites = [...reasonOfSite.values()].filter((reason) => kindOf(reason) === kind).length;
    const affected = results.filter((result) => result.unresolved.some((u) => kindOf(u.reason) === kind));
    const onlyThis = affected.filter((result) => result.unresolved.every((u) => kindOf(u.reason) === kind));
    console.log(
      `  ${String(sites).padStart(5)}  ${String(affected.length).padStart(7)}  ${String(onlyThis.length).padStart(
        9
      )}   ${kind}`
    );
  }
  const unknownIncludes = new Set(
    [...reasonOfSite.values()].map((reason) => /^_include=(\S+) has no known/.exec(reason)?.[1])
  );
  unknownIncludes.delete(undefined);
  console.log(`  distinct _include values not in INCLUDE_TARGETS: ${unknownIncludes.size}`);

  console.log(`\nunresolved sites that reach the most zambdas:`);
  const reach = count(results.flatMap(sitesOf));
  top(new Map([...reach].map(([site, n]) => [`${site}  ${reasonOfSite.get(site)}`, n])), 12).forEach((line) =>
    console.log(line)
  );

  console.log(`\ncalls to other Oystehr services (no action mapped yet), by zambdas reaching them:`);
  top(count(results.flatMap((result) => [...new Set(result.otherSdkCalls.map((c) => c.note))])), 50).forEach((line) =>
    console.log(line)
  );

  console.log(`\nraw fetch calls (not analyzed), by zambdas reaching them:`);
  top(count(results.flatMap((result) => [...new Set(result.rawFetches)])), 12).forEach((line) => console.log(line));
}

function main(): void {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((arg) => arg.startsWith('--')));
  const keys = args.filter((arg) => !arg.startsWith('--'));
  const zambdas = readZambdaSpecs();

  if (flags.has('--check')) {
    process.exit(check(zambdas) ? 0 : 1);
  } else if (flags.has('--all')) {
    summarize(zambdas);
  } else {
    const selected = keys.map((key) => {
      const zambda = zambdas.find((candidate) => candidate.key === key);
      if (!zambda) throw new Error(`No zambda with the key ${key} in ${ZAMBDA_SPECS.join(' or ')}.`);
      return zambda;
    });
    if (selected.length === 0)
      throw new Error('Usage: npm run zambda-permissions -- <ZAMBDA-KEY>... [--explain | --json] | --check | --all');
    const results = analyzeZambdas(selected);
    if (flags.has('--json')) console.log(JSON.stringify(Object.fromEntries(results)));
    else selected.forEach((zambda) => printZambda(zambda, results.get(zambda.key)!, flags.has('--explain')));
  }
}

if (require.main === module) main();
