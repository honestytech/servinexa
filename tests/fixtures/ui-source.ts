import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = realpathSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."),
);
const publicFixtures = new Set([
  "../demos/api-directed-process.mock.json",
  "../demos/external-request.openapi.yaml",
  "../demos/job-alert-4308.studio.json",
  "../demos/job-alert-shared.mock.json",
  "../demos/rent-service.studio.json",
  "../demos/service-request.mock.json",
  "../demos/status-inquiry.mock.json",
]);

export function readPublicUiFixture(
  filename: string,
  encoding: "utf8",
): string {
  if (
    typeof filename !== "string" ||
    encoding !== "utf8" ||
    !publicFixtures.has(filename)
  )
    throw new Error("Only approved public UI fixtures may be read");
  const expected = path.join(
    repositoryRoot,
    "demos",
    filename.slice("../demos/".length),
  );
  const resolved = realpathSync(expected);
  if (resolved !== expected)
    throw new Error(
      "UI fixtures must be regular files at their approved real paths",
    );
  const metadata = statSync(resolved);
  if (!metadata.isFile() || metadata.size > 1024 * 1024)
    throw new Error(
      "UI fixtures must be regular text files no larger than 1 MiB",
    );
  return readFileSync(resolved, "utf8");
}
