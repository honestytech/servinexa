import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { ControlRejected } from "../application/control-policy.js";

export class PaymentProtection {
  readonly #encryption: Buffer;
  readonly #index: Buffer;
  constructor(key: Uint8Array) {
    if (key.length !== 32)
      throw new Error("Original durable payment key required");
    this.#encryption = Buffer.from(
      hkdfSync("sha256", key, "", "servinexa.payments.encryption.v1", 32),
    );
    this.#index = Buffer.from(
      hkdfSync("sha256", key, "", "servinexa.payments.index.v1", 32),
    );
  }
  hash(value: unknown): string {
    return createHmac("sha256", this.#index)
      .update(JSON.stringify(value))
      .digest("hex");
  }
  seal(scope: unknown, value: unknown): Buffer {
    const text = JSON.stringify(value);
    if (Buffer.byteLength(text) > 32768)
      throw new Error("Payment record exceeds limit");
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", this.#encryption, iv);
    cipher.setAAD(Buffer.from(JSON.stringify(scope)));
    return Buffer.concat([
      iv,
      cipher.update(text, "utf8"),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
  }
  open<T>(scope: unknown, source: Buffer): T {
    try {
      if (
        !Buffer.isBuffer(source) ||
        source.length < 28 ||
        source.length > 32796
      )
        throw new Error();
      const decipher = createDecipheriv(
        "aes-256-gcm",
        this.#encryption,
        source.subarray(0, 12),
      );
      decipher.setAAD(Buffer.from(JSON.stringify(scope)));
      decipher.setAuthTag(source.subarray(-16));
      return JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(
          Buffer.concat([
            decipher.update(source.subarray(12, -16)),
            decipher.final(),
          ]),
        ),
      ) as T;
    } catch {
      throw new ControlRejected(503, "PAYMENT_RECORD_INVALID");
    }
  }
  cursor(scope: unknown, created: number, id: string) {
    const value = Buffer.from(JSON.stringify([created, id])).toString(
      "base64url",
    );
    return value + "." + this.hash(["cursor", scope, value]);
  }
  readCursor(scope: unknown, source: string): [number, string] {
    try {
      if (
        source.length > 256 ||
        !/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$(?![\s\S])/.test(source)
      )
        throw new Error();
      const [value, signature] = source.split(".");
      if (
        !timingSafeEqual(
          Buffer.from(signature!, "hex"),
          Buffer.from(this.hash(["cursor", scope, value]), "hex"),
        )
      )
        throw new Error();
      const parsed = JSON.parse(
        Buffer.from(value!, "base64url").toString("utf8"),
      ) as unknown;
      if (
        !Array.isArray(parsed) ||
        parsed.length !== 2 ||
        typeof parsed[0] !== "number" ||
        !Number.isFinite(parsed[0]) ||
        parsed[0] < 0 ||
        typeof parsed[1] !== "string" ||
        !/^[a-f0-9]{32}$(?![\s\S])/.test(parsed[1])
      )
        throw new Error();
      return parsed as [number, string];
    } catch {
      throw new ControlRejected(422, "INVALID_PAGINATION");
    }
  }
}
