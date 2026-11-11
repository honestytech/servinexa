import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  canonicalJson,
  cloneJson,
  digest,
  parseJson,
} from "@servinexa/contracts";
import type { HybridScope } from "@servinexa/runtime";
import { ControlRejected } from "../application/control-policy.js";
import type {
  HybridDeliveryRepository,
  HybridEnrollmentRecord,
} from "../application/hybrid-delivery.js";

/** Bounded single-host adapter; not a replica-safe replacement for PostgreSQL. */
export class FileHybridDeliveryRepository implements HybridDeliveryRepository {
  constructor(private readonly directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (!lstatSync(directory).isDirectory())
      throw new Error("Hybrid store directory required");
  }
  #path(scope: HybridScope) {
    return join(this.directory, `${digest(scope)}.json`);
  }
  async read(scope: HybridScope): Promise<HybridEnrollmentRecord | null> {
    const path = this.#path(scope);
    if (!existsSync(path)) return null;
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 1024 * 1024)
      throw new Error("Invalid hybrid state");
    const record = parseJson(
      readFileSync(path, "utf8"),
    ) as unknown as HybridEnrollmentRecord;
    if (canonicalJson(record.scope) !== canonicalJson(scope))
      throw new Error("Hybrid state scope mismatch");
    return record;
  }
  async transaction<T>(
    scope: HybridScope,
    work: (
      record: HybridEnrollmentRecord | null,
      save: (next: HybridEnrollmentRecord) => void,
    ) => Promise<T>,
  ): Promise<T> {
    const path = this.#path(scope),
      lock = `${path}.lock`,
      next = `${path}.next`;
    try {
      mkdirSync(lock, { mode: 0o700 });
    } catch {
      throw new ControlRejected(503, "HYBRID_STORE_BUSY");
    }
    try {
      if (existsSync(next))
        throw new ControlRejected(503, "HYBRID_RECOVERY_REQUIRED");
      let saved: HybridEnrollmentRecord | undefined;
      const result = await work(await this.read(scope), (record) => {
        saved = cloneJson(record);
      });
      if (!saved) throw new Error("Hybrid transaction did not save");
      if (canonicalJson(saved.scope) !== canonicalJson(scope))
        throw new Error("Hybrid save scope mismatch");
      const text = canonicalJson(saved, false);
      if (Buffer.byteLength(text) > 1024 * 1024)
        throw new Error("Hybrid state capacity reached");
      const file = openSync(next, "wx", 0o600);
      try {
        writeFileSync(file, text);
        fsyncSync(file);
      } finally {
        closeSync(file);
      }
      renameSync(next, path);
      const directory = openSync(this.directory, "r");
      try {
        fsyncSync(directory);
      } finally {
        closeSync(directory);
      }
      return result;
    } finally {
      rmdirSync(lock);
    }
  }
}
