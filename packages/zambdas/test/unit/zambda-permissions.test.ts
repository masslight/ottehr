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
import {
  decidingPropertyOf,
  permissionsGiven,
  servicePermissionsOf,
} from '../../scripts/zambda-permissions/sdk-permissions';

const ZAMBDAS_DIR = path.resolve(__dirname, '../..');
const TSCONFIG = path.join(ZAMBDAS_DIR, 'tsconfig.json');

// Handlers that exist only here, compiled as if they lived in src/ so that their imports of the SDK and the FHIR
// types resolve the way a zambda's do.
const FIXTURE_DIR = path.join(ZAMBDAS_DIR, 'src/__zambda_permissions_fixture__');
const FIXTURE = 'src/__zambda_permissions_fixture__';

const HELPERS = `
import Oystehr, { BatchInputPatchRequest, BatchInputPostRequest, FhirSearchParams } from '@oystehr/sdk';
import { Appointment, Coverage, FhirResource, Slot } from 'fhir/r4b';

declare const oystehr: Oystehr;

export const searchCoverage = () => oystehr.fhir.search<Coverage>({ resourceType: 'Coverage' });
export const findCoverage = () => searchCoverage();

export const readAppointment = (id: string) => oystehr.fhir.get<Appointment>({ resourceType: 'Appointment', id });

export const neverReferenced = () => oystehr.fhir.delete({ resourceType: 'Task', id: '1' });

// Stands in for getAuth0Token, the one function a zambda's own token comes from.
export const mintToken = async (): Promise<string> => 'token';
export const keptToken = async (kept: string): Promise<string> => kept || mintToken();

export const lookups = {
  slots: () => oystehr.fhir.search<Slot>({ resourceType: 'Slot' }),
};

/** @fhirPermission FHIR:Search resourceType */
export const buildSearchUrl = (resourceType: string, query: string): string => \`\${resourceType}?\${query}\`;

export function searchAll<T extends FhirResource>(searchParams: FhirSearchParams<T>) {
  return oystehr.fhir.search<T>(searchParams);
}

// The request is two calls below the code that names the resource type, and inside a callback.
export async function everyPage<T extends FhirResource>(searchParams: FhirSearchParams<T>, pages = 1) {
  const results = await Promise.all([...Array(pages)].map(() => searchAll<T>({ ...searchParams })));
  return results.flatMap((bundle) => bundle.unbundle());
}

export const findById = <T extends FhirResource>(resourceType: T['resourceType'], id: string) =>
  oystehr.fhir.get<T>({ resourceType, id });

export const readKind = (kind: 'Location' | 'Practitioner') => findById(kind, '1');

export const patchEntry = (resourceType: string, id: string): BatchInputPatchRequest<FhirResource> => ({
  method: 'PATCH',
  url: \`/\${resourceType}/\${id}\`,
  operations: [],
});

export const saveEntry = <F extends FhirResource>(resource: F, withHistory?: F): BatchInputPostRequest<F>[] => [
  { method: 'POST', url: \`/\${resource.resourceType}\`, resource },
  ...(withHistory ? [{ method: 'POST' as const, url: \`/\${withHistory.resourceType}\`, resource: withHistory }] : []),
];

export const searchWith = (resourceType: 'Appointment' | 'Encounter', include: string) =>
  oystehr.fhir.search({ resourceType, params: [{ name: '_include', value: include }] });
`;

