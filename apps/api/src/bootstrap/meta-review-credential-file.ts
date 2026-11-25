import { open, realpath, stat, unlink } from "node:fs/promises";
import { dirname, resolve, relative, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReviewCredential } from "./meta-review-grants.js";

export async function metaReviewSourceDirectory() {
  const packageRoot = await realpath(
    fileURLToPath(new URL("../../", import.meta.url)),
  );
  let directory = packageRoot;
  for (let depth = 0; depth < 8; depth++) {
    if (
      (await stat(join(directory, "pnpm-workspace.yaml")).then(
        () => true,
        () => false,
      )) ||
      (await stat(join(directory, ".git")).then(
        () => true,
        () => false,
      ))
    )
      return directory;
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return packageRoot;
}
export class MetaReviewCredentialFile {
  private created = false;
  private constructor(private readonly path: string) {}
  static async destination(output: string, sourceDirectory?: string) {
    if (!isAbsolute(output) || resolve(output) !== output)
      throw new Error("Canonical absolute owner output required");
    const parent = await realpath(dirname(output));
    if (parent !== dirname(output))
      throw new Error("Symlink credential paths refused");
    const source = await realpath(
      sourceDirectory ?? (await metaReviewSourceDirectory()),
    );
    const rel = relative(source, output);
    if (!rel.startsWith("../") && rel !== ".." && !isAbsolute(rel))
      throw new Error("Credential output inside source refused");
    const info = await stat(parent);
    if (
      !info.isDirectory() ||
      info.uid !== process.getuid?.() ||
      (info.mode & 0o077) !== 0
    )
      throw new Error("Owner-only output directory required");
    return new MetaReviewCredentialFile(output);
  }
  async persist(credential: ReviewCredential) {
    const file = await open(this.path, "wx", 0o600);
    this.created = true;
    try {
      await file.writeFile(JSON.stringify(credential) + "\n");
      await file.sync();
    } finally {
      await file.close();
    }
    const directory = await open(dirname(this.path), "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }
  async discard() {
    if (this.created) {
      await unlink(this.path);
      this.created = false;
    }
  }
}
