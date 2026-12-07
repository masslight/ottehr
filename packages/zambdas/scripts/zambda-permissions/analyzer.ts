/**
 * Derives the FHIR permissions a zambda needs from its source, without running it.
 *
 * From the handler's export it follows every reference to code in this repo (functions called, callbacks passed,
 * constants read), and in everything it reaches it looks for the places a FHIR request is made or described:
 *
 *   - a call to the SDK's `fhir.search / get / create / update / patch / delete / history`, whose resource type is
 *     read from the type of its argument;
 *   - a batch or transaction entry written as `{ method, url }`, read from the method and the head of the URL;
 *   - an `_include` or `_revinclude`, as a `{ name, value }` search param or inside a URL;
 *   - a call to a function tagged `@fhirPermission <action> <parameter>`: a helper that makes or builds a request
 *     on a resource type it is handed, as the type's name or as a value that has a `resourceType`. The type is
 *     read at each call of the helper, and a request inside it on a type only its caller knows is left to them.
 *
 * What is reachable is more than what runs: a branch never taken still counts, so for the requests it recognizes the
 * result errs towards more permissions than a given invocation uses. Every place a request is made on a resource
 * type the analyzer could not pin down is listed in `unresolved`, and a permission set with unresolved sites is not
 * complete.
 *
 * What it does not see: a FHIR request made without the SDK's typed client (through a client typed `any`, or a raw
 * `fetch`, which is listed in `rawFetches` but not read), and which token a request is made with. Calls to other
 * Oystehr services are listed in `otherSdkCalls` and not turned into permissions.
 */
import path from 'node:path';
import ts from 'typescript';
import { INCLUDE_TARGETS } from './include-targets';

export type FhirAction = 'FHIR:Search' | 'FHIR:Read' | 'FHIR:Create' | 'FHIR:Update' | 'FHIR:Delete' | 'FHIR:History';

const FHIR_ACTIONS: FhirAction[] = [
  'FHIR:Search',
  'FHIR:Read',
  'FHIR:Create',
  'FHIR:Update',
  'FHIR:Delete',
  'FHIR:History',
];

export interface PermissionFinding {
  action: FhirAction;
  resourceType: string;
  /** `file:line` of the code that makes or describes the request. */
  site: string;
  /** What the analyzer recognized there. */
  how: string;
  /** The chain of declarations that leads from the handler to that code. */
  reachedThrough: string[];
}

export interface UnresolvedSite {
  site: string;
  reason: string;
  reachedThrough: string[];
}

export interface SiteNote {
  site: string;
  note: string;
}

export interface ZambdaPermissions {
  findings: PermissionFinding[];
  /** Requests on a resource type the analyzer could not determine. Not empty means the findings are incomplete. */
  unresolved: UnresolvedSite[];
  /** Unresolved sites the code marks as covered, with the reason it gives. */
  acknowledged: SiteNote[];
  /** Calls to Oystehr services other than FHIR, which need actions this analyzer does not map yet. */
  otherSdkCalls: SiteNote[];
  /** `fetch` calls, which bypass the SDK and are not analyzed. */
  rawFetches: string[];
  declarationsReached: number;
}

interface DeclarationFacts {
  findings: Omit<PermissionFinding, 'reachedThrough'>[];
  unresolved: Omit<UnresolvedSite, 'reachedThrough'>[];
  acknowledged: SiteNote[];
  otherSdkCalls: SiteNote[];
  rawFetches: string[];
  references: Set<ts.Node>;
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

// Entries of these are found where they are written (`{ method, url }`), not at the call that sends them.
const SDK_FHIR_BUNDLE_METHODS = new Set(['batch', 'transaction']);

// SDK `fhir` members that format a value and send nothing.
const SDK_FHIR_PURE_METHODS = new Set(['formatHumanName', 'formatAddress']);

const SDK_CLASS_FILE = /@oystehr\/sdk\/dist\/[^/]+\/resources\/classes\/([\w-]+)\.d\.ts$/;

const INCLUDE_PARAM = /^_(rev)?include(?::iterate)?$/;
const INCLUDE_IN_URL = /_(rev)?include(?::iterate)?=([A-Za-z]+:[A-Za-z_-]+(?::[A-Za-z]+)?|\*|\$\{\})/g;

export const PERMISSION_TAG = 'fhirPermission';

/** An unresolved site on the line after this comment is taken as covered; the text after `--` says by what. */
const ACKNOWLEDGEMENT = /zambda-permissions: covered -- (\S.*?)\s*(?:\*\/)?$/;

// A site whose resource type is a union this wide is generic code, not a request on that many types.
const MAX_RESOURCE_TYPES_PER_SITE = 25;

const TEMPLATE_HOLE = '${}';

export interface AnalyzerOptions {
  /** Sites are reported relative to this directory. */
  rootDir: string;
  includeTargets?: Record<string, string[]>;
}

export class ZambdaPermissionAnalyzer {
  private readonly checker: ts.TypeChecker;
  private readonly includeTargets: Record<string, string[]>;
  private readonly facts = new Map<ts.Node, DeclarationFacts>();
  private fhirResourceTypes: Set<string> | undefined;

