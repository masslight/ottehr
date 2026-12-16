/**
 * Derives the permissions a zambda needs from its source, without running it.
 *
 * From the handler's export it follows every reference to code in this repo (functions called, callbacks passed,
 * constants read), and in everything it reaches it looks for the places a request is made or described:
 *
 *   - a call to the SDK's `fhir.search / get / create / update / patch / delete / history`;
 *   - a batch or transaction entry written as `{ method, url }`;
 *   - an `_include` or `_revinclude`, as a `{ name, value }` search param, an `_include:` property, or in a URL;
 *   - a reverse-chained (`_has:Type:…`) or chained (`patient:Patient.name`, `patient.name`) search parameter;
 *     an `_include` or a chain through a reference that names no type is granted on every type FHIR lets the
 *     reference point at, and on every resource type (`*`, `FHIR:*`) when that is any (see reference-targets.ts);
 *   - a call to any other service of the SDK, whose access policy action is read from the SDK's own documentation.
 *
 * The resource type of a request is followed back from where the request is made to where the type is written (see
 * flow.ts). When that is a parameter of the function making the request, the function gets an `Effect`: "makes this
 * request on the type passed as its nth argument", and the type is read at every call of the function instead, as
 * far up the callers as it takes. A helper that only builds a URL string, which nothing here ties to a request, can
 * state the same with a tag: `@fhirPermission <action> <parameter>`. A search or read on a type that is only known
 * at runtime by design (one a questionnaire or a report names) is granted on every resource type by a comment on the
 * line above it: `// zambda-permissions: any-type -- <why>`.
 *
 * What is reachable is more than what runs: a branch never taken still counts, so for the requests it recognizes the
 * result errs towards more permissions than a given invocation uses. Every request whose resource type could not be
 * followed to its source is listed in `unresolved`, and a permission set with unresolved sites is not complete.
 *
 * What it does not see:
 *
 *   - which token a request is made with. Every request counts towards the zambda's own permissions, including one
 *     made with the caller's token, so a zambda that acts as its caller is given more than it uses;
 *   - what a request made without the SDK needs. A raw `fetch` that sends an `Authorization` header is reported as
 *     unresolved (`raw-request`) when its URL is written as one of Oystehr's APIs, or is not written at all (a
 *     parameter, a property of data): the role may have to cover it and nothing here can say with what. A `Request`
 *     object is read the same way where it is built, at its `new Request`, because that is where its URL and headers
 *     are; a `fetch` that sends on a `Request` it is handed, as the function an SDK client sends its requests with
 *     does, is not a request of its own. Telling an Oystehr URL from another by its name is a guess, so every
 *     `fetch` is also listed in `fetches` for a person to read, and a call that looks like the SDK's but is not
 *     typed as it in `suspicious`.
 */
import path from 'node:path';
import ts from 'typescript';
import {
  FunctionNode,
  HOLE,
  nameOfFunction,
  ParamRef,
  skipOuterExpressions,
  Step,
  TextAlternative,
  TextResolver,
} from './flow';
import { REFERENCE_TARGETS } from './reference-targets';
import { decidingPropertyOf, permissionsGiven, ServicePermission, servicePermissionsOf } from './sdk-permissions';

export type FhirAction = 'FHIR:Search' | 'FHIR:Read' | 'FHIR:Create' | 'FHIR:Update' | 'FHIR:Delete' | 'FHIR:History';

const FHIR_ACTIONS: FhirAction[] = [
  'FHIR:Search',
  'FHIR:Read',
  'FHIR:Create',
  'FHIR:Update',
  'FHIR:Delete',
  'FHIR:History',
];

/** The resource type of a permission on every resource type: `FHIR:*`. */
export const ANY_RESOURCE_TYPE = '*';

export interface PermissionFinding {
  action: FhirAction;
  /** A FHIR resource type, or `ANY_RESOURCE_TYPE`. */
  resourceType: string;
  /** `file:line` of the code that settles the resource type: the request itself, or a call that passes the type. */
  site: string;
  /** What the analyzer recognized. */
  how: string;
  /** Where the request is made, when that is not `site`. */
  origin?: string;
  /** The chain of declarations that leads from the handler to `site`. */
  reachedThrough: string[];
}

/** A permission on a service other than FHIR, as the SDK documents it. */
export interface ServiceFinding extends ServicePermission {
  /** `file:line` of the call, or of the code that settles which function or action it is for. */
  site: string;
  how: string;
  /** Where the call is made, when that is not `site`. */
  origin?: string;
  reachedThrough: string[];
}

export type UnresolvedKind =
  /** A request on a resource type that only exists at runtime. */
  | 'type'
  /** A batch or transaction entry whose URL or method only exists at runtime. */
  | 'entry'
  /** An `_include` or `_revinclude` whose value only exists at runtime. */
  | 'include-value'
  /** An `_include` on a reference that is no reference search parameter of FHIR's, so its targets are not known. */
  | 'include-target'
  /** A function that makes a request on a type it is given, used where its calls cannot be read. */
  | 'indirect'
  /** A call to an SDK method whose access policy action is not documented in the SDK. */
  | 'undocumented'
  /** A raw `fetch` to one of Oystehr's APIs, whose access policy action nothing here can derive. */
  | 'raw-request';

export interface UnresolvedSite {
  site: string;
  kind: UnresolvedKind;
  reason: string;
  /** Where the request is made, when that is not `site`. */
  origin?: string;
  reachedThrough: string[];
}

export interface SiteNote {
  site: string;
  note: string;
}

export interface AcknowledgedSite extends SiteNote {
  /** Where the request is made, when that is not `site`. */
  origin?: string;
}

export interface FetchNote extends SiteNote {
  /** Whether the call sends an `Authorization` header. Without one it uses nobody's permissions. */
  authorized: boolean;
  /** One of Oystehr's APIs, a URL written as something else, or a URL that is not written anywhere. */
  destination: 'oystehr' | 'other' | 'unknown';
  /**
   * The call sends on a `Request` it was handed, as the function an SDK client is given to send its requests with
   * does. What such a request needs is read where it is built: at the SDK call, or at a `new Request`.
   */
  forwards?: true;
}

export interface ZambdaPermissions {
  findings: PermissionFinding[];
  services: ServiceFinding[];
  /** Requests the analyzer could not complete. Not empty means the permissions are incomplete. */
  unresolved: UnresolvedSite[];
  /** Unresolved sites the code marks as covered, with the reason it gives. */
  acknowledged: AcknowledgedSite[];
  /**
   * Requests found in code this zambda reaches that came to nothing: no permission, nothing unresolved, nothing
   * acknowledged. That is right for a request on an argument no caller here passes, and otherwise is a request this
   * analysis lost, so each is for a person to check.
   */
  untraced: SiteNote[];
  /** Raw `fetch` calls, which bypass the SDK. One that is `authorized` and not to an `other` API is also in `unresolved`. */
  fetches: FetchNote[];
  /** Code that looks like a request and is not typed as the SDK's, so it was not read. */
  suspicious: SiteNote[];
  /** Search parameters whose name only exists at runtime (which could then be an `_include`). */
  dynamicSearchParams: SiteNote[];
  /**
   * How the zambda reaches the function that hands out its own token (`AnalyzerOptions.ownTokenSource`), when it
   * does. Deployed, that token is the execution role's and nothing else, so a zambda that asks for one has to have
   * a role.
   */
  ownToken?: string[];
  declarationsReached: number;
}

type Located<T> = Omit<T, 'reachedThrough'>;

interface DeclarationFacts {
  findings: Located<PermissionFinding>[];
  services: Located<ServiceFinding>[];
  unresolved: Located<UnresolvedSite>[];
  acknowledged: AcknowledgedSite[];
  /** Every request found in the declaration, by site, with what it is. */
  requests: Map<string, string>;
  fetches: FetchNote[];
  suspicious: SiteNote[];
  dynamicSearchParams: SiteNote[];
  references: Set<ts.Node>;
}

/** A request the analyzer has found, lacking only the resource type. */
type Request =
  | { type: 'sdk'; action: FhirAction }
  /** `strict`: known to be a FHIR entry, so a URL that cannot be read is a gap, not some other `{ method, url }`. */
  | { type: 'entry'; methods: string[]; strict: boolean }
  | { type: 'include'; reverse: boolean }
  /**
   * A call to another service that needs some of `permissions`, by what `property` of its argument is: the function
   * it is on, an upload or a download. A value that cannot be read is no gap, the call is given the most it may need.
   */
  | { type: 'service'; property: string; permissions: ServicePermission[] };

