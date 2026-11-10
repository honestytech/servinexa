import { rm } from "node:fs/promises";
import path from "node:path";

export default async function teardown() {
  await rm(path.resolve(__dirname, "../.onboarding-test-data"), { recursive: true, force: true });
}
