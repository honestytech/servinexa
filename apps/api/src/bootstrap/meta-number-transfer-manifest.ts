import { constants, openSync, fstatSync, lstatSync, readSync, closeSync, type BigIntStats } from "node:fs";
import { isAbsolute, resolve } from "node:path";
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
  const directories: {path: string; fd: number; stat: BigIntStats}[] = [];
  try {
    const uid = process.getuid?.();
    if (uid === undefined || !["linux", "darwin"].includes(process.platform) ||
      typeof constants.O_DIRECTORY !== "number" || typeof constants.O_NOFOLLOW !== "number" ||
      !path || !isAbsolute(path) || resolve(path) !== path) throw invalid();
    const parts = path.split("/").slice(1);
    if (!parts.length || parts.some(part => !part || part === "." || part === "..")) throw invalid();
    const verifyDirectories = () => {
      for (const pin of directories) {
        const named = lstatSync(pin.path, {bigint: true}), held = fstatSync(pin.fd, {bigint: true});
        if (!named.isDirectory() || !held.isDirectory() || named.dev !== pin.stat.dev || named.ino !== pin.stat.ino ||
          held.dev !== pin.stat.dev || held.ino !== pin.stat.ino ||
          held.uid !== pin.stat.uid || held.mode !== pin.stat.mode ||
          held.ctimeNs !== pin.stat.ctimeNs || held.mtimeNs !== pin.stat.mtimeNs)
          throw invalid();
      }
    };
    const directory = (named: string, entry: string) => {
      const handle = openSync(entry, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = fstatSync(handle, {bigint: true});
        if (!stat.isDirectory() || (stat.uid !== 0n && stat.uid !== BigInt(uid)) || (stat.mode & 0o022n) !== 0n)
          throw invalid();
        directories.push({path: named, fd: handle, stat});
      } catch (error) { closeSync(handle); throw error; }
    };
    directory("/", "/");
    let parent = "/";
    for (const part of parts.slice(0, -1)) {
      verifyDirectories();
      const named = parent === "/" ? "/" + part : parent + "/" + part;
      const pinned = process.platform === "linux" ? `/proc/self/fd/${directories.at(-1)!.fd}/${part}` : named;
      directory(named, pinned);
      parent = named;
    }
    verifyDirectories();
    // macOS lacks directory traversal through /dev/fd; trusted ancestry and pinned identity/change checks fail closed on swaps.
    const leaf = process.platform === "linux" ? `/proc/self/fd/${directories.at(-1)!.fd}/${parts.at(-1)!}` : path;
    fd = openSync(leaf, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    verifyDirectories();
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.nlink !== 1 ||
      (stat.mode & 0o177) !== 0 || !(stat.mode & 0o400) || stat.size < 2 || stat.size > maximumBytes)
      throw invalid();
    const bytes = Buffer.alloc(stat.size + 1);
    const length = readSync(fd, bytes, 0, bytes.length, 0), after = fstatSync(fd);
    if (length !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs)
      throw invalid();
    verifyDirectories();
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length));
    parseJson(text);
    return {text, value: JSON.parse(text) as unknown};
  } catch { throw invalid(); }
  finally {
    if (fd !== undefined) closeSync(fd);
    for (const directory of directories.reverse()) closeSync(directory.fd);
  }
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