/**
 * "This function makes `request` on the resource type its caller passes as `param`", with `suffix` the URL text the
 * function puts after it. Read at each call of the function; when the caller passes one of its own parameters, the
 * caller gets the effect in turn.
 */
type FhirRequest = Exclude<Request, { type: 'service' }>;

interface Effect {
  request: Request;
  param: ParamRef;
  suffix: string;
  /** What the parameter's type allows, for a call whose argument cannot be followed. */
  fallback?: string[];
  /** Where the request is made, and what it is. */
  origin: { site: string; how: string };
}

interface FunctionState {
  effects: Map<string, Effect>;
  calls: { call: ts.CallExpression; facts: DeclarationFacts }[];
  /** Places the function is handed on as a value, where a later call of it cannot be read. */
  values: { node: ts.Node; facts: DeclarationFacts }[];
  tagsDeclared: boolean;
}

// How each SDK FHIR method is authorized. Oystehr has no patch action in its documented policies; a patch is
// taken to need FHIR:Update, like the PATCH entry of a transaction.
const SDK_FHIR_ACTIONS: Record<string, FhirAction> = {
  search: 'FHIR:Search',
  searchAndGetAllPages: 'FHIR:Search',
  get: 'FHIR:Read',
  create: 'FHIR:Create',
  update: 'FHIR:Update',
  patch: 'FHIR:Update',
  delete: 'FHIR:Delete',
  history: 'FHIR:History',
};

// SDK `fhir` members that work on one resource type whatever they are given, and what Oystehr requires of it. The
// SDK documents no action for these; each is as Oystehr's team gave it.
const SDK_FHIR_FIXED_PERMISSIONS: Record<string, { resourceType: string; actions: FhirAction[] }> = {
  // Reads the Patient and writes the friendly id onto it: Read and Update on FHIR:Patient:*.
  generateFriendlyPatientId: { resourceType: 'Patient', actions: ['FHIR:Read', 'FHIR:Update'] },
};

// Entries of these are found where they are written (`{ method, url }`), not at the call that sends them.
const SDK_FHIR_BUNDLE_METHODS = new Set(['batch', 'transaction']);

// SDK `fhir` members that send nothing, or only follow up on a request that was authorized when it was made.
const SDK_FHIR_NO_REQUEST = new Set([
  'formatHumanName',
  'formatAddress',
  'getAsyncJob',
  'waitForAsyncJob',
  'waitForAsyncBulkOutput',
  'waitForAsyncBulkBundle',
  'cancelAsyncJob',
]);

const SDK_CLASS_FILE = /@oystehr\/sdk\/dist\/[^/]+\/resources\/classes\/([\w-]+)\.d\.ts$/;
const HTTP_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);

const INCLUDE_PARAM = /^_(rev)?include(?::iterate)?$/;
const INCLUDE_IN_URL = /_(rev)?include(?::iterate)?=([A-Za-z]+:[A-Za-z_-]+(?::[A-Za-z]+)?|\*|\$\{(\d+)\})/g;
const HAS_PARAM = /_has:([A-Z][A-Za-z]+):/g;
const TYPED_CHAIN = /(?:^|[?&.])[a-z][a-z-]*:([A-Z][A-Za-z]+)\./g;
const UNTYPED_CHAIN = /^([a-z][a-z-]*)\.[a-z_]/;

export const PERMISSION_TAG = 'fhirPermission';

/** An unresolved site on the line after this comment is taken as covered; the text after `--` says by what. */
const ACKNOWLEDGEMENT = /zambda-permissions: covered -- (\S.*?)\s*(?:\*\/)?$/;

/** A search or read on the line after this comment is granted on every resource type; the text after `--` says why. */
const ANY_TYPE = /zambda-permissions: any-type -- (\S.*?)\s*(?:\*\/)?$/;
const ANY_TYPE_ACTIONS: FhirAction[] = ['FHIR:Search', 'FHIR:Read'];

// How code here writes the URL of one of Oystehr's APIs: a secret or variable named for it, or the Z3 URL check.
const OYSTEHR_URL = /fhir[-_ ]?api|project[-_ ]?api|z3|zapehr|oystehr/i;
const AUTHORIZATION_HEADER = /\bauthorization\b/i;
// How far a URL or a `headers` object is followed back through the variables that hold it.
const MAX_FETCH_STEPS = 4;

/** An argument as it is written, short enough for a line of a report. */
const written = (argument: ts.Expression | undefined): string =>
  argument ? argument.getText().replace(/\s+/g, ' ').slice(0, 60) : '';

export interface AnalyzerOptions {
  /** Sites are reported relative to this directory. */
  rootDir: string;
  /** What each reference search parameter may point at in FHIR (`'*'`: anything). */
  referenceTargets?: Record<string, string[] | '*'>;
  /** The function every zambda's own token comes from, as a file relative to `rootDir` and its name. */
  ownTokenSource?: { file: string; name: string };
}

const OWN_TOKEN_SOURCE = { file: 'src/shared/getAuth0Token.ts', name: 'getAuth0Token' };

export class ZambdaPermissionAnalyzer {
  private readonly checker: ts.TypeChecker;
  private readonly resolver: TextResolver;
  private readonly referenceTargets: Record<string, string[] | '*'>;
  private readonly facts = new Map<ts.Node, DeclarationFacts>();
  private readonly functions = new Map<FunctionNode, FunctionState>();
  private fhirResourceTypes: Set<string> | undefined;

  constructor(
    private readonly program: ts.Program,
    private readonly options: AnalyzerOptions
  ) {
    this.checker = program.getTypeChecker();
    this.resolver = new TextResolver(this.checker);
    this.referenceTargets = options.referenceTargets ?? REFERENCE_TARGETS;
  }

  /** The permissions of everything reachable from `exportName` of `entryFile`. */
  analyze(entryFile: string, exportName = 'index'): ZambdaPermissions {
    const sourceFile = this.program.getSourceFile(entryFile);
    if (!sourceFile) throw new Error(`${entryFile} is not part of the program.`);
    const moduleSymbol = this.checker.getSymbolAtLocation(sourceFile);
    const exported = moduleSymbol && this.checker.getExportsOfModule(moduleSymbol).find((s) => s.name === exportName);
    const roots = exported ? this.runtimeDeclarations(this.resolver.resolveAlias(exported)) : [];
    if (roots.length === 0) throw new Error(`${entryFile} has no export named "${exportName}".`);

    // Breadth first, so `reachedThrough` is a shortest chain from the handler. Everything is read before anything
    // is collected: a function's effects reach the facts of its callers, which may have been read earlier.
    const reachedFrom = new Map<ts.Node, ts.Node | undefined>(roots.map((root) => [root, undefined]));
    const queue = [...roots];
    for (let next = 0; next < queue.length; next++) {
      for (const reference of this.factsOf(queue[next]).references) {
        if (!reachedFrom.has(reference)) {
          reachedFrom.set(reference, queue[next]);
          queue.push(reference);
        }
      }
    }

    const result: ZambdaPermissions = {
      findings: [],
      services: [],
      unresolved: [],
      acknowledged: [],
      untraced: [],
      fetches: [],
      suspicious: [],
      dynamicSearchParams: [],
      declarationsReached: reachedFrom.size,
    };
    const { file: tokenFile, name: tokenName } = this.options.ownTokenSource ?? OWN_TOKEN_SOURCE;
    const tokenSource = queue.find(
      (declaration) =>
        this.nameOf(declaration) === tokenName &&
        path.relative(this.options.rootDir, declaration.getSourceFile().fileName) === tokenFile
    );
    if (tokenSource) result.ownToken = this.chainTo(tokenSource, reachedFrom);
    const requests = new Map<string, string>();
    for (const declaration of queue) {
      const facts = this.factsOf(declaration);
      const reachedThrough = this.chainTo(declaration, reachedFrom);
      result.findings.push(...facts.findings.map((finding) => ({ ...finding, reachedThrough })));
      result.services.push(...facts.services.map((service) => ({ ...service, reachedThrough })));
      result.unresolved.push(...facts.unresolved.map((site) => ({ ...site, reachedThrough })));
      result.acknowledged.push(...facts.acknowledged);
      result.fetches.push(...facts.fetches);
      result.suspicious.push(...facts.suspicious);
      result.dynamicSearchParams.push(...facts.dynamicSearchParams);
      facts.requests.forEach((how, site) => requests.set(site, how));
    }
    // The handler is called by the platform, with nothing that is written anywhere: a request on a type it is
    // passed is one on a runtime value. (Not kept with the declaration's facts, which other handlers may reach.)
    const called = emptyFacts();
    for (const fn of exported ? this.resolver.functionsOf(this.resolver.resolveAlias(exported)) : []) {
      for (const effect of this.functions.get(fn)?.effects.values() ?? []) this.readEffectAtHandler(effect, fn, called);
    }
    result.findings.push(...called.findings.map((finding) => ({ ...finding, reachedThrough: [exportName] })));
    result.services.push(...called.services.map((service) => ({ ...service, reachedThrough: [exportName] })));
    result.unresolved.push(...called.unresolved.map((site) => ({ ...site, reachedThrough: [exportName] })));
    const traced = new Set(
      [...result.findings, ...result.services, ...result.unresolved, ...result.acknowledged].map(
        (found) => found.origin ?? found.site
      )
    );
    for (const [site, note] of requests) if (!traced.has(site)) result.untraced.push({ site, note });
    return result;
  }

