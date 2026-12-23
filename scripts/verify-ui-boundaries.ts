import { existsSync, readdirSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const publicContracts = new Set([
  "@servinexa/api-client",
  "@servinexa/contracts",
]);
const frontendRoots = ["web", "admin-web"];
const sourceDirectories = ["app", "components", "lib"];
type BoundaryProfile = "runtime" | "test";
const testHelpers = new Map([["crypto", new Set(["randomBytes"])]]);
const testFixtures = new Set([
  "tests/fixtures/openapi",
  "tests/fixtures/channel-context",
  "tests/fixtures/commerce-checkout",
  "tests/fixtures/ui-source",
]);
const publicTestModules = new Set([
  "vitest",
  "@testing-library/react",
  "@testing-library/react/pure",
  "@testing-library/dom",
  "@testing-library/jest-dom",
  "@testing-library/jest-dom/vitest",
  "@testing-library/jest-dom/matchers",
]);
const browserGlobals = ["window", "self", "top", "parent"];
const vitestModuleMethods = new Set([
  "importActual",
  "importMock",
  "mock",
  "doMock",
  "unmock",
  "doUnmock",
]);
const vitestApiMethods = new Set([
  "useFakeTimers",
  "useRealTimers",
  "runOnlyPendingTimers",
  "runAllTimers",
  "runAllTicks",
  "advanceTimersByTime",
  "advanceTimersToNextTimer",
  "advanceTimersToNextFrame",
  "setSystemTime",
  "clearAllTimers",
  "setTimerTickMode",
  "clearAllMocks",
  "resetAllMocks",
  "restoreAllMocks",
  "stubGlobal",
  "stubEnv",
  "unstubAllGlobals",
  "unstubAllEnvs",
  "resetModules",
]);
const vitestAsyncApiMethods = new Set([
  "runOnlyPendingTimersAsync",
  "runAllTimersAsync",
  "advanceTimersByTimeAsync",
  "advanceTimersToNextTimerAsync",
]);
const vitestHooks = new Set([
  "beforeEach",
  "afterEach",
  "beforeAll",
  "afterAll",
]);
type VitestKind =
  | "namespace"
  | "api"
  | "loader"
  | "apiMethod"
  | "asyncApiMethod"
  | "apiPromise";
const serverModules = new Set([
  "server-only",
  "next/server",
  "next/headers",
  "next/cache",
]);
const browserNextModules = new Set([
  "next/link",
  "next/image",
  "next/legacy/image",
  "next/navigation",
  "next/router",
  "next/compat/router",
  "next/head",
  "next/script",
  "next/dynamic",
  "next/error",
  "next/font/google",
  "next/font/local",
  "next/web-vitals",
]);
const forbiddenMembers = new Set([
  "constructor",
  "require",
  "eval",
  "Function",
  "__non_webpack_require__",
  "defaultView",
  "getOwnPropertyDescriptor",
  "getOwnPropertyDescriptors",
]);

function isRunnerInternal(name: string): boolean {
  return name.startsWith("__vite_") || name.startsWith("__vitest_");
}

function isTypeOnlyImport(node: ts.Node): boolean {
  if (ts.isImportTypeNode(node)) return true;
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    if (clause?.isTypeOnly) return true;
    const bindings = clause?.namedBindings;
    return (
      !!clause &&
      !clause.name &&
      !!bindings &&
      ts.isNamedImports(bindings) &&
      bindings.elements.length > 0 &&
      bindings.elements.every((item) => item.isTypeOnly)
    );
  }
  if (ts.isExportDeclaration(node)) {
    if (node.isTypeOnly) return true;
    return (
      !!node.exportClause &&
      ts.isNamedExports(node.exportClause) &&
      node.exportClause.elements.length > 0 &&
      node.exportClause.elements.every((item) => item.isTypeOnly)
    );
  }
  return ts.isImportEqualsDeclaration(node) && node.isTypeOnly;
}

function unwrap(expression: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isTypeAssertionExpression(expression) ||
    ts.isNonNullExpression(expression) ||
    ts.isSatisfiesExpression(expression)
  )
    expression = expression.expression;
  return expression;
}

function outerExpression(expression: ts.Expression): ts.Expression {
  while (
    ts.isExpression(expression.parent) &&
    unwrap(expression.parent) === unwrap(expression)
  )
    expression = expression.parent;
  return expression;
}

