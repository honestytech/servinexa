import {
  createHash,
  createPublicKey,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import { canonicalJson } from "@servinexa/contracts";
import type { HybridScope, HybridTrust } from "@servinexa/runtime";
import type { HybridSigning } from "../application/hybrid-delivery.js";

function keyId(key: KeyObject) {
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Ed25519 required");
  return createHash("sha256")
    .update(key.export({ type: "spki", format: "der" }))
    .digest("hex");
}
export class Ed25519HybridSigning implements HybridSigning {
  readonly rootKeyId: string;
  readonly releaseKeyId: string;
  readonly #publicKeys: Map<string, KeyObject>;
  constructor(
    private readonly rootPrivateKey: KeyObject,
    private readonly releasePrivateKey: KeyObject,
  ) {
    const root = createPublicKey(
      rootPrivateKey.export({ type: "pkcs8", format: "pem" }),
    );
    const release = createPublicKey(
      releasePrivateKey.export({ type: "pkcs8", format: "pem" }),
    );
    this.rootKeyId = keyId(root);
    this.releaseKeyId = keyId(release);
    if (this.rootKeyId === this.releaseKeyId)
      throw new Error("Separate hybrid signing keys required");
    this.#publicKeys = new Map([
      [this.rootKeyId, root],
      [this.releaseKeyId, release],
    ]);
  }
  root<T>(payload: T) {
    return this.#sign(payload, this.rootKeyId, this.rootPrivateKey);
  }
  release<T>(payload: T) {
    return this.#sign(payload, this.releaseKeyId, this.releasePrivateKey);
  }
  #sign<T>(payload: T, id: string, key: KeyObject) {
    return {
      keyId: id,
      signature: sign(null, Buffer.from(canonicalJson(payload)), key).toString(
        "base64url",
      ),
      payload,
    };
  }
  runtimeKeyId(publicKey: string) {
    if (!/^-----BEGIN PUBLIC KEY-----\r?\n/.test(publicKey))
      throw new Error("Public SPKI PEM required");
    const key = createPublicKey(publicKey);
    if (
      key.export({ type: "spki", format: "pem" }).toString().trim() !==
      publicKey.replace(/\r\n/g, "\n").trim()
    )
      throw new Error("Canonical public SPKI PEM required");
    return keyId(key);
  }
  verifyRuntime(publicKey: string, message: string, signature: string) {
    try {
      return verify(
        null,
        Buffer.from(message),
        createPublicKey(publicKey),
        Buffer.from(signature, "base64url"),
      );
    } catch {
      return false;
    }
  }
  trust(scope: HybridScope, runtimeDigest: string): HybridTrust {
    return {
      scope,
      runtimeDigest,
      rootKeyId: this.rootKeyId,
      verify: (id, message, signature) => {
        const key = this.#publicKeys.get(id);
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
}
