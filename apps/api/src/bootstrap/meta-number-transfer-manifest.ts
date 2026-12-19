import { constants, openSync, fstatSync, readSync, closeSync, realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import { canonicalJson, parseJson } from "@servinexa/contracts";
import { metaNumberTransferManifest, type MetaNumberTransferManifest } from "../infrastructure/meta-number-transfer.js";
import { parseMetaWebhookIngressConfiguration } from "../config/meta-webhook.js";

const invalid = () => new Error("Protected canonical deployment-approved Meta number transfer manifest required");

export function assertMetaNumberTransferDeploymentApproval(
  env: NodeJS.ProcessEnv,
  deployment: string,
  operation: "schema" | "transfer",
) {
  const approval = operation === "schema"
    ? env.SERVINEXA_META_NUMBER_TRANSFER_SCHEMA_APPROVED
    : env.SERVINEXA_META_NUMBER_TRANSFER_APPROVED;
  if (!env.DEPLOY_ID || env.DEPLOY_ID !== deployment || approval !== deployment) throw invalid();
}

function readProtectedJson(path: string | undefined, maximumBytes: number) {
  let fd: number | undefined;
  try {
    if (!path || !isAbsolute(path) || realpathSync(path) !== path) throw invalid();
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.nlink !== 1 ||
      (stat.mode & 0o177) !== 0 || !(stat.mode & 0o400) || stat.size < 2 || stat.size > maximumBytes)
      throw invalid();
    const bytes = Buffer.alloc(stat.size + 1);
    const length = readSync(fd, bytes, 0, bytes.length, 0), after = fstatSync(fd);
    if (length !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs)
      throw invalid();
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length));
    parseJson(text);
    return {text, value: JSON.parse(text) as unknown};
  } catch { throw invalid(); }
  finally { if (fd !== undefined) closeSync(fd); }
}

export function readMetaNumberTransferManifest(
  env: NodeJS.ProcessEnv,
  deployment: string,
): MetaNumberTransferManifest {
  try {
    assertMetaNumberTransferDeploymentApproval(env, deployment, "transfer");
    const {text, value} = readProtectedJson(env.SERVINEXA_META_NUMBER_TRANSFER_MANIFEST_FILE, 32768);
    const manifest = metaNumberTransferManifest(value);
    if (text !== canonicalJson(manifest) || manifest.deployment !== deployment) throw invalid();
    return manifest;
  } catch { throw invalid(); }
}

export function readMetaNumberTransferSourceIngress(env: NodeJS.ProcessEnv, deployment: string) {
  const path = env.SERVINEXA_META_NUMBER_TRANSFER_SOURCE_INGRESS_FILE;
  const approval = env.SERVINEXA_META_NUMBER_TRANSFER_SOURCE_INGRESS_APPROVED;
  if (path === undefined && approval === undefined) return undefined;
  try {
    assertMetaNumberTransferDeploymentApproval(env, deployment, "transfer");
    if (approval !== deployment) throw invalid();
    const {value} = readProtectedJson(path, 65536);
    return parseMetaWebhookIngressConfiguration(value, true);
  } catch { throw new Error("Protected deployment-approved source Meta webhook ingress required"); }
}