function isName(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    ((ts.isPropertyAssignment(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent) ||
      ts.isModuleDeclaration(parent) ||
      ts.isJsxAttribute(parent) ||
      ts.isEnumMember(parent)) &&
      parent.name === node) ||
    ts.isJsxNamespacedName(parent) ||
    (ts.isBindingElement(parent) && parent.propertyName === node)
  );
}

function isTypeOnlyReference(node: ts.Node): boolean {
  for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
    if (ts.isTypeQueryNode(ancestor) || ts.isTypeReferenceNode(ancestor))
      return true;
  }
  return false;
}

function isSafeAssetTarget(
  filename: string,
  target: string,
  repositoryRoot: string,
  profile: BoundaryProfile,
): boolean {
  const parts = path
    .relative(repositoryRoot, path.resolve(path.dirname(filename), target))
    .split(path.sep);
  return (
    (target.startsWith("./") || target.startsWith("../")) &&
    !/[\\:?#%\0]/.test(target) &&
    !target
      .split("/")
      .some(
        (part) =>
          part === "node_modules" ||
          part === "private" ||
          part.startsWith("~") ||
          part.startsWith("@") ||
          (part.startsWith(".") && part !== "." && part !== ".."),
      ) &&
    /\.(?:avif|bmp|css|gif|ico|jpe?g|json|mp[34]|ogg|otf|pdf|png|svg|ttf|txt|wav|webm|webmanifest|webp|woff2?)$/i.test(
      target,
    ) &&
    frontendRoots.includes(parts[0] ?? "") &&
    [
      ...sourceDirectories,
      "public",
      ...(profile === "test" ? ["tests"] : []),
    ].includes(parts[1] ?? "") &&
    !(
      ["app", "components"].includes(parts[1] ?? "") &&
      parts.slice(2).some((part) => part === "api" || part === "server")
    )
  );
}

function cssBoundaryViolations(
  filename: string,
  source: string,
  repositoryRoot: string,
  profile: BoundaryProfile,
): string[] {
  const problems: string[] = [];
  const decode = (value: string) =>
    value.replace(
      /\\(?:([\da-f]{1,6})[ \t\r\n\f]?|(\r\n|[\n\r\f])|(.))/gi,
      (
        _,
        hex: string | undefined,
        newline: string | undefined,
        character: string,
      ) =>
        hex
          ? String.fromCodePoint(
              Math.min(parseInt(hex, 16) || 0xfffd, 0x10ffff),
            )
          : newline
            ? ""
            : character,
    );
  const tokens = [
    ...source.matchAll(
      /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|(?:\\(?:[\da-f]{1,6}[ \t\r\n\f]?|[^\r\n])|[\w-])+|[^\s]/gi,
    ),
  ]
    .filter((match) => !match[0].startsWith("/*"))
    .map((match) => ({
      raw: match[0],
      offset: match.index,
      quoted: /^["']/.test(match[0]) && match[0].length > 1,
    }));
  const check = (raw: string | undefined, offset: number) => {
    const target = raw === undefined ? undefined : decode(raw);
    if (target && /^(?:data:|https?:\/\/|\/\/|#)/i.test(target)) return;
    const frontend = path
      .relative(repositoryRoot, filename)
      .split(path.sep)[0]!;
    const relative = target?.startsWith(`${repositoryRoot}/`)
      ? undefined
      : target?.startsWith("/")
        ? path.relative(
            path.dirname(filename),
            path.join(repositoryRoot, frontend, "public", target.slice(1)),
          )
        : target;
    if (
      relative &&
      isSafeAssetTarget(
        filename,
        relative.startsWith(".") ? relative : `./${relative}`,
        repositoryRoot,
        profile,
      )
    )
      return;
    const line = source.slice(0, offset).split("\n").length;
    problems.push(
      `${path.relative(repositoryRoot, filename)}:${line}: CSS dependencies require a known public browser asset path`,
    );
  };
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (
      !token.quoted &&
      decode(token.raw).toLowerCase() === "url" &&
      tokens[index + 1]?.raw === "("
    ) {
      const start = index + 2;
      let end = start;
      while (end < tokens.length && tokens[end]!.raw !== ")") end++;
      const value = tokens[start];
      check(
        end === tokens.length ||
          !value ||
          end === start ||
          (value.quoted && end !== start + 1)
          ? undefined
          : value.quoted
            ? value.raw.slice(1, -1)
            : tokens
                .slice(start, end)
                .map((part) => part.raw)
                .join(""),
        token.offset,
      );
      index = end;
    } else if (
      token.raw === "@" &&
      decode(tokens[index + 1]?.raw ?? "").toLowerCase() === "import"
    ) {
      const value = tokens[index + 2];
      if (value?.quoted) check(value.raw.slice(1, -1), token.offset);
      else if (
        !value ||
        decode(value.raw).toLowerCase() !== "url" ||
        tokens[index + 3]?.raw !== "("
      )
        check(undefined, token.offset);
    }
  }
  return problems;
}

export function uiBoundaryViolations(
  filename: string,
  source: string,
  repositoryRoot: string,
  dependencies: ReadonlySet<string>,
  profile: BoundaryProfile = "runtime",
  developmentDependencies: ReadonlySet<string> = new Set(),
): string[] {
  repositoryRoot = path.resolve(repositoryRoot);
  if (filename.endsWith(".css"))
    return cssBoundaryViolations(filename, source, repositoryRoot, profile);
  const problems: string[] = [];
  const directive =
    profile === "test" && /@(?:vitest|jest)-environment/.exec(source);
  if (directive) {
    const line = source.slice(0, directive.index).split("\n").length;
    problems.push(
      `${path.relative(repositoryRoot, filename)}:${line}: Test environment directives are forbidden in editable UI tests`,
    );
  }
  const file = ts.createSourceFile(
    filename,
    source,
    ts.ScriptTarget.Latest,
    true,
    filename.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const classicScript =
    /\.(?:c?js)$/.test(filename) && !ts.isExternalModule(file);
  const options: ts.CompilerOptions = {
    noLib: true,
    noResolve: true,
    types: [],
    allowJs: true,
  };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (name) => (name === filename ? file : undefined);
  const checker = ts.createProgram([filename], options, host).getTypeChecker();
  const constantStrings = new Map<ts.Symbol, string | undefined>();
  const resolvingStrings = new Set<ts.Symbol>();
  const staticString = (expression: ts.Expression): string | undefined => {
    const value = unwrap(expression);
    if (ts.isStringLiteralLike(value))
      return value.text.length <= 1024 ? value.text : undefined;
    if (
      ts.isBinaryExpression(value) &&
      value.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
      const left = staticString(value.left);
      const right = staticString(value.right);
      return left !== undefined &&
        right !== undefined &&
        left.length + right.length <= 1024
        ? left + right
        : undefined;
    }
    if (ts.isTemplateExpression(value)) {
      let result = value.head.text;
      for (const span of value.templateSpans) {
        const part = staticString(span.expression);
        if (
          part === undefined ||
          result.length + part.length + span.literal.text.length > 1024
        )
          return undefined;
        result += part + span.literal.text;
      }
      return result;
    }
    if (ts.isIdentifier(value)) {
      const symbol = checker.getSymbolAtLocation(value);
      if (!symbol || resolvingStrings.has(symbol)) return undefined;
      if (constantStrings.has(symbol)) return constantStrings.get(symbol);
      const declaration = symbol.valueDeclaration;
      if (
        !declaration ||
        !ts.isVariableDeclaration(declaration) ||
        !ts.isVariableDeclarationList(declaration.parent) ||
        !(declaration.parent.flags & ts.NodeFlags.Const) ||
        !declaration.initializer
      )
        return undefined;
      resolvingStrings.add(symbol);
      const result = staticString(declaration.initializer);
      resolvingStrings.delete(symbol);
      constantStrings.set(symbol, result);
      return result;
    }
    return undefined;
  };
  const memberName = (node: ts.Node): string | undefined => {
    if (ts.isPropertyAccessExpression(node)) return node.name.text;
    if (ts.isElementAccessExpression(node) && node.argumentExpression)
      return staticString(node.argumentExpression);
    return undefined;
  };
  const isAssignmentPattern = (expression: ts.Expression): boolean => {
    let target = outerExpression(expression);
    for (;;) {
      const parent = target.parent;
      if (ts.isBinaryExpression(parent))
        return (
          parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          parent.left === target
        );
      if (ts.isForOfStatement(parent) || ts.isForInStatement(parent))
        return parent.initializer === target;
      if (ts.isPropertyAssignment(parent) && parent.initializer === target)
        target = outerExpression(parent.parent);
      else if (ts.isArrayLiteralExpression(parent))
        target = outerExpression(parent);
      else return false;
    }
  };
  const isLocalValue = (node: ts.Identifier): boolean => {
    const symbol = ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : checker.getSymbolAtLocation(node);
    if (!symbol) return false;
    return (symbol.declarations ?? []).some((declaration) => {
      let binding: ts.Node = declaration;
      while (
        ts.isBindingElement(binding) ||
        ts.isObjectBindingPattern(binding) ||
        ts.isArrayBindingPattern(binding)
      )
        binding = binding.parent;
      // A var redeclaration can retain a CommonJS wrapper parameter.
      if (
        ts.isVariableDeclaration(binding) &&
        ts.isVariableDeclarationList(binding.parent) &&
        !(binding.parent.flags & ts.NodeFlags.BlockScoped)
      )
        return false;
      for (
        let ancestor: ts.Node | undefined = declaration;
        ancestor;
        ancestor = ancestor.parent
      ) {
        if (
          ts.canHaveModifiers(ancestor) &&
          ts
            .getModifiers(ancestor)
            ?.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword)
        )
          return false;
      }
      if (
        symbol.valueDeclaration === declaration &&
        symbol.flags & ts.SymbolFlags.Value
      )
        return true;
      if (ts.isImportSpecifier(declaration))
        return !declaration.isTypeOnly && !declaration.parent.parent.isTypeOnly;
      if (ts.isImportClause(declaration)) return !declaration.isTypeOnly;
      if (ts.isNamespaceImport(declaration))
        return !declaration.parent.isTypeOnly;
      return (
        ts.isImportEqualsDeclaration(declaration) && !declaration.isTypeOnly
      );
    });
  };
  const report = (node: ts.Node, reason: string) => {
    const line =
      file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
    problems.push(
      `${path.relative(repositoryRoot, filename)}:${line}: ${reason}`,
    );
  };
  const checkModule = (node: ts.Node, specifier: string) => {
    if (/[?#]/.test(specifier)) {
      report(node, "Module specifier query/hash suffixes are forbidden in UI");
      return;
    }
    if (
      specifier === "vitest" &&
      !ts.isImportDeclaration(node) &&
      !ts.isImportTypeNode(node)
    ) {
      report(
        node,
        "Import Vitest statically so module loader aliases remain checked",
      );
      return;
    }
    if (profile === "test" && isBuiltin(specifier)) {
      const builtin = specifier.replace(/^node:/, "");
      const helpers = testHelpers.get(builtin);
      const clause = ts.isImportDeclaration(node)
        ? node.importClause
        : undefined;
      const bindings = clause?.namedBindings;
      if (
        helpers &&
        !clause?.name &&
        bindings &&
        ts.isNamedImports(bindings) &&
        bindings.elements.length > 0 &&
        bindings.elements.every((item) =>
          helpers.has((item.propertyName ?? item.name).text),
        )
      )
        return;
    }
    if (
      isBuiltin(specifier) ||
      serverModules.has(specifier) ||
      (!isTypeOnlyImport(node) &&
        (specifier.startsWith("vitest/") ||
          (specifier.startsWith("@testing-library/") &&
            !publicTestModules.has(specifier)))) ||
      (specifier === "next" && !isTypeOnlyImport(node)) ||
      (specifier.startsWith("next/") &&
        !browserNextModules.has(specifier.replace(/\.js$/, ""))) ||
      (!specifier.startsWith(".") &&
        specifier
          .split("/")
          .some((part) => ["", ".", "..", "node_modules"].includes(part)))
    ) {
      report(node, `Server module is forbidden in UI: ${specifier}`);
      return;
    }
    if (specifier.startsWith(".") || path.isAbsolute(specifier)) {
      const target = path.relative(
        repositoryRoot,
        path.resolve(path.dirname(filename), specifier),
      );
      const parts = target.split(path.sep);
      if (
        profile === "test" &&
        !specifier.includes("\\") &&
        testFixtures.has(parts.join("/").replace(/\.[jt]s$/, ""))
      )
        return;
      if (
        specifier.includes("\\") ||
        !frontendRoots.includes(parts[0] ?? "") ||
        ![
          ...sourceDirectories,
          "public",
          ...(profile === "test" ? ["tests"] : []),
        ].includes(parts[1] ?? "") ||
        (["app", "components"].includes(parts[1] ?? "") &&
          parts.slice(2).some((part) => part === "api" || part === "server")) ||
        /\.server(?:\.[cm]?[jt]sx?)?$/.test(target)
      ) {
        report(
          node,
          `UI must not import backend, infrastructure or repository internals: ${specifier}`,
        );
      }
      return;
    }
    const packageName = specifier.startsWith("@")
      ? specifier.split("/").slice(0, 2).join("/")
      : specifier.split("/")[0]!;
    if (
      (specifier.startsWith("@servinexa/") &&
        !publicContracts.has(specifier)) ||
      !(
        dependencies.has(packageName) ||
        (profile === "test" &&
          developmentDependencies.has(packageName) &&
          (isTypeOnlyImport(node) || publicTestModules.has(specifier)))
      )
    ) {
      report(
        node,
        `Use declared frontend dependencies or public API contracts: ${specifier}`,
      );
    }
  };
  const checkArgument = (node: ts.Node, argument: ts.Node | undefined) => {
    if (!argument || !ts.isStringLiteralLike(argument)) {
      report(
        node,
        "Computed module loading is forbidden across the UI boundary",
      );
    } else {
      checkModule(node, argument.text);
    }
  };
  const checkAssetUrl = (node: ts.Node, metadata: ts.Expression) => {
    const reference = outerExpression(metadata);
    const parent = reference.parent;
    const constructor = ts.isNewExpression(parent)
      ? unwrap(parent.expression)
      : undefined;
    if (
      !ts.isNewExpression(parent) ||
      !constructor ||
      !ts.isIdentifier(constructor) ||
      constructor.text !== "URL" ||
      isLocalValue(constructor) ||
      parent.arguments?.length !== 2 ||
      parent.arguments[1] !== reference
    ) {
      report(
        node,
        "import.meta.url must be the direct base of a checked asset URL",
      );
      return;
    }
    const target = staticString(parent.arguments[0]!);
    if (
      !target ||
      !isSafeAssetTarget(filename, target, repositoryRoot, profile)
    ) {
      report(node, "UI asset URLs require a known public browser asset path");
      return;
    }
    checkModule(node, target);
  };
  const vitestKind = (expression: ts.Expression): VitestKind | undefined => {
    const value = unwrap(expression);
    if (ts.isAwaitExpression(value)) {
      const kind = vitestKind(value.expression);
      return kind === "apiPromise" || kind === "api" ? "api" : undefined;
    } else if (ts.isCallExpression(value)) {
      const kind = vitestKind(value.expression);
      return kind === "apiMethod"
        ? "api"
        : kind === "asyncApiMethod"
          ? "apiPromise"
          : undefined;
    } else if (ts.isIdentifier(value)) {
      const symbol = ts.isShorthandPropertyAssignment(value.parent)
        ? checker.getShorthandAssignmentValueSymbol(value.parent)
        : ts.isExportSpecifier(value.parent)
          ? checker.getExportSpecifierLocalTargetSymbol(value.parent)
          : checker.getSymbolAtLocation(value);
      if (!symbol && ["vi", "vitest"].includes(value.text)) return "api";
      for (const declaration of symbol?.declarations ?? []) {
        let statement: ts.Node | undefined = declaration;
        while (statement && !ts.isImportDeclaration(statement))
          statement = statement.parent;
        if (
          !statement ||
          !ts.isStringLiteralLike(statement.moduleSpecifier) ||
          statement.moduleSpecifier.text !== "vitest"
        )
          continue;
        if (ts.isImportSpecifier(declaration)) {
          const name = (declaration.propertyName ?? declaration.name).text;
          if (["vi", "vitest"].includes(name)) return "api";
          if (vitestModuleMethods.has(name)) return "loader";
        } else if (
          ts.isNamespaceImport(declaration) ||
          ts.isImportClause(declaration)
        )
          return "namespace";
      }
    } else if (
      ts.isPropertyAccessExpression(value) ||
      ts.isElementAccessExpression(value)
    ) {
      const receiver = vitestKind(value.expression);
      const name = memberName(value);
      if (receiver === "namespace" && name && ["vi", "vitest"].includes(name))
        return "api";
      if (
        (receiver === "namespace" || receiver === "api") &&
        name &&
        vitestModuleMethods.has(name)
      )
        return "loader";
      if (receiver === "api" && name) {
        if (vitestApiMethods.has(name)) return "apiMethod";
        if (vitestAsyncApiMethods.has(name)) return "asyncApiMethod";
      }
    }
    return undefined;
  };
  const isHookCallback = (reference: ts.Expression): boolean => {
    const parent = reference.parent;
    if (!ts.isCallExpression(parent) || parent.arguments[0] !== reference)
      return false;
    const callee = unwrap(parent.expression);
    if (
      (ts.isPropertyAccessExpression(callee) ||
        ts.isElementAccessExpression(callee)) &&
      vitestKind(callee.expression) === "namespace"
    )
      return vitestHooks.has(memberName(callee) ?? "");
    if (!ts.isIdentifier(callee)) return false;
    const symbol = checker.getSymbolAtLocation(callee);
    if (!symbol) return vitestHooks.has(callee.text);
    return (
      symbol.declarations?.some((declaration) => {
        if (!ts.isImportSpecifier(declaration)) return false;
        const statement = declaration.parent.parent.parent;
        return (
          ts.isImportDeclaration(statement) &&
          ts.isStringLiteralLike(statement.moduleSpecifier) &&
          statement.moduleSpecifier.text === "vitest" &&
          vitestHooks.has((declaration.propertyName ?? declaration.name).text)
        );
      }) ?? false
    );
  };
  const isDiscardedActCallback = (reference: ts.Expression): boolean => {
    const call = reference.parent;
    if (!ts.isCallExpression(call) || call.arguments[0] !== reference)
      return false;
    const result = outerExpression(call);
    const consumer = ts.isAwaitExpression(result.parent)
      ? outerExpression(result.parent).parent
      : result.parent;
    if (!ts.isExpressionStatement(consumer) && !ts.isVoidExpression(consumer))
      return false;
    const callee = unwrap(call.expression);
    const receiver =
      ts.isPropertyAccessExpression(callee) ||
      ts.isElementAccessExpression(callee)
        ? unwrap(callee.expression)
        : callee;
    if (!ts.isIdentifier(receiver)) return false;
    const symbol = checker.getSymbolAtLocation(receiver);
    return (
      symbol?.declarations?.some((declaration) => {
        let statement: ts.Node = declaration;
        while (statement.parent && !ts.isImportDeclaration(statement))
          statement = statement.parent;
        if (
          !ts.isImportDeclaration(statement) ||
          !ts.isStringLiteralLike(statement.moduleSpecifier) ||
          ![
            "react",
            "@testing-library/react",
            "@testing-library/react/pure",
          ].includes(statement.moduleSpecifier.text)
        )
          return false;
        return callee === receiver
          ? ts.isImportSpecifier(declaration) &&
              (declaration.propertyName ?? declaration.name).text === "act"
          : memberName(callee) === "act" &&
              (ts.isNamespaceImport(declaration) ||
                (ts.isImportClause(declaration) &&
                  statement.moduleSpecifier.text === "react"));
      }) ?? false
    );
  };
  const isDiscardedApiResult = (reference: ts.Expression): boolean => {
    const parent = reference.parent;
    if (ts.isExpressionStatement(parent) || ts.isVoidExpression(parent))
      return true;
    if (ts.isArrowFunction(parent) && parent.body === reference)
      return (
        isHookCallback(outerExpression(parent)) ||
        isDiscardedActCallback(outerExpression(parent))
      );
    if (ts.isReturnStatement(parent)) {
      for (let ancestor = parent.parent; ancestor; ancestor = ancestor.parent) {
        if (ts.isArrowFunction(ancestor) || ts.isFunctionExpression(ancestor))
          return (
            isHookCallback(outerExpression(ancestor)) ||
            isDiscardedActCallback(outerExpression(ancestor))
          );
        if (ts.isFunctionDeclaration(ancestor)) return false;
      }
    }
    return false;
  };
  const hasBoundThis = (node: ts.Node): boolean => {
    for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
      if (
        ts.isFunctionDeclaration(ancestor) ||
        ts.isFunctionExpression(ancestor) ||
        ts.isComputedPropertyName(ancestor)
      )
        return false;
      if (
        ts.isMethodDeclaration(ancestor) ||
        ts.isGetAccessorDeclaration(ancestor) ||
        ts.isSetAccessorDeclaration(ancestor)
      )
        return (
          !classicScript ||
          ts.isClassDeclaration(ancestor.parent) ||
          ts.isClassExpression(ancestor.parent)
        );
      if (
        ts.isConstructorDeclaration(ancestor) ||
        ts.isPropertyDeclaration(ancestor)
      )
        return true;
    }
    return false;
  };
  const visit = (node: ts.Node) => {
    if (node.kind === ts.SyntaxKind.ThisKeyword && !hasBoundThis(node))
      report(
        node,
        "Unbound this aliases and reflective global access are forbidden in UI",
      );
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier
    ) {
      checkArgument(node, node.moduleSpecifier);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      checkArgument(node, node.moduleReference.expression);
    } else if (ts.isImportTypeNode(node)) {
      checkArgument(
        node,
        ts.isLiteralTypeNode(node.argument) ? node.argument.literal : undefined,
      );
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      checkArgument(node, node.arguments[0]);
    } else if (
      ts.isExpressionStatement(node) &&
      ts.isStringLiteral(node.expression) &&
      node.expression.text === "use server"
    ) {
      report(
        node,
        "Server actions belong in the backend, never in designer-editable UI",
      );
    }
    if (
      ts.isExpression(node) &&
      (!ts.isIdentifier(node) || !isName(node)) &&
      !ts.isImportSpecifier(node.parent) &&
      !ts.isNamespaceImport(node.parent) &&
      !ts.isImportClause(node.parent)
    ) {
      const reference = outerExpression(node);
      const parent = reference.parent;
      const kind = isTypeOnlyReference(node) ? undefined : vitestKind(node);
      const importMeta =
        ts.isMetaProperty(node) &&
        node.keywordToken === ts.SyntaxKind.ImportKeyword;
      if (kind === "apiMethod" || kind === "asyncApiMethod") {
        if (
          !(ts.isCallExpression(parent) && parent.expression === reference) &&
          !isHookCallback(reference)
        )
          report(
            node,
            "Vitest API-returning method aliases are forbidden in UI",
          );
      } else if (kind === "apiPromise") {
        if (!ts.isAwaitExpression(parent) && !isDiscardedApiResult(reference))
          report(
            node,
            "Vitest API-returning promise aliases are forbidden in UI",
          );
      } else if (kind === "loader") {
        if (ts.isCallExpression(parent) && parent.expression === reference) {
          const argument = parent.arguments[0];
          checkArgument(
            node,
            argument &&
              ts.isCallExpression(argument) &&
              argument.expression.kind === ts.SyntaxKind.ImportKeyword
              ? argument.arguments[0]
              : argument,
          );
        } else {
          report(node, "Vitest module loader aliases are forbidden in UI");
        }
      } else if (
        (kind || importMeta) &&
        !(
          kind === "api" &&
          (ts.isCallExpression(unwrap(node)) ||
            ts.isAwaitExpression(unwrap(node))) &&
          (isDiscardedApiResult(reference) || ts.isAwaitExpression(parent))
        ) &&
        !(
          (ts.isPropertyAccessExpression(parent) ||
            ts.isElementAccessExpression(parent)) &&
          parent.expression === reference &&
          memberName(parent) &&
          (!importMeta || memberName(parent) === "url")
        )
      ) {
        report(
          node,
          kind
            ? "Vitest object aliases and computed access are forbidden in UI"
            : "Private import.meta access (environment, runner hooks or glob loading) is forbidden in UI",
        );
      } else if (importMeta && ts.isExpression(parent)) {
        checkAssetUrl(node, parent);
      }
    }
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)
    ) {
      const name = memberName(node);
      const receiver = unwrap(node.expression);
      if (name && (forbiddenMembers.has(name) || isRunnerInternal(name)))
        report(
          node,
          "Escaped module loading or dynamic code execution is forbidden in UI",
        );
      if (
        ts.isIdentifier(receiver) &&
        !isLocalValue(receiver) &&
        ["globalThis", "global", ...browserGlobals].includes(receiver.text) &&
        (!name ||
          [
            "process",
            "module",
            "Reflect",
            "globalThis",
            "global",
            ...browserGlobals,
          ].includes(name))
      )
        report(node, "Reflective backend/global access is forbidden in UI");
    }
    if (
      (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) ||
      ((ts.isPropertyAssignment(node) ||
        ts.isShorthandPropertyAssignment(node)) &&
        isAssignmentPattern(node.parent))
    ) {
      const key = ts.isBindingElement(node)
        ? (node.propertyName ?? node.name)
        : node.name;
      const name = ts.isComputedPropertyName(key)
        ? staticString(key.expression)
        : ts.isIdentifier(key) || ts.isStringLiteralLike(key)
          ? key.text
          : undefined;
      if (name && (forbiddenMembers.has(name) || isRunnerInternal(name)))
        report(
          node,
          "Escaped module loading or dynamic code execution is forbidden in UI",
        );
    }
    if (ts.isIdentifier(node) && !isName(node)) {
      const reference = outerExpression(node);
      const parent = reference.parent;
      const local = isLocalValue(node);
      if (node.text === "process" && !local) {
        const environment =
          memberName(parent) === "env"
            ? outerExpression(parent as ts.Expression).parent
            : undefined;
        const name = environment && memberName(environment);
        if (!name || (name !== "NODE_ENV" && !name.startsWith("NEXT_PUBLIC_")))
          report(
            node,
            "Private backend environment/configuration is forbidden in UI",
          );
      } else if (
        ["globalThis", "global", ...browserGlobals].includes(node.text) &&
        !local
      ) {
        const testGlobalSpy =
          profile === "test" &&
          ["globalThis", ...browserGlobals].includes(node.text) &&
          ts.isCallExpression(parent) &&
          parent.arguments[0] === reference &&
          ts.isPropertyAccessExpression(parent.expression) &&
          ts.isIdentifier(parent.expression.expression) &&
          parent.expression.expression.text === "vi" &&
          parent.expression.name.text === "spyOn" &&
          parent.arguments[1] &&
          ts.isStringLiteralLike(parent.arguments[1]) &&
          [
            "setTimeout",
            "clearTimeout",
            "setInterval",
            "clearInterval",
            ...(browserGlobals.includes(node.text) ? ["confirm"] : []),
          ].includes(parent.arguments[1].text);
        if (
          !testGlobalSpy &&
          !ts.isTypeOfExpression(parent) &&
          !(
            ts.isBinaryExpression(parent) &&
            [
              ts.SyntaxKind.EqualsEqualsEqualsToken,
              ts.SyntaxKind.ExclamationEqualsEqualsToken,
            ].includes(parent.operatorToken.kind)
          ) &&
          !(
            (ts.isPropertyAccessExpression(parent) ||
              ts.isElementAccessExpression(parent)) &&
            unwrap(parent.expression) === unwrap(node) &&
            memberName(parent)
          )
        )
          report(
            node,
            "Global object aliases and reflective access are forbidden in UI",
          );
      } else if (
        (node.text === "module" && !local) ||
        isRunnerInternal(node.text) ||
        ["require", "__non_webpack_require__", "eval", "Reflect"].includes(
          node.text,
        ) ||
        (node.text === "Function" && !ts.isTypeReferenceNode(parent))
      ) {
        report(
          node,
          "Escaped module loading or dynamic code execution is forbidden in UI",
        );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return problems;
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(filename);
    return entry.isFile() && /(?:\.[jt]sx?|\.css)$/.test(entry.name)
      ? [filename]
      : [];
  });
}

export function verifyUiBoundaries(repositoryRoot: string): string[] {
  repositoryRoot = path.resolve(repositoryRoot);
  return frontendRoots.flatMap((frontend) => {
    const root = path.join(repositoryRoot, frontend);
    const manifest = JSON.parse(
      readFileSync(path.join(root, "package.json"), "utf8"),
    ) as {
      dependencies: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const dependencies = new Set(Object.keys(manifest.dependencies));
    const files = sourceDirectories.flatMap((directory) =>
      sourceFiles(path.join(root, directory)),
    );
    if (frontend === "web") {
      files.push(path.join(root, "public/servinexa-widget.js"));
      files.push(path.join(root, "public/servinexa-widget.css"));
    }
    const testsRoot = path.join(root, "tests");
    const testFiles = existsSync(testsRoot)
      ? sourceFiles(testsRoot).filter((filename) =>
          filename.endsWith(".test.tsx"),
        )
      : [];
    const testDependencies = new Set([
      ...Object.keys(manifest.devDependencies ?? {}),
    ]);
    return [
      ...files.flatMap((filename) =>
        uiBoundaryViolations(
          filename,
          readFileSync(filename, "utf8"),
          repositoryRoot,
          dependencies,
        ),
      ),
      ...testFiles.flatMap((filename) =>
        uiBoundaryViolations(
          filename,
          readFileSync(filename, "utf8"),
          repositoryRoot,
          dependencies,
          "test",
          testDependencies,
        ),
      ),
    ];
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
  const problems = verifyUiBoundaries(repositoryRoot);
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  } else {
    console.log(
      "Studio and Admin import only frontend modules and public API contracts.",
    );
  }
}
