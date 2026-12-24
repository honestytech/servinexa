import { createHmac, createPublicKey } from "node:crypto";
import { jwtVerify } from "jose";
import { ControlRejected } from "../application/control-policy.js";
import type {
  OperationScope,
  VerifiedOperationAdmission,
} from "./operation-dispatcher.js";

export interface VerifiedAdmissionConfiguration {
  tenant_id: string;
  application_id: string;
  permission: string;
  admission_issuer: string;
  admission_audience: string;
  admission_public_key_environment: string;
  subject_key_environment: string;
  channels: string[];
  subject_prefix: string;
  subject_namespace: string[];
  claim_bindings: Record<string, string>;
}

const fields = [
  "tenant_id",
  "application_id",
  "permission",
  "admission_issuer",
  "admission_audience",
  "admission_public_key_environment",
  "subject_key_environment",
  "channels",
  "subject_prefix",
  "subject_namespace",
  "claim_bindings",
];
const reservedClaims = new Set([
  "iss",
  "aud",
  "sub",
  "iat",
  "exp",
  "nbf",
  "jti",
  "admission",
  "verified_at",
  "channel",
  "tenant_id",
  "application_id",
  "actor_id",
  "run_id",
  "conversation_id",
  "permission",
  "__proto__",
  "prototype",
  "constructor",
]);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null &&
  typeof value === "object" &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const text = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 2048 &&
  !/[^\x21-\x7e]/.test(value);
const identifier = (value: unknown): value is string =>
  text(value) && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value);
const environmentReference = (value: unknown): value is string =>
  text(value) &&
  /^[A-Z][A-Z0-9_]{0,127}$/.test(value) &&
  !/^(?:NEXT_PUBLIC_|NUXT_PUBLIC_|PUBLIC_|VITE_|REACT_APP_)/.test(value);
const opaque = (value: unknown): value is string =>
  text(value) &&
  /^[A-Za-z0-9_-]{16,128}$/.test(value) &&
  !/^[0-9]+$/.test(value);

function configuration(
  source: VerifiedAdmissionConfiguration,
): VerifiedAdmissionConfiguration {
  if (
    !record(source) ||
    Object.keys(source).length !== fields.length ||
    fields.some((field) => !Object.hasOwn(source, field)) ||
    !identifier(source.tenant_id) ||
    !identifier(source.application_id) ||
    !identifier(source.permission) ||
    !text(source.admission_issuer) ||
    !text(source.admission_audience) ||
    !environmentReference(source.admission_public_key_environment) ||
    !environmentReference(source.subject_key_environment) ||
    source.admission_public_key_environment ===
      source.subject_key_environment ||
    !identifier(source.subject_prefix) ||
    !Array.isArray(source.subject_namespace) ||
    source.subject_namespace.length > 16 ||
    Array.from(source.subject_namespace).some((part) => !text(part)) ||
    !Array.isArray(source.channels) ||
    !source.channels.length ||
    source.channels.length > 32 ||
    Array.from(source.channels).some((channel) => !identifier(channel)) ||
    new Set(source.channels).size !== source.channels.length ||
    !record(source.claim_bindings) ||
    Object.keys(source.claim_bindings).length > 32 ||
    Object.entries(source.claim_bindings).some(
      ([claim, value]) =>
        !identifier(claim) || reservedClaims.has(claim) || !text(value),
    )
  )
    throw new Error("Invalid verified operation admission configuration");
  return structuredClone(source);
}

/** Verifies gateway evidence; configuration and key material stay server-side. */
export class VerifiedOperationAdmissions {
  readonly #configuration: VerifiedAdmissionConfiguration;
  readonly #clock: () => number;
  readonly #environment: NodeJS.ProcessEnv;

  constructor(
    config: VerifiedAdmissionConfiguration,
    clock: () => number,
    environment: NodeJS.ProcessEnv = process.env,
  ) {
    this.#configuration = configuration(config);
    this.#clock = clock;
    this.#environment = environment;
  }

  async verify(
    proof: unknown,
    scope: OperationScope,
  ): Promise<VerifiedOperationAdmission> {
    const deny = (): never => {
      throw new ControlRejected(403, "VERIFIED_OPERATION_ADMISSION_REQUIRED");
    };
    try {
      const item = this.#configuration;
      const now = this.#clock();
      const { tenant_id, application_id, actor_id, run_id } = scope;
      if (
        !Number.isFinite(now) ||
        now < 0 ||
        tenant_id !== item.tenant_id ||
        application_id !== item.application_id ||
        !text(actor_id) ||
        !text(run_id) ||
        typeof proof !== "string" ||
        !proof.length ||
        proof.length > 8192
      )
        return deny();
      const source = Object.hasOwn(
        this.#environment,
        item.admission_public_key_environment,
      )
        ? this.#environment[item.admission_public_key_environment]
        : undefined;
      const mapping = Object.hasOwn(
        this.#environment,
        item.subject_key_environment,
      )
        ? this.#environment[item.subject_key_environment]
        : undefined;
      if (
        !source?.startsWith("-----BEGIN PUBLIC KEY-----") ||
        !mapping ||
        mapping.length !== 64 ||
        !/^[a-f0-9]{64}$/.test(mapping)
      )
        return deny();
      const publicKey = createPublicKey(source);
      if (publicKey.asymmetricKeyType !== "ed25519") return deny();
      const { payload } = await jwtVerify(proof, publicKey, {
        algorithms: ["EdDSA"],
        issuer: item.admission_issuer,
        audience: item.admission_audience,
        currentDate: new Date(now * 1000),
        maxTokenAge: 60,
        requiredClaims: ["sub", "iat", "exp", "jti"],
      });
      if (
        payload.aud !== item.admission_audience ||
        !opaque(payload.sub) ||
        !opaque(payload.jti) ||
        !Number.isSafeInteger(payload.exp) ||
        !Number.isSafeInteger(payload.iat) ||
        payload.iat! < 0 ||
        payload.iat! > now ||
        payload.exp! <= payload.iat! ||
        payload.exp! - payload.iat! > 60 ||
        payload.admission !== "verified-channel" ||
        payload.tenant_id !== tenant_id ||
        payload.application_id !== application_id ||
        payload.actor_id !== actor_id ||
        payload.run_id !== run_id ||
        typeof payload.channel !== "string" ||
        !item.channels.includes(payload.channel) ||
        !Number.isSafeInteger(payload.verified_at) ||
        (payload.verified_at as number) < 0 ||
        (payload.verified_at as number) > now ||
        now - (payload.verified_at as number) > 60 ||
        Object.entries(item.claim_bindings).some(
          ([claim, value]) =>
            !Object.hasOwn(payload, claim) || payload[claim] !== value,
        )
      )
        return deny();
      return Object.freeze({
        subject: createHmac("sha256", Buffer.from(mapping, "hex"))
          .update(
            JSON.stringify([
              item.subject_prefix,
              tenant_id,
              application_id,
              ...item.subject_namespace,
              payload.sub,
            ]),
          )
          .digest("base64url"),
        permission: item.permission,
        expires_at: payload.exp!,
      });
    } catch {
      return deny();
    }
  }
}
