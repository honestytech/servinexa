import { hkdfSync } from "node:crypto";
import type { ApplicationEnvironment } from "@servinexa/contracts";
import type { ManagedCredentialStorage } from "../application/managed-connections.js";
import { ProviderCredentialCipher } from "./provider-credential-cipher.js";

export class ManagedConnectionCredentials implements ManagedCredentialStorage {
  readonly #cipher: ProviderCredentialCipher;
  constructor(key: Uint8Array) {
    this.#cipher = new ProviderCredentialCipher(
      Buffer.from(
        hkdfSync("sha256", key, "", "servinexa.managed-api-credentials.v1", 32),
      ),
    );
  }
  seal(
    tenant: string,
    application: string,
    environment: ApplicationEnvironment,
    connection: string,
    slot: string,
    value: string,
  ): string {
    return this.#cipher
      .seal(
        { tenant, application, environment, connection, slot },
        JSON.stringify({ value }),
      )
      .toString("base64");
  }
  open(
    tenant: string,
    application: string,
    environment: ApplicationEnvironment,
    connection: string,
    slot: string,
    sealed: string,
  ): string {
    const value = JSON.parse(
      this.#cipher.open(
        { tenant, application, environment, connection, slot },
        Buffer.from(sealed, "base64"),
      ),
    ) as { value: string };
    if (typeof value.value !== "string")
      throw new Error("Invalid managed credential");
    return value.value;
  }
}
