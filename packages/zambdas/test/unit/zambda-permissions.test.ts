import { execFileSync } from 'node:child_process';
import path from 'node:path';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';
import zambdaRolesSpec from '../../../../config/oystehr-core/zambda-roles.json';
import {
  accessPolicyOf,
  createProgram,
  permissionSetOf,
  ZambdaPermissionAnalyzer,
  ZambdaPermissions,
} from '../../scripts/zambda-permissions/analyzer';

const ZAMBDAS_DIR = path.resolve(__dirname, '../..');
const TSCONFIG = path.join(ZAMBDAS_DIR, 'tsconfig.json');

// Handlers that exist only here, compiled as if they lived in src/ so that their imports of the SDK and the FHIR
// types resolve the way a zambda's do.
const FIXTURE_DIR = path.join(ZAMBDAS_DIR, 'src/__zambda_permissions_fixture__');

const HELPERS = `
import Oystehr, { FhirSearchParams } from '@oystehr/sdk';
import { Appointment, Coverage, FhirResource, Slot } from 'fhir/r4b';

declare const oystehr: Oystehr;

export const searchCoverage = () => oystehr.fhir.search<Coverage>({ resourceType: 'Coverage' });
export const findCoverage = () => searchCoverage();

export const readAppointment = (id: string) => oystehr.fhir.get<Appointment>({ resourceType: 'Appointment', id });

export const neverReferenced = () => oystehr.fhir.delete({ resourceType: 'Task', id: '1' });

export const lookups = {
  slots: () => oystehr.fhir.search<Slot>({ resourceType: 'Slot' }),
};

/** @fhirPermission FHIR:Search resourceType */
export const buildSearchUrl = (resourceType: string, query: string): string => \`\${resourceType}?\${query}\`;

/** @fhirPermission FHIR:Search searchParams */
export function searchAll<T extends FhirResource>(searchParams: FhirSearchParams<T>) {
  return oystehr.fhir.search<T>(searchParams);
}

export function untaggedSearchAll<T extends FhirResource>(searchParams: FhirSearchParams<T>) {
  return oystehr.fhir.search<T>(searchParams);
}
`;

const HANDLERS = `
import Oystehr, { BatchInputRequest } from '@oystehr/sdk';
import { Appointment, Coverage, Encounter, FhirResource, Location, Patient, Practitioner, Task } from 'fhir/r4b';
import { buildSearchUrl, findCoverage, lookups, readAppointment, searchAll, untaggedSearchAll } from './helpers';

declare const oystehr: Oystehr;

export const sdkCalls = async (kind: 'Location' | 'Practitioner', patient: Patient): Promise<void> => {
  await oystehr.fhir.search<Patient>({ resourceType: 'Patient', params: [{ name: 'name', value: 'x' }] });
  await oystehr.fhir.search({ resourceType: 'Slot' });
  await oystehr.fhir.get<Location | Practitioner>({ resourceType: kind, id: '1' });
  await oystehr.fhir.create<Task>({ resourceType: 'Task', status: 'requested', intent: 'order' });
  await oystehr.fhir.update(patient);
  await oystehr.fhir.patch<Encounter>({ resourceType: 'Encounter', id: '1', operations: [] });
  await oystehr.fhir.delete({ resourceType: 'Observation', id: '1' });
  await oystehr.fhir.history<Patient>({ resourceType: 'Patient', id: '1' });
  oystehr.fhir.formatHumanName({ family: 'x' });
};

export const reachesHelpers = async (ids: string[]): Promise<void> => {
  await findCoverage();
  await Promise.all(ids.map(readAppointment));
  await lookups.slots();
};

export const includes = async (id: string): Promise<void> => {
  await oystehr.fhir.search<Appointment>({
    resourceType: 'Appointment',
    params: [
      { name: '_include', value: 'Appointment:patient' },
      { name: '_include:iterate', value: 'Encounter:subject:Group' },
      { name: '_revinclude', value: 'Encounter:appointment' },
      { name: '_revinclude:iterate', value: 'QuestionnaireResponse:encounter' },
      { name: '_include', value: 'Appointment:slot' },
      { name: '_include', value: \`Appointment:\${id}\` },
    ],
  });
  await oystehr.fhir.batch({
    requests: [{ method: 'GET', url: \`Task?_revinclude=Provenance:target&patient=\${id}\` }],
  });
};

export const bundleEntries = async (encounter: Encounter, id: string, url: string): Promise<void> => {
  const task: Task = { resourceType: 'Task', status: 'requested', intent: 'order' };
  const requests: BatchInputRequest<FhirResource>[] = [
    { method: 'GET', url: '/Patient?name=x' },
    { method: 'GET', url: \`/Location/\${id}\` },
    { method: 'POST', url: '/Task', resource: task },
    { method: 'PUT', url: \`/\${encounter.resourceType}/\${encounter.id}\`, resource: encounter },
    { method: 'PATCH', url: \`/Appointment/\${id}\`, operations: [] },
    { method: 'DELETE', url: \`/Slot/\${id}\` },
    { method: 'GET', url },
    // zambda-permissions: covered -- the caller only passes Coverage searches
    { method: 'GET', url: url.trim() },
  ];
  await oystehr.fhir.transaction({ requests });
};

export const taggedHelpers = async (): Promise<void> => {
  buildSearchUrl('Observation', 'code=x');
  await searchAll<Coverage>({ resourceType: 'Coverage' });
};

export const genericWithoutTag = async (): Promise<void> => {
  await untaggedSearchAll<Coverage>({ resourceType: 'Coverage' });
};

export const taggedHelperMisuse = (resourceTypes: string[]): string[] => {
  const build = buildSearchUrl;
  return resourceTypes.map((resourceType) => build(resourceType, ''));
};

export const otherCalls = async (): Promise<void> => {
  await oystehr.z3.listBuckets();
  await fetch('https://example.com');
};
`;