  constructor(
    private readonly program: ts.Program,
    private readonly options: AnalyzerOptions
  ) {
    this.checker = program.getTypeChecker();
    this.includeTargets = options.includeTargets ?? INCLUDE_TARGETS;
  }

  /** The permissions of everything reachable from `exportName` of `entryFile`. */
  analyze(entryFile: string, exportName = 'index'): ZambdaPermissions {
    const sourceFile = this.program.getSourceFile(entryFile);
    if (!sourceFile) throw new Error(`${entryFile} is not part of the program.`);
    const moduleSymbol = this.checker.getSymbolAtLocation(sourceFile);
    const exported = moduleSymbol && this.checker.getExportsOfModule(moduleSymbol).find((s) => s.name === exportName);
    const roots = exported ? this.runtimeDeclarations(this.resolveAlias(exported)) : [];
    if (roots.length === 0) throw new Error(`${entryFile} has no export named "${exportName}".`);

    // Breadth first, so `reachedThrough` is a shortest chain from the handler.
    const reachedFrom = new Map<ts.Node, ts.Node | undefined>(roots.map((root) => [root, undefined]));
    const queue = [...roots];
    const result: ZambdaPermissions = {
      findings: [],
      unresolved: [],
      acknowledged: [],
      otherSdkCalls: [],
      rawFetches: [],
      declarationsReached: 0,
    };
    for (let declaration = queue.shift(); declaration; declaration = queue.shift()) {
      const facts = this.factsOf(declaration);
      const reachedThrough = this.chainTo(declaration, reachedFrom);
      result.findings.push(...facts.findings.map((finding) => ({ ...finding, reachedThrough })));
      result.unresolved.push(...facts.unresolved.map((site) => ({ ...site, reachedThrough })));
      result.acknowledged.push(...facts.acknowledged);
      result.otherSdkCalls.push(...facts.otherSdkCalls);
      result.rawFetches.push(...facts.rawFetches);
      for (const reference of facts.references) {
        if (!reachedFrom.has(reference)) {
          reachedFrom.set(reference, declaration);
          queue.push(reference);
        }
      }
    }
    result.declarationsReached = reachedFrom.size;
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
    const facts: DeclarationFacts = {
      findings: [],
      unresolved: [],
      acknowledged: [],
      otherSdkCalls: [],
      rawFetches: [],
      references: new Set(),
    };
    this.facts.set(declaration, facts);

    const visit = (node: ts.Node): void => {
      // Types name no code that runs. (A type argument is not how a request's resource type is read either.)
      if (ts.isTypeNode(node)) return;
      if (ts.isIdentifier(node)) this.visitIdentifier(node, declaration, facts);
      else if (ts.isCallExpression(node)) this.visitCall(node, facts);
      else if (ts.isObjectLiteralExpression(node)) this.visitObjectLiteral(node, facts);
      if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) this.visitUrlText(node, facts);
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(declaration, visit);
    return facts;
  }

  private visitIdentifier(identifier: ts.Identifier, current: ts.Node, facts: DeclarationFacts): void {
    const symbol = this.symbolOf(identifier);
    if (!symbol) return;
    for (const declaration of this.runtimeDeclarations(symbol)) {
      if (!isWithin(declaration, current)) facts.references.add(declaration);
    }
    // A tagged helper passed around as a value is called somewhere this analysis cannot see the argument.
    const isCallee =
      ts.isCallExpression(identifier.parent) && identifier.parent.expression === identifier
        ? true
        : ts.isPropertyAccessExpression(identifier.parent) &&
          identifier.parent.name === identifier &&
          ts.isCallExpression(identifier.parent.parent) &&
          identifier.parent.parent.expression === identifier.parent;
    const isOwnName = symbol.declarations?.some((d) => (d as ts.NamedDeclaration).name === identifier);
    if (!isCallee && !isOwnName && this.permissionTags(symbol).length > 0) {
      this.unresolved(
        identifier,
        `${identifier.text} is tagged @${PERMISSION_TAG} but used here as a value, not called`,
        facts
      );
    }
  }