  private chainTo(declaration: ts.Node, reachedFrom: Map<ts.Node, ts.Node | undefined>): string[] {
    const chain: string[] = [];
    for (let node: ts.Node | undefined = declaration; node; node = reachedFrom.get(node)) {
      chain.unshift(this.nameOf(node));
    }
    return chain;
  }

  private nameOf(declaration: ts.Node): string {
    const name = (declaration as ts.NamedDeclaration).name;
    return name && ts.isIdentifier(name) ? name.text : `<${ts.SyntaxKind[declaration.kind]} ${this.site(declaration)}>`;
  }

  private site(node: ts.Node): string {
    const sourceFile = node.getSourceFile();
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    return `${path.relative(this.options.rootDir, sourceFile.fileName)}:${line + 1}`;
  }

  // ---- reachability ------------------------------------------------------------------------------------------

  private factsOf(declaration: ts.Node): DeclarationFacts {
    const known = this.facts.get(declaration);
    if (known) return known;
    const facts = emptyFacts();
    this.facts.set(declaration, facts);

    const visit = (node: ts.Node): void => {
      // Types name no code that runs. (A type argument is not how a request's resource type is read either.)
      if (ts.isTypeNode(node)) return;
      if (ts.isIdentifier(node)) this.visitIdentifier(node, declaration, facts);
      else if (ts.isCallExpression(node)) this.visitCall(node, facts);
      else if (ts.isNewExpression(node)) this.visitNew(node, facts);
      else if (ts.isObjectLiteralExpression(node)) this.visitObjectLiteral(node, facts);
      if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) this.visitText(node, facts);
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(declaration, visit);
    return facts;
  }

  private visitIdentifier(identifier: ts.Identifier, current: ts.Node, facts: DeclarationFacts): void {
    const symbol = this.resolver.symbolOf(identifier);
    if (!symbol) return;
    for (const declaration of this.runtimeDeclarations(symbol)) {
      if (!isWithin(declaration, current)) facts.references.add(declaration);
    }
    if (!this.isUsedAsValue(identifier, symbol)) return;
    if (this.sdkMember(symbol)?.service === 'fhir' && SDK_FHIR_ACTIONS[symbol.name]) {
      facts.suspicious.push({ site: this.site(identifier), note: `fhir.${symbol.name} is handed on, not called` });
    }
    // A function handed on as a value is called somewhere this analysis cannot read its arguments.
    for (const fn of this.resolver.functionsOf(symbol)) {
      const state = this.stateOf(fn, symbol);
      state.values.push({ node: identifier, facts });
      for (const effect of state.effects.values()) this.readEffectWhereHandedOn(effect, fn, identifier, facts);
    }
  }

  /** Whether an identifier hands the thing it names on, as opposed to calling, declaring or aliasing it. */
  private isUsedAsValue(identifier: ts.Identifier, symbol: ts.Symbol): boolean {
    const parent = identifier.parent;
    if (symbol.declarations?.some((d) => (d as ts.NamedDeclaration).name === identifier)) return false;
    if (ts.isCallExpression(parent) && parent.expression === identifier) return false;
    if (ts.isPropertyAccessExpression(parent) && parent.name === identifier) {
      const outer = parent.parent;
      return !(ts.isCallExpression(outer) && outer.expression === parent);
    }
    // `const a = b` only renames: a call of `a` is still resolved to the function. `{ a: b }` does not count, since
    // the object may be called into by key (`handlers[kind](…)`), which no call here resolves.
    if (ts.isVariableDeclaration(parent) && parent.initializer === identifier) return !ts.isIdentifier(parent.name);
    return true;
  }

  /** The declarations of a symbol that hold code of this repo to walk. */
  private runtimeDeclarations(symbol: ts.Symbol): ts.Node[] {
    const declarations: ts.Node[] = [];
    for (const declaration of symbol.declarations ?? []) {
      if (declaration.getSourceFile().isDeclarationFile) continue;
      if (ts.isBindingElement(declaration)) {
        // `const { a } = makeThings()`: the code is in the initializer of the whole declaration.
        const variable = ts.findAncestor(declaration, ts.isVariableDeclaration);
        if (variable) declarations.push(variable);
      } else if (
        ts.isFunctionLike(declaration) ||
        ts.isVariableDeclaration(declaration) ||
        ts.isPropertyDeclaration(declaration) ||
        ts.isPropertyAssignment(declaration) ||
        ts.isShorthandPropertyAssignment(declaration) ||
        ts.isClassLike(declaration)
      ) {
        declarations.push(declaration);
      }
    }
    return declarations;
  }

  // ---- calls ---------------------------------------------------------------------------------------------------

  private visitCall(call: ts.CallExpression, facts: DeclarationFacts): void {
    const callee = skipOuterExpressions(call.expression);
    const name = ts.isPropertyAccessExpression(callee) ? callee.name : callee;
    const symbol = ts.isIdentifier(name) ? this.resolver.symbolOf(name) : undefined;
    const sdk = symbol && this.sdkMember(symbol);

    if (sdk?.service === 'fhir') this.visitSdkFhirCall(sdk.method, call, facts);
    else if (sdk && symbol) this.visitSdkServiceCall(sdk, symbol, call, facts);
    else if (this.looksLikeSdkFhirCall(callee)) {
      facts.suspicious.push({ site: this.site(call), note: `${callee.getText()}() is not typed as the SDK's` });
    } else if (symbol && ts.isIdentifier(callee) && callee.text === 'fetch' && this.isAmbient(symbol)) {
      this.visitFetch(call, facts);
    }

    if (!symbol) return;
    for (const fn of this.resolver.functionsOf(symbol)) {
      const state = this.stateOf(fn, symbol);
      state.calls.push({ call, facts });
      for (const effect of state.effects.values()) this.readEffectAt(effect, fn, call, facts);
    }
  }

  private isAmbient(symbol: ts.Symbol): boolean {
    return (symbol.declarations ?? []).every((declaration) => declaration.getSourceFile().isDeclarationFile);
  }

  /** `{ service: 'fhir', method: 'search' }` for a member of one of the SDK's service classes. */
  private sdkMember(symbol: ts.Symbol): { service: string; method: string } | undefined {
    for (const declaration of symbol.declarations ?? []) {
      const match = SDK_CLASS_FILE.exec(declaration.getSourceFile().fileName);
      if (match && declaration.parent && ts.isClassLike(declaration.parent)) {
        return { service: match[1], method: symbol.name };
      }
    }
    return undefined;
  }