const FIXTURE_FILES = new Map([
  [path.join(FIXTURE_DIR, 'helpers.ts'), HELPERS],
  [path.join(FIXTURE_DIR, 'handlers.ts'), HANDLERS],
]);
const HANDLERS_FILE = path.join(FIXTURE_DIR, 'handlers.ts');

const lineOf = (source: string, text: string): number => source.slice(0, source.indexOf(text)).split('\n').length;

describe('ZambdaPermissionAnalyzer', () => {
  let program: ts.Program;
  let analyzer: ZambdaPermissionAnalyzer;

  const analyze = (handler: string): ZambdaPermissions => analyzer.analyze(HANDLERS_FILE, handler);

  beforeAll(() => {
    program = createProgram([HANDLERS_FILE], TSCONFIG, (options) => {
      const host = ts.createCompilerHost(options);
      const onDisk = { ...host };
      host.fileExists = (file) => FIXTURE_FILES.has(file) || onDisk.fileExists(file);
      host.readFile = (file) => FIXTURE_FILES.get(file) ?? onDisk.readFile(file);
      host.directoryExists = (directory) => directory === FIXTURE_DIR || !!onDisk.directoryExists?.(directory);
      host.getSourceFile = (file, languageVersion, ...rest) =>
        FIXTURE_FILES.has(file)
          ? ts.createSourceFile(file, FIXTURE_FILES.get(file)!, languageVersion)
          : onDisk.getSourceFile(file, languageVersion, ...rest);
      return host;
    });
    analyzer = new ZambdaPermissionAnalyzer(program, {
      rootDir: ZAMBDAS_DIR,
      includeTargets: { 'Appointment:patient': ['Patient'] },
    });
  }, 120_000);

  it('analyzes handlers that compile', () => {
    const errors = [...FIXTURE_FILES.keys()].flatMap((file) =>
      ts.getPreEmitDiagnostics(program, program.getSourceFile(file))
    );
    expect(errors.map((error) => ts.flattenDiagnosticMessageText(error.messageText, '\n'))).toEqual([]);
  });

  it('reads the action and the resource type of each SDK call from its argument', () => {
    const result = analyze('sdkCalls');

    expect(permissionSetOf(result.findings)).toEqual({
      'FHIR:Search': ['Patient', 'Slot'],
      'FHIR:Read': ['Location', 'Practitioner'],
      'FHIR:Create': ['Task'],
      'FHIR:Update': ['Encounter', 'Patient'],
      'FHIR:Delete': ['Observation'],
      'FHIR:History': ['Patient'],
    });
    expect(result.unresolved).toEqual([]);
  });

  it('follows calls, callbacks and object members, and nothing the handler does not reference', () => {
    const result = analyze('reachesHelpers');

    expect(permissionSetOf(result.findings)).toEqual({
      'FHIR:Search': ['Coverage', 'Slot'],
      'FHIR:Read': ['Appointment'],
    });
    expect(result.findings.find((finding) => finding.resourceType === 'Coverage')).toMatchObject({
      site: `src/__zambda_permissions_fixture__/helpers.ts:${lineOf(HELPERS, 'export const searchCoverage')}`,
      how: 'fhir.search',
      reachedThrough: ['reachesHelpers', 'findCoverage', 'searchCoverage'],
    });
  });

  it('adds what a search includes, and reports an include it cannot resolve', () => {
    const result = analyze('includes');

    expect(permissionSetOf(result.findings)).toEqual({
      'FHIR:Search': ['Appointment', 'Encounter', 'Group', 'Patient', 'Provenance', 'QuestionnaireResponse', 'Task'],
    });
    expect(result.unresolved.map((site) => site.reason)).toEqual([
      '_include=Appointment:slot has no known target types (add it to INCLUDE_TARGETS)',
      "'_include' with a value that is not a literal",
    ]);
  });

  it('reads bundle entries from their method and url, and takes a marked entry as covered', () => {
    const result = analyze('bundleEntries');

    expect(permissionSetOf(result.findings)).toEqual({
      'FHIR:Search': ['Patient'],
      'FHIR:Read': ['Location'],
      'FHIR:Create': ['Task'],
      'FHIR:Update': ['Appointment', 'Encounter'],
      'FHIR:Delete': ['Slot'],
    });
    expect(result.unresolved).toEqual([
      {
        site: `src/__zambda_permissions_fixture__/handlers.ts:${lineOf(HANDLERS, "{ method: 'GET', url },")}`,
        reason: 'bundle entry with a url that is not a literal',
        reachedThrough: ['bundleEntries'],
      },
    ]);
    expect(result.acknowledged.map((site) => site.note)).toEqual([
      'bundle entry with a url that is not a literal: the caller only passes Coverage searches',
    ]);
  });

  it('reads the resource type of a tagged helper at each call, not inside it', () => {
    const result = analyze('taggedHelpers');

    expect(permissionSetOf(result.findings)).toEqual({ 'FHIR:Search': ['Coverage', 'Observation'] });
    expect(result.findings.map((finding) => finding.how).sort()).toEqual(['buildSearchUrl()', 'searchAll()']);
    expect(result.unresolved).toEqual([]);
  });

  it('reports a generic helper that is not tagged', () => {
    const result = analyze('genericWithoutTag');

    expect(result.findings).toEqual([]);
    expect(result.unresolved).toEqual([
      {
        site: `src/__zambda_permissions_fixture__/helpers.ts:${
          lineOf(HELPERS, 'export function untaggedSearchAll') + 1
        }`,
        reason: 'fhir.search on a resource type the type checker cannot narrow',
        reachedThrough: ['genericWithoutTag', 'untaggedSearchAll'],
      },
    ]);
  });

  it('reports a tagged helper whose resource type it cannot read', () => {
    const result = analyze('taggedHelperMisuse');

    expect(result.findings).toEqual([]);
    expect(result.unresolved.map((site) => site.reason)).toEqual([
      'buildSearchUrl is tagged @fhirPermission but used here as a value, not called',
    ]);
  });

  it('lists calls to other services and raw fetches without mapping them', () => {
    const result = analyze('otherCalls');

    expect(result.findings).toEqual([]);
    expect(result.otherSdkCalls.map((call) => call.note)).toEqual(['z3.listBuckets']);
    expect(result.rawFetches).toHaveLength(1);
  });

  it('fails on an export the file does not have', () => {
    expect(() => analyze('missing')).toThrow('has no export named "missing"');
  });
});

