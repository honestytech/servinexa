import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";
import { ControlRejected } from "../application/control-policy.js";

export type TransientInputEnvelope = {
  transient_input: 1;
  generation: string;
  ciphertext: string;
};
type Entry = {
  key: Buffer;
  tenant: string;
  purpose: string;
  bytes: number;
  expires: number;
  timer: ReturnType<typeof setTimeout>;
  fence?: string;
};
const capacity = new Map<string, Pick<Entry, "tenant" | "bytes" | "expires">>();
const unavailable = (): never => {
  throw new ControlRejected(409, "TRANSIENT_INPUT_UNAVAILABLE");
};
export const isTransientInput = (value: unknown): value is TransientInputEnvelope =>
  !!value && typeof value === "object" &&
  (value as TransientInputEnvelope).transient_input === 1;

/** Only ciphertext leaves this process; durable transport keys cannot recover it. */
export class TransientInputProtection {
  readonly #entries = new Map<string, Entry>();
  constructor(private readonly limits: {
    ttlSeconds?: number;
    processEntries?: number;
    tenantEntries?: number;
    processBytes?: number;
    tenantBytes?: number;
    payloadBytes?: number;
  } = {}) {
    this.limits = Object.freeze({ ...limits });
    for (const [name, value] of Object.entries(limits))
      if (!Number.isSafeInteger(value) || value! <= 0 ||
        (name === "ttlSeconds" && value! > 300))
        throw new Error("Invalid transient input capacity");
  }
  seal(tenant: string, purpose: string, plaintext: string): TransientInputEnvelope {
    const bytes = Buffer.byteLength(plaintext);
    if (!tenant || tenant.length > 256 || !purpose || purpose.length > 2048 ||
      bytes > Math.min(this.limits.payloadBytes ?? 262144, 262144))
      throw new ControlRejected(503, "TRANSIENT_INPUT_CAPACITY");
    let tenantEntries = 0, tenantBytes = 0, processBytes = 0;
    for (const [id, entry] of capacity) {
      if (entry.expires <= performance.now()) capacity.delete(id);
      else {
        processBytes += entry.bytes;
        if (entry.tenant === tenant) {
          tenantEntries++;
          tenantBytes += entry.bytes;
        }
      }
    }
    if (capacity.size >= Math.min(this.limits.processEntries ?? 4096, 4096) ||
      tenantEntries >= Math.min(this.limits.tenantEntries ?? 256, 256) ||
      processBytes + bytes > Math.min(this.limits.processBytes ?? 16777216, 16777216) ||
      tenantBytes + bytes > Math.min(this.limits.tenantBytes ?? 1048576, 1048576))
      throw new ControlRejected(503, "TRANSIENT_INPUT_CAPACITY");
    const generation = randomBytes(24).toString("hex");
    const key = randomBytes(32), nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(Buffer.from(purpose));
    const ciphertext = Buffer.concat([
      nonce, cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag(),
    ]).toString("base64");
    const ttl = (this.limits.ttlSeconds ?? 300) * 1000;
    const timer = setTimeout(() => this.retireGeneration(generation), ttl);
    timer.unref();
    this.#entries.set(generation, {
      key, tenant, purpose, bytes, expires: performance.now() + ttl, timer,
    });
    capacity.set(generation, { tenant, bytes, expires: performance.now() + ttl });
    return { transient_input: 1, generation, ciphertext };
  }
  open(purpose: string, envelope: TransientInputEnvelope): string {
    const entry = this.#entries.get(envelope.generation);
    if (!entry || entry.purpose !== purpose) return unavailable();
    if (entry.expires <= performance.now()) {
      this.retireGeneration(envelope.generation);
      return unavailable();
    }
    try {
      const bytes = Buffer.from(envelope.ciphertext, "base64");
      const cipher = createDecipheriv("aes-256-gcm", entry.key, bytes.subarray(0, 12));
      cipher.setAAD(Buffer.from(purpose));
      cipher.setAuthTag(bytes.subarray(-16));
      return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString("utf8");
    } catch {
      this.retireGeneration(envelope.generation);
      return unavailable();
    }
  }
  retireGeneration(generation: string) {
    const entry = this.#entries.get(generation);
    if (!entry) return;
    entry.key.fill(0);
    clearTimeout(entry.timer);
    this.#entries.delete(generation);
    capacity.delete(generation);
  }
  fence(purpose: string, generation: string, fence: string) {
    const entry = this.#entries.get(generation);
    if (!entry || entry.purpose !== purpose) return unavailable();
    entry.fence = fence;
  }
  retire(purpose: string, fence?: string) {
    for (const [id, entry] of this.#entries)
      if (entry.purpose === purpose && (fence === undefined || entry.fence === fence))
        this.retireGeneration(id);
  }
}
