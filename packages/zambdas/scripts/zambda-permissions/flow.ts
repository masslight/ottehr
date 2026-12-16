/**
 * Works out what text an expression holds, by following where its value comes from.
 *
 * A request's resource type is rarely written where the request is made. It arrives as a parameter, is read off a
 * resource, or is the head of a URL some helper built. `TextResolver.resolve` follows a value back through the code
 * of this repo: through `const` declarations, destructuring, property and element access, conditionals, templates
 * and concatenation, callbacks of array iteration, and the return values of functions. It ends at one of
 *
 *   - text that is written out (`'Patient'`, `` `/Patient/${id}` ``), with `${}` standing for a part it cannot know;
 *   - a parameter of a function that can be called by name, which only that function's callers can settle: the
 *     analyzer reads the argument at each call (see `Effect` in analyzer.ts);
 *   - a type narrow enough to list (`'Location' | 'Practitioner'`).
 *
 * `undefined` means the value could not be followed, and the request it belongs to is reported as unresolved. An
 * empty list means the expression holds no text at all (an omitted argument, an absent property).
 */
import ts from 'typescript';

/** A step from a value to a part of it: a property, or any element of an array. */
export type Step = { property: string } | 'element';

/** A function whose calls can be found by name, so that its parameters can be read at each of them. */
export type FunctionNode = ts.FunctionLikeDeclaration;

export interface ParamRef {
  fn: FunctionNode;
  index: number;
  path: Step[];
}

export type TextAlternative =
  /** Known text. */
  | { text: string }
  /** What a caller passes, followed by known text. `fallback` is what the parameter's type allows, when listable. */
  | { param: ParamRef; suffix: string; fallback?: string[] };

/** Stands in text for a part that is only known at runtime. */
export const HOLE = '${}';

// A type with more string literals than this is generic code, not a list of the values a site uses.
const MAX_LITERALS = 25;
const MAX_DEPTH = 60;
const MAX_PATH = 8;

// Array methods whose callback receives the array's elements, and the position of the element parameter.
const ITERATION_METHODS: Record<string, number> = {
  map: 0,
  forEach: 0,
  filter: 0,
  flatMap: 0,
  find: 0,
  findLast: 0,
  findIndex: 0,
  some: 0,
  every: 0,
  reduce: 1,
  reduceRight: 1,
};

/** A value put into the part of a variable at `steps`. `spread`: its elements are, as in `x.push(...value)`. */
interface Addition {
  steps: Step[];
  value: ts.Expression;
  spread?: boolean;
}

const ADDING_METHODS = new Set(['push', 'unshift']);
// Methods that change what a container holds in ways this does not follow.
const REWRITING_METHODS = new Set(['splice', 'fill', 'copyWithin', 'set', 'add']);

// Calls that return their argument's text unchanged, as far as its head is concerned.
const PASS_THROUGH_FUNCTIONS = new Set(['String', 'encodeURI']);
const PASS_THROUGH_METHODS = new Set(['toString', 'trim', 'trimStart', 'valueOf']);

export class TextResolver {
  private readonly variablesBeingResolved = new Set<ts.Symbol>();
  private readonly returnsBeingResolved = new Set<FunctionNode>();
  private readonly addressable = new Map<FunctionNode, boolean>();
  private readonly additions = new Map<ts.Symbol, Addition[] | null>();

  constructor(private readonly checker: ts.TypeChecker) {}

  /** What text the part of `expression` at `path` may be. */
  resolve(expression: ts.Expression, path: Step[] = [], depth = 0): TextAlternative[] | undefined {
    if (depth > MAX_DEPTH || path.length > MAX_PATH) return undefined;
    const followed = this.follow(skipOuterExpressions(expression), path, depth + 1);
    if (followed) return followed;
    return this.literalsAtPath(expression, path)?.map((text) => ({ text }));
  }

  /** The texts of an expression when every one of them is known: no parameter, no hole. */
  resolveKnown(expression: ts.Expression, path: Step[] = []): string[] | undefined {
    const alternatives = this.resolve(expression, path);
    if (!alternatives) return undefined;
    const texts: string[] = [];
    for (const alternative of alternatives) {
      if (!('text' in alternative) || alternative.text.includes(HOLE)) return undefined;
      texts.push(alternative.text);
    }
    return texts;
  }