describe('accessPolicyOf', () => {
  it('writes one rule per set of actions, and lets a role read what it may search', () => {
    const permissions = permissionSetOf([
      { action: 'FHIR:Search', resourceType: 'Patient' },
      { action: 'FHIR:Search', resourceType: 'Appointment' },
      { action: 'FHIR:Read', resourceType: 'Location' },
      { action: 'FHIR:Update', resourceType: 'Appointment' },
    ]);

    expect(accessPolicyOf(permissions)).toEqual([
      { resource: ['FHIR:Appointment'], action: ['FHIR:Search', 'FHIR:Read', 'FHIR:Update'], effect: 'Allow' },
      { resource: ['FHIR:Location'], action: ['FHIR:Read'], effect: 'Allow' },
      { resource: ['FHIR:Patient'], action: ['FHIR:Search', 'FHIR:Read'], effect: 'Allow' },
    ]);
    expect(accessPolicyOf(permissions, { searchImpliesRead: false })).toContainEqual({
      resource: ['FHIR:Patient'],
      action: ['FHIR:Search'],
      effect: 'Allow',
    });
  });
});

/**
 * The analyzer against the one role that was worked out by hand: ZAMBDA_GET_APPOINTMENTS, which
 * get-appointments-execution-role.test.ts holds to exactly what the handler was recorded reading.
 */