  private symbolOf(identifier: ts.Identifier): ts.Symbol | undefined {
    const symbol = ts.isShorthandPropertyAssignment(identifier.parent)
      ? this.checker.getShorthandAssignmentValueSymbol(identifier.parent)
      : this.checker.getSymbolAtLocation(identifier);
    return symbol && this.resolveAlias(symbol);
  }

  private resolveAlias(symbol: ts.Symbol): ts.Symbol {
    return symbol.flags & ts.SymbolFlags.Alias ? this.checker.getAliasedSymbol(symbol) : symbol;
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
    const callee = call.expression;
    const name = ts.isPropertyAccessExpression(callee) ? callee.name : callee;
    const symbol = ts.isIdentifier(name) ? this.symbolOf(name) : undefined;
    if (!symbol) return;

    const sdk = this.sdkMember(symbol);
    if (sdk?.service === 'fhir') {
      this.visitSdkFhirCall(sdk.method, call, facts);
    } else if (sdk) {
      facts.otherSdkCalls.push({ site: this.site(call), note: `${sdk.service}.${sdk.method}` });
    } else if (ts.isIdentifier(callee) && callee.text === 'fetch' && this.isAmbient(symbol)) {
      facts.rawFetches.push(this.site(call));
    }

    for (const tag of this.permissionTags(symbol)) this.visitTaggedCall(tag, symbol, call, facts);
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

  private visitSdkFhirCall(method: string, call: ts.CallExpression, facts: DeclarationFacts): void {
    if (SDK_FHIR_BUNDLE_METHODS.has(method) || SDK_FHIR_PURE_METHODS.has(method)) return;
    const action = SDK_FHIR_ACTIONS[method];
    if (!action) {
      facts.otherSdkCalls.push({ site: this.site(call), note: `fhir.${method}` });
      return;
    }
    const argument = call.arguments[0];
    const resourceTypes = argument && this.resourceTypesOf(argument);
    if (!resourceTypes) {
      if (this.isLeftToCallers(call, action)) return;
      this.unresolved(call, `fhir.${method} on a resource type the type checker cannot narrow`, facts);
      return;
    }
    for (const resourceType of resourceTypes) {
      facts.findings.push({ action, resourceType, site: this.site(call), how: `fhir.${method}` });
    }
  }

  /** The `resourceType` of the value an expression holds: `{ resourceType: 'Patient', … }`, a Patient, a union. */
  private resourceTypesOf(expression: ts.Expression): string[] | undefined {
    const unwrapped = skipOuterExpressions(expression);
    if (ts.isObjectLiteralExpression(unwrapped)) {
      // Read the property as written: the literal's own type widens 'Patient' to string where nothing narrows it.
      const property = propertiesOf(unwrapped).get('resourceType');
      if (property) return this.stringLiteralsOf(property);
    }
    const type = this.checker.getTypeAtLocation(expression);
    const property = this.checker.getPropertyOfType(type, 'resourceType');
    return property && this.stringLiteralsOfType(this.checker.getTypeOfSymbolAtLocation(property, expression));
  }

  private stringLiteralsOf(expression: ts.Expression): string[] | undefined {
    const unwrapped = skipOuterExpressions(expression);
    if (ts.isStringLiteralLike(unwrapped)) return [unwrapped.text];
    return this.stringLiteralsOfType(this.checker.getTypeAtLocation(expression));
  }

  private stringLiteralsOfType(type: ts.Type): string[] | undefined {
    const literals: string[] = [];
    for (const part of type.isUnion() ? type.types : [type]) {
      if (part.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) continue;
      if (!part.isStringLiteral()) return undefined;
      literals.push(part.value);
    }
    return literals.length > 0 && literals.length <= MAX_RESOURCE_TYPES_PER_SITE ? literals : undefined;
  }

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

  private visitTaggedCall(
    tag: { action: FhirAction; parameter: string },
    symbol: ts.Symbol,
    call: ts.CallExpression,
    facts: DeclarationFacts
  ): void {
    const declaration = symbol.valueDeclaration;
    const initializer = declaration && ts.isVariableDeclaration(declaration) ? declaration.initializer : declaration;
    const signature = initializer && ts.isFunctionLike(initializer) ? initializer : undefined;
    const index = signature?.parameters.findIndex((p) => ts.isIdentifier(p.name) && p.name.text === tag.parameter);
    if (index === undefined || index < 0) {
      throw new Error(`@${PERMISSION_TAG} on ${symbol.name} names a parameter it does not have: ${tag.parameter}.`);
    }
    const argument = call.arguments[index];
    const resourceTypes = argument && (this.stringLiteralsOf(argument) ?? this.resourceTypesOf(argument));
    if (!resourceTypes) {
      if (this.isLeftToCallers(call, tag.action)) return;
      this.unresolved(call, `${symbol.name}() with a ${tag.parameter} the type checker cannot narrow`, facts);
      return;
    }
    for (const resourceType of resourceTypes) {
      facts.findings.push({ action: tag.action, resourceType, site: this.site(call), how: `${symbol.name}()` });
    }
  }

  /**
   * Whether a request the analyzer cannot resolve here sits in a helper tagged for the same action. Such a helper
   * is generic in the resource type, and each of its callers is read instead.
   */
  private isLeftToCallers(node: ts.Node, action: FhirAction): boolean {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
      if (!ts.isFunctionLike(current)) continue;
      const named = ts.isVariableDeclaration(current.parent) ? current.parent : current;
      const name = (named as ts.NamedDeclaration).name;
      const symbol = name && this.checker.getSymbolAtLocation(name);
      if (symbol && this.permissionTags(symbol).some((tag) => tag.action === action)) return true;
    }
    return false;
  }