  private follow(expression: ts.Expression, path: Step[], depth: number): TextAlternative[] | undefined {
    if (ts.isConditionalExpression(expression)) {
      return union([this.resolve(expression.whenTrue, path, depth), this.resolve(expression.whenFalse, path, depth)]);
    }
    if (ts.isBinaryExpression(expression)) {
      switch (expression.operatorToken.kind) {
        case ts.SyntaxKind.QuestionQuestionToken:
        case ts.SyntaxKind.BarBarToken:
          return union([this.resolve(expression.left, path, depth), this.resolve(expression.right, path, depth)]);
        case ts.SyntaxKind.AmpersandAmpersandToken:
        case ts.SyntaxKind.CommaToken:
          return this.resolve(expression.right, path, depth);
        case ts.SyntaxKind.PlusToken:
          return path.length === 0 ? this.concatenation(expression, depth) : undefined;
        default:
          return undefined;
      }
    }
    if (ts.isObjectLiteralExpression(expression)) return this.objectLiteral(expression, path, depth);
    if (ts.isArrayLiteralExpression(expression)) return this.arrayLiteral(expression, path, depth);
    if (ts.isStringLiteralLike(expression)) return path.length === 0 ? [{ text: expression.text }] : [];
    if (ts.isNumericLiteral(expression)) return path.length === 0 ? [{ text: expression.text }] : [];
    if (ts.isTemplateExpression(expression)) return path.length === 0 ? this.template(expression, depth) : [];
    if (expression.kind === ts.SyntaxKind.NullKeyword) return [];
    if (ts.isIdentifier(expression)) return this.identifier(expression, path, depth);
    if (ts.isPropertyAccessExpression(expression)) {
      if (!ts.isIdentifier(expression.name)) return undefined;
      return this.resolve(expression.expression, [{ property: expression.name.text }, ...path], depth);
    }
    if (ts.isElementAccessExpression(expression)) {
      const step = this.elementStep(expression.argumentExpression);
      return step && this.resolve(expression.expression, [step, ...path], depth);
    }
    if (ts.isCallExpression(expression)) return this.callReturn(expression, path, depth);
    return undefined;
  }

  // ---- text as written -------------------------------------------------------------------------------------------

