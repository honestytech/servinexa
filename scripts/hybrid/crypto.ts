import {
  createHash,
  createPublicKey,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import { canonicalJson } from "@servinexa/contracts";
import type { HybridEnvelope, HybridTrust } from "@servinexa/runtime";

export function publicKeyId(key: KeyObject): string {
  return createHash("sha256")
    .update(key.export({ type: "spki", format: "der" }))
    .digest("hex");
}

export function signHybrid<T>(
  payload: T,
  privateKey: KeyObject,
): HybridEnvelope<T> {
  if (privateKey.asymmetricKeyType !== "ed25519")
    throw new Error("Ed25519 required");
  return {
    keyId: publicKeyId(
      createPublicKey(privateKey.export({ type: "pkcs8", format: "pem" })),
    ),
    signature: sign(
      null,
      Buffer.from(canonicalJson(payload)),
      privateKey,
    ).toString("base64url"),
    payload,
  };
}

export type HybridTrustFile = Omit<HybridTrust, "verify"> & {
  keys: Record<string, string>;
};

export function loadHybridTrust(file: HybridTrustFile): HybridTrust {
  const keys = new Map<string, KeyObject>();
  for (const [id, pem] of Object.entries(file.keys)) {
    const key = createPublicKey(pem);
    if (key.asymmetricKeyType !== "ed25519" || publicKeyId(key) !== id)
      throw new Error("Invalid pinned Ed25519 public key");
    keys.set(id, key);
  }
  if (!keys.has(file.rootKeyId)) throw new Error("Missing root public key");
  return {
    scope: file.scope,
    rootKeyId: file.rootKeyId,
    runtimeDigest: file.runtimeDigest,
    verify: (id, message, signature) => {
      const key = keys.get(id);
      return (
        !!key &&
        verify(
          null,
          Buffer.from(message),
          key,
          Buffer.from(signature, "base64url"),
        )
      );
    },
  };
}
