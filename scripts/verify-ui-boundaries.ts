import { readdirSync, readFileSync } from "node:fs";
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
const serverModules = new Set([
  "server-only",
  "next/server",
  "next/headers",
  "next/cache",
]);

export function uiBoundaryViolations(
  filename: string,
  source: string,
  repositoryRoot: string,
  dependencies: ReadonlySet<string>,
): string[] {
  const problems: string[] = [];
  const file = ts.createSourceFile(
    filename,
    source,
    ts.ScriptTarget.Latest,
    true,
    filename.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const report = (node: ts.Node, reason: string) => {
    const line =
      file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
    problems.push(
      `${path.relative(repositoryRoot, filename)}:${line}: ${reason}`,
    );
  };
  const checkModule = (node: ts.Node, specifier: string) => {
    if (
      isBuiltin(specifier) ||
      serverModules.has(specifier) ||
      /^next\/(?:dist\/server|server|headers|cache)(?:[/.]|$)/.test(
        specifier,
      ) ||
      (!specifier.startsWith(".") &&
        specifier
          .split("/")
          .some((part) => part === ".." || part === "node_modules"))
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
        specifier.includes("\\") ||
        !frontendRoots.includes(parts[0] ?? "") ||
        ![...sourceDirectories, "public"].includes(parts[1] ?? "") ||
        (parts[1] === "app" &&
          parts.slice(2).some((part) => part === "api" || part === "server")) ||
        /\.server\.[cm]?[jt]sx?$/.test(target)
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
      !dependencies.has(packageName)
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
  const memberName = (node: ts.Node): string | undefined =>
    ts.isPropertyAccessExpression(node)
      ? node.name.text
      : ts.isElementAccessExpression(node) &&
          node.argumentExpression &&
          ts.isStringLiteralLike(node.argumentExpression)
        ? node.argumentExpression.text
        : undefined;
  const visit = (node: ts.Node) => {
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
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) &&
          node.expression.text === "require") ||
        (ts.isPropertyAccessExpression(node.expression) &&
          ts.isIdentifier(node.expression.expression) &&
          (node.expression.expression.text === "require" ||
            (node.expression.expression.text === "module" &&
              node.expression.name.text === "require"))))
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
    } else if (ts.isIdentifier(node) && node.text === "process") {
      const parent = node.parent;
      const propertyName =
        ts.isPropertyAccessExpression(parent) && parent.name === node;
      const publicEnvironment =
        (ts.isPropertyAccessExpression(parent) ||
          ts.isElementAccessExpression(parent)) &&
        parent.expression === node &&
        memberName(parent) === "env"
          ? memberName(parent.parent)
          : undefined;
      if (
        (!propertyName &&
          (!publicEnvironment ||
            (publicEnvironment !== "NODE_ENV" &&
              !publicEnvironment.startsWith("NEXT_PUBLIC_")))) ||
        (propertyName &&
          ts.isIdentifier(parent.expression) &&
          ["globalThis", "global", "window", "self"].includes(
            parent.expression.text,
          ))
      ) {
        report(
          node,
          "Private backend environment/configuration is forbidden in UI",
        );
      }
    } else if (
      ts.isElementAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      ["globalThis", "global", "window", "self"].includes(
        node.expression.text,
      ) &&
      memberName(node) === "process"
    ) {
      report(node, "Global backend process access is forbidden in UI");
    } else if (
      ts.isIdentifier(node) &&
      (["eval", "__non_webpack_require__"].includes(node.text) ||
        (node.text === "Function" && !ts.isTypeReferenceNode(node.parent)))
    ) {
      report(
        node,
        "Dynamic code execution is forbidden across the UI boundary",
      );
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
    return entry.isFile() && /\.[jt]sx?$/.test(entry.name) ? [filename] : [];
  });
}

export function verifyUiBoundaries(repositoryRoot: string): string[] {
  return frontendRoots.flatMap((frontend) => {
    const root = path.join(repositoryRoot, frontend);
    const manifest = JSON.parse(
      readFileSync(path.join(root, "package.json"), "utf8"),
    ) as {
      dependencies: Record<string, string>;
    };
    const dependencies = new Set(Object.keys(manifest.dependencies));
    const files = sourceDirectories.flatMap((directory) =>
      sourceFiles(path.join(root, directory)),
    );
    if (frontend === "web")
      files.push(path.join(root, "public/servinexa-widget.js"));
    return files.flatMap((filename) =>
      uiBoundaryViolations(
        filename,
        readFileSync(filename, "utf8"),
        repositoryRoot,
        dependencies,
      ),
    );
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