  /** `x.fhir.search(…)` or `x.fhir[method](…)`, by its shape alone. */
  private looksLikeSdkFhirCall(callee: ts.Expression): boolean {
    if (!ts.isPropertyAccessExpression(callee) && !ts.isElementAccessExpression(callee)) return false;
    const receiver = skipOuterExpressions(callee.expression);
    if (!ts.isPropertyAccessExpression(receiver) || receiver.name.text !== 'fhir') return false;
    return ts.isElementAccessExpression(callee) || callee.name.text in SDK_FHIR_ACTIONS || callee.name.text === 'batch';
  }

  /**
   * A raw `fetch`. Nothing here says what it needs, so it is classified by the two things that can be read: whether
   * it sends an `Authorization` header, and whether its URL starts with one of Oystehr's APIs.
   */
  private visitFetch(call: ts.CallExpression, facts: DeclarationFacts): void {
    const [target, init] = call.arguments;
    const overridden = init !== undefined && this.sendsAuthorization(init, MAX_FETCH_STEPS);
    // A Request carries its own URL and headers, so the options here say nothing of whether it sends a token.
    const built = target && !overridden && this.isRequestObject(target) ? this.whereBuilt(target, MAX_FETCH_STEPS) : '';
    if (built === 'here') return; // read at its `new Request`
    if (built === 'by the caller') {
      const note = `fetch(${written(target)})`;
      facts.fetches.push({ site: this.site(call), note, authorized: false, destination: 'unknown', forwards: true });
      return;
    }
    if (built === 'out of sight') {
      const note = `fetch(${written(target)})`;
      facts.fetches.push({ site: this.site(call), note, authorized: true, destination: 'unknown' });
      this.unresolved(call, 'raw-request', `${note} sends a request built where it cannot be read`, facts);
      return;
    }
    this.visitRequest(call, 'fetch', target, init, facts);
  }

  /** `new Request(url, options)` is read as the `fetch` that will send it. */
  private visitNew(expression: ts.NewExpression, facts: DeclarationFacts): void {
    const callee = skipOuterExpressions(expression.expression);
    const symbol = ts.isIdentifier(callee) ? this.resolver.symbolOf(callee) : undefined;
    if (!symbol || symbol.name !== 'Request' || !this.isAmbient(symbol)) return;
    const [url, init] = expression.arguments ?? [];
    this.visitRequest(expression, 'new Request', url, init, facts);
  }

  private visitRequest(
    node: ts.Node,
    how: 'fetch' | 'new Request',
    url: ts.Expression | undefined,
    init: ts.Expression | undefined,
    facts: DeclarationFacts
  ): void {
    const note = `${how}(${written(url)})`;
    const authorized = init !== undefined && this.sendsAuthorization(init, MAX_FETCH_STEPS);
    const start = url ? this.startOfUrl(url, MAX_FETCH_STEPS) : [];
    const oystehr = start.some((text) => text !== undefined && OYSTEHR_URL.test(text));
    // A URL that starts with a parameter or with data says nothing of where it goes.
    const destination = oystehr ? 'oystehr' : start.includes(undefined) || !url ? 'unknown' : 'other';
    facts.fetches.push({ site: this.site(node), note, authorized, destination });
    if (!authorized || destination === 'other') return;
    const reason =
      destination === 'oystehr'
        ? `${note} calls an Oystehr API without the SDK, so what it needs is not derived`
        : `${note} sends an Authorization header to a URL that is only known at runtime`;
    this.unresolved(node, 'raw-request', reason, facts);
  }

  /** Whether a value may be a `Request` object, as opposed to a URL. */
  private isRequestObject(value: ts.Expression): boolean {
    const type = this.checker.getTypeAtLocation(value);
    return (type.isUnion() ? type.types : [type]).some((part) => {
      const symbol = part.getSymbol();
      return symbol?.name === 'Request' && this.isAmbient(symbol);
    });
  }

  /** Where the `Request` a `fetch` sends was built: in this code, by whoever calls the function sending it, or neither. */
  private whereBuilt(request: ts.Expression, steps: number): 'here' | 'by the caller' | 'out of sight' {
    const value = skipOuterExpressions(request);
    if (ts.isNewExpression(value)) return 'here';
    if (!ts.isIdentifier(value)) return 'out of sight';
    const initializer = steps > 0 ? this.initializerOf(value) : undefined;
    if (initializer) return this.whereBuilt(initializer, steps - 1);
    return this.resolver.symbolOf(value)?.declarations?.some(ts.isParameter) ? 'by the caller' : 'out of sight';
  }

  /** What a variable was initialized with, where it has one declaration in code. */
  private initializerOf(identifier: ts.Identifier): ts.Expression | undefined {
    const declarations = this.resolver.symbolOf(identifier)?.declarations ?? [];
    const [declaration] = declarations;
    if (declarations.length !== 1 || !ts.isVariableDeclaration(declaration)) return undefined;
    return declaration.initializer && !isWithin(identifier, declaration) ? declaration.initializer : undefined;
  }

  /** Whether the options of a `fetch` hold an `Authorization` header. Options that cannot be read count as holding one. */
  private sendsAuthorization(options: ts.Expression, steps: number): boolean {
    const value = skipOuterExpressions(options);
    if (ts.isIdentifier(value)) {
      const initializer = steps > 0 ? this.initializerOf(value) : undefined;
      return initializer ? this.sendsAuthorization(initializer, steps - 1) : value.text !== 'undefined';
    }
    if (!ts.isObjectLiteralExpression(value)) return true;
    return value.properties.some((property) => {
      if (ts.isSpreadAssignment(property)) return this.sendsAuthorization(property.expression, steps);
      const name = property.name && ts.isIdentifier(property.name) ? property.name.text : undefined;
      if (name !== 'headers') return false;
      if (ts.isPropertyAssignment(property)) return this.holdsAuthorization(property.initializer, steps);
      return ts.isShorthandPropertyAssignment(property) && this.holdsAuthorization(property.name, steps);
    });
  }

  /** Whether a `headers` value names `Authorization`, where it is written or in what it was built from. */
  private holdsAuthorization(headers: ts.Expression, steps: number): boolean {
    const value = skipOuterExpressions(headers);
    if (ts.isIdentifier(value)) {
      const initializer = steps > 0 ? this.initializerOf(value) : undefined;
      // A parameter, or anything else that cannot be read, may hold one.
      return initializer ? this.holdsAuthorization(initializer, steps - 1) : true;
    }
    return AUTHORIZATION_HEADER.test(value.getText());
  }