const HANDLERS = `
import Oystehr, { BatchInputRequest } from '@oystehr/sdk';
import { Appointment, Coverage, Encounter, FhirResource, Location, Patient, Practitioner, Slot, Task } from 'fhir/r4b';
import { z } from 'zod';
import {
  buildSearchUrl,
  keptToken,
  everyPage,
  findById,
  findCoverage,
  lookups,
  patchEntry,
  readAppointment,
  readKind,
  saveEntry,
  searchAll,
  searchWith,
} from './helpers';

declare const oystehr: Oystehr;
declare const secrets: Record<string, string>;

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
      { name: '_include', value: 'DocumentReference:related' },
      { name: '_include', value: \`Appointment:\${id}\` },
      { name: '_has:Communication:subject:status', value: 'completed' },
      { name: 'patient:Patient.name', value: 'x' },
    ],
  });
  await oystehr.fhir.batch({
    requests: [{ method: 'GET', url: \`Task?_revinclude=Provenance:target&patient=\${id}\` }],
  });
  await oystehr.fhir.search({ resourceType: 'DocumentReference', params: [{ name: 'related.status', value: 'x' }] });
};

export const includeEverything = async (): Promise<void> => {
  await oystehr.fhir.search({ resourceType: 'Encounter', params: [{ name: '_include', value: '*' }] });
};

export const includeEveryReferenceOf = async (): Promise<void> => {
  await oystehr.fhir.search({ resourceType: 'Appointment', params: [{ name: '_include', value: 'Appointment:*' }] });
};

export const bundleEntries = async (encounter: Encounter, id: string): Promise<void> => {
  const url: string = JSON.parse(id);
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

// The resource type is written here, and the request is made in a helper that is given it.
export const throughHelpers = async (byPatient: boolean, id: string): Promise<void> => {
  await searchAll<Coverage>({ resourceType: 'Coverage' });
  await everyPage<Slot>({ resourceType: 'Slot', params: [] });
  await findById<Location>('Location', id);

  const kind = 'Task' as const;
  await findById(kind, id);
  await findById(byPatient ? 'Patient' : 'Practitioner', id);
  await Promise.all((['Encounter', 'Appointment'] as const).map((each) => findById(each, id)));

  const query = { resourceType: 'Observation' as const, params: [] };
  await searchAll(query);
  buildSearchUrl('Communication', 'status=completed');
};

export const entriesFromHelpers = async (id: string, task: Task, appointment: Appointment): Promise<void> => {
  const requests: BatchInputRequest<FhirResource>[] = [patchEntry('Claim', id), ...saveEntry(task)];
  if (id) requests.push(patchEntry('Invoice', id));
  await oystehr.fhir.transaction({ requests });

  const created: FhirResource[] = [];
  created.push(appointment);
  await Promise.all(created.map((resource) => oystehr.fhir.create(resource)));
};

export const includeFromCaller = async (): Promise<void> => {
  await searchWith('Encounter', 'Encounter:appointment');
};

// A helper handed on as a value is called where its arguments cannot be read.
export const handedOn = async (kinds: ('Location' | 'Practitioner')[]): Promise<FhirResource[]> => {
  const finders = [findById];
  await Promise.all(kinds.map(readKind));
  return Promise.all(finders.map((find) => find(JSON.parse(kinds[0]), '1')));
};

export const runtimeTypes = async (body: string): Promise<void> => {
  const stored: FhirResource[] = JSON.parse(body);
  await findById(stored[0].resourceType, '1');
  await oystehr.fhir.search({ resourceType: JSON.parse(body).type });
  await Promise.all(stored.map((resource) => oystehr.fhir.update(resource)));
};

// UPDATE-BILLING-CLAIM's shape: the request body is parsed as every kind of update, and only the Claim kind has a
// provider. The parameter that has seen the narrowing to Claim is the one that says what the provider's type can be.
const ProviderUpdateSchema = z.discriminatedUnion('resourceType', [
  z.object({
    resourceType: z.literal('Claim'),
    fields: z.object({ provider: z.object({ type: z.enum(['Practitioner', 'Organization']), id: z.string() }) }),
  }),
  z.object({ resourceType: z.literal('Coverage'), fields: z.object({ order: z.number() }) }),
]);
type ProviderUpdate = z.infer<typeof ProviderUpdateSchema>;

const copyProvider = (kind: 'Practitioner' | 'Organization' | 'Location', id: string) => findById(kind, id);
const updateClaim = (update: Extract<ProviderUpdate, { resourceType: 'Claim' }>) =>
  copyProvider(update.fields.provider.type, update.fields.provider.id);
const performUpdate = (update: ProviderUpdate) => (update.resourceType === 'Claim' ? updateClaim(update) : undefined);

export const narrowedOnTheWay = async (body: string): Promise<void> => {
  await performUpdate(ProviderUpdateSchema.parse(JSON.parse(body)));
};

export const friendlyPatientId = async (id: string): Promise<void> => {
  await oystehr.fhir.generateFriendlyPatientId({ id });
};

// A type only known at runtime by design, granted on every type by a comment.
export const onAnyType = async (body: string): Promise<void> => {
  const { type } = JSON.parse(body);
  // zambda-permissions: any-type -- the caller names the type to search
  await oystehr.fhir.search({ resourceType: type });
  // zambda-permissions: any-type -- the caller names the type to read
  await oystehr.fhir.get({ resourceType: type, id: '1' });
};

export const anyTypeOnAWrite = async (resource: FhirResource): Promise<void> => {
  // zambda-permissions: any-type -- not something this can grant
  await oystehr.fhir.update(resource);
};

// The request is made on what the handler itself is passed.
export async function onItsInput(input: { resourceType: 'Patient' | 'RelatedPerson'; anything: FhirResource }) {
  await oystehr.fhir.get({ resourceType: input.resourceType, id: '1' });
  await oystehr.fhir.delete({ resourceType: input.anything.resourceType, id: '1' });
}

export const otherServices = async (id: string): Promise<void> => {
  await oystehr.z3.listBuckets();
  await oystehr.zambda.execute({ id: 'send-fax' });
  await oystehr.zambda.execute({ id });
  await oystehr.z3.uploadFile({ bucketName: 'b', 'objectPath+': 'p', file: new Blob([]) });
  oystehr.rcm.constructPayerUrl({ id: '1' });
};

// What these calls need is in their argument, which a helper is passed by its callers.
const invoke = (id: string, input: { patientId?: string }) => oystehr.zambda.execute({ id, ...input });
const listPayers = (input: { search?: string }) => oystehr.zambda.execute({ id: 'list-payers', ...input });
const presigned = (objectPath: string, action: 'upload' | 'download' = 'download') =>
  oystehr.z3.getPresignedUrl({ bucketName: 'b', 'objectPath+': objectPath, action });

export const servicesByArgument = async (body: string): Promise<void> => {
  await invoke('get-names', {});
  await listPayers({ search: body });
  await presigned('a.pdf');
};

export const servicesByRuntimeArgument = async (body: string): Promise<void> => {
  const { id, action } = JSON.parse(body);
  await invoke(id, {});
  await presigned('a.pdf', action);
  await oystehr.z3.getPresignedUrl({ bucketName: 'b', 'objectPath+': 'c.pdf', action: 'upload' });
};

export const fetches = async (token: string, upload: string): Promise<void> => {
  const projectApi = secrets.PROJECT_API;
  const headers = { Authorization: \`Bearer \${token}\` };
  await fetch(\`\${projectApi}/user/\${token}\`, { method: 'GET', headers });
  await fetch('https://third.party/api', { headers: { authorization: token } });
  await fetch(upload, { headers });
  await fetch(upload, { method: 'PUT', body: 'x' });
  await fetch('https://example.com');
};

declare const queued: { request: Request };

export const requests = async (token: string): Promise<void> => {
  const send = (request: Request): Promise<Response> => fetch(request);
  await send(new Request(\`\${secrets.PROJECT_API}/user\`, { headers: { Authorization: token } }));
  const thirdParty = new Request('https://third.party/api', { headers: { Authorization: token } });
  await fetch(thirdParty);
  await fetch(new Request('https://example.com/public'));
  await fetch(queued.request);
};

export const asksForItsToken = async () => (await keptToken('')).length;
export const asksForNothing = async () => 'ok';
`;

