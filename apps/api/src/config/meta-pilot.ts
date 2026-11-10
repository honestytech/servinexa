import {
  constants,
  closeSync,
  fstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import { metaConnection } from "../application/meta-whatsapp.js";

export function protectedMetaConfiguration(path: string | undefined) {
  if (!path?.startsWith("/"))
    throw new Error("Absolute owner-only pilot configuration required");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o177) !== 0 ||
      stat.size > 32768
    )
      throw new Error("Owner-only pilot configuration required");
    return metaConnection(JSON.parse(readFileSync(fd, "utf8")));
  } finally {
    closeSync(fd);
  }
}