  /**
   * The text a URL starts with, as far back as the variables holding it can be followed: its start is what says
   * where the request goes. `undefined` for a start that is not written anywhere: a parameter, a property of data.
   */
  private startOfUrl(url: ts.Expression, steps: number): (string | undefined)[] {
    const value = skipOuterExpressions(url);
    if (ts.isStringLiteralLike(value)) return [value.text];
    if (ts.isTemplateExpression(value)) {
      return value.head.text ? [value.head.text] : this.startOfUrl(value.templateSpans[0].expression, steps);
    }
    if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return this.startOfUrl(value.left, steps);
    }
    if (ts.isConditionalExpression(value)) {
      return [...this.startOfUrl(value.whenTrue, steps), ...this.startOfUrl(value.whenFalse, steps)];
    }
    if (ts.isIdentifier(value)) {
      const initializer = steps > 0 ? this.initializerOf(value) : undefined;
      if (initializer) return [value.text, ...this.startOfUrl(initializer, steps - 1)];
      const isParameter = this.resolver.symbolOf(value)?.declarations?.some(ts.isParameter);
      return isParameter ? [value.text, undefined] : [value.text];
    }
    // `assertZ3Url(url)`, `getSecret(SecretsKeys.PROJECT_API, secrets)`: the call names what it returns.
    if (ts.isCallExpression(value)) return [value.getText()];
    // `order.questionnaireUrl`, `urls[0]`: read from data, unless the name says which API it is.
    return [value.getText(), undefined];
  }

  private visitSdkFhirCall(method: string, call: ts.CallExpression, facts: DeclarationFacts): void {
    if (SDK_FHIR_BUNDLE_METHODS.has(method) || SDK_FHIR_NO_REQUEST.has(method)) return;
    const fixed = SDK_FHIR_FIXED_PERMISSIONS[method];
    if (fixed) {
      for (const action of fixed.actions) {
        this.settle({ type: 'sdk', action }, [{ text: fixed.resourceType }], call, `fhir.${method}`, facts);
      }
      return;
    }
    const action = SDK_FHIR_ACTIONS[method];
    if (!action) {
      this.unresolved(
        call,
        'undocumented',
        `fhir.${method}() has no access policy action known to the analyzer`,
        facts
      );
      return;
    }
    const argument = call.arguments[0];
    const types = argument && this.resolver.resolve(argument, [{ property: 'resourceType' }]);
    this.settle({ type: 'sdk', action }, types, call, `fhir.${method}`, facts);
  }

  private visitSdkServiceCall(
    sdk: { service: string; method: string },
    symbol: ts.Symbol,
    call: ts.CallExpression,
    facts: DeclarationFacts
  ): void {
    const how = `${sdk.service}.${sdk.method}`;
    const documentation = ts.displayPartsToString(symbol.getDocumentationComment(this.checker));
    const permissions = servicePermissionsOf(sdk.service, sdk.method, documentation);
    if (!permissions) {
      this.unresolved(call, 'undocumented', `${how}() has no access policy action documented in the SDK`, facts);
      return;
    }
    const ofService: ServicePermission[] = [];
    for (const permission of permissions) {
      // A FHIR permission the service needs on the caller's behalf is a FHIR finding like any other.
      const fhir = /^FHIR:([A-Z][A-Za-z]+)/.exec(permission.resource);
      if (fhir && FHIR_ACTIONS.includes(permission.action as FhirAction)) {
        facts.findings.push({
          action: permission.action as FhirAction,
          resourceType: fhir[1],
          site: this.site(call),
          how,
        });
      } else ofService.push(permission);
    }
    // Which function a Zambda call is on, or whether a presigned URL uploads or downloads, is in the call's argument
    // and followed back like a resource type is: to where it is written, at the callers of a helper that is passed it.
    const property = decidingPropertyOf(sdk.service, sdk.method, ofService);
    if (property && ofService.length > 0) {
      const argument = call.arguments[0];
      const values = argument && this.resolver.resolve(argument, [{ property }]);
      this.settle({ type: 'service', property, permissions: ofService }, values, call, how, facts);
    } else {
      for (const permission of ofService) facts.services.push({ ...permission, site: this.site(call), how });
    }
  }

  /** What a service call needs given the value of its deciding property, or given that the value cannot be known. */
  private recordService(
    request: Extract<Request, { type: 'service' }>,
    value: string | undefined,
    node: ts.Node,
    origin: Effect['origin'],
    facts: DeclarationFacts
  ): void {
    const site = this.site(node);
    const from = origin.site === site ? {} : { origin: origin.site };
    const known = value === undefined || value.includes(HOLE) ? undefined : value;
    for (const permission of permissionsGiven(request.permissions, request.property, known)) {
      const repeated = (found: Located<ServiceFinding>): boolean =>
        found.site === site && found.action === permission.action && found.resource === permission.resource;
      if (!facts.services.some(repeated)) facts.services.push({ ...permission, site, how: origin.how, ...from });
    }
  }

  // ---- requests and the functions that make them on a type they are given ----------------------------------------

  /** Records a request on each resource type its target may be, or leaves it to the callers that know. */
  private settle(
    request: Request,
    targets: TextAlternative[] | undefined,
    node: ts.Node,
    how: string,
    facts: DeclarationFacts
  ): void {
    const origin = { site: this.site(node), how };
    // `{ method, url }` is a common shape: one not known to be a FHIR entry is no request until its URL says so.
    if (request.type !== 'entry' || request.strict) facts.requests.set(origin.site, how);
    const anyType = this.commentAbove(node, ANY_TYPE);
    if (anyType) {
      if (request.type !== 'sdk' || !ANY_TYPE_ACTIONS.includes(request.action)) {
        throw new Error(
          `zambda-permissions: any-type at ${origin.site} is on ${how}, and only grants a search or read.`
        );
      }
      const finding = { action: request.action, site: origin.site, how: `${how} on any type: ${anyType}` };
      facts.findings.push({ ...finding, resourceType: ANY_RESOURCE_TYPE });
      return;
    }
    if (!targets || (targets.length === 0 && request.type !== 'include')) {
      if (request.type === 'service') this.recordService(request, undefined, node, origin, facts);
      else this.unresolvedRequest(request, node, `${how} on a resource type that is only known at runtime`, facts);
      return;
    }
    // A site the code vouches for is settled as it stands: nothing is asked of its callers.
    const acknowledgement = this.acknowledgementAbove(node);
    for (const target of targets) {
      if ('text' in target) {
        this.record(request, target.text, node, origin, facts);
      } else if (acknowledgement) {
        facts.acknowledged.push({ site: origin.site, note: `${how} on a type its callers pass: ${acknowledgement}` });
      } else {
        this.addEffect({ request, param: target.param, suffix: target.suffix, fallback: target.fallback, origin });
      }
    }
  }

  /** A request whose target is now text: `Patient`, `/Patient/${}`, `Task:based-on`. */
  private record(
    request: Request,
    text: string,
    node: ts.Node,
    origin: Effect['origin'],
    facts: DeclarationFacts
  ): void {
    const site = this.site(node);
    const from = origin.site === site ? {} : { origin: origin.site };
    if (request.type === 'service') {
      this.recordService(request, text, node, origin, facts);
      return;
    }
    if (request.type === 'include') {
      this.include(request.reverse, text, node, origin, facts);
      return;
    }
    const target = this.parseTarget(text);
    if (!target) {
      // `{ method, url }` is a common shape: only one known to be a FHIR entry is a gap when its URL is not.
      if (request.type === 'sdk' || request.strict) {
        const reason = `${origin.how} on "${text}", which names no resource type`;
        this.unresolvedRequest(request, node, reason, facts, from.origin);
      }
      return;
    }
    if (request.type === 'sdk') {
      facts.findings.push({
        action: request.action,
        resourceType: target.resourceType,
        site,
        how: origin.how,
        ...from,
      });
      return;
    }
    for (const method of request.methods) {
      const action = bundleEntryAction(method, target.rest);
      if (!action) continue;
      const how = `${method} ${target.resourceType}${target.rest.replace(/\?.*$/s, '?…')}`;
      facts.findings.push({ action, resourceType: target.resourceType, site, how, ...from });
    }
  }

  /** The resource type a relative FHIR URL starts with, and what follows it: `Patient` + `/${}`, `Task` + `?…`. */
  private parseTarget(text: string): { resourceType: string; rest: string } | undefined {
    const match = /^\/?([A-Z][A-Za-z]+)(.*)$/s.exec(text);
    if (!match || !this.isFhirResourceType(match[1])) return undefined;
    return { resourceType: match[1], rest: match[2] };
  }

  private stateOf(fn: FunctionNode, symbol: ts.Symbol): FunctionState {
    let state = this.functions.get(fn);
    if (!state) {
      state = { effects: new Map(), calls: [], values: [], tagsDeclared: false };
      this.functions.set(fn, state);
    }
    if (!state.tagsDeclared) {
      state.tagsDeclared = true;
      for (const effect of this.taggedEffects(symbol, fn)) this.addEffect(effect);
    }
    return state;
  }

  private addEffect(effect: Effect): void {
    const fn = effect.param.fn;
    let state = this.functions.get(fn);
    if (!state) {
      state = { effects: new Map(), calls: [], values: [], tagsDeclared: false };
      this.functions.set(fn, state);
    }
    const key = JSON.stringify([effect.request, effect.param.index, effect.param.path, effect.suffix, effect.origin]);
    if (state.effects.has(key)) return;
    state.effects.set(key, effect);
    for (const value of [...state.values]) this.readEffectWhereHandedOn(effect, fn, value.node, value.facts);
    // The calls read so far; a call read later picks the effect up in visitCall.
    for (const { call, facts } of [...state.calls]) this.readEffectAt(effect, fn, call, facts);
  }

  /** What an effect of a function comes to at one call of it. */
  private readEffectAt(effect: Effect, fn: FunctionNode, call: ts.CallExpression, facts: DeclarationFacts): void {
    const passed =
      this.resolver.argument(effect.param, call) ?? effect.fallback?.map((text): TextAlternative => ({ text }));
    if (!passed) {
      if (effect.request.type === 'entry' && !effect.request.strict) return;
      if (effect.request.type === 'service') {
        this.recordService(effect.request, undefined, call, effect.origin, facts);
        return;
      }
      const reason = `${nameOfFunction(fn)}() is passed a value that is only known at runtime, for ${
        effect.origin.how
      } at ${effect.origin.site}`;
      this.unresolvedRequest(effect.request, call, reason, facts, effect.origin.site);
      return;
    }
    const acknowledgement = this.acknowledgementAbove(call);
    for (const value of passed) {
      if ('text' in value) {
        this.record(effect.request, value.text + effect.suffix, call, effect.origin, facts);
      } else if (acknowledgement) {
        const note = `${effect.origin.how}: ${acknowledgement}`;
        facts.acknowledged.push({ site: this.site(call), note, origin: effect.origin.site });
      } else {
        const suffix = value.suffix + effect.suffix;
        // The caller's parameter may be too wide to list (a union whose other members lack the property) where this
        // one is not; the value passed is checked against both, so this one's still bounds it. Its literals are the
        // whole value only when nothing was added to it on the way in.
        const fallback = value.fallback ?? (value.suffix === '' ? effect.fallback : undefined);
        this.addEffect({ ...effect, param: value.param, suffix, fallback });
      }
    }
  }

  /**
   * A function handed on as a value is called where its arguments cannot be read. All that is known of them is the
   * parameter's type, so that is what the effect comes to there, and without a listable type it is unresolved.
   */
  private readEffectWhereHandedOn(effect: Effect, fn: FunctionNode, node: ts.Node, facts: DeclarationFacts): void {
    if (effect.fallback) {
      for (const text of effect.fallback) this.record(effect.request, text + effect.suffix, node, effect.origin, facts);
      return;
    }
    if (effect.request.type === 'entry' && !effect.request.strict) return;
    if (effect.request.type === 'service') {
      this.recordService(effect.request, undefined, node, effect.origin, facts);
      return;
    }
    const reason = `${nameOfFunction(
      fn
    )} makes a request on a type it is given, and is handed on here as a value: its calls cannot be read (${
      effect.origin.how
    } at ${effect.origin.site})`;
    this.unresolved(node, 'indirect', reason, facts, effect.origin.site);
  }

  /** What an effect comes to on the handler itself, which nothing here calls: its parameter's type, or nothing. */
  private readEffectAtHandler(effect: Effect, handler: FunctionNode, facts: DeclarationFacts): void {
    if (effect.fallback) {
      for (const text of effect.fallback) {
        this.record(effect.request, text + effect.suffix, handler, effect.origin, facts);
      }
      return;
    }
    if (effect.request.type === 'entry' && !effect.request.strict) return;
    if (effect.request.type === 'service') {
      this.recordService(effect.request, undefined, handler, effect.origin, facts);
      return;
    }
    facts.unresolved.push({
      site: effect.origin.site,
      kind: kindOfUnresolved(effect.request),
      reason: `${effect.origin.how} on a value the handler is passed, which is only known at runtime`,
    });
  }

  // ---- @fhirPermission -------------------------------------------------------------------------------------------

  private permissionTags(symbol: ts.Symbol): { action: FhirAction; parameter: string }[] {
    return symbol
      .getJsDocTags(this.checker)
      .filter((tag) => tag.name === PERMISSION_TAG)
      .map((tag) => {
        const [action, parameter] = ts.displayPartsToString(tag.text).trim().split(/\s+/);
        if (!FHIR_ACTIONS.includes(action as FhirAction) || !parameter) {
          throw new Error(
            `@${PERMISSION_TAG} on ${symbol.name} must be "<action> <parameter>", with an action of ${FHIR_ACTIONS.join(
              ', '
            )}.`
          );
        }
        return { action: action as FhirAction, parameter };
      });
  }

  /** The effects a function's tags declare: the parameter is a type's name, or a value that has a `resourceType`. */
  private taggedEffects(symbol: ts.Symbol, fn: FunctionNode): Effect[] {
    return this.permissionTags(symbol).map((tag) => {
      const index = fn.parameters.findIndex((p) => ts.isIdentifier(p.name) && p.name.text === tag.parameter);
      if (index < 0) {
        throw new Error(`@${PERMISSION_TAG} on ${symbol.name} names a parameter it does not have: ${tag.parameter}.`);
      }
      const type = this.checker.getTypeAtLocation(fn.parameters[index]);
      const isName = (type.isUnion() ? type.types : [type]).every((part) => part.flags & ts.TypeFlags.StringLike);
      const parameterPath: Step[] = isName ? [] : [{ property: 'resourceType' }];
      return {
        request: { type: 'sdk', action: tag.action },
        param: { fn, index, path: parameterPath },
        suffix: '',
        fallback: this.resolver.literalsAtPath(fn.parameters[index], parameterPath),
        origin: { site: this.site(fn), how: `${symbol.name}()` },
      };
    });
  }

  /**
   * Whether a request the analyzer cannot resolve here sits in a helper tagged for the same action. Such a helper
   * is generic in the resource type, and each of its callers is read instead.
   */
  private isLeftToCallers(node: ts.Node, actions: FhirAction[]): boolean {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
      if (!ts.isFunctionLike(current)) continue;
      const named = ts.isVariableDeclaration(current.parent) ? current.parent : current;
      const name = (named as ts.NamedDeclaration).name;
      const symbol = name && this.checker.getSymbolAtLocation(name);
      if (symbol && this.permissionTags(symbol).some((tag) => actions.includes(tag.action))) return true;
    }
    return false;
  }

  // ---- search params and bundle entries --------------------------------------------------------------------------

  private visitObjectLiteral(literal: ts.ObjectLiteralExpression, facts: DeclarationFacts): void {
    const properties = propertiesOf(literal);
    const name = properties.get('name');
    const value = properties.get('value');
    if (name && value) this.visitSearchParam(literal, name, value, facts);

    // `{ _include: 'Encounter:subject' }`, `{ _revinclude: ['Task:encounter', …] }`
    for (const [key, initializer] of properties) {
      const kind = INCLUDE_PARAM.exec(key);
      if (!kind) continue;
      const values = unionOf([this.resolver.resolve(initializer), this.resolver.resolve(initializer, ['element'])]);
      const request: Request = { type: 'include', reverse: !!kind[1] };
      // A property of this name that holds anything but `Type:param` values is not a search's (an enum of names).
      const written = values?.filter((v) => !('text' in v) || /^([A-Z][A-Za-z]+:|\*$|\$\{)/.test(v.text));
      if (written) this.settle(request, written, literal, key, facts);
      else this.unresolved(literal, 'include-value', `${key} with a value that is only known at runtime`, facts);
    }

    const method = properties.get('method');
    const url = properties.get('url');
    if (method && url) this.visitBundleEntry(literal, method, url, properties.get('resource'), facts);
  }

  private visitSearchParam(
    literal: ts.ObjectLiteralExpression,
    name: ts.Expression,
    value: ts.Expression,
    facts: DeclarationFacts
  ): void {
    const names = this.resolver.resolveKnown(name);
    if (!names) {
      if (this.isTypedAs(literal, 'SearchParam')) {
        facts.dynamicSearchParams.push({ site: this.site(literal), note: `name: ${name.getText().slice(0, 40)}` });
      }
      return;
    }
    for (const paramName of names) {
      const kind = INCLUDE_PARAM.exec(paramName);
      if (kind) {
        const values = this.resolver.resolve(value);
        const request: Request = { type: 'include', reverse: !!kind[1] };
        if (values) this.settle(request, values, literal, paramName, facts);
        else
          this.unresolved(literal, 'include-value', `${paramName} with a value that is only known at runtime`, facts);
      }
      this.visitChains(paramName, literal, facts, this.searchedTypeAround(literal));
    }
  }

  /** The resource type of the `fhir.search({ resourceType, params: [ … ] })` a search param is written in. */
  private searchedTypeAround(param: ts.ObjectLiteralExpression): string[] | undefined {
    const params = param.parent;
    const property = ts.isArrayLiteralExpression(params) ? params.parent : undefined;
    const search = property && ts.isPropertyAssignment(property) ? property.parent : undefined;
    return search && ts.isObjectLiteralExpression(search)
      ? this.resolver.resolveKnown(search, [{ property: 'resourceType' }])
      : undefined;
  }

  /**
   * Chained search reads the resource types it chains through. Whether Oystehr checks the caller's access to them
   * is not documented, so they are taken to need FHIR:Search, which can only err towards a wider role. A chain
   * through a reference that names no type is granted on every type the reference may point at.
   */
  private visitChains(text: string, node: ts.Node, facts: DeclarationFacts, searchedTypes?: string[]): void {
    const site = this.site(node);
    const chained = (resourceType: string, how: string): void => {
      if (resourceType === ANY_RESOURCE_TYPE || this.isFhirResourceType(resourceType))
        facts.findings.push({ action: 'FHIR:Search', resourceType, site, how });
    };
    for (const match of text.matchAll(HAS_PARAM)) chained(match[1], `reverse chain ${match[0]}…`);
    for (const match of text.matchAll(TYPED_CHAIN)) chained(match[1], `chain through ${match[1]}`);

    const untyped = UNTYPED_CHAIN.exec(text);
    if (!untyped) return;
    const targets = new Set<string>();
    for (const [key, types] of Object.entries(this.referenceTargets)) {
      const [base, param] = key.split(':');
      if (param !== untyped[1] || (searchedTypes && !searchedTypes.includes(base))) continue;
      (types === '*' ? [ANY_RESOURCE_TYPE] : types).forEach((type) => targets.add(type));
    }
    // A name with a dot that is no reference parameter is not a chain (`receipt.pdf`).
    for (const target of targets) chained(target, `chain through ${untyped[1]}`);
  }

  private include(
    reverse: boolean,
    value: string,
    node: ts.Node,
    origin: Effect['origin'],
    facts: DeclarationFacts
  ): void {
    const how = `_${reverse ? 'rev' : ''}include=${value}`;
    const site = this.site(node);
    const from = origin.site === site ? {} : { origin: origin.site };
    const [source, param, target] = value.split(':');
    const known = (name: string | undefined): name is string => !!name && !name.includes(HOLE) && name !== '*';

    let targets: string[] | undefined;
    if (reverse) {
      // `Task:based-on` brings back Tasks: the type is the one it names.
      targets = known(source) ? [source] : undefined;
    } else if (value === '*') {
      // Every reference of every resource the search returns.
      targets = [ANY_RESOURCE_TYPE];
    } else if (known(target)) {
      targets = [target];
    } else if (known(source) && (known(param) || param === '*')) {
      // Every type the reference may point at in FHIR; for `Source:*`, every reference of Source.
      const allowed = Object.entries(this.referenceTargets)
        .filter(
          ([reference]) => reference === `${source}:${param}` || (param === '*' && reference.startsWith(`${source}:`))
        )
        .map(([, types]) => types);
      targets =
        allowed.length === 0 ? undefined : allowed.includes('*') ? [ANY_RESOURCE_TYPE] : (allowed.flat() as string[]);
    }
    targets = targets?.filter((type) => type === ANY_RESOURCE_TYPE || this.isFhirResourceType(type));
    if (!targets?.length) {
      const kind = known(source) && known(param) ? 'include-target' : 'include-value';
      const reason = `${how} names no reference the analyzer knows the target types of`;
      this.unresolved(node, kind, reason, facts, from.origin);
      return;
    }
    for (const resourceType of targets) {
      facts.findings.push({ action: 'FHIR:Search', resourceType, site, how, ...from });
    }
  }

  /** `_include=…` and chained parameters written inside a URL or any other text. */
  private visitText(node: ts.StringLiteralLike | ts.TemplateExpression, facts: DeclarationFacts): void {
    const holes = ts.isTemplateExpression(node) ? node.templateSpans.map((span) => span.expression) : [];
    const text = ts.isTemplateExpression(node)
      ? node.head.text + node.templateSpans.map((span, index) => `\${${index}}${span.literal.text}`).join('')
      : node.text;
    if (!text.includes('_include') && !text.includes('_revinclude') && !/[?&][a-z_]/.test(text)) return;

    for (const match of text.matchAll(INCLUDE_IN_URL)) {
      const request: Request = { type: 'include', reverse: !!match[1] };
      const how = match[0].split('=')[0];
      if (match[3] !== undefined) {
        const values = unionOf([
          this.resolver.resolve(holes[Number(match[3])]),
          this.resolver.resolve(holes[Number(match[3])], ['element']),
        ]);
        if (values) this.settle(request, values, node, how, facts);
        else this.unresolved(node, 'include-value', `${how} with a value that is only known at runtime`, facts);
      } else {
        this.settle(request, [{ text: match[2] }], node, how, facts);
      }
    }
    // Only the query of a URL is read for chains: any other text has colons and dots of its own.
    const query = /\?(.*)$/s.exec(text)?.[1];
    if (query === undefined) return;
    const searched = this.parseTarget(text.replace(/\$\{\d+\}/g, HOLE));
    for (const param of query.split('&')) {
      this.visitChains(param.split('=')[0], node, facts, searched && [searched.resourceType]);
    }
  }

  private visitBundleEntry(
    literal: ts.ObjectLiteralExpression,
    method: ts.Expression,
    url: ts.Expression,
    resource: ts.Expression | undefined,
    facts: DeclarationFacts
  ): void {
    const typedAsEntry = this.isTypedAs(literal, 'BatchInput');
    const methods = this.resolver.resolveKnown(method)?.filter((m) => HTTP_METHODS.has(m));
    if (!methods?.length) {
      if (typedAsEntry)
        this.unresolved(literal, 'entry', 'bundle entry with a method that is only known at runtime', facts);
      return;
    }
    // A relative URL that starts with a value (`/${type}/${id}`) is a FHIR entry's, whatever the object is typed as.
    const unwrapped = skipOuterExpressions(url);
    const startsWithValue = ts.isTemplateExpression(unwrapped) && unwrapped.head.text.replace(/^\//, '') === '';
    const request: Request = { type: 'entry', methods, strict: typedAsEntry || startsWithValue };

    const targets = this.resolver.resolve(url);
    const readable = targets?.every((target) => !('text' in target) || this.parseTarget(target.text));
    if (targets && targets.length > 0 && readable) {
      this.settle(request, targets, literal, `${methods.join('|')} entry`, facts);
      return;
    }
    // A POST or PUT entry whose URL cannot be read still carries the resource it writes.
    const written = resource && this.resolver.resolve(resource, [{ property: 'resourceType' }]);
    if (written && written.length > 0) {
      this.settle(request, written, literal, `${methods.join('|')} entry`, facts);
    } else if (request.strict) {
      this.unresolvedRequest(request, literal, 'bundle entry with a url that is only known at runtime', facts);
    }
  }

  /** Whether the SDK types an object literal as one of its own types whose name starts with `prefix`. */
  private isTypedAs(literal: ts.ObjectLiteralExpression, prefix: string): boolean {
    const contextual = this.checker.getContextualType(literal);
    const candidates = contextual ? (contextual.isUnion() ? contextual.types : [contextual]) : [];
    return candidates.some((candidate) => {
      const symbol = candidate.aliasSymbol ?? candidate.getSymbol();
      return (
        !!symbol?.name.startsWith(prefix) &&
        !!symbol.declarations?.some((d) => /@oystehr\/sdk\//.test(d.getSourceFile().fileName))
      );
    });
  }

  private isFhirResourceType(name: string): boolean {
    this.fhirResourceTypes ??= this.readFhirResourceTypes();
    // Without the FHIR types in the program there is nothing to check a name against.
    return this.fhirResourceTypes.size === 0 || this.fhirResourceTypes.has(name);
  }

  private readFhirResourceTypes(): Set<string> {
    const names = new Set<string>();
    const fhirTypes = this.program.getSourceFiles().find((file) => /@types\/fhir\/r4b\.d\.ts$/.test(file.fileName));
    const moduleSymbol = fhirTypes && this.checker.getSymbolAtLocation(fhirTypes);
    const fhirResource =
      moduleSymbol && this.checker.getExportsOfModule(moduleSymbol).find((s) => s.name === 'FhirResource');
    const union = fhirResource && this.checker.getDeclaredTypeOfSymbol(fhirResource);
    for (const member of union?.isUnion() ? union.types : []) {
      const property = member.getProperty('resourceType');
      const type = property && this.checker.getTypeOfSymbol(property);
      if (type?.isStringLiteral()) names.add(type.value);
    }
    return names;
  }

  // ---- unresolved sites -------------------------------------------------------------------------------------------

  private unresolvedRequest(
    request: FhirRequest,
    node: ts.Node,
    reason: string,
    facts: DeclarationFacts,
    origin?: string
  ): void {
    const actions: FhirAction[] =
      request.type === 'sdk'
        ? [request.action]
        : request.type === 'include'
        ? ['FHIR:Search']
        : request.methods
            .flatMap((method) => [bundleEntryAction(method, ''), bundleEntryAction(method, '/')])
            .filter(isAction);
    if (this.isLeftToCallers(node, actions)) {
      // The tag on the helper states the request, and is read at each call of the helper.
      facts.requests.delete(this.site(node));
      return;
    }
    this.unresolved(node, kindOfUnresolved(request), reason, facts, origin);
  }

  private unresolved(
    node: ts.Node,
    kind: UnresolvedKind,
    reason: string,
    facts: DeclarationFacts,
    origin?: string
  ): void {
    const site = this.site(node);
    const from = origin && origin !== site ? { origin } : {};
    const acknowledgement = this.acknowledgementAbove(node);
    if (acknowledgement) facts.acknowledged.push({ site, note: `${reason}: ${acknowledgement}`, ...from });
    else if (!facts.unresolved.some((u) => u.site === site && u.reason === reason)) {
      facts.unresolved.push({ site, kind, reason, ...from });
    }
  }

  /** The reason given by a `zambda-permissions: covered -- <reason>` comment on the line above the node's. */
  private acknowledgementAbove(node: ts.Node): string | undefined {
    return this.commentAbove(node, ACKNOWLEDGEMENT);
  }

  /** What a `zambda-permissions:` comment of the pattern's kind says, on the line above the node's. */
  private commentAbove(node: ts.Node, pattern: RegExp): string | undefined {
    const sourceFile = node.getSourceFile();
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    if (line === 0) return undefined;
    const lineStarts = sourceFile.getLineStarts();
    const above = sourceFile.text.slice(lineStarts[line - 1], lineStarts[line]);
    return pattern.exec(above.trim())?.[1];
  }
}

function emptyFacts(): DeclarationFacts {
  return {
    findings: [],
    services: [],
    unresolved: [],
    acknowledged: [],
    requests: new Map(),
    fetches: [],
    suspicious: [],
    dynamicSearchParams: [],
    references: new Set(),
  };
}

function kindOfUnresolved(request: FhirRequest): UnresolvedKind {
  return request.type === 'sdk' ? 'type' : request.type === 'entry' ? 'entry' : 'include-value';
}

function isAction(action: FhirAction | undefined): action is FhirAction {
  return action !== undefined;
}

function isWithin(node: ts.Node, ancestor: ts.Node): boolean {
  for (let current: ts.Node | undefined = node; current; current = current.parent) {
    if (current === ancestor) return true;
  }
  return false;
}

function unionOf(lists: (TextAlternative[] | undefined)[]): TextAlternative[] | undefined {
  return lists.some((list) => !list) ? undefined : lists.flatMap((list) => list ?? []);
}

function propertiesOf(literal: ts.ObjectLiteralExpression): Map<string, ts.Expression> {
  const properties = new Map<string, ts.Expression>();
  for (const property of literal.properties) {
    if (ts.isPropertyAssignment(property) && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) {
      properties.set(property.name.text, property.initializer);
    } else if (ts.isShorthandPropertyAssignment(property)) {
      properties.set(property.name.text, property.name);
    }
  }
  return properties;
}

function bundleEntryAction(method: string, rest: string): FhirAction | undefined {
  const onInstance = rest.startsWith('/') && !rest.startsWith('/_search');
  switch (method) {
    case 'GET':
    case 'HEAD':
      if (rest.includes('/_history')) return 'FHIR:History';
      return onInstance ? 'FHIR:Read' : 'FHIR:Search';
    case 'POST':
      return rest.startsWith('/_search') ? 'FHIR:Search' : 'FHIR:Create';
    case 'PUT':
    case 'PATCH':
      return 'FHIR:Update';
    case 'DELETE':
      return 'FHIR:Delete';
    default:
      return undefined;
  }
}

// ---- results ---------------------------------------------------------------------------------------------------

export type PermissionSet = Partial<Record<FhirAction, string[]>>;

/** The distinct resource types per action, sorted; only `*` for an action that is needed on every resource type. */
export function permissionSetOf(findings: Pick<PermissionFinding, 'action' | 'resourceType'>[]): PermissionSet {
  const set: PermissionSet = {};
  for (const action of FHIR_ACTIONS) {
    const resourceTypes = [...new Set(findings.filter((f) => f.action === action).map((f) => f.resourceType))].sort();
    if (resourceTypes.includes(ANY_RESOURCE_TYPE)) set[action] = [ANY_RESOURCE_TYPE];
    else if (resourceTypes.length > 0) set[action] = resourceTypes;
  }
  return set;
}

export interface AccessPolicyRule {
  resource: string[];
  action: string[];
  effect: 'Allow';
}

/**
 * The access policy of a role that grants a permission set: one rule per distinct set of actions.
 *
 * Every committed role that allows a search on a type allows reading it too, and whether Oystehr returns a search's
 * resources to a role that may not read them is not something this was checked against, so `searchImpliesRead`
 * (the default) keeps that pairing. `FHIR:History` is documented as granting nothing without `FHIR:Read` on the same
 * resource (docs.oystehr.com, Access Policies, Actions: "Dependencies"), so a role that needs one is given the other.
 */
export function accessPolicyOf(
  permissions: PermissionSet,
  { searchImpliesRead = true, services = [] as ServicePermission[] } = {}
): AccessPolicyRule[] {
  const actionsOf = new Map<string, Set<string>>();
  const allow = (resource: string, action: string): void => {
    actionsOf.set(resource, (actionsOf.get(resource) ?? new Set()).add(action));
  };
  for (const action of FHIR_ACTIONS) {
    for (const resourceType of permissions[action] ?? []) {
      allow(`FHIR:${resourceType}`, action);
      if (action === 'FHIR:Search' && searchImpliesRead) allow(`FHIR:${resourceType}`, 'FHIR:Read');
      if (action === 'FHIR:History') allow(`FHIR:${resourceType}`, 'FHIR:Read');
    }
  }
  for (const service of services) allow(service.resource, service.action);

  // An action allowed on every resource type (`FHIR:*`) needs no rule of its own for any one of them.
  const anyType = actionsOf.get(`FHIR:${ANY_RESOURCE_TYPE}`);
  for (const [resource, actions] of anyType ? actionsOf : []) {
    if (resource === `FHIR:${ANY_RESOURCE_TYPE}` || !resource.startsWith('FHIR:')) continue;
    anyType!.forEach((action) => actions.delete(action));
    if (actions.size === 0) actionsOf.delete(resource);
  }

  // FHIR resources first, then the other services, each in name order; a rule's actions in the order above.
  const rank = (name: string): string => `${name.startsWith('FHIR:') ? 0 : 1}${name}`;
  const position = (action: string): number => FHIR_ACTIONS.indexOf(action as FhirAction) + 1 || 99;
  const rules = new Map<string, AccessPolicyRule>();
  for (const resource of [...actionsOf.keys()].sort((a, b) => rank(a).localeCompare(rank(b)))) {
    const action = [...(actionsOf.get(resource) ?? [])].sort((a, b) => position(a) - position(b) || a.localeCompare(b));
    const key = action.join(',');
    const rule = rules.get(key) ?? { resource: [], action, effect: 'Allow' };
    rule.resource.push(resource);
    rules.set(key, rule);
  }
  return [...rules.values()];
}

// ---- programs --------------------------------------------------------------------------------------------------

/** A TypeScript program over the given handler files, with the compiler options of the tsconfig beside them. */
export function createProgram(
  entryFiles: string[],
  tsconfigPath: string,
  host?: (options: ts.CompilerOptions) => ts.CompilerHost
): ts.Program {
  const config = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(tsconfigPath));
  const compilerOptions = { ...options, noEmit: true, skipLibCheck: true };
  return ts.createProgram({ rootNames: entryFiles, options: compilerOptions, host: host?.(compilerOptions) });
}
