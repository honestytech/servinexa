import {
  constants,
  closeSync,
  fstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import { isAbsolute } from "node:path";

export function readProtectedText(path: string): string {
  if (!isAbsolute(path))
    throw new Error("Absolute protected configuration required");
  const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(descriptor);
    if (
      !stat.isFile() ||
      stat.uid !== process.geteuid?.() ||
      (stat.mode & 0o077) !== 0 ||
      stat.size > 65536
    )
      throw new Error("Owner-private regular configuration required");
    return readFileSync(descriptor, "utf8");
  } finally {
    closeSync(descriptor);
  }
}
export function readProtectedJson(path: string): unknown {
  return JSON.parse(readProtectedText(path)) as unknown;
}