  // ---- search params and bundle entries --------------------------------------------------------------------------

  private visitObjectLiteral(literal: ts.ObjectLiteralExpression, facts: DeclarationFacts): void {
    const properties = propertiesOf(literal);
    const name = properties.get('name');
    const value = properties.get('value');
    if (name && value) {
      const kinds = (this.stringLiteralsOf(name) ?? []).map((n) => INCLUDE_PARAM.exec(n)).filter((m) => m !== null);
      if (kinds.length > 0) {
        const values = this.stringLiteralsOf(value);
        if (!values) this.unresolved(literal, `${name.getText()} with a value that is not a literal`, facts);
        for (const kind of kinds) {
          for (const included of values ?? [])
            this.include(kind[1] ? 'revinclude' : 'include', included, literal, facts);
        }
      }
    }
    const method = properties.get('method');
    const url = properties.get('url');
    if (method && url) this.visitBundleEntry(literal, method, url, properties.get('resource'), facts);
  }

  private include(kind: 'include' | 'revinclude', value: string, node: ts.Node, facts: DeclarationFacts): void {
    const how = `_${kind}=${value}`;
    const [source, param, target] = value.split(':');
    const targets =
      kind === 'revinclude'
        ? [source]
        : target
        ? [target]
        : param
        ? this.includeTargets[`${source}:${param}`]
        : undefined;
    if (!targets || !param) {
      this.unresolved(node, `${how} has no known target types (add it to INCLUDE_TARGETS)`, facts);
      return;
    }
    for (const resourceType of targets) {
      facts.findings.push({ action: 'FHIR:Search', resourceType, site: this.site(node), how });
    }
  }

  private visitUrlText(node: ts.StringLiteralLike | ts.TemplateExpression, facts: DeclarationFacts): void {
    const text = ts.isTemplateExpression(node)
      ? node.head.text + node.templateSpans.map((span) => TEMPLATE_HOLE + span.literal.text).join('')
      : node.text;
    for (const match of text.matchAll(INCLUDE_IN_URL)) {
      if (match[2] === TEMPLATE_HOLE || match[2] === '*') {
        this.unresolved(node, `${match[0].split('=')[0]} with a value that is not a literal`, facts);
      } else {
        this.include(match[1] ? 'revinclude' : 'include', match[2], node, facts);
      }
    }
  }

  private visitBundleEntry(
    literal: ts.ObjectLiteralExpression,
    method: ts.Expression,
    url: ts.Expression,
    resource: ts.Expression | undefined,
    facts: DeclarationFacts
  ): void {
    const methods = this.stringLiteralsOf(method);
    const target = this.urlTarget(url) ?? this.resourceTarget(resource);
    if (!methods || !target) {
      // Only an object the SDK types as a bundle entry is known to be one; `{ method, url }` is a common shape.
      if (this.isSdkBundleEntry(literal)) {
        this.unresolved(literal, `bundle entry with a ${methods ? 'url' : 'method'} that is not a literal`, facts);
      }
      return;
    }
    for (const entryMethod of methods) {
      const action = bundleEntryAction(entryMethod, target.rest);
      if (!action) continue;
      for (const resourceType of target.resourceTypes) {
        const how = `${entryMethod} ${resourceType}${target.rest.replace(/\?.*$/s, '?…')}`;
        facts.findings.push({ action, resourceType, site: this.site(literal), how });
      }
    }
  }