const FIXTURE_FILES = new Map([
  [path.join(FIXTURE_DIR, 'helpers.ts'), HELPERS],
  [path.join(FIXTURE_DIR, 'handlers.ts'), HANDLERS],
]);
const HANDLERS_FILE = path.join(FIXTURE_DIR, 'handlers.ts');

const lineOf = (source: string, text: string): number => source.slice(0, source.indexOf(text)).split('\n').length;
const inHandlers = (text: string): string => `${FIXTURE}/handlers.ts:${lineOf(HANDLERS, text)}`;
const inHelpers = (text: string): string => `${FIXTURE}/helpers.ts:${lineOf(HELPERS, text)}`;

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
      ownTokenSource: { file: `${FIXTURE}/helpers.ts`, name: 'mintToken' },
      referenceTargets: {
        'Appointment:patient': ['Patient', 'Group'],
        'Appointment:slot': ['Slot'],
        'DocumentReference:related': '*',
        'Encounter:appointment': ['Appointment'],
      },
    });
  }, 120_000);

  it('says how a zambda reaches the function its own token comes from, when it does', () => {
    expect(analyze('asksForItsToken').ownToken).toEqual(['asksForItsToken', 'keptToken', 'mintToken']);
    expect(analyze('asksForNothing').ownToken).toBeUndefined();
    expect(analyze('sdkCalls').ownToken).toBeUndefined();
  });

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
    expect(result.untraced).toEqual([]);
  });

  it('takes fhir.generateFriendlyPatientId to read the Patient and update it', () => {
    const result = analyze('friendlyPatientId');

    expect(permissionSetOf(result.findings)).toEqual({ 'FHIR:Read': ['Patient'], 'FHIR:Update': ['Patient'] });
    expect(result.unresolved).toEqual([]);
  });

  it('follows calls, callbacks and object members, and nothing the handler does not reference', () => {
    const result = analyze('reachesHelpers');

    expect(permissionSetOf(result.findings)).toEqual({
      'FHIR:Search': ['Coverage', 'Slot'],
      'FHIR:Read': ['Appointment'],
    });
    expect(result.findings.find((finding) => finding.resourceType === 'Coverage')).toMatchObject({
      site: inHelpers('export const searchCoverage'),
      how: 'fhir.search',
      reachedThrough: ['reachesHelpers', 'findCoverage', 'searchCoverage'],
    });
  });

  describe('for a search', () => {
    let result: ZambdaPermissions;
    beforeAll(() => {
      result = analyze('includes');
    });

    it('adds every type FHIR lets an included reference point at, and every type when that is any', () => {
      const included = result.findings.filter((finding) => finding.how.includes('include='));
      expect(included.map((finding) => `${finding.how} -> ${finding.resourceType}`).sort()).toEqual([
        '_include=Appointment:patient -> Group',
        '_include=Appointment:patient -> Patient',
        '_include=Appointment:slot -> Slot',
        '_include=DocumentReference:related -> *',
        '_include=Encounter:subject:Group -> Group',
        '_revinclude=Encounter:appointment -> Encounter',
        '_revinclude=Provenance:target -> Provenance',
        '_revinclude=QuestionnaireResponse:encounter -> QuestionnaireResponse',
      ]);
    });

    it('adds the types it chains through, and every type for a chain through a reference to anything', () => {
      const chained = result.findings.filter((finding) => finding.how.includes('chain'));
      expect(chained.map((finding) => finding.resourceType).sort()).toEqual(['*', 'Communication', 'Patient']);
    });

    it('grants a search and read on every resource type, and nothing more on any one of them', () => {
      expect(permissionSetOf(result.findings)['FHIR:Search']).toEqual(['*']);
      expect(accessPolicyOf(permissionSetOf(result.findings))).toEqual([
        { resource: ['FHIR:*'], action: ['FHIR:Search', 'FHIR:Read'], effect: 'Allow' },
      ]);
    });

    it('reports only an include whose value is built at runtime', () => {
      expect(result.unresolved.map(({ kind, reason }) => ({ kind, reason }))).toEqual([
        {
          kind: 'include-value',
          reason: '_include=Appointment:${} names no reference the analyzer knows the target types of',
        },
      ]);
    });
  });

  it('takes `_include=*` to bring back any resource type', () => {
    const result = analyze('includeEverything');

    expect(permissionSetOf(result.findings)).toEqual({ 'FHIR:Search': ['*'] });
    expect(result.unresolved).toEqual([]);
  });

  it('takes `_include=Type:*` to bring back what every reference of the type may point at', () => {
    const result = analyze('includeEveryReferenceOf');

    expect(permissionSetOf(result.findings)).toEqual({ 'FHIR:Search': ['Appointment', 'Group', 'Patient', 'Slot'] });
    expect(result.unresolved).toEqual([]);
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
        site: inHandlers("{ method: 'GET', url },"),
        kind: 'entry',
        reason: 'bundle entry with a url that is only known at runtime',
        reachedThrough: ['bundleEntries'],
      },
    ]);
    expect(result.acknowledged.map((site) => site.note)).toEqual([
      'bundle entry with a url that is only known at runtime: the caller only passes Coverage searches',
    ]);
  });

  describe('for a request made by a helper on a type it is given', () => {
    it('reads the type where it is written, however far up the callers that is', () => {
      const result = analyze('throughHelpers');

      expect(permissionSetOf(result.findings)).toEqual({
        'FHIR:Search': ['Communication', 'Coverage', 'Observation', 'Slot'],
        'FHIR:Read': ['Appointment', 'Encounter', 'Location', 'Patient', 'Practitioner', 'Task'],
      });
      expect(result.unresolved).toEqual([]);
      expect(result.untraced).toEqual([]);
    });

    it('reports the call that names the type, and the request it is for', () => {
      const result = analyze('throughHelpers');

      expect(result.findings.find((finding) => finding.resourceType === 'Slot')).toEqual({
        action: 'FHIR:Search',
        resourceType: 'Slot',
        site: inHandlers("await everyPage<Slot>({ resourceType: 'Slot'"),
        how: 'fhir.search',
        origin: inHelpers('return oystehr.fhir.search<T>(searchParams);'),
        reachedThrough: ['throughHelpers'],
      });
    });

    it('reads entries a helper builds, entries pushed into a list, and resources pushed into one', () => {
      const result = analyze('entriesFromHelpers');

      expect(permissionSetOf(result.findings)).toEqual({
        'FHIR:Create': ['Appointment', 'Task'],
        'FHIR:Update': ['Claim', 'Invoice'],
      });
      expect(result.unresolved).toEqual([]);
    });

    it('lists a request on an argument no caller passes, without counting it', () => {
      const result = analyze('entriesFromHelpers');

      // saveEntry's second entry is for withHistory, which this handler never passes.
      expect(result.untraced).toEqual([
        { site: inHelpers("...(withHistory ? [{ method: 'POST' as const"), note: 'POST entry' },
      ]);
    });

    it('reads an include a caller passes', () => {
      const result = analyze('includeFromCaller');

      expect(permissionSetOf(result.findings)).toEqual({ 'FHIR:Search': ['Appointment', 'Encounter'] });
      expect(result.unresolved).toEqual([]);
    });

    it('falls back on what the parameter may be when the helper is handed on, and reports it when that is anything', () => {
      const result = analyze('handedOn');

      expect(permissionSetOf(result.findings)).toEqual({ 'FHIR:Read': ['Location', 'Practitioner'] });
      expect(result.unresolved.map(({ kind, site, origin }) => ({ kind, site, origin }))).toEqual([
        {
          kind: 'indirect',
          site: inHandlers('const finders = [findById];'),
          origin: inHelpers('oystehr.fhir.get<T>({ resourceType, id });'),
        },
      ]);
    });

    it('keeps what a parameter on the way up allows, where a caller further up is too wide to say', () => {
      const result = analyze('narrowedOnTheWay');

      // Not Location, which copyProvider allows but updateClaim never passes; and no runtime type, though the handler
      // passes what it parsed and performUpdate takes every kind of update.
      expect(permissionSetOf(result.findings)).toEqual({ 'FHIR:Read': ['Organization', 'Practitioner'] });
      expect(result.unresolved).toEqual([]);
    });

    it('grants a search or read a comment says may be on any type on every type, and nothing on a write', () => {
      const result = analyze('onAnyType');

      expect(permissionSetOf(result.findings)).toEqual({ 'FHIR:Search': ['*'], 'FHIR:Read': ['*'] });
      expect(accessPolicyOf(permissionSetOf(result.findings))).toEqual([
        { resource: ['FHIR:*'], action: ['FHIR:Search', 'FHIR:Read'], effect: 'Allow' },
      ]);
      expect(result.findings.map((finding) => finding.how)).toContain(
        'fhir.search on any type: the caller names the type to search'
      );
      expect(result.unresolved).toEqual([]);
      expect(() => analyze('anyTypeOnAWrite')).toThrow('only grants a search or read');
    });

    it('reports a type that only exists at runtime, at the call that passes it', () => {
      const result = analyze('runtimeTypes');

      expect(result.findings).toEqual([]);
      expect(result.unresolved.map(({ kind, site, origin }) => ({ kind, site, origin }))).toEqual([
        {
          kind: 'type',
          site: inHandlers("await findById(stored[0].resourceType, '1');"),
          origin: inHelpers('oystehr.fhir.get<T>({ resourceType, id });'),
        },
        { kind: 'type', site: inHandlers('await oystehr.fhir.search({ resourceType: JSON.parse'), origin: undefined },
        { kind: 'type', site: inHandlers('oystehr.fhir.update(resource)'), origin: undefined },
      ]);
    });

    it('takes what the handler itself is passed as its type allows, or as a runtime value', () => {
      const result = analyze('onItsInput');

      expect(permissionSetOf(result.findings)).toEqual({ 'FHIR:Read': ['Patient', 'RelatedPerson'] });
      expect(result.findings.map(({ site, origin }) => ({ site, origin }))).toContainEqual({
        site: inHandlers('export async function onItsInput'),
        origin: inHandlers('await oystehr.fhir.get({ resourceType: input.resourceType'),
      });
      expect(result.unresolved).toEqual([
        {
          kind: 'type',
          site: inHandlers('await oystehr.fhir.delete({ resourceType: input.anything'),
          reason: 'fhir.delete on a value the handler is passed, which is only known at runtime',
          reachedThrough: ['onItsInput'],
        },
      ]);
    });
  });

  it('reads what a call to another service needs from the SDK, and which function it invokes', () => {
    const result = analyze('otherServices');

    expect(result.findings).toEqual([]);
    expect(result.services.map((service) => `${service.how}: ${service.action} on ${service.resource}`)).toEqual([
      'z3.listBuckets: Z3:ListBuckets on Z3:*',
      'zambda.execute: Zambda:InvokeFunction on Zambda:Function:send-fax',
      'z3.uploadFile: Z3:PutObject on Z3:*',
      // The id the handler itself is passed, which is read last: any function.
      'zambda.execute: Zambda:InvokeFunction on Zambda:Function:*',
    ]);
    expect(result.unresolved).toEqual([]);
  });

  it('reads which function a call invokes, and whether a presigned URL uploads, where a helper is passed it', () => {
    const result = analyze('servicesByArgument');
    const needed = (services: ZambdaPermissions['services']): string[] =>
      services.map((service) => `${service.action} on ${service.resource}`).sort();

    // The spread of an input that has no id leaves the id as written; the presigned URL defaults to a download.
    expect(needed(result.services)).toEqual([
      'Z3:GetObject on Z3:*',
      'Zambda:InvokeFunction on Zambda:Function:get-names',
      'Zambda:InvokeFunction on Zambda:Function:list-payers',
    ]);
    expect(result.services.find((service) => service.resource.endsWith('get-names'))).toMatchObject({
      site: inHandlers("await invoke('get-names', {});"),
      origin: inHandlers('oystehr.zambda.execute({ id, ...input })'),
    });
    expect(result.untraced).toEqual([]);

    // A value that only exists at runtime is no gap: the call gets the most it may need.
    const atRuntime = analyze('servicesByRuntimeArgument');
    expect(needed(atRuntime.services)).toEqual([
      'Z3:GetObject on Z3:*',
      'Z3:PutObject on Z3:*',
      'Z3:PutObject on Z3:*',
      'Zambda:InvokeFunction on Zambda:Function:*',
    ]);
    expect(atRuntime.unresolved).toEqual([]);
  });

  it('reports a raw fetch that sends a token to an Oystehr API or to a URL it cannot read, and lists the others', () => {
    const result = analyze('fetches');

    expect(result.fetches.map(({ authorized, destination }) => ({ authorized, destination }))).toEqual([
      { authorized: true, destination: 'oystehr' },
      { authorized: true, destination: 'other' },
      { authorized: true, destination: 'unknown' },
      { authorized: false, destination: 'unknown' },
      { authorized: false, destination: 'other' },
    ]);
    expect(result.unresolved.map(({ kind, site }) => ({ kind, site }))).toEqual([
      { kind: 'raw-request', site: inHandlers('await fetch(`${projectApi}/user/') },
      { kind: 'raw-request', site: inHandlers('await fetch(upload, { headers })') },
    ]);
  });

  it('reads a Request where it is built, not at the fetch that sends it on', () => {
    const result = analyze('requests');

    expect(
      result.fetches.map(({ note, authorized, destination, forwards }) => ({ note, authorized, destination, forwards }))
    ).toEqual([
      { note: 'fetch(request)', authorized: false, destination: 'unknown', forwards: true },
      { note: 'new Request(`${secrets.PROJECT_API}/user`)', authorized: true, destination: 'oystehr' },
      { note: "new Request('https://third.party/api')", authorized: true, destination: 'other' },
      { note: "new Request('https://example.com/public')", authorized: false, destination: 'other' },
      { note: 'fetch(queued.request)', authorized: true, destination: 'unknown' },
    ]);
    // The request sent on is not a gap; the one built with a token for an Oystehr API is, and so is one that
    // was built out of sight.
    expect(result.unresolved.map(({ kind, site }) => ({ kind, site }))).toEqual([
      { kind: 'raw-request', site: inHandlers('await send(new Request(') },
      { kind: 'raw-request', site: inHandlers('await fetch(queued.request)') },
    ]);
  });

  it('fails on an export the file does not have', () => {
    expect(() => analyze('missing')).toThrow('has no export named "missing"');
  });
});