describe('the permissions derived for get-appointments', () => {
  let result: ZambdaPermissions;
  const searched = (): string[] => permissionSetOf(result.findings)['FHIR:Search'] ?? [];
  const roleResourceTypes = zambdaRolesSpec.roles.ZAMBDA_GET_APPOINTMENTS.accessPolicy
    .flatMap((rule) => rule.resource)
    .map((resource) => resource.replace(/^FHIR:/, ''))
    .sort();

  beforeAll(() => {
    // In a process of its own: the program of a real handler does not fit a test worker's heap.
    const output = execFileSync(
      process.execPath,
      ['--max-old-space-size=2048', '-r', 'tsx/cjs', 'scripts/zambda-permissions/cli.ts', 'GET-APPOINTMENTS', '--json'],
      { cwd: ZAMBDAS_DIR, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' }, maxBuffer: 64 * 1024 * 1024 }
    );
    result = JSON.parse(output)['GET-APPOINTMENTS'];
  }, 180_000);

  it('resolve every request the handler can make', () => {
    expect(result.unresolved).toEqual([]);
  });

  it('are reads only', () => {
    expect(Object.keys(permissionSetOf(result.findings))).toEqual(['FHIR:Search', 'FHIR:Read']);
  });

  it('cover every resource type of the hand-written role', () => {
    expect(roleResourceTypes.filter((resourceType) => !searched().includes(resourceType))).toEqual([]);
  });

  // getActorParamsForAppointmentQueryInput can look up a HealthcareService's members, through PractitionerRole.
  // The handler only ever asks it for a Location or a Practitioner, which the analyzer cannot know: it counts what
  // the code could do. When that branch goes, or the role is generated instead of written, this goes with it.
  it('add only what a branch the handler never takes would read', () => {
    expect(searched().filter((resourceType) => !roleResourceTypes.includes(resourceType))).toEqual([
      'PractitionerRole',
    ]);
    expect(result.findings.filter((finding) => finding.resourceType === 'PractitionerRole')).toMatchObject([
      {
        how: '_revinclude=PractitionerRole:service',
        reachedThrough: ['index', 'getAppointmentQueryInput', 'getActorParamsForAppointmentQueryInput'],
      },
    ]);
  });

  it('read single resources only to find a timezone', () => {
    const reads = result.findings.filter((finding) => finding.action === 'FHIR:Read');
    expect([...new Set(reads.map((finding) => finding.resourceType))].sort()).toEqual([
      'HealthcareService',
      'Location',
      'Practitioner',
    ]);
    expect(new Set(reads.map((finding) => finding.reachedThrough.join(' > ')))).toEqual(
      new Set(['index > getTimezone'])
    );
  });

  it('take the tracking board batch as covered by the searches buildSearchUrl builds', () => {
    expect(result.acknowledged).toHaveLength(1);
    expect(result.acknowledged[0].site).toMatch(/^src\/ehr\/get-appointments\/batch-search\.ts:\d+$/);
    const built = result.findings.filter((finding) => finding.how === 'buildSearchUrl()');
    expect(built.map((finding) => finding.resourceType).sort()).toEqual([
      'DeviceRequest',
      'MedicationAdministration',
      'MedicationRequest',
      'Observation',
      'ServiceRequest',
    ]);
  });
});
