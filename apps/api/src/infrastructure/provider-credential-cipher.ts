import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import type { ApplicationEnvironment } from "@servinexa/contracts";

export interface ProviderCredentialScope {
  tenant: string;
  application: string;
  connection: string;
  environment: ApplicationEnvironment;
  slot: string;
}
const aad = (scope: ProviderCredentialScope) =>
  Buffer.from(
    JSON.stringify([
      "providers.v1",
      scope.environment,
      scope.tenant,
      scope.application,
      scope.connection,
      scope.slot,
    ]),
  );
export class ProviderCredentialCipher {
  readonly #key: Buffer;
  constructor(key: Uint8Array) {
    if (key.length !== 32) throw new Error("Durable provider key required");
    this.#key = Buffer.from(
      hkdfSync("sha256", key, "", "servinexa.provider-credentials.v1", 32),
    );
  }
  seal(scope: ProviderCredentialScope, value: string): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    cipher.setAAD(aad(scope));
    return Buffer.concat([
      iv,
      cipher.update(value, "utf8"),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
  }
  open(scope: ProviderCredentialScope, sealed: Buffer): string {
    if (!Buffer.isBuffer(sealed) || sealed.length < 36 || sealed.length > 4124)
      throw new Error("Invalid provider credential");
    const cipher = createDecipheriv(
      "aes-256-gcm",
      this.#key,
      sealed.subarray(0, 12),
    );
    cipher.setAAD(aad(scope));
    cipher.setAuthTag(sealed.subarray(-16));
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.concat([cipher.update(sealed.subarray(12, -16)), cipher.final()]),
    );
  }
}
