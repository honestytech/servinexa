import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, it, vi } from "vitest";

it("covers source-owned messages referenced by both portals", async () => {
  const { frenchMessages } = await vi.importActual<{
    frenchMessages: Record<string, string>;
  }>("../../web/lib/messages-fr.ts");
  for (const directory of [
    "web/components",
    "admin-web/components",
    "admin-web/app",
  ]) {
    for (const file of readdirSync(path.resolve(directory)).filter((file) =>
      file.endsWith(".tsx"),
    )) {
      const source = ts.createSourceFile(
        file,
        readFileSync(path.resolve(directory, file), "utf8"),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );
      function visit(node: ts.Node) {
        if (
          ts.isCallExpression(node) &&
          ["ui", "t"].includes(node.expression.getText(source)) &&
          node.arguments[0] &&
          ts.isStringLiteral(node.arguments[0])
        ) {
          const message = node.arguments[0].text;
          expect(
            Object.hasOwn(frenchMessages, message) ||
              Object.hasOwn(frenchMessages, message.trim()),
            `${directory}/${file}: ${message}`,
          ).toBe(true);
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
  }
});