describe('servicePermissionsOf', () => {
  it('reads both ways the SDK documents a requirement', () => {
    expect(
      servicePermissionsOf(
        'fax',
        'send',
        'Send a fax.\n\nAccess Policy Action: `Fax:Send`\nAccess Policy Resource: `Fax:Fax`'
      )
    ).toEqual([{ action: 'Fax:Send', resource: 'Fax:Fax' }]);
    expect(
      servicePermissionsOf(
        'z3',
        'getPresignedUrl',
        'Access Policy Action: `Z3:PutObject` or `Z3:GetObject`\nAccess Policy Resource: `Z3:BucketName:ObjectPath`'
      )
    ).toEqual([
      { action: 'Z3:PutObject', resource: 'Z3:*' },
      { action: 'Z3:GetObject', resource: 'Z3:*' },
    ]);
  });

  it('writes a Z3 resource the SDK documents by its shape as every bucket and object', () => {
    const documented = 'Access Policy Action: `Z3:ListBuckets`\nAccess Policy Resource: `Z3:BucketName`';
    expect(servicePermissionsOf('z3', 'listBuckets', documented)).toEqual([
      { action: 'Z3:ListBuckets', resource: 'Z3:*' },
    ]);
  });

  it('takes m2m.me to need nothing, and gives m2m.get the action Oystehr checks, not the one the SDK names', () => {
    const documented = 'Access Policy Action: `App:GetM2MClient`\nAccess Policy Resource: `IAM:M2MClient`';
    expect(servicePermissionsOf('m2m', 'me', documented)).toEqual([]);
    expect(servicePermissionsOf('m2m', 'get', documented)).toEqual([
      { action: 'IAM:GetM2MClient', resource: 'IAM:M2MClient' },
    ]);
  });

  it('gives a paged list of users or developers what the unpaged list needs, not the action the SDK names', () => {
    // Oystehr has no `Project:ListAllUsers`: it refuses to create a role that names it.
    const documented = 'Access Policy Action: `Project:ListAllUsers`\nAccess Policy Resource: `Project:Settings`';
    expect(servicePermissionsOf('user', 'listV2', documented)).toEqual([
      { action: 'App:ListAllUsers', resource: 'App:User' },
    ]);
    expect(servicePermissionsOf('developer', 'listV2', documented)).toEqual([
      { action: 'IAM:ListAllDevelopers', resource: 'IAM:Developer' },
    ]);
  });

  it('tells a call that needs nothing from one that is not documented', () => {
    expect(servicePermissionsOf('project', 'get', 'This endpoint has no access policy requirements.')).toEqual([]);
    expect(servicePermissionsOf('project', 'get', 'Gets the project.')).toBeUndefined();
  });
});