  private template(template: ts.TemplateExpression, depth: number): TextAlternative[] {
    const [first, ...others] = template.templateSpans;
    const after = (spans: readonly ts.TemplateSpan[]): string => spans.map((s) => HOLE + s.literal.text).join('');
    // `${type}/${id}` and `/${type}?…`: the text starts with whatever the first hole holds.
    if (template.head.text.replace(/^\//, '') === '') {
      const start = this.resolve(first.expression, [], depth);
      if (start) return start.map((alternative) => append(alternative, first.literal.text + after(others)));
    }
    return [{ text: template.head.text + after(template.templateSpans) }];
  }

  private concatenation(expression: ts.BinaryExpression, depth: number): TextAlternative[] | undefined {
    const left = this.resolve(expression.left, [], depth);
    if (!left) return undefined;
    const right = this.resolveKnown(expression.right);
    return left.map((alternative) => append(alternative, right?.length === 1 ? right[0] : HOLE));
  }

  private objectLiteral(
    literal: ts.ObjectLiteralExpression,
    path: Step[],
    depth: number
  ): TextAlternative[] | undefined {
    const [step, ...rest] = path;
    if (step === undefined || step === 'element') return [];
    // A later property or spread overrides an earlier one, so read from the end.
    const found: (TextAlternative[] | undefined)[] = [];
    for (const property of [...literal.properties].reverse()) {
      if (ts.isSpreadAssignment(property)) {
        found.push(this.resolve(property.expression, path, depth));
        continue;
      }
      const name = property.name;
      if (!name || ts.isComputedPropertyName(name)) return undefined;
      if ((ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && name.text === step.property) {
        if (ts.isPropertyAssignment(property)) found.push(this.resolve(property.initializer, rest, depth));
        else if (ts.isShorthandPropertyAssignment(property)) found.push(this.resolve(property.name, rest, depth));
        else return undefined;
        break;
      }
    }
    return union(found);
  }

  private arrayLiteral(literal: ts.ArrayLiteralExpression, path: Step[], depth: number): TextAlternative[] | undefined {
    const [step, ...rest] = path;
    if (step === undefined) return [];
    if (step !== 'element') return undefined;
    return union(
      literal.elements.map((element) =>
        ts.isSpreadElement(element) ? this.resolve(element.expression, path, depth) : this.resolve(element, rest, depth)
      )
    );
  }

  private elementStep(argument: ts.Expression): Step | undefined {
    const unwrapped = skipOuterExpressions(argument);
    if (ts.isNumericLiteral(unwrapped)) return 'element';
    const keys = this.resolveKnown(argument);
    if (keys?.length === 1) return { property: keys[0] };
    const type = this.checker.getTypeAtLocation(argument);
    return type.flags & ts.TypeFlags.NumberLike ? 'element' : undefined;
  }

  // ---- where a name's value comes from ---------------------------------------------------------------------------

  private identifier(identifier: ts.Identifier, path: Step[], depth: number): TextAlternative[] | undefined {
    if (identifier.text === 'undefined') return [];
    const symbol = this.symbolOf(identifier);
    if (!symbol) return undefined;
    const declaration = symbol.valueDeclaration;
    if (!declaration || declaration.getSourceFile().isDeclarationFile) return undefined;
    if (ts.isParameter(declaration)) return this.parameter(declaration, path, depth);
    if (ts.isVariableDeclaration(declaration)) return this.variable(declaration, symbol, path, depth);
    if (ts.isBindingElement(declaration)) return this.bindingElement(declaration, symbol, path, depth);
    return undefined;
  }

  private bindingElement(
    element: ts.BindingElement,
    symbol: ts.Symbol,
    path: Step[],
    depth: number
  ): TextAlternative[] | undefined {
    const steps: Step[] = [];
    let current: ts.BindingElement | ts.ParameterDeclaration | ts.VariableDeclaration = element;
    while (ts.isBindingElement(current)) {
      if (current.dotDotDotToken) return undefined;
      if (ts.isArrayBindingPattern(current.parent)) {
        steps.unshift('element');
      } else {
        const name: ts.PropertyName | ts.BindingName = current.propertyName ?? current.name;
        if (!ts.isIdentifier(name) && !ts.isStringLiteralLike(name)) return undefined;
        steps.unshift({ property: name.text });
      }
      current = current.parent.parent;
    }
    const whole = [...steps, ...path];
    return ts.isParameter(current)
      ? this.parameter(current, whole, depth)
      : this.variable(current, symbol, whole, depth);
  }

  private parameter(parameter: ts.ParameterDeclaration, path: Step[], depth: number): TextAlternative[] | undefined {
    const fn = parameter.parent;
    if (parameter.dotDotDotToken || !ts.isFunctionLike(fn) || !('body' in fn)) return undefined;
    const index = fn.parameters.indexOf(parameter);

    // `things.map((thing) => …)`: the parameter is an element of the array.
    const call = fn.parent;
    if (ts.isCallExpression(call) && call.arguments.includes(fn as ts.Expression)) {
      const callee = call.expression;
      if (
        ts.isPropertyAccessExpression(callee) &&
        ITERATION_METHODS[callee.name.text] === index &&
        this.isArrayLike(callee.expression)
      ) {
        return this.resolve(callee.expression, ['element', ...path], depth);
      }
      return undefined;
    }
    // Only a function whose calls can be found has its arguments read; any other is handed its values by code
    // this cannot see, and the parameter's type is all that is known of them.
    if (!this.isAddressable(fn as FunctionNode)) return undefined;
    return [
      { param: { fn: fn as FunctionNode, index, path }, suffix: '', fallback: this.literalsAtPath(parameter, path) },
    ];
  }

  private variable(
    variable: ts.VariableDeclaration,
    symbol: ts.Symbol,
    path: Step[],
    depth: number
  ): TextAlternative[] | undefined {
    const list = variable.parent;
    if (!ts.isVariableDeclarationList(list)) return undefined;
    if (ts.isForOfStatement(list.parent)) return this.resolve(list.parent.expression, ['element', ...path], depth);
    if (ts.isForInStatement(list.parent)) return undefined;

    // A variable defined in terms of itself (`url = addParams(url)`) adds nothing to what it already may be.
    if (this.variablesBeingResolved.has(symbol)) return [];
    this.variablesBeingResolved.add(symbol);
    try {
      const sources: (TextAlternative[] | undefined)[] = [];
      if (variable.initializer) sources.push(this.resolve(variable.initializer, path, depth));
      else if (list.flags & ts.NodeFlags.Const) return undefined;
      if (!(list.flags & ts.NodeFlags.Const)) {
        const assigned = this.assignmentsTo(symbol, variable);
        if (!assigned) return undefined;
        sources.push(...assigned.map((value) => this.resolve(value, path, depth)));
      }
      if (path.length > 0) {
        // Reading into an object or array: what is put into it after it is declared counts as well.
        const additions = this.additionsTo(symbol, variable);
        if (!additions) return undefined;
        const relevant = additions.filter((addition) => startsWith(path, addition.steps));
        // One declared empty and filled nowhere this can see is filled by code it is handed to.
        if (relevant.length === 0 && isEmptyContainer(variable.initializer)) return undefined;
        for (const { value, steps, spread } of relevant) {
          sources.push(this.resolve(value, path.slice(spread ? steps.length - 1 : steps.length), depth));
        }
      }
      return union(sources);
    } finally {
      this.variablesBeingResolved.delete(symbol);
    }
  }

  /** Every value assigned to a `let`, or undefined when it is written in a way this does not read. */
  private assignmentsTo(symbol: ts.Symbol, variable: ts.VariableDeclaration): ts.Expression[] | undefined {
    const scope = ts.findAncestor(variable, (node) => ts.isFunctionLike(node) || ts.isSourceFile(node));
    if (!scope) return undefined;
    const values: ts.Expression[] = [];
    let readable = true;
    const visit = (node: ts.Node): void => {
      if (!readable) return;
      if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
        const target = skipOuterExpressions(node.left);
        if (ts.isIdentifier(target) && this.symbolOf(target) === symbol) {
          // `x += y` keeps what x starts with.
          if (node.operatorToken.kind !== ts.SyntaxKind.PlusEqualsToken) values.push(node.right);
        } else if (
          (ts.isArrayLiteralExpression(target) || ts.isObjectLiteralExpression(target)) &&
          this.mentions(target, symbol)
        ) {
          readable = false;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(scope);
    return readable ? values : undefined;
  }

  /**
   * What is put into the object or array a variable holds after it is declared: `x.push(v)`, `x.a = v`,
   * `x.list.push(...more)`. Undefined when it is changed in a way this does not read (`x.splice(…)`).
   */
  private additionsTo(symbol: ts.Symbol, variable: ts.VariableDeclaration): Addition[] | undefined {
    const known = this.additions.get(symbol);
    if (known !== undefined) return known ?? undefined;
    const scope = ts.findAncestor(variable, (node) => ts.isFunctionLike(node) || ts.isSourceFile(node));
    const additions: Addition[] = [];
    let readable = !!scope;
    const chainFrom = (expression: ts.Expression): Step[] | undefined | 'unreadable' => {
      const steps: Step[] = [];
      let current = skipOuterExpressions(expression);
      while (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
        const step = ts.isPropertyAccessExpression(current)
          ? ts.isIdentifier(current.name) && { property: current.name.text }
          : this.elementStep(current.argumentExpression);
        if (!step)
          return ts.isIdentifier(rootOf(current)) && this.symbolOf(rootOf(current) as ts.Identifier) === symbol
            ? 'unreadable'
            : undefined;
        steps.unshift(step);
        current = skipOuterExpressions(current.expression);
      }
      return ts.isIdentifier(current) && this.symbolOf(current) === symbol ? steps : undefined;
    };
    const visit = (node: ts.Node): void => {
      if (!readable) return;
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const method = node.expression.name.text;
        const chain =
          ADDING_METHODS.has(method) || REWRITING_METHODS.has(method)
            ? chainFrom(node.expression.expression)
            : undefined;
        if (chain === 'unreadable' || (chain && REWRITING_METHODS.has(method))) readable = false;
        else if (chain) {
          for (const argument of node.arguments) {
            if (ts.isSpreadElement(argument))
              additions.push({ steps: [...chain, 'element'], value: argument.expression, spread: true });
            else additions.push({ steps: [...chain, 'element'], value: argument });
          }
        }
      } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const target = skipOuterExpressions(node.left);
        if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
          const chain = chainFrom(target);
          if (chain === 'unreadable') readable = false;
          else if (chain) additions.push({ steps: chain, value: node.right });
        }
      }
      ts.forEachChild(node, visit);
    };
    if (scope) visit(scope);
    this.additions.set(symbol, readable ? additions : null);
    return readable ? additions : undefined;
  }

  private mentions(node: ts.Node, symbol: ts.Symbol): boolean {
    if (ts.isIdentifier(node) && this.symbolOf(node) === symbol) return true;
    return ts.forEachChild(node, (child) => this.mentions(child, symbol)) ?? false;
  }

  // ---- what a function returns -----------------------------------------------------------------------------------

  private callReturn(call: ts.CallExpression, path: Step[], depth: number): TextAlternative[] | undefined {
    const callee = skipOuterExpressions(call.expression);
    if (ts.isIdentifier(callee) && PASS_THROUGH_FUNCTIONS.has(callee.text) && call.arguments.length === 1) {
      return this.resolve(call.arguments[0], path, depth);
    }
    if (ts.isPropertyAccessExpression(callee) && PASS_THROUGH_METHODS.has(callee.name.text)) {
      return call.arguments.length === 0 ? this.resolve(callee.expression, path, depth) : undefined;
    }
    const name = ts.isPropertyAccessExpression(callee) ? callee.name : callee;
    const symbol = ts.isIdentifier(name) ? this.symbolOf(name) : undefined;
    const functions = symbol ? this.functionsOf(symbol) : [];
    if (functions.length === 0 || call.arguments.some(ts.isSpreadElement)) return undefined;

    const results: (TextAlternative[] | undefined)[] = [];
    for (const fn of functions) {
      // A function that calls itself returns nothing that its other returns do not.
      if (this.returnsBeingResolved.has(fn)) continue;
      this.returnsBeingResolved.add(fn);
      try {
        for (const returned of returnExpressions(fn)) {
          const alternatives = this.resolve(returned, path, depth);
          if (!alternatives) return undefined;
          for (const alternative of alternatives) results.push(this.substitute(alternative, fn, call, depth));
        }
      } finally {
        this.returnsBeingResolved.delete(fn);
      }
    }
    return union(results);
  }

  /** What an alternative of a function's return value is at one call of it. */
  private substitute(
    alternative: TextAlternative,
    fn: FunctionNode,
    call: ts.CallExpression,
    depth: number
  ): TextAlternative[] | undefined {
    if ('text' in alternative || alternative.param.fn !== fn) return [alternative];
    const passed = this.argument(alternative.param, call, depth) ?? alternative.fallback?.map((text) => ({ text }));
    return passed?.map((value) => append(value, alternative.suffix));
  }

  /** What a call passes for a parameter, or what the parameter defaults to when the call leaves it out. */
  argument(param: ParamRef, call: ts.CallExpression, depth = 0): TextAlternative[] | undefined {
    if (call.arguments.slice(0, param.index + 1).some(ts.isSpreadElement)) return undefined;
    const passed = call.arguments[param.index];
    if (passed) return this.resolve(passed, param.path, depth);
    const initializer = param.fn.parameters[param.index]?.initializer;
    return initializer ? this.resolve(initializer, param.path, depth) : [];
  }

  /** The functions of this repo a symbol names, through `const a = b` and `{ a: b }` aliases. */
  functionsOf(symbol: ts.Symbol, depth = 0): FunctionNode[] {
    const functions: FunctionNode[] = [];
    if (depth > 5) return functions;
    for (const declaration of symbol.declarations ?? []) {
      if (declaration.getSourceFile().isDeclarationFile) continue;
      if (ts.isFunctionLike(declaration) && 'body' in declaration && declaration.body) {
        functions.push(declaration as FunctionNode);
      } else if (ts.isShorthandPropertyAssignment(declaration)) {
        const aliased = this.checker.getShorthandAssignmentValueSymbol(declaration);
        if (aliased) functions.push(...this.functionsOf(this.resolveAlias(aliased), depth + 1));
      } else if (
        (ts.isVariableDeclaration(declaration) ||
          ts.isPropertyAssignment(declaration) ||
          ts.isPropertyDeclaration(declaration)) &&
        declaration.initializer
      ) {
        const initializer = skipOuterExpressions(declaration.initializer);
        if (ts.isFunctionLike(initializer) && 'body' in initializer) {
          functions.push(initializer as FunctionNode);
        } else if (ts.isIdentifier(initializer)) {
          const aliased = this.symbolOf(initializer);
          if (aliased && aliased !== symbol) functions.push(...this.functionsOf(aliased, depth + 1));
        }
      }
    }
    return functions;
  }

  /**
   * Whether every call of a function resolves to its declaration, so that its arguments can be read at each call.
   * A callback does not qualify, and neither does a member that is called through a type declared elsewhere (a
   * method of an interface's implementation, a function in an object typed by an interface): the type checker
   * resolves those calls to the interface.
   */
  isAddressable(fn: FunctionNode): boolean {
    let addressable = this.addressable.get(fn);
    if (addressable === undefined) {
      addressable = this.computeAddressable(fn);
      this.addressable.set(fn, addressable);
    }
    return addressable;
  }

  /** Whether a call of an object's member resolves to where the member is written, not to a type declared apart. */
  isCalledWhereDeclared(
    member: ts.PropertyAssignment | ts.ShorthandPropertyAssignment | ts.MethodDeclaration
  ): boolean {
    const name = member.name;
    if (!ts.isIdentifier(name) && !ts.isStringLiteralLike(name)) return false;
    const holder = member.parent;
    const declaredElsewhere = (type: ts.Type | undefined): boolean =>
      !!type &&
      parts(type).some((part) => {
        const declarations = this.checker.getPropertyOfType(part, name.text)?.declarations ?? [];
        return declarations.some((declaration) => declaration !== member);
      });
    if (ts.isObjectLiteralExpression(holder)) return !declaredElsewhere(this.checker.getContextualType(holder));
    if (ts.isClassLike(holder)) {
      const inherited = (holder.heritageClauses ?? []).flatMap((clause) => clause.types);
      return !inherited.some((type) => declaredElsewhere(this.checker.getTypeAtLocation(type)));
    }
    return false;
  }

  private computeAddressable(fn: FunctionNode): boolean {
    if (ts.isFunctionDeclaration(fn)) return true;
    const member = ts.isMethodDeclaration(fn) ? fn : skipOuterParents(fn);
    if (ts.isVariableDeclaration(member)) return ts.isIdentifier(member.name);
    if (!ts.isMethodDeclaration(member) && !ts.isPropertyAssignment(member) && !ts.isPropertyDeclaration(member)) {
      return false;
    }
    if (ts.isPropertyDeclaration(member)) return !ts.isClassLike(member.parent) || !member.parent.heritageClauses;
    return this.isCalledWhereDeclared(member);
  }

  // ---- types -----------------------------------------------------------------------------------------------------

  /** The string literals the type of `node` allows at `path`, when the type lists them. */
  literalsAtPath(node: ts.Node, path: Step[]): string[] | undefined {
    let types = [this.checker.getTypeAtLocation(node)];
    for (const step of path) {
      const next: ts.Type[] = [];
      for (const type of types.flatMap(parts).map((part) => this.checker.getAwaitedType(part) ?? part)) {
        if (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void)) continue;
        if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return undefined;
        if (step === 'element') {
          if (type.flags & ts.TypeFlags.StringLike) continue;
          const element = this.checker.getIndexTypeOfType(type, ts.IndexKind.Number);
          if (!element) return undefined;
          next.push(element);
        } else {
          const property = this.checker.getPropertyOfType(type, step.property);
          if (property) next.push(this.checker.getTypeOfSymbolAtLocation(property, node));
          // Only an object type that spells out its properties is known not to have this one.
          else if (!this.listsItsProperties(type)) return undefined;
        }
      }
      types = next;
    }
    return this.literalsOf(types) ?? this.literalsOf(types.map((type) => this.constraintOf(type)));
  }