  /** The resource type a relative FHIR URL starts with, and what follows it: `Patient` + `/${}`, `Task` + `?…`. */
  private urlTarget(url: ts.Expression): { resourceTypes: string[]; rest: string } | undefined {
    const expression = skipOuterExpressions(url);
    let text: string | undefined;
    if (ts.isTemplateExpression(expression)) {
      const [first, ...others] = expression.templateSpans;
      if (expression.head.text.replace(/^\//, '') === '') {
        // `/${resource.resourceType}/${resource.id}`
        const resourceTypes = this.stringLiteralsOf(first.expression)?.filter((type) => this.isFhirResourceType(type));
        if (!resourceTypes?.length) return undefined;
        return { resourceTypes, rest: first.literal.text + (others.length > 0 ? TEMPLATE_HOLE : '') };
      }
      text = expression.head.text + TEMPLATE_HOLE;
    } else {
      const literals = this.stringLiteralsOf(expression);
      text = literals?.length === 1 ? literals[0] : undefined;
    }
    const match = text === undefined ? null : /^\/?([A-Z][A-Za-z]+)(.*)$/s.exec(text);
    if (!match || !this.isFhirResourceType(match[1])) return undefined;
    return { resourceTypes: [match[1]], rest: match[2] };
  }

  /** A POST or PUT entry whose URL is built at runtime still carries the resource it writes. */
  private resourceTarget(resource: ts.Expression | undefined): { resourceTypes: string[]; rest: string } | undefined {
    const resourceTypes = resource && this.resourceTypesOf(resource);
    return resourceTypes && { resourceTypes, rest: '' };
  }

  private isSdkBundleEntry(literal: ts.ObjectLiteralExpression): boolean {
    const contextual = this.checker.getContextualType(literal);
    const parts = contextual ? (contextual.isUnion() ? contextual.types : [contextual]) : [];
    return parts.some((part) => {
      const symbol = part.aliasSymbol ?? part.getSymbol();
      return (
        !!symbol?.name.startsWith('BatchInput') &&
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

  private unresolved(node: ts.Node, reason: string, facts: DeclarationFacts): void {
    const site = this.site(node);
    const acknowledgement = this.acknowledgementAbove(node);
    if (acknowledgement) facts.acknowledged.push({ site, note: `${reason}: ${acknowledgement}` });
    else facts.unresolved.push({ site, reason });
  }

  /** The reason given by a `zambda-permissions: covered -- <reason>` comment on the line above the node's. */
  private acknowledgementAbove(node: ts.Node): string | undefined {
    const sourceFile = node.getSourceFile();
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    if (line === 0) return undefined;
    const lineStarts = sourceFile.getLineStarts();
    const above = sourceFile.text.slice(lineStarts[line - 1], lineStarts[line]);
    return ACKNOWLEDGEMENT.exec(above.trim())?.[1];
  }
}

function isWithin(node: ts.Node, ancestor: ts.Node): boolean {
  for (let current: ts.Node | undefined = node; current; current = current.parent) {
    if (current === ancestor) return true;
  }
  return false;
}

function skipOuterExpressions(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression;
  }
  return current;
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

/** The distinct resource types per action, sorted. */
export function permissionSetOf(findings: Pick<PermissionFinding, 'action' | 'resourceType'>[]): PermissionSet {
  const set: PermissionSet = {};
  for (const action of FHIR_ACTIONS) {
    const resourceTypes = [...new Set(findings.filter((f) => f.action === action).map((f) => f.resourceType))].sort();
    if (resourceTypes.length > 0) set[action] = resourceTypes;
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
 * (the default) keeps that pairing.
 */
export function accessPolicyOf(permissions: PermissionSet, { searchImpliesRead = true } = {}): AccessPolicyRule[] {
  const actionsOf = new Map<string, Set<FhirAction>>();
  for (const action of FHIR_ACTIONS) {
    for (const resourceType of permissions[action] ?? []) {
      const actions = actionsOf.get(resourceType) ?? new Set<FhirAction>();
      actions.add(action);
      if (action === 'FHIR:Search' && searchImpliesRead) actions.add('FHIR:Read');
      actionsOf.set(resourceType, actions);
    }
  }
  const rules = new Map<string, AccessPolicyRule>();
  for (const resourceType of [...actionsOf.keys()].sort()) {
    const action = FHIR_ACTIONS.filter((candidate) => actionsOf.get(resourceType)?.has(candidate));
    const key = action.join(',');
    const rule = rules.get(key) ?? { resource: [], action, effect: 'Allow' };
    rule.resource.push(`FHIR:${resourceType}`);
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
