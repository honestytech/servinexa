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
  readonly #roots = new Map<string, KeyObject>();
  readonly #releases = new Map<string, KeyObject>();
  constructor(
    rootPrivateKey: KeyObject,
    releasePrivateKey: KeyObject,
    retained: { roots: KeyObject[]; releases: KeyObject[] } = {
      roots: [],
      releases: [],
    },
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
    if (retained.roots.length > 4 || retained.releases.length > 4)
      throw new Error("Hybrid key ring capacity reached");
    for (const [keys, target] of [
      [[rootPrivateKey, ...retained.roots], this.#roots],
      [[releasePrivateKey, ...retained.releases], this.#releases],
    ] as const) {
      for (const key of keys) {
        if (key.type !== "private")
          throw new Error("Private signing key required");
        const publicKey = createPublicKey(
          key.export({ type: "pkcs8", format: "pem" }),
        );
        const id = keyId(publicKey);
        if (target.has(id) || (this.#roots.has(id) && target !== this.#roots))
          throw new Error("Separate unique hybrid signing keys required");
        target.set(id, key);
        this.#publicKeys.set(id, publicKey);
      }
    }
  }
  get signingKeyIds(): readonly string[] {
    return [...this.#publicKeys.keys()];
  }
  root<T>(payload: T, id = this.rootKeyId) {
    const key = this.#roots.get(id);
    if (!key) throw new Error("Retired hybrid root key");
    return this.#sign(payload, id, key);
  }
  release<T>(payload: T, id = this.releaseKeyId) {
    const key = this.#releases.get(id);
    if (!key) throw new Error("Retired hybrid release key");
    return this.#sign(payload, id, key);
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
  trust(
    scope: HybridScope,
    runtimeDigest: string,
    rootKeyId = this.rootKeyId,
  ): HybridTrust {
    if (!this.#roots.has(rootKeyId)) throw new Error("Retired hybrid root key");
    return {
      scope,
      runtimeDigest,
      rootKeyId,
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