  /** Whether a type is an object type written in this repo, whose properties are all there is to it. */
  private listsItsProperties(type: ts.Type): boolean {
    const declarations = type.getSymbol()?.declarations ?? [];
    return (
      !!(type.flags & ts.TypeFlags.Object) &&
      declarations.length > 0 &&
      declarations.every((declaration) => !declaration.getSourceFile().isDeclarationFile) &&
      this.checker.getPropertiesOfType(type).length > 0 &&
      !this.checker.getIndexTypeOfType(type, ts.IndexKind.String)
    );
  }

  private literalsOf(types: ts.Type[]): string[] | undefined {
    const literals = new Set<string>();
    for (const type of types.flatMap(parts)) {
      if (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void | ts.TypeFlags.Never)) continue;
      if (!type.isStringLiteral()) return undefined;
      literals.add(type.value);
    }
    return literals.size <= MAX_LITERALS ? [...literals] : undefined;
  }

  /** What a type parameter, or a type read off one (`T['resourceType']`), is bounded by. */
  private constraintOf(type: ts.Type): ts.Type {
    const bounded = type.flags & (ts.TypeFlags.TypeParameter | ts.TypeFlags.IndexedAccess);
    return (bounded && this.checker.getBaseConstraintOfType(type)) || type;
  }

  private isArrayLike(expression: ts.Expression): boolean {
    return parts(this.checker.getTypeAtLocation(expression)).every(
      (type) =>
        !!(type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) ||
        this.checker.isArrayLikeType(this.checker.getApparentType(type))
    );
  }

  symbolOf(identifier: ts.Identifier): ts.Symbol | undefined {
    const symbol = ts.isShorthandPropertyAssignment(identifier.parent)
      ? this.checker.getShorthandAssignmentValueSymbol(identifier.parent)
      : this.checker.getSymbolAtLocation(identifier);
    return symbol && this.resolveAlias(symbol);
  }

  resolveAlias(symbol: ts.Symbol): ts.Symbol {
    return symbol.flags & ts.SymbolFlags.Alias ? this.checker.getAliasedSymbol(symbol) : symbol;
  }
}

