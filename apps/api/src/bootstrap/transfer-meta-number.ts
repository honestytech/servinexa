import { constants, openSync, fstatSync, readSync, closeSync, realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import { Pool } from "pg";
import { canonicalJson, parseJson } from "@servinexa/contracts";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyProviderSchema } from "./provider-schema.js";
import {
  metaNumberTransferManifest, metaNumberTransferRejectionReason, PostgresMetaNumberTransfers,
} from "../infrastructure/meta-number-transfer.js";

let pool: Pool | undefined, fd: number | undefined;
try {
  const config = productionConfig(process.env);
  const path = process.env.SERVINEXA_META_NUMBER_TRANSFER_MANIFEST_FILE;
  if (process.env.SERVINEXA_META_NUMBER_TRANSFER_APPROVED !== config.deployment ||
    !path || !isAbsolute(path) || realpathSync(path) !== path)
    throw new Error("Explicit Meta number transfer approval and protected manifest required");
  fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const stat = fstatSync(fd);
  if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.nlink !== 1 ||
    (stat.mode & 0o177) !== 0 || !(stat.mode & 0o400) || stat.size < 2 || stat.size > 32768)
    throw new Error("Protected manifest required");
  const bytes = Buffer.alloc(stat.size + 1);
  const length = readSync(fd, bytes, 0, bytes.length, 0), after = fstatSync(fd);
  if (length !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs)
    throw new Error("Manifest changed");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length));
  parseJson(text);
  const manifest = metaNumberTransferManifest(JSON.parse(text));
  if (text !== canonicalJson(manifest) || manifest.deployment !== config.deployment)
    throw new Error("Canonical deployment-bound manifest required");
  closeSync(fd);
  fd = undefined;
  pool = new Pool({ ...config.database, max: 1, connectionTimeoutMillis: 3000 });
  await verifyDeploymentSchema(pool, config.deployment, productionKeyDigest(config));
  await verifyProviderSchema(pool, config.executionKey);
  const result = await new PostgresMetaNumberTransfers(pool, config.executionKey, () => Date.now() / 1000).transfer(manifest);
  console.log(JSON.stringify({ event: "servinexa.meta_number_transferred", ...result }));
} catch (error) {
  console.error(JSON.stringify({
    event: "servinexa.meta_number_transfer_rejected", reason: metaNumberTransferRejectionReason(error),
  }));
  process.exitCode = 1;
} finally {
  if (fd !== undefined) closeSync(fd);
  await pool?.end();
}