describe('permissionsGiven', () => {
  const invoke = [{ action: 'Zambda:InvokeFunction', resource: 'Zambda:Function' }];
  const presigned = [
    { action: 'Z3:PutObject', resource: 'Z3:*' },
    { action: 'Z3:GetObject', resource: 'Z3:*' },
  ];

  it('names the function a Zambda call is on, or every function when it is not known', () => {
    expect(decidingPropertyOf('zambda', 'execute', invoke)).toBe('id');
    expect(permissionsGiven(invoke, 'id', 'send-fax')).toEqual([
      { action: 'Zambda:InvokeFunction', resource: 'Zambda:Function:send-fax' },
    ]);
    expect(permissionsGiven(invoke, 'id', undefined)).toEqual([
      { action: 'Zambda:InvokeFunction', resource: 'Zambda:Function:*' },
    ]);
  });

  it('keeps the one action a presigned URL is for, or both when that is not known', () => {
    expect(decidingPropertyOf('z3', 'getPresignedUrl', presigned)).toBe('action');
    expect(permissionsGiven(presigned, 'action', 'upload')).toEqual([{ action: 'Z3:PutObject', resource: 'Z3:*' }]);
    expect(permissionsGiven(presigned, 'action', 'download')).toEqual([{ action: 'Z3:GetObject', resource: 'Z3:*' }]);
    expect(permissionsGiven(presigned, 'action', undefined)).toEqual(presigned);
  });

  it('leaves a call that has no such argument as documented', () => {
    expect(decidingPropertyOf('fax', 'send', [{ action: 'Fax:Send', resource: 'Fax:Fax' }])).toBeUndefined();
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

  it('drops a search or read on one type when it is allowed on every type, and keeps every other action', () => {
    const permissions = permissionSetOf([
      { action: 'FHIR:Search', resourceType: 'Patient' },
      { action: 'FHIR:Search', resourceType: '*' },
      { action: 'FHIR:Read', resourceType: 'Location' },
      { action: 'FHIR:Update', resourceType: 'Appointment' },
    ]);

    expect(permissions).toEqual({ 'FHIR:Search': ['*'], 'FHIR:Read': ['Location'], 'FHIR:Update': ['Appointment'] });
    expect(accessPolicyOf(permissions)).toEqual([
      { resource: ['FHIR:*'], action: ['FHIR:Search', 'FHIR:Read'], effect: 'Allow' },
      { resource: ['FHIR:Appointment'], action: ['FHIR:Update'], effect: 'Allow' },
    ]);
  });

  it('lets a role that reads the history of a type read the type, without which the history is refused', () => {
    expect(accessPolicyOf({ 'FHIR:History': ['ChargeItemDefinition'] }, { searchImpliesRead: false })).toEqual([
      { resource: ['FHIR:ChargeItemDefinition'], action: ['FHIR:Read', 'FHIR:History'], effect: 'Allow' },
    ]);
  });

  it('adds the permissions on other services after the FHIR ones', () => {
    const policy = accessPolicyOf(permissionSetOf([{ action: 'FHIR:Read', resourceType: 'Location' }]), {
      services: [
        { action: 'Z3:GetObject', resource: 'Z3:*' },
        { action: 'Z3:PutObject', resource: 'Z3:*' },
      ],
    });

    expect(policy).toEqual([
      { resource: ['FHIR:Location'], action: ['FHIR:Read'], effect: 'Allow' },
      { resource: ['Z3:*'], action: ['Z3:GetObject', 'Z3:PutObject'], effect: 'Allow' },
    ]);
  });
});

/**
 * The analyzer against the one committed role, ZAMBDA_GET_APPOINTMENTS, which get-appointments-execution-role.test.ts
 * holds to exactly what the handler was recorded reading, includes granted on every type FHIR lets them return.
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

  it('resolve every request the handler can make, and lose none', () => {
    expect(result.unresolved).toEqual([]);
    expect(result.untraced).toEqual([]);
  });

  it('are reads only, on FHIR only', () => {
    expect(Object.keys(permissionSetOf(result.findings))).toEqual(['FHIR:Search', 'FHIR:Read']);
    expect(result.services).toEqual([]);
  });

  it('cover every resource type of the hand-written role', () => {
    expect(roleResourceTypes.filter((resourceType) => !searched().includes(resourceType))).toEqual([]);
  });

  it('add nothing the role does not hold', () => {
    expect(searched().filter((resourceType) => !roleResourceTypes.includes(resourceType))).toEqual([]);
  });

  // getTimezone can read a HealthcareService too. The handler passes it a list typed to hold Locations and
  // Practitioners only, and the type is followed from the request in the helper back to that list.
  it('read single resources only to find the timezone of a Location or a Practitioner', () => {
    const reads = result.findings.filter((finding) => finding.action === 'FHIR:Read');
    expect([...new Set(reads.map((finding) => finding.resourceType))].sort()).toEqual(['Location', 'Practitioner']);
    expect(new Set(reads.map((finding) => finding.origin))).toEqual(
      new Set([expect.stringMatching(/^src\/ehr\/get-appointments\/helpers\.ts:\d+$/)])
    );
  });

  it('take the tracking board batch as covered by the searches buildSearchUrl builds', () => {
    expect(result.acknowledged).toHaveLength(1);
    expect(result.acknowledged[0].site).toMatch(/^src\/ehr\/get-appointments\/batch-search\.ts:\d+$/);
    const built = result.findings.filter((finding) => finding.how === 'buildSearchUrl()');
    expect([...new Set(built.map((finding) => finding.resourceType))].sort()).toEqual([
      'DeviceRequest',
      'MedicationAdministration',
      'MedicationRequest',
      'Observation',
      'ServiceRequest',
    ]);
  });
});