/** The declaration a function expression is the value of, past any parentheses and casts around it. */
function skipOuterParents(node: ts.Node): ts.Node {
  let current = node.parent;
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isSatisfiesExpression(current)) {
    current = current.parent;
  }
  return current;
}

export function nameOfFunction(fn: FunctionNode): string {
  const named = fn.name ?? (skipOuterParents(fn) as ts.NamedDeclaration).name;
  return named && (ts.isIdentifier(named) || ts.isStringLiteralLike(named)) ? named.text : '<anonymous>';
}

function rootOf(expression: ts.Expression): ts.Expression {
  let current = skipOuterExpressions(expression);
  while (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
    current = skipOuterExpressions(current.expression);
  }
  return current;
}

/** Whether `path` begins with `steps`. */
function startsWith(path: Step[], steps: Step[]): boolean {
  return (
    steps.length <= path.length &&
    steps.every((step, index) => {
      const other = path[index];
      return step === 'element' || other === 'element' ? step === other : step.property === other.property;
    })
  );
}

function isEmptyContainer(initializer: ts.Expression | undefined): boolean {
  const value = initializer && skipOuterExpressions(initializer);
  return (
    !!value &&
    ((ts.isArrayLiteralExpression(value) && value.elements.length === 0) ||
      (ts.isObjectLiteralExpression(value) && value.properties.length === 0))
  );
}

function returnExpressions(fn: FunctionNode): ts.Expression[] {
  if (!fn.body) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const returned: ts.Expression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression) returned.push(node.expression);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(fn.body, visit);
  return returned;
}

function append(alternative: TextAlternative, text: string): TextAlternative {
  return 'text' in alternative
    ? { text: alternative.text + text }
    : { ...alternative, suffix: alternative.suffix + text };
}

/** All the alternatives of several values, or undefined when any of them could not be followed. */
function union(lists: (TextAlternative[] | undefined)[]): TextAlternative[] | undefined {
  const all: TextAlternative[] = [];
  for (const list of lists) {
    if (!list) return undefined;
    all.push(...list);
  }
  return all;
}

function parts(type: ts.Type): ts.Type[] {
  return type.isUnion() ? type.types : [type];
}

function isAssignmentOperator(kind: ts.SyntaxKind): boolean {
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

export function skipOuterExpressions(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isAwaitExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}
