import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import {
  metaFail,
  metaObject,
  metaOpaque,
  type MetaConnection,
  type MetaSecretResolver,
} from "../application/meta-whatsapp.js";
import {
  EgressPolicy,
  PinnedTransport,
  assertPrivateTransport,
} from "./http-egress.js";

export class MetaProtection {
  readonly #key: Buffer;
  constructor(key: Uint8Array) {
    if (key.length < 32)
      throw new Error("Durable pilot protection key required");
    this.#key = Buffer.from(
      hkdfSync("sha256", key, "", "servinexa.meta.pilot.v1", 32),
    );
  }
  identify(purpose: string, value: string) {
    return createHmac("sha256", this.#key)
      .update(purpose + "\0" + value)
      .digest("hex");
  }
  seal(scope: string, value: unknown) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#key, nonce);
    cipher.setAAD(Buffer.from(scope));
    const payload = Buffer.concat([
      cipher.update(JSON.stringify(value), "utf8"),
      cipher.final(),
    ]);
    return Buffer.concat([nonce, cipher.getAuthTag(), payload]).toString(
      "base64",
    );
  }
  open<T>(scope: string, source: string): T {
    try {
      const bytes = Buffer.from(source, "base64");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        this.#key,
        bytes.subarray(0, 12),
      );
      decipher.setAAD(Buffer.from(scope));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return JSON.parse(
        Buffer.concat([
          decipher.update(bytes.subarray(28)),
          decipher.final(),
        ]).toString("utf8"),
      ) as T;
    } catch {
      return metaFail(503, "META_PROTECTED_RECORD_INVALID");
    }
  }
}
export class FileMetaSecrets implements MetaSecretResolver {
  readonly #root: string;
  constructor(root: string) {
    if (!root.startsWith("/"))
      throw new Error("Absolute protected secret directory required");
    this.#root = resolve(root);
  }
  async resolve(
    connection: MetaConnection,
    reference: string,
  ): Promise<string> {
    if (
      !/^[a-z][a-z0-9-]{0,63}$/.test(reference) ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(connection.tenant_id) ||
      !/^[a-f0-9]{32}$/.test(connection.id)
    )
      return metaFail(503, "META_SECRET_UNAVAILABLE");
    let fd: number | undefined;
    try {
      const tenant = join(this.#root, connection.tenant_id),
        directory = join(tenant, connection.id);
      for (const path of [this.#root, tenant, directory]) {
        const info = lstatSync(path);
        if (
          !info.isDirectory() ||
          info.isSymbolicLink() ||
          info.uid !== process.getuid?.() ||
          (info.mode & 0o077) !== 0
        )
          throw new Error("Protected directory required");
      }
      fd = openSync(
        join(directory, reference),
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      const info = fstatSync(fd);
      if (
        !info.isFile() ||
        info.uid !== process.getuid?.() ||
        (info.mode & 0o177) !== 0 ||
        info.size < 16 ||
        info.size > 4096
      )
        throw new Error("Owner-only secret required");
      const value = readFileSync(fd, "utf8");
      if (!/^[\x21-\x7e]{16,4096}$/.test(value))
        throw new Error("Invalid secret");
      return value;
    } catch {
      return metaFail(503, "META_SECRET_UNAVAILABLE");
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
}
export type MetaSendResult =
  | { kind: "accepted"; provider_id: string }
  | { kind: "rejected"; retry_after?: number }
  | { kind: "unknown" };
export interface MetaSender {
  send(
    connection: MetaConnection,
    payload: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<MetaSendResult>;
}
export class MetaGraphClient implements MetaSender {
  constructor(
    private readonly secrets: MetaSecretResolver,
    private readonly transport = new PinnedTransport(),
    private readonly fixturePolicy?: EgressPolicy,
  ) {
    if (
      fixturePolicy &&
      (process.env.NODE_ENV !== "test" || !fixturePolicy.local_fixture)
    )
      throw new Error("Explicit test-only Graph fixture required");
  }
  async send(
    connection: MetaConnection,
    payload: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<MetaSendResult> {
    const token = await this.secrets.resolve(
      connection,
      connection.secrets.access_token,
    );
    return sendMetaGraphMessage(
      connection,
      payload,
      token,
      signal,
      this.transport,
      this.fixturePolicy,
    );
  }
}
export async function sendMetaGraphMessage(
  connection: Pick<
    MetaConnection,
    "phone_number_id" | "graph_version" | "graph_addresses"
  >,
  payload: Record<string, unknown>,
  token: string,
  signal: AbortSignal,
  transport = new PinnedTransport(),
  fixturePolicy?: EgressPolicy,
): Promise<MetaSendResult> {
  if (
    fixturePolicy &&
    (process.env.NODE_ENV !== "test" || !fixturePolicy.local_fixture)
  )
    throw new Error("Explicit test-only Graph fixture required");
  assertPrivateTransport();
  const policy =
    fixturePolicy ??
    new EgressPolicy({
      origin: "https://graph.facebook.com",
      addresses: connection.graph_addresses,
    });
  const url =
    policy.origin +
    "/" +
    connection.graph_version +
    "/" +
    connection.phone_number_id +
    "/messages";
  try {
    const reply = await transport.request(
      policy,
      {
        url,
        method: "POST",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: Buffer.from(JSON.stringify(payload)),
      },
      65536,
      signal,
      undefined,
      [200, 400, 401, 403, 429],
    );
    if (
      !/^application\/json(?:\s*;|$)/i.test(reply.headers["content-type"] ?? "")
    )
      return { kind: "unknown" };
    const body = metaObject(
      JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(reply.payload),
      ),
    );
    if (reply.status === 200) {
      const messages = body.messages;
      if (
        body.messaging_product !== "whatsapp" ||
        !Array.isArray(messages) ||
        messages.length !== 1 ||
        !metaOpaque(metaObject(messages[0]).id)
      )
        return { kind: "unknown" };
      return {
        kind: "accepted",
        provider_id: metaObject(messages[0]).id as string,
      };
    }
    if (
      [400, 401, 403, 429].includes(reply.status) &&
      body.error &&
      !body.messages
    ) {
      const error = metaObject(body.error);
      if (reply.status === 429 && error.code === 130429) {
        const header = reply.headers["retry-after"] ?? "";
        const seconds = /^[0-9]{1,3}$/.test(header) ? Number(header) : 5;
        return {
          kind: "rejected",
          retry_after: Math.min(300, Math.max(1, seconds)),
        };
      }
      return { kind: "rejected" };
    }
  } catch {
    return { kind: "unknown" };
  }
  return { kind: "unknown" };
}
